-- PR 5: Incremental Workplace sync (push actions, pull change feed, idempotency receipts,
-- conflict detection, tombstones, Realtime wake-up events, and Planned Payment occurrence guard).

-- 1. Track canonical Planned Payment occurrence day on cloud journals and prevent
--    two active POSTED journals for the same (workplace_id, planned_payment_id, occurrence_day_ms).
alter table public.workplace_journals
  add column if not exists occurrence_day_ms bigint;

create function sync_internal.extract_occurrence_day_ms(
  p_journal_date_ms bigint,
  p_metadata_json text default null,
  p_explicit_day_ms bigint default null
) returns bigint language plpgsql immutable set search_path = '' as $$
declare
  v_parsed jsonb;
  v_raw text;
  v_day bigint;
begin
  if p_explicit_day_ms is not null then
    return p_explicit_day_ms;
  end if;
  if p_metadata_json is not null then
    begin
      v_parsed := p_metadata_json::jsonb;
      v_raw := v_parsed ->> 'originalPlannedDate';
      if v_raw is not null and v_raw ~ '^[0-9]+$' then
        return v_raw::bigint;
      end if;
    exception when others then
      null;
    end;
  end if;
  if p_journal_date_ms is null then
    return null;
  end if;
  -- Normalize epoch ms to UTC start-of-day as canonical fallback when originalPlannedDate is absent.
  v_day := floor(p_journal_date_ms::numeric / 86400000)::bigint * 86400000;
  return v_day;
end $$;

update public.workplace_journals j
set occurrence_day_ms = sync_internal.extract_occurrence_day_ms(
  j.journal_date_ms,
  (
    select m.metadata_json
    from public.workplace_journal_metadata m
    where m.workplace_id = j.workplace_id and m.journal_id = j.id
    order by m.updated_at_ms desc
    limit 1
  ),
  null
)
where j.planned_payment_id is not null
  and j.occurrence_day_ms is null;

create unique index if not exists uq_workplace_journals_active_posted_occurrence
  on public.workplace_journals (workplace_id, planned_payment_id, occurrence_day_ms)
  where deleted_at_ms is null
    and status = 'POSTED'
    and planned_payment_id is not null
    and occurrence_day_ms is not null;

-- 2. Strictly ordered per-Workplace change feed (also used as Realtime wake-up hint).
create table public.workplace_sync_events (
  workplace_id uuid not null references public.workplaces(id) on delete cascade,
  server_seq bigint not null check (server_seq >= 1),
  action_id uuid not null,
  kind text not null,
  acting_user_id uuid not null references public.users(id),
  origin_device_id uuid not null references public.devices(id),
  client_edited_at_ms bigint not null,
  server_accepted_at_ms bigint not null,
  revisions_json jsonb not null default '{}'::jsonb,
  entities_json jsonb not null default '{}'::jsonb,
  tombstones_json jsonb not null default '[]'::jsonb,
  audit_logs_json jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  primary key (workplace_id, server_seq),
  unique (workplace_id, action_id)
);

alter table public.workplace_sync_events enable row level security;
revoke all on public.workplace_sync_events from anon, authenticated;
grant select on public.workplace_sync_events to authenticated;
create policy owned_read on public.workplace_sync_events
  for select to authenticated
  using (public.sync_policy_owned_workplace(workplace_id));
create policy deny_insert on public.workplace_sync_events
  for insert to authenticated with check (false);
create policy deny_update on public.workplace_sync_events
  for update to authenticated using (false) with check (false);
create policy deny_delete on public.workplace_sync_events
  for delete to authenticated using (false);

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'workplace_sync_events'
    ) then
      alter publication supabase_realtime add table public.workplace_sync_events;
    end if;
  end if;
end $$;

-- 3. Internal idempotency receipts and hard-delete tombstones.
create table sync_internal.workplace_action_receipts (
  workplace_id uuid not null references public.workplaces(id) on delete cascade,
  action_id uuid not null,
  kind text not null,
  acting_user_id uuid not null references public.users(id),
  origin_device_id uuid not null references public.devices(id),
  status text not null check (status in ('applied', 'conflict', 'planned_occurrence_converged')),
  server_seq bigint,
  result_json jsonb not null,
  created_at timestamptz not null default now(),
  primary key (workplace_id, action_id)
);

create table sync_internal.workplace_tombstones (
  workplace_id uuid not null references public.workplaces(id) on delete cascade,
  entity_type text not null check (entity_type in ('budget', 'account_matcher')),
  entity_id text not null,
  revision integer not null check (revision >= 1),
  deleted_at_ms bigint not null,
  deleted_at_seq bigint not null,
  deleted_by_device_id uuid not null references public.devices(id),
  last_known_summary text,
  primary key (workplace_id, entity_type, entity_id)
);

-- 4. Internal helpers for aggregate inspection, dependency checks, and upserts.
create function sync_internal.get_aggregate_state(
  p_workplace_id uuid,
  p_entity_type text,
  p_entity_id text
) returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v_rev integer;
  v_deleted boolean := false;
  v_state jsonb := null;
  v_tomb sync_internal.workplace_tombstones%rowtype;
  v_wp public.workplaces%rowtype;
  v_settings public.workplace_settings%rowtype;
  v_acc public.workplace_accounts%rowtype;
  v_matcher public.workplace_account_matchers%rowtype;
  v_budget public.workplace_budgets%rowtype;
  v_plan public.workplace_planned_payments%rowtype;
  v_jrn public.workplace_journals%rowtype;
  v_person public.workplace_people%rowtype;
  v_pa public.workplace_person_accounts%rowtype;
  v_inbox public.workplace_transaction_inbox_records%rowtype;
begin
  case p_entity_type
    when 'workplace' then
      select * into v_wp from public.workplaces where id = p_workplace_id and id::text = p_entity_id;
      if found then
        v_rev := v_wp.revision;
        v_state := jsonb_build_object(
          'workplace', jsonb_build_object(
            'id', v_wp.id, 'name', v_wp.name, 'icon', v_wp.icon,
            'defaultCurrencyCode', v_wp.default_currency_code,
            'createdAt', v_wp.created_at_ms, 'updatedAt', v_wp.updated_at_ms
          )
        );
      end if;
    when 'workplace_settings' then
      select * into v_settings from public.workplace_settings
      where workplace_id = p_workplace_id and workplace_id::text = p_entity_id;
      if found then
        v_rev := v_settings.revision;
        v_state := jsonb_build_object('workplaceSettings', v_settings.settings_json);
      end if;
    when 'account' then
      select * into v_acc from public.workplace_accounts
      where workplace_id = p_workplace_id and id = p_entity_id;
      if found then
        v_rev := v_acc.revision;
        v_deleted := v_acc.deleted_at_ms is not null;
        v_state := jsonb_build_object(
          'deleted', v_deleted,
          'account', jsonb_build_object(
            'id', v_acc.id, 'workplaceId', v_acc.workplace_id, 'name', v_acc.name,
            'accountType', v_acc.account_type, 'accountSubtype', v_acc.account_subtype,
            'currencyCode', v_acc.currency_code, 'parentAccountId', v_acc.parent_account_id,
            'description', v_acc.description, 'icon', v_acc.icon, 'color', v_acc.color,
            'orderNum', v_acc.order_num, 'reconciledAt', v_acc.reconciled_at_ms,
            'archivedAt', v_acc.archived_at_ms, 'createdAt', v_acc.created_at_ms,
            'updatedAt', v_acc.updated_at_ms, 'deletedAt', v_acc.deleted_at_ms
          )
        );
      end if;
    when 'account_matcher' then
      select * into v_matcher from public.workplace_account_matchers
      where workplace_id = p_workplace_id and id = p_entity_id;
      if found then
        v_rev := v_matcher.revision;
        v_state := jsonb_build_object(
          'deleted', false,
          'accountMatcher', jsonb_build_object(
            'id', v_matcher.id, 'workplaceId', v_matcher.workplace_id,
            'accountId', v_matcher.account_id, 'definitionJson', v_matcher.definition_json,
            'conditionsKey', v_matcher.conditions_key, 'isEnabled', v_matcher.is_enabled,
            'provenance', v_matcher.provenance, 'createdAt', v_matcher.created_at_ms,
            'updatedAt', v_matcher.updated_at_ms
          )
        );
      else
        select * into v_tomb from sync_internal.workplace_tombstones
        where workplace_id = p_workplace_id and entity_type = 'account_matcher' and entity_id = p_entity_id;
        if found then
          v_rev := v_tomb.revision;
          v_deleted := true;
          v_state := jsonb_build_object(
            'deleted', true,
            'tombstone', jsonb_build_object(
              'entityType', 'account_matcher', 'entityId', v_tomb.entity_id,
              'workplaceId', v_tomb.workplace_id, 'deletedAt', v_tomb.deleted_at_ms
            )
          );
        end if;
      end if;
    when 'budget' then
      select * into v_budget from public.workplace_budgets
      where workplace_id = p_workplace_id and id = p_entity_id;
      if found then
        v_rev := v_budget.revision;
        v_state := jsonb_build_object(
          'deleted', false,
          'budget', jsonb_build_object(
            'id', v_budget.id, 'workplaceId', v_budget.workplace_id, 'name', v_budget.name,
            'amount', v_budget.amount, 'currencyCode', v_budget.currency_code,
            'startMonth', v_budget.start_month, 'intervalType', v_budget.interval_type,
            'intervalN', v_budget.interval_n, 'startDate', v_budget.start_date_ms,
            'recurrenceDay', v_budget.recurrence_day, 'recurrenceMonth', v_budget.recurrence_month,
            'active', v_budget.active, 'assetAccountIds', v_budget.asset_account_ids,
            'createdAt', v_budget.created_at_ms, 'updatedAt', v_budget.updated_at_ms
          )
        );
      else
        select * into v_tomb from sync_internal.workplace_tombstones
        where workplace_id = p_workplace_id and entity_type = 'budget' and entity_id = p_entity_id;
        if found then
          v_rev := v_tomb.revision;
          v_deleted := true;
          v_state := jsonb_build_object(
            'deleted', true,
            'tombstone', jsonb_build_object(
              'entityType', 'budget', 'entityId', v_tomb.entity_id,
              'workplaceId', v_tomb.workplace_id, 'deletedAt', v_tomb.deleted_at_ms
            )
          );
        end if;
      end if;
    when 'planned_payment' then
      select * into v_plan from public.workplace_planned_payments
      where workplace_id = p_workplace_id and id = p_entity_id;
      if found then
        v_rev := v_plan.revision;
        v_deleted := v_plan.deleted_at_ms is not null;
        v_state := jsonb_build_object(
          'deleted', v_deleted,
          'plannedPayment', jsonb_build_object(
            'id', v_plan.id, 'workplaceId', v_plan.workplace_id, 'name', v_plan.name,
            'description', v_plan.description, 'amount', v_plan.amount,
            'currencyCode', v_plan.currency_code, 'fxMode', v_plan.fx_mode,
            'destinationAmount', v_plan.destination_amount, 'fromAccountId', v_plan.from_account_id,
            'toAccountId', v_plan.to_account_id, 'intervalN', v_plan.interval_n,
            'intervalType', v_plan.interval_type, 'startDate', v_plan.start_date_ms,
            'endDate', v_plan.end_date_ms, 'nextOccurrence', v_plan.next_occurrence_ms,
            'status', v_plan.status, 'isAutoPost', v_plan.is_auto_post,
            'recurrenceDay', v_plan.recurrence_day, 'recurrenceMonth', v_plan.recurrence_month,
            'createdAt', v_plan.created_at_ms, 'updatedAt', v_plan.updated_at_ms,
            'deletedAt', v_plan.deleted_at_ms
          )
        );
      end if;
    when 'journal' then
      select * into v_jrn from public.workplace_journals
      where workplace_id = p_workplace_id and id = p_entity_id;
      if found then
        v_rev := v_jrn.revision;
        v_deleted := v_jrn.deleted_at_ms is not null;
        v_state := jsonb_build_object(
          'deleted', v_deleted,
          'journal', jsonb_build_object(
            'id', v_jrn.id, 'workplaceId', v_jrn.workplace_id,
            'journalDate', v_jrn.journal_date_ms, 'description', v_jrn.description,
            'notes', v_jrn.notes, 'currencyCode', v_jrn.currency_code, 'status', v_jrn.status,
            'originalJournalId', v_jrn.original_journal_id,
            'reversingJournalId', v_jrn.reversing_journal_id,
            'plannedPaymentId', v_jrn.planned_payment_id,
            'totalAmount', v_jrn.total_amount, 'transactionCount', v_jrn.transaction_count,
            'displayType', v_jrn.display_type, 'createdAt', v_jrn.created_at_ms,
            'updatedAt', v_jrn.updated_at_ms, 'deletedAt', v_jrn.deleted_at_ms
          )
        );
      end if;
    when 'person' then
      select * into v_person from public.workplace_people
      where workplace_id = p_workplace_id and id = p_entity_id;
      if found then
        v_rev := v_person.revision;
        v_deleted := v_person.deleted_at_ms is not null;
        v_state := jsonb_build_object(
          'deleted', v_deleted,
          'person', jsonb_build_object(
            'id', v_person.id, 'workplaceId', v_person.workplace_id, 'name', v_person.name,
            'notes', v_person.notes, 'icon', v_person.icon, 'color', v_person.color,
            'defaultCurrencyCode', v_person.default_currency_code,
            'paymentHandle', v_person.payment_handle, 'phone', v_person.phone,
            'email', v_person.email, 'isPinned', v_person.is_pinned,
            'archivedAt', v_person.archived_at_ms, 'createdAt', v_person.created_at_ms,
            'updatedAt', v_person.updated_at_ms, 'deletedAt', v_person.deleted_at_ms
          )
        );
      end if;
    when 'person_account' then
      select * into v_pa from public.workplace_person_accounts
      where workplace_id = p_workplace_id and id = p_entity_id;
      if found then
        v_rev := v_pa.revision;
        v_deleted := v_pa.deleted_at_ms is not null;
        v_state := jsonb_build_object(
          'deleted', v_deleted,
          'personAccount', jsonb_build_object(
            'id', v_pa.id, 'workplaceId', v_pa.workplace_id,
            'personId', v_pa.person_id, 'accountId', v_pa.account_id,
            'createdAt', v_pa.created_at_ms, 'updatedAt', v_pa.updated_at_ms,
            'deletedAt', v_pa.deleted_at_ms
          )
        );
      end if;
    when 'inbox_record' then
      select * into v_inbox from public.workplace_transaction_inbox_records
      where workplace_id = p_workplace_id and id = p_entity_id;
      if found then
        v_rev := v_inbox.revision;
        v_state := jsonb_build_object(
          'deleted', false,
          'inboxRecord', jsonb_build_object(
            'id', v_inbox.id, 'workplaceId', v_inbox.workplace_id,
            'channel', v_inbox.channel, 'processingStatus', v_inbox.processing_status,
            'linkedJournalId', v_inbox.linked_journal_id, 'updatedAt', v_inbox.updated_at_ms
          )
        );
      end if;
    else
      return jsonb_build_object('exists', false, 'revision', null, 'deleted', false, 'state', null);
  end case;

  if v_rev is null then
    return jsonb_build_object('exists', false, 'revision', null, 'deleted', false, 'state', null);
  end if;
  return jsonb_build_object('exists', true, 'revision', v_rev, 'deleted', v_deleted, 'state', v_state);
end $$;

create function sync_internal.check_dependency_exists(
  p_workplace_id uuid,
  p_dep_key text
) returns boolean language plpgsql stable set search_path = '' as $$
declare
  v_sep integer;
  v_type text;
  v_id text;
begin
  v_sep := position(':' in coalesce(p_dep_key, ''));
  if v_sep <= 1 or v_sep >= length(p_dep_key) then
    return false;
  end if;
  v_type := substring(p_dep_key from 1 for v_sep - 1);
  v_id := substring(p_dep_key from v_sep + 1);

  case v_type
    when 'workplace' then
      return exists (select 1 from public.workplaces where id = p_workplace_id and id::text = v_id);
    when 'workplace_settings' then
      return exists (select 1 from public.workplace_settings where workplace_id = p_workplace_id and workplace_id::text = v_id);
    when 'account' then
      return exists (select 1 from public.workplace_accounts where workplace_id = p_workplace_id and id = v_id);
    when 'account_matcher' then
      return exists (select 1 from public.workplace_account_matchers where workplace_id = p_workplace_id and id = v_id);
    when 'budget' then
      return exists (select 1 from public.workplace_budgets where workplace_id = p_workplace_id and id = v_id);
    when 'planned_payment' then
      return exists (select 1 from public.workplace_planned_payments where workplace_id = p_workplace_id and id = v_id);
    when 'journal' then
      return exists (select 1 from public.workplace_journals where workplace_id = p_workplace_id and id = v_id);
    when 'person' then
      return exists (select 1 from public.workplace_people where workplace_id = p_workplace_id and id = v_id);
    when 'person_account' then
      return exists (select 1 from public.workplace_person_accounts where workplace_id = p_workplace_id and id = v_id);
    when 'open_item' then
      return exists (select 1 from public.workplace_open_items where workplace_id = p_workplace_id and id = v_id);
    when 'settlement_allocation' then
      return exists (select 1 from public.workplace_settlement_allocations where workplace_id = p_workplace_id and id = v_id);
    when 'inbox_record' then
      return exists (select 1 from public.workplace_transaction_inbox_records where workplace_id = p_workplace_id and id = v_id);
    when 'transaction' then
      return exists (select 1 from public.workplace_transactions where workplace_id = p_workplace_id and id = v_id);
    else
      return false;
  end case;
end $$;

-- Entity upsert helpers returning new revision where applicable.
create function sync_internal.upsert_account_row(p_workplace_id uuid, r jsonb)
returns integer language plpgsql set search_path = '' as $$
declare v_rev integer;
begin
  perform sync_internal.validate_publish_chunk_records('accounts', jsonb_build_array(r), p_workplace_id);
  insert into public.workplace_accounts (
    workplace_id, id, name, account_type, account_subtype, currency_code,
    parent_account_id, description, icon, color, order_num,
    reconciled_at_ms, archived_at_ms, created_at_ms, updated_at_ms, deleted_at_ms, revision
  ) values (
    p_workplace_id, r ->> 'id', r ->> 'name', r ->> 'accountType', r ->> 'accountSubtype', r ->> 'currencyCode',
    r ->> 'parentAccountId', r ->> 'description', r ->> 'icon', r ->> 'color',
    (r ->> 'orderNum')::double precision, (r ->> 'reconciledAt')::bigint, (r ->> 'archivedAt')::bigint,
    (r ->> 'createdAt')::bigint, (r ->> 'updatedAt')::bigint, (r ->> 'deletedAt')::bigint, 1
  )
  on conflict (workplace_id, id) do update set
    name = excluded.name,
    account_type = excluded.account_type,
    account_subtype = excluded.account_subtype,
    currency_code = excluded.currency_code,
    parent_account_id = excluded.parent_account_id,
    description = excluded.description,
    icon = excluded.icon,
    color = excluded.color,
    order_num = excluded.order_num,
    reconciled_at_ms = excluded.reconciled_at_ms,
    archived_at_ms = excluded.archived_at_ms,
    updated_at_ms = excluded.updated_at_ms,
    deleted_at_ms = excluded.deleted_at_ms,
    revision = public.workplace_accounts.revision + 1
  returning revision into v_rev;
  return v_rev;
end $$;

create function sync_internal.upsert_account_metadata_row(p_workplace_id uuid, r jsonb)
returns void language plpgsql set search_path = '' as $$
begin
  perform sync_internal.validate_publish_chunk_records('accountMetadata', jsonb_build_array(r), p_workplace_id);
  delete from public.workplace_account_metadata
  where workplace_id = p_workplace_id and account_id = r ->> 'accountId' and id <> r ->> 'id';
  insert into public.workplace_account_metadata (
    workplace_id, id, account_id, statement_day, due_day,
    minimum_payment_amount, minimum_balance_amount, credit_limit_amount,
    apr_bps, emi_day, loan_tenure_months, autopay_enabled, grace_period_days,
    pay_from_account_id, min_payment_only, minimum_payment_percent, notes,
    created_at_ms, updated_at_ms
  ) values (
    p_workplace_id, r ->> 'id', r ->> 'accountId', (r ->> 'statementDay')::integer, (r ->> 'dueDay')::integer,
    (r ->> 'minimumPaymentAmount')::double precision, (r ->> 'minimumBalanceAmount')::double precision,
    (r ->> 'creditLimitAmount')::double precision, (r ->> 'aprBps')::integer,
    (r ->> 'emiDay')::integer, (r ->> 'loanTenureMonths')::integer,
    (r ->> 'autopayEnabled')::boolean, (r ->> 'gracePeriodDays')::integer,
    r ->> 'payFromAccountId', (r ->> 'minPaymentOnly')::boolean,
    (r ->> 'minimumPaymentPercent')::double precision, r ->> 'notes',
    (r ->> 'createdAt')::bigint, (r ->> 'updatedAt')::bigint
  )
  on conflict (workplace_id, id) do update set
    statement_day = excluded.statement_day,
    due_day = excluded.due_day,
    minimum_payment_amount = excluded.minimum_payment_amount,
    minimum_balance_amount = excluded.minimum_balance_amount,
    credit_limit_amount = excluded.credit_limit_amount,
    apr_bps = excluded.apr_bps,
    emi_day = excluded.emi_day,
    loan_tenure_months = excluded.loan_tenure_months,
    autopay_enabled = excluded.autopay_enabled,
    grace_period_days = excluded.grace_period_days,
    pay_from_account_id = excluded.pay_from_account_id,
    min_payment_only = excluded.min_payment_only,
    minimum_payment_percent = excluded.minimum_payment_percent,
    notes = excluded.notes,
    updated_at_ms = excluded.updated_at_ms;
end $$;

create function sync_internal.upsert_account_matcher_row(p_workplace_id uuid, r jsonb)
returns integer language plpgsql set search_path = '' as $$
declare v_rev integer;
begin
  perform sync_internal.validate_publish_chunk_records('accountMatchers', jsonb_build_array(r), p_workplace_id);
  delete from sync_internal.workplace_tombstones
  where workplace_id = p_workplace_id and entity_type = 'account_matcher' and entity_id = r ->> 'id';
  insert into public.workplace_account_matchers (
    workplace_id, id, account_id, definition_json, conditions_key,
    is_enabled, provenance, created_at_ms, updated_at_ms, revision
  ) values (
    p_workplace_id, r ->> 'id', r ->> 'accountId', r ->> 'definitionJson', r ->> 'conditionsKey',
    (r ->> 'isEnabled')::boolean, r ->> 'provenance',
    (r ->> 'createdAt')::bigint, (r ->> 'updatedAt')::bigint, 1
  )
  on conflict (workplace_id, id) do update set
    account_id = excluded.account_id,
    definition_json = excluded.definition_json,
    conditions_key = excluded.conditions_key,
    is_enabled = excluded.is_enabled,
    provenance = excluded.provenance,
    updated_at_ms = excluded.updated_at_ms,
    revision = public.workplace_account_matchers.revision + 1
  returning revision into v_rev;
  return v_rev;
end $$;

create function sync_internal.upsert_budget_row(p_workplace_id uuid, r jsonb)
returns integer language plpgsql set search_path = '' as $$
declare v_rev integer;
begin
  perform sync_internal.validate_publish_chunk_records('budgets', jsonb_build_array(r), p_workplace_id);
  delete from sync_internal.workplace_tombstones
  where workplace_id = p_workplace_id and entity_type = 'budget' and entity_id = r ->> 'id';
  insert into public.workplace_budgets (
    workplace_id, id, name, amount, currency_code, start_month,
    interval_type, interval_n, start_date_ms, recurrence_day, recurrence_month,
    active, asset_account_ids, created_at_ms, updated_at_ms, revision
  ) values (
    p_workplace_id, r ->> 'id', r ->> 'name', (r ->> 'amount')::double precision, r ->> 'currencyCode',
    r ->> 'startMonth', r ->> 'intervalType', (r ->> 'intervalN')::integer,
    (r ->> 'startDate')::bigint, (r ->> 'recurrenceDay')::integer, (r ->> 'recurrenceMonth')::integer,
    (r ->> 'active')::boolean, coalesce(r -> 'assetAccountIds', '[]'::jsonb),
    (r ->> 'createdAt')::bigint, (r ->> 'updatedAt')::bigint, 1
  )
  on conflict (workplace_id, id) do update set
    name = excluded.name,
    amount = excluded.amount,
    currency_code = excluded.currency_code,
    start_month = excluded.start_month,
    interval_type = excluded.interval_type,
    interval_n = excluded.interval_n,
    start_date_ms = excluded.start_date_ms,
    recurrence_day = excluded.recurrence_day,
    recurrence_month = excluded.recurrence_month,
    active = excluded.active,
    asset_account_ids = excluded.asset_account_ids,
    updated_at_ms = excluded.updated_at_ms,
    revision = public.workplace_budgets.revision + 1
  returning revision into v_rev;
  return v_rev;
end $$;

create function sync_internal.upsert_budget_scope_row(p_workplace_id uuid, r jsonb)
returns void language plpgsql set search_path = '' as $$
begin
  perform sync_internal.validate_publish_chunk_records('budgetScopes', jsonb_build_array(r), p_workplace_id);
  insert into public.workplace_budget_scopes (
    workplace_id, id, budget_id, account_id, created_at_ms, updated_at_ms
  ) values (
    p_workplace_id, r ->> 'id', r ->> 'budgetId', r ->> 'accountId',
    (r ->> 'createdAt')::bigint, (r ->> 'updatedAt')::bigint
  )
  on conflict (workplace_id, id) do update set
    budget_id = excluded.budget_id,
    account_id = excluded.account_id,
    updated_at_ms = excluded.updated_at_ms;
end $$;

create function sync_internal.upsert_planned_payment_row(p_workplace_id uuid, r jsonb)
returns integer language plpgsql set search_path = '' as $$
declare v_rev integer;
begin
  perform sync_internal.validate_publish_chunk_records('plannedPayments', jsonb_build_array(r), p_workplace_id);
  insert into public.workplace_planned_payments (
    workplace_id, id, name, description, amount, currency_code, fx_mode,
    destination_amount, from_account_id, to_account_id, interval_n, interval_type,
    start_date_ms, end_date_ms, next_occurrence_ms, status, is_auto_post,
    recurrence_day, recurrence_month, created_at_ms, updated_at_ms, deleted_at_ms, revision
  ) values (
    p_workplace_id, r ->> 'id', r ->> 'name', r ->> 'description', (r ->> 'amount')::double precision,
    r ->> 'currencyCode', r ->> 'fxMode', (r ->> 'destinationAmount')::double precision,
    r ->> 'fromAccountId', r ->> 'toAccountId', (r ->> 'intervalN')::integer, r ->> 'intervalType',
    (r ->> 'startDate')::bigint, (r ->> 'endDate')::bigint, (r ->> 'nextOccurrence')::bigint,
    r ->> 'status', (r ->> 'isAutoPost')::boolean,
    (r ->> 'recurrenceDay')::integer, (r ->> 'recurrenceMonth')::integer,
    (r ->> 'createdAt')::bigint, (r ->> 'updatedAt')::bigint, (r ->> 'deletedAt')::bigint, 1
  )
  on conflict (workplace_id, id) do update set
    name = excluded.name,
    description = excluded.description,
    amount = excluded.amount,
    currency_code = excluded.currency_code,
    fx_mode = excluded.fx_mode,
    destination_amount = excluded.destination_amount,
    from_account_id = excluded.from_account_id,
    to_account_id = excluded.to_account_id,
    interval_n = excluded.interval_n,
    interval_type = excluded.interval_type,
    start_date_ms = excluded.start_date_ms,
    end_date_ms = excluded.end_date_ms,
    next_occurrence_ms = excluded.next_occurrence_ms,
    status = excluded.status,
    is_auto_post = excluded.is_auto_post,
    recurrence_day = excluded.recurrence_day,
    recurrence_month = excluded.recurrence_month,
    updated_at_ms = excluded.updated_at_ms,
    deleted_at_ms = excluded.deleted_at_ms,
    revision = public.workplace_planned_payments.revision + 1
  returning revision into v_rev;
  return v_rev;
end $$;

create function sync_internal.upsert_journal_row(
  p_workplace_id uuid,
  r jsonb,
  p_occurrence_day_ms bigint default null
) returns integer language plpgsql set search_path = '' as $$
declare
  v_rev integer;
  v_occ_day bigint := null;
begin
  perform sync_internal.validate_publish_chunk_records('journals', jsonb_build_array(r), p_workplace_id);
  if r ->> 'plannedPaymentId' is not null then
    v_occ_day := sync_internal.extract_occurrence_day_ms((r ->> 'journalDate')::bigint, null, p_occurrence_day_ms);
  end if;
  insert into public.workplace_journals (
    workplace_id, id, journal_date_ms, description, notes, currency_code, status,
    original_journal_id, reversing_journal_id, planned_payment_id, occurrence_day_ms,
    total_amount, transaction_count, display_type,
    created_at_ms, updated_at_ms, deleted_at_ms, revision
  ) values (
    p_workplace_id, r ->> 'id', (r ->> 'journalDate')::bigint, r ->> 'description', r ->> 'notes',
    r ->> 'currencyCode', r ->> 'status', r ->> 'originalJournalId', r ->> 'reversingJournalId',
    r ->> 'plannedPaymentId', v_occ_day, (r ->> 'totalAmount')::double precision,
    (r ->> 'transactionCount')::integer, r ->> 'displayType',
    (r ->> 'createdAt')::bigint, (r ->> 'updatedAt')::bigint, (r ->> 'deletedAt')::bigint, 1
  )
  on conflict (workplace_id, id) do update set
    journal_date_ms = excluded.journal_date_ms,
    description = excluded.description,
    notes = excluded.notes,
    currency_code = excluded.currency_code,
    status = excluded.status,
    original_journal_id = excluded.original_journal_id,
    reversing_journal_id = excluded.reversing_journal_id,
    planned_payment_id = excluded.planned_payment_id,
    occurrence_day_ms = coalesce(excluded.occurrence_day_ms, public.workplace_journals.occurrence_day_ms),
    total_amount = excluded.total_amount,
    transaction_count = excluded.transaction_count,
    display_type = excluded.display_type,
    updated_at_ms = excluded.updated_at_ms,
    deleted_at_ms = excluded.deleted_at_ms,
    revision = public.workplace_journals.revision + 1
  returning revision into v_rev;
  return v_rev;
end $$;

create function sync_internal.upsert_transaction_row(p_workplace_id uuid, r jsonb)
returns void language plpgsql set search_path = '' as $$
begin
  perform sync_internal.validate_publish_chunk_records('transactions', jsonb_build_array(r), p_workplace_id);
  insert into public.workplace_transactions (
    workplace_id, id, journal_id, account_id, amount, transaction_type,
    currency_code, transaction_date_ms, notes, exchange_rate,
    created_at_ms, updated_at_ms, deleted_at_ms
  ) values (
    p_workplace_id, r ->> 'id', r ->> 'journalId', r ->> 'accountId', (r ->> 'amount')::double precision,
    r ->> 'transactionType', r ->> 'currencyCode', (r ->> 'transactionDate')::bigint,
    r ->> 'notes', (r ->> 'exchangeRate')::double precision,
    (r ->> 'createdAt')::bigint, (r ->> 'updatedAt')::bigint, (r ->> 'deletedAt')::bigint
  )
  on conflict (workplace_id, id) do update set
    journal_id = excluded.journal_id,
    account_id = excluded.account_id,
    amount = excluded.amount,
    transaction_type = excluded.transaction_type,
    currency_code = excluded.currency_code,
    transaction_date_ms = excluded.transaction_date_ms,
    notes = excluded.notes,
    exchange_rate = excluded.exchange_rate,
    updated_at_ms = excluded.updated_at_ms,
    deleted_at_ms = excluded.deleted_at_ms;
end $$;

create function sync_internal.upsert_journal_metadata_row(p_workplace_id uuid, r jsonb)
returns void language plpgsql set search_path = '' as $$
begin
  perform sync_internal.validate_publish_chunk_records('journalMetadata', jsonb_build_array(r), p_workplace_id);
  insert into public.workplace_journal_metadata (
    workplace_id, id, journal_id, import_source, original_sms_id, metadata_json,
    reference_number, capture_review_state, has_historical_sms_evidence,
    created_at_ms, updated_at_ms
  ) values (
    p_workplace_id, r ->> 'id', r ->> 'journalId', r ->> 'importSource', r ->> 'originalSmsId',
    r ->> 'metadataJson', r ->> 'referenceNumber', r ->> 'captureReviewState',
    (r ->> 'hasHistoricalSmsEvidence')::boolean,
    (r ->> 'createdAt')::bigint, (r ->> 'updatedAt')::bigint
  )
  on conflict (workplace_id, id) do update set
    journal_id = excluded.journal_id,
    import_source = excluded.import_source,
    original_sms_id = excluded.original_sms_id,
    metadata_json = excluded.metadata_json,
    reference_number = excluded.reference_number,
    capture_review_state = excluded.capture_review_state,
    has_historical_sms_evidence = excluded.has_historical_sms_evidence,
    updated_at_ms = excluded.updated_at_ms;
end $$;

create function sync_internal.upsert_person_row(p_workplace_id uuid, r jsonb)
returns integer language plpgsql set search_path = '' as $$
declare v_rev integer;
begin
  perform sync_internal.validate_publish_chunk_records('people', jsonb_build_array(r), p_workplace_id);
  insert into public.workplace_people (
    workplace_id, id, name, notes, icon, color, default_currency_code,
    payment_handle, phone, email, is_pinned, archived_at_ms,
    created_at_ms, updated_at_ms, deleted_at_ms, revision
  ) values (
    p_workplace_id, r ->> 'id', r ->> 'name', r ->> 'notes', r ->> 'icon', r ->> 'color',
    r ->> 'defaultCurrencyCode', r ->> 'paymentHandle', r ->> 'phone', r ->> 'email',
    (r ->> 'isPinned')::boolean, (r ->> 'archivedAt')::bigint,
    (r ->> 'createdAt')::bigint, (r ->> 'updatedAt')::bigint, (r ->> 'deletedAt')::bigint, 1
  )
  on conflict (workplace_id, id) do update set
    name = excluded.name,
    notes = excluded.notes,
    icon = excluded.icon,
    color = excluded.color,
    default_currency_code = excluded.default_currency_code,
    payment_handle = excluded.payment_handle,
    phone = excluded.phone,
    email = excluded.email,
    is_pinned = excluded.is_pinned,
    archived_at_ms = excluded.archived_at_ms,
    updated_at_ms = excluded.updated_at_ms,
    deleted_at_ms = excluded.deleted_at_ms,
    revision = public.workplace_people.revision + 1
  returning revision into v_rev;
  return v_rev;
end $$;

create function sync_internal.upsert_person_account_row(p_workplace_id uuid, r jsonb)
returns integer language plpgsql set search_path = '' as $$
declare
  v_rev integer;
  v_conflict_id text;
begin
  perform sync_internal.validate_publish_chunk_records('personAccounts', jsonb_build_array(r), p_workplace_id);
  if (r ->> 'deletedAt') is null then
    select id into v_conflict_id
    from public.workplace_person_accounts
    where workplace_id = p_workplace_id
      and account_id = r ->> 'accountId'
      and deleted_at_ms is null
      and id <> r ->> 'id'
    limit 1;
    if v_conflict_id is not null then
      raise exception using errcode = '23505', message = 'SYNC_UNIQUE_CONFLICT:person_account:' || v_conflict_id;
    end if;
  end if;
  insert into public.workplace_person_accounts (
    workplace_id, id, person_id, account_id, created_at_ms, updated_at_ms, deleted_at_ms, revision
  ) values (
    p_workplace_id, r ->> 'id', r ->> 'personId', r ->> 'accountId',
    (r ->> 'createdAt')::bigint, (r ->> 'updatedAt')::bigint, (r ->> 'deletedAt')::bigint, 1
  )
  on conflict (workplace_id, id) do update set
    person_id = excluded.person_id,
    account_id = excluded.account_id,
    updated_at_ms = excluded.updated_at_ms,
    deleted_at_ms = excluded.deleted_at_ms,
    revision = public.workplace_person_accounts.revision + 1
  returning revision into v_rev;
  return v_rev;
end $$;

create function sync_internal.upsert_open_item_row(p_workplace_id uuid, r jsonb)
returns void language plpgsql set search_path = '' as $$
begin
  perform sync_internal.validate_publish_chunk_records('openItems', jsonb_build_array(r), p_workplace_id);
  insert into public.workplace_open_items (
    workplace_id, id, person_id, originating_journal_id, account_id,
    direction, original_amount, currency_code, created_at_ms, updated_at_ms, deleted_at_ms
  ) values (
    p_workplace_id, r ->> 'id', r ->> 'personId', r ->> 'originatingJournalId', r ->> 'accountId',
    r ->> 'direction', (r ->> 'originalAmount')::double precision, r ->> 'currencyCode',
    (r ->> 'createdAt')::bigint, (r ->> 'updatedAt')::bigint, (r ->> 'deletedAt')::bigint
  )
  on conflict (workplace_id, id) do update set
    person_id = excluded.person_id,
    originating_journal_id = excluded.originating_journal_id,
    account_id = excluded.account_id,
    direction = excluded.direction,
    original_amount = excluded.original_amount,
    currency_code = excluded.currency_code,
    updated_at_ms = excluded.updated_at_ms,
    deleted_at_ms = excluded.deleted_at_ms;
end $$;

create function sync_internal.upsert_settlement_allocation_row(p_workplace_id uuid, r jsonb)
returns void language plpgsql set search_path = '' as $$
begin
  perform sync_internal.validate_publish_chunk_records('settlementAllocations', jsonb_build_array(r), p_workplace_id);
  insert into public.workplace_settlement_allocations (
    workplace_id, id, person_id, open_item_id, settlement_journal_id, account_id,
    allocation_kind, amount, is_active, created_at_ms, updated_at_ms, deleted_at_ms
  ) values (
    p_workplace_id, r ->> 'id', r ->> 'personId', r ->> 'openItemId', r ->> 'settlementJournalId',
    r ->> 'accountId', r ->> 'allocationKind', (r ->> 'amount')::double precision,
    (r ->> 'isActive')::boolean,
    (r ->> 'createdAt')::bigint, (r ->> 'updatedAt')::bigint, (r ->> 'deletedAt')::bigint
  )
  on conflict (workplace_id, id) do update set
    person_id = excluded.person_id,
    open_item_id = excluded.open_item_id,
    settlement_journal_id = excluded.settlement_journal_id,
    account_id = excluded.account_id,
    allocation_kind = excluded.allocation_kind,
    amount = excluded.amount,
    is_active = excluded.is_active,
    updated_at_ms = excluded.updated_at_ms,
    deleted_at_ms = excluded.deleted_at_ms;
end $$;

create function sync_internal.upsert_inbox_record_row(p_workplace_id uuid, r jsonb)
returns integer language plpgsql set search_path = '' as $$
declare v_rev integer;
begin
  perform sync_internal.validate_publish_chunk_records('transactionInboxRecords', jsonb_build_array(r), p_workplace_id);
  insert into public.workplace_transaction_inbox_records (
    workplace_id, id, channel, device_source_id, input_date_ms, input_fingerprint,
    parse_status, parsed_amount, parsed_currency_code, parsed_merchant, parsed_account_source,
    reference_number, direction, processing_status, linked_journal_id, duplicate_journal_id,
    duplicate_confidence, parse_confidence, parse_reason, metadata_json,
    first_seen_at_ms, last_scanned_at_ms, processed_at_ms, created_at_ms, updated_at_ms, revision
  ) values (
    p_workplace_id, r ->> 'id', r ->> 'channel', r ->> 'deviceSourceId', (r ->> 'inputDate')::bigint,
    r ->> 'inputFingerprint', r ->> 'parseStatus', (r ->> 'parsedAmount')::double precision,
    r ->> 'parsedCurrencyCode', r ->> 'parsedMerchant', r ->> 'parsedAccountSource',
    r ->> 'referenceNumber', r ->> 'direction', r ->> 'processingStatus',
    r ->> 'linkedJournalId', r ->> 'duplicateJournalId',
    (r ->> 'duplicateConfidence')::double precision, (r ->> 'parseConfidence')::double precision,
    r ->> 'parseReason', r ->> 'metadataJson',
    (r ->> 'firstSeenAt')::bigint, (r ->> 'lastScannedAt')::bigint, (r ->> 'processedAt')::bigint,
    (r ->> 'createdAt')::bigint, (r ->> 'updatedAt')::bigint, 1
  )
  on conflict (workplace_id, id) do update set
    parse_status = excluded.parse_status,
    parsed_amount = excluded.parsed_amount,
    parsed_currency_code = excluded.parsed_currency_code,
    parsed_merchant = excluded.parsed_merchant,
    parsed_account_source = excluded.parsed_account_source,
    reference_number = excluded.reference_number,
    direction = excluded.direction,
    processing_status = excluded.processing_status,
    linked_journal_id = excluded.linked_journal_id,
    duplicate_journal_id = excluded.duplicate_journal_id,
    duplicate_confidence = excluded.duplicate_confidence,
    parse_confidence = excluded.parse_confidence,
    parse_reason = excluded.parse_reason,
    metadata_json = excluded.metadata_json,
    last_scanned_at_ms = excluded.last_scanned_at_ms,
    processed_at_ms = excluded.processed_at_ms,
    updated_at_ms = excluded.updated_at_ms,
    revision = public.workplace_transaction_inbox_records.revision + 1
  returning revision into v_rev;
  return v_rev;
end $$;

create function sync_internal.assert_posted_journal_balanced(p_workplace_id uuid, p_journal_id text)
returns void language plpgsql set search_path = '' as $$
declare
  v_jrn public.workplace_journals%rowtype;
  v_tx_count integer;
  v_diff double precision;
begin
  select * into v_jrn from public.workplace_journals
  where workplace_id = p_workplace_id and id = p_journal_id;
  if not found or v_jrn.deleted_at_ms is not null or v_jrn.status <> 'POSTED' then
    return;
  end if;
  select count(*),
    abs(coalesce(sum(
      case when t.transaction_type = 'DEBIT'
        then t.amount * coalesce(t.exchange_rate, 1)
        else -t.amount * coalesce(t.exchange_rate, 1)
      end
    ), 0))
  into v_tx_count, v_diff
  from public.workplace_transactions t
  where t.workplace_id = p_workplace_id and t.journal_id = p_journal_id and t.deleted_at_ms is null;

  if v_tx_count < 2 or v_diff > 0.01 then
    raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: unbalanced POSTED journal ' || p_journal_id;
  end if;
end $$;

create function sync_internal.assert_planned_occurrence_safe(
  p_workplace_id uuid,
  p_journal jsonb,
  p_metadata jsonb default null,
  p_explicit_day_ms bigint default null
) returns void language plpgsql set search_path = '' as $$
declare
  v_plan_id text;
  v_jrn_id text;
  v_status text;
  v_deleted bigint;
  v_occ_day bigint;
  v_existing_id text;
begin
  if p_journal is null then return; end if;
  v_plan_id := p_journal ->> 'plannedPaymentId';
  if v_plan_id is null then return; end if;
  v_deleted := (p_journal ->> 'deletedAt')::bigint;
  if v_deleted is not null then return; end if;
  v_jrn_id := p_journal ->> 'id';
  v_status := p_journal ->> 'status';
  v_occ_day := sync_internal.extract_occurrence_day_ms(
    (p_journal ->> 'journalDate')::bigint,
    case when p_metadata is not null then p_metadata ->> 'metadataJson' else null end,
    p_explicit_day_ms
  );
  if v_occ_day is null then return; end if;

  if v_status = 'POSTED' then
    select id into v_existing_id
    from public.workplace_journals
    where workplace_id = p_workplace_id
      and planned_payment_id = v_plan_id
      and occurrence_day_ms = v_occ_day
      and deleted_at_ms is null
      and status = 'POSTED'
      and id <> v_jrn_id
    limit 1;
    if v_existing_id is not null then
      raise exception using errcode = '23505', message = 'PLANNED_OCCURRENCE_CONFLICT:' || v_existing_id;
    end if;
  elsif v_status = 'PLANNED' then
    -- Late PLANNED generation must not coexist with an already POSTED or SKIPPED occurrence.
    select id into v_existing_id
    from public.workplace_journals
    where workplace_id = p_workplace_id
      and planned_payment_id = v_plan_id
      and occurrence_day_ms = v_occ_day
      and deleted_at_ms is null
      and status in ('POSTED', 'SKIPPED')
      and id <> v_jrn_id
    limit 1;
    if v_existing_id is not null then
      raise exception using errcode = '23505', message = 'PLANNED_OCCURRENCE_CONFLICT:' || v_existing_id;
    end if;
  end if;
end $$;

-- 5. Atomic single-action processor called inside a subtransaction by push_workplace_actions.
create function sync_internal.process_single_workplace_action(
  p_workplace_id uuid,
  p_user_id uuid,
  p_origin_device_id uuid,
  p_action jsonb
) returns jsonb language plpgsql set search_path = '' as $$
declare
  v_action_id uuid;
  v_kind text;
  v_client_edited_at bigint;
  v_base_revisions jsonb;
  v_dependencies jsonb;
  v_payload jsonb;
  v_audit_events jsonb;
  v_receipt sync_internal.workplace_action_receipts%rowtype;
  v_dep text;
  v_agg_key text;
  v_expected_val jsonb;
  v_expected_rev integer;
  v_sep integer;
  v_ent_type text;
  v_ent_id text;
  v_agg_state jsonb;
  v_curr_rev integer;
  v_curr_deleted boolean;
  v_now_ms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  v_server_seq bigint;
  v_new_revisions jsonb := '{}'::jsonb;
  v_entities jsonb := '{}'::jsonb;
  v_tombstones jsonb := '[]'::jsonb;
  v_accepted_audits jsonb := '[]'::jsonb;
  v_audit_list jsonb := '[]'::jsonb;
  v_elem jsonb;
  v_rev integer;
  v_result jsonb;
  v_occ_day bigint;
  v_conflict_jrn_id text;
  v_conflict_agg jsonb;
  v_conflict_reason text;
  v_last_seq bigint;
  v_last_device uuid;
  v_wp_updated public.workplaces%rowtype;
  v_plan_row public.workplace_planned_payments%rowtype;
  v_tomb jsonb;
  v_journal_ids_to_check text[] := array[]::text[];
  v_jid text;
begin
  perform sync_internal.assert_allowed_keys(
    p_action,
    array['actionId','kind','clientEditedAt','baseRevisions','dependencies','payload','auditEvents'],
    'action'
  );

  begin
    v_action_id := (p_action ->> 'actionId')::uuid;
  exception when invalid_text_representation then
    raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: actionId must be a UUID';
  end;
  v_kind := p_action ->> 'kind';
  if v_kind is null or v_kind = 'workplace.publish' or v_kind not in (
    'workplace.update','workplace_settings.update',
    'account.upsert','account.tree_update','account.delete','account.recover','account.merge',
    'account_matcher.upsert','account_matcher.delete',
    'budget.upsert','budget.delete',
    'planned_payment.upsert','planned_payment.delete','planned_payment.occurrence_settle',
    'journal.upsert','journal.reverse','journal.merge','journal.plan_attach','journal.undo_plan_attach',
    'journal.delete','journal.recover','journal.status_update',
    'person.upsert','person.create_linked','person_account.link','person_account.unlink',
    'inbox_record.upsert','audit.append'
  ) then
    raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: unsupported action kind "' || coalesce(v_kind, '') || '"';
  end if;

  v_client_edited_at := (p_action ->> 'clientEditedAt')::bigint;
  if v_client_edited_at is null or v_client_edited_at < 0 then
    raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: invalid clientEditedAt';
  end if;
  v_base_revisions := coalesce(p_action -> 'baseRevisions', '{}'::jsonb);
  v_dependencies := coalesce(p_action -> 'dependencies', '[]'::jsonb);
  v_payload := p_action -> 'payload';
  v_audit_events := coalesce(p_action -> 'auditEvents', '[]'::jsonb);

  if jsonb_typeof(v_base_revisions) <> 'object'
     or jsonb_typeof(v_dependencies) <> 'array'
     or jsonb_typeof(v_payload) <> 'object'
     or jsonb_typeof(v_audit_events) <> 'array' then
    raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: malformed action envelope';
  end if;

  -- 1. Idempotency check: return stored receipt verbatim without re-applying.
  select * into v_receipt
  from sync_internal.workplace_action_receipts
  where workplace_id = p_workplace_id and action_id = v_action_id;
  if found then
    if v_receipt.status = 'applied' then
      return v_receipt.result_json || jsonb_build_object('status', 'duplicate_idempotent');
    end if;
    return v_receipt.result_json;
  end if;

  -- 2. Validate audit events upfront (including allowlist & raw SMS/email scrubbing).
  if jsonb_array_length(v_audit_events) > 0 then
    perform sync_internal.validate_publish_chunk_records('auditLogs', v_audit_events, p_workplace_id);
  end if;

  -- 3. Validate dependencies exist in accepted cloud state.
  for v_dep in select jsonb_array_elements_text(v_dependencies) loop
    if not sync_internal.check_dependency_exists(p_workplace_id, v_dep) then
      return jsonb_build_object(
        'actionId', v_action_id,
        'status', 'rejected_dependency',
        'missingDependency', v_dep,
        'errorCode', 'MISSING_DEPENDENCY',
        'errorMessage', 'Missing dependency: ' || v_dep
      );
    end if;
  end loop;

  -- 4. Validate baseRevisions for optimistic concurrency control.
  select current_checkpoint into v_last_seq from public.workplaces where id = p_workplace_id;
  select origin_device_id into v_last_device
  from public.workplace_sync_events
  where workplace_id = p_workplace_id
  order by server_seq desc limit 1;

  for v_agg_key, v_expected_val in select key, value from jsonb_each(v_base_revisions) loop
    v_sep := position(':' in v_agg_key);
    if v_sep <= 1 or v_sep >= length(v_agg_key) then
      raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: invalid baseRevisions key ' || v_agg_key;
    end if;
    v_ent_type := substring(v_agg_key from 1 for v_sep - 1);
    v_ent_id := substring(v_agg_key from v_sep + 1);
    if v_expected_val is null or jsonb_typeof(v_expected_val) = 'null' then
      v_expected_rev := null;
    else
      v_expected_rev := (v_expected_val #>> '{}')::integer;
    end if;

    v_agg_state := sync_internal.get_aggregate_state(p_workplace_id, v_ent_type, v_ent_id);
    v_curr_rev := (v_agg_state ->> 'revision')::integer;
    v_curr_deleted := coalesce((v_agg_state ->> 'deleted')::boolean, false);

    if (v_agg_state ->> 'exists')::boolean then
      if v_expected_rev is distinct from v_curr_rev then
        v_conflict_reason := case when v_curr_deleted then 'accepted_deletion' else 'revision_mismatch' end;
        v_result := jsonb_build_object(
          'actionId', v_action_id,
          'status', 'conflict',
          'conflict', jsonb_build_object(
            'conflictId', gen_random_uuid()::text,
            'actionId', v_action_id,
            'workplaceId', p_workplace_id,
            'aggregateKey', v_agg_key,
            'entityType', v_ent_type,
            'entityId', v_ent_id,
            'conflictReason', v_conflict_reason,
            'acceptedRevision', v_curr_rev,
            'acceptedSeq', greatest(1, coalesce(v_last_seq, 1)),
            'acceptedAt', v_now_ms,
            'acceptedByDeviceId', v_last_device,
            'acceptedState', coalesce(v_agg_state -> 'state', '{}'::jsonb),
            'proposedBaseRevision', v_expected_rev,
            'proposedActionKind', v_kind
          )
        );
        insert into sync_internal.workplace_action_receipts (
          workplace_id, action_id, kind, acting_user_id, origin_device_id, status, server_seq, result_json
        ) values (
          p_workplace_id, v_action_id, v_kind, p_user_id, p_origin_device_id, 'conflict', null, v_result
        );
        return v_result;
      end if;
    elsif v_expected_rev is not null then
      v_result := jsonb_build_object(
        'actionId', v_action_id,
        'status', 'conflict',
        'conflict', jsonb_build_object(
          'conflictId', gen_random_uuid()::text,
          'actionId', v_action_id,
          'workplaceId', p_workplace_id,
          'aggregateKey', v_agg_key,
          'entityType', v_ent_type,
          'entityId', v_ent_id,
          'conflictReason', 'accepted_deletion',
          'acceptedRevision', v_expected_rev + 1,
          'acceptedSeq', greatest(1, coalesce(v_last_seq, 1)),
          'acceptedAt', v_now_ms,
          'acceptedByDeviceId', v_last_device,
          'acceptedState', jsonb_build_object('deleted', true),
          'proposedBaseRevision', v_expected_rev,
          'proposedActionKind', v_kind
        )
      );
      insert into sync_internal.workplace_action_receipts (
        workplace_id, action_id, kind, acting_user_id, origin_device_id, status, server_seq, result_json
      ) values (
        p_workplace_id, v_action_id, v_kind, p_user_id, p_origin_device_id, 'conflict', null, v_result
      );
      return v_result;
    end if;
  end loop;

  -- Reserve next server_seq for this Workplace (rolled back automatically if subtransaction aborts).
  update public.workplaces
  set current_checkpoint = current_checkpoint + 1,
      server_updated_at = now()
  where id = p_workplace_id
  returning current_checkpoint into v_server_seq;

  -- 5. Apply kind-specific mutations.
  case v_kind
    when 'workplace.update' then
      perform sync_internal.assert_allowed_keys(v_payload, array['workplace'], 'workplace.update');
      perform sync_internal.assert_allowed_keys(
        v_payload -> 'workplace',
        array['id','name','icon','defaultCurrencyCode','createdAt','updatedAt'],
        'workplace'
      );
      if (v_payload -> 'workplace' ->> 'id') <> p_workplace_id::text then
        raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: workplaceId mismatch';
      end if;
      update public.workplaces
      set name = v_payload -> 'workplace' ->> 'name',
          icon = coalesce(nullif(v_payload -> 'workplace' ->> 'icon', ''), 'briefcase'),
          default_currency_code = v_payload -> 'workplace' ->> 'defaultCurrencyCode',
          updated_at_ms = (v_payload -> 'workplace' ->> 'updatedAt')::bigint,
          revision = revision + 1
      where id = p_workplace_id
      returning * into v_wp_updated;
      v_new_revisions := v_new_revisions || jsonb_build_object('workplace:' || p_workplace_id::text, v_wp_updated.revision);
      v_entities := jsonb_build_object('workplace', v_payload -> 'workplace');

    when 'workplace_settings.update' then
      perform sync_internal.assert_allowed_keys(v_payload, array['workplaceSettings'], 'workplace_settings.update');
      perform sync_internal.assert_allowed_keys(
        v_payload -> 'workplaceSettings',
        array['workplaceId','autoSettlePeopleBalances','automaticTransactionCapture','openCaptureMerchants','captureDescriptionDefaults','captureCategoryDefaults','dismissedPatternIds','accountMatcherSuppressions','safeToSpendDays'],
        'workplaceSettings'
      );
      if (v_payload -> 'workplaceSettings' ->> 'workplaceId') <> p_workplace_id::text then
        raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: workplaceSettings.workplaceId mismatch';
      end if;
      insert into public.workplace_settings (workplace_id, settings_json, revision, updated_at_ms)
      values (p_workplace_id, v_payload -> 'workplaceSettings', 1, v_now_ms)
      on conflict (workplace_id) do update set
        settings_json = excluded.settings_json,
        updated_at_ms = excluded.updated_at_ms,
        server_updated_at = now(),
        revision = public.workplace_settings.revision + 1
      returning revision into v_rev;
      v_new_revisions := v_new_revisions || jsonb_build_object('workplace_settings:' || p_workplace_id::text, v_rev);
      v_entities := jsonb_build_object('workplaceSettings', v_payload -> 'workplaceSettings');

    when 'account.upsert' then
      perform sync_internal.assert_allowed_keys(
        v_payload,
        array['account','metadata','openingBalancesAccount','openingJournal','openingTransactions'],
        'account.upsert'
      );
      v_rev := sync_internal.upsert_account_row(p_workplace_id, v_payload -> 'account');
      v_new_revisions := v_new_revisions || jsonb_build_object('account:' || (v_payload -> 'account' ->> 'id'), v_rev);
      v_entities := jsonb_build_object('accounts', jsonb_build_array(v_payload -> 'account'));

      if v_payload -> 'metadata' is not null and jsonb_typeof(v_payload -> 'metadata') = 'object' then
        perform sync_internal.upsert_account_metadata_row(p_workplace_id, v_payload -> 'metadata');
        v_entities := v_entities || jsonb_build_object('accountMetadata', jsonb_build_array(v_payload -> 'metadata'));
      else
        delete from public.workplace_account_metadata
        where workplace_id = p_workplace_id and account_id = v_payload -> 'account' ->> 'id';
        v_entities := v_entities || jsonb_build_object('clearedAccountMetadataAccountIds', jsonb_build_array(v_payload -> 'account' ->> 'id'));
      end if;

      if v_payload -> 'openingBalancesAccount' is not null and jsonb_typeof(v_payload -> 'openingBalancesAccount') = 'object' then
        v_rev := sync_internal.upsert_account_row(p_workplace_id, v_payload -> 'openingBalancesAccount');
        v_new_revisions := v_new_revisions || jsonb_build_object('account:' || (v_payload -> 'openingBalancesAccount' ->> 'id'), v_rev);
        v_entities := v_entities || jsonb_build_object('accounts', (v_entities -> 'accounts') || jsonb_build_array(v_payload -> 'openingBalancesAccount'));
      end if;

      if v_payload -> 'openingJournal' is not null and jsonb_typeof(v_payload -> 'openingJournal') = 'object' then
        v_rev := sync_internal.upsert_journal_row(p_workplace_id, v_payload -> 'openingJournal', null);
        v_new_revisions := v_new_revisions || jsonb_build_object('journal:' || (v_payload -> 'openingJournal' ->> 'id'), v_rev);
        v_entities := v_entities || jsonb_build_object('journals', jsonb_build_array(v_payload -> 'openingJournal'));
        v_journal_ids_to_check := array_append(v_journal_ids_to_check, v_payload -> 'openingJournal' ->> 'id');
      end if;

      if v_payload -> 'openingTransactions' is not null and jsonb_typeof(v_payload -> 'openingTransactions') = 'array' then
        for v_elem in select * from jsonb_array_elements(v_payload -> 'openingTransactions') loop
          perform sync_internal.upsert_transaction_row(p_workplace_id, v_elem);
        end loop;
        v_entities := v_entities || jsonb_build_object('transactions', v_payload -> 'openingTransactions');
      end if;

    when 'account.tree_update' then
      perform sync_internal.assert_allowed_keys(v_payload, array['accounts'], 'account.tree_update');
      if jsonb_typeof(v_payload -> 'accounts') <> 'array' or jsonb_array_length(v_payload -> 'accounts') = 0 then
        raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: account.tree_update requires non-empty accounts';
      end if;
      for v_elem in select * from jsonb_array_elements(v_payload -> 'accounts') loop
        v_rev := sync_internal.upsert_account_row(p_workplace_id, v_elem);
        v_new_revisions := v_new_revisions || jsonb_build_object('account:' || (v_elem ->> 'id'), v_rev);
      end loop;
      v_entities := jsonb_build_object('accounts', v_payload -> 'accounts');

    when 'account.delete', 'account.recover' then
      perform sync_internal.assert_allowed_keys(v_payload, array['account'], v_kind);
      v_rev := sync_internal.upsert_account_row(p_workplace_id, v_payload -> 'account');
      v_new_revisions := v_new_revisions || jsonb_build_object('account:' || (v_payload -> 'account' ->> 'id'), v_rev);
      v_entities := jsonb_build_object('accounts', jsonb_build_array(v_payload -> 'account'));

    when 'account.merge' then
      perform sync_internal.assert_allowed_keys(
        v_payload,
        array[
          'targetAccountId','sourceAccounts','movedChildren','retargetedAccountMetadata',
          'removedSourceMetadataIds','retargetedTransactions','retargetedJournalMetadata',
          'plannedPayments','budgets','budgetScopes','removedBudgetScopeIds',
          'accountMatchers','deletedAccountMatcherTombstones'
        ],
        'account.merge'
      );
      for v_elem in select * from jsonb_array_elements(coalesce(v_payload -> 'sourceAccounts', '[]'::jsonb)) loop
        v_rev := sync_internal.upsert_account_row(p_workplace_id, v_elem);
        v_new_revisions := v_new_revisions || jsonb_build_object('account:' || (v_elem ->> 'id'), v_rev);
      end loop;
      for v_elem in select * from jsonb_array_elements(coalesce(v_payload -> 'movedChildren', '[]'::jsonb)) loop
        v_rev := sync_internal.upsert_account_row(p_workplace_id, v_elem);
        v_new_revisions := v_new_revisions || jsonb_build_object('account:' || (v_elem ->> 'id'), v_rev);
      end loop;
      for v_elem in select * from jsonb_array_elements(coalesce(v_payload -> 'retargetedAccountMetadata', '[]'::jsonb)) loop
        perform sync_internal.upsert_account_metadata_row(p_workplace_id, v_elem);
      end loop;
      for v_dep in select jsonb_array_elements_text(coalesce(v_payload -> 'removedSourceMetadataIds', '[]'::jsonb)) loop
        delete from public.workplace_account_metadata where workplace_id = p_workplace_id and id = v_dep;
      end loop;
      for v_elem in select * from jsonb_array_elements(coalesce(v_payload -> 'retargetedTransactions', '[]'::jsonb)) loop
        perform sync_internal.upsert_transaction_row(p_workplace_id, v_elem);
      end loop;
      for v_elem in select * from jsonb_array_elements(coalesce(v_payload -> 'retargetedJournalMetadata', '[]'::jsonb)) loop
        perform sync_internal.upsert_journal_metadata_row(p_workplace_id, v_elem);
      end loop;
      for v_elem in select * from jsonb_array_elements(coalesce(v_payload -> 'plannedPayments', '[]'::jsonb)) loop
        v_rev := sync_internal.upsert_planned_payment_row(p_workplace_id, v_elem);
        v_new_revisions := v_new_revisions || jsonb_build_object('planned_payment:' || (v_elem ->> 'id'), v_rev);
      end loop;
      for v_elem in select * from jsonb_array_elements(coalesce(v_payload -> 'budgets', '[]'::jsonb)) loop
        v_rev := sync_internal.upsert_budget_row(p_workplace_id, v_elem);
        v_new_revisions := v_new_revisions || jsonb_build_object('budget:' || (v_elem ->> 'id'), v_rev);
      end loop;
      for v_dep in select jsonb_array_elements_text(coalesce(v_payload -> 'removedBudgetScopeIds', '[]'::jsonb)) loop
        delete from public.workplace_budget_scopes where workplace_id = p_workplace_id and id = v_dep;
      end loop;
      for v_elem in select * from jsonb_array_elements(coalesce(v_payload -> 'budgetScopes', '[]'::jsonb)) loop
        perform sync_internal.upsert_budget_scope_row(p_workplace_id, v_elem);
      end loop;
      for v_elem in select * from jsonb_array_elements(coalesce(v_payload -> 'accountMatchers', '[]'::jsonb)) loop
        v_rev := sync_internal.upsert_account_matcher_row(p_workplace_id, v_elem);
        v_new_revisions := v_new_revisions || jsonb_build_object('account_matcher:' || (v_elem ->> 'id'), v_rev);
      end loop;
      for v_tomb in select * from jsonb_array_elements(coalesce(v_payload -> 'deletedAccountMatcherTombstones', '[]'::jsonb)) loop
        select revision into v_rev from public.workplace_account_matchers
        where workplace_id = p_workplace_id and id = v_tomb ->> 'entityId';
        v_rev := coalesce(v_rev, 0) + 1;
        delete from public.workplace_account_matchers where workplace_id = p_workplace_id and id = v_tomb ->> 'entityId';
        insert into sync_internal.workplace_tombstones (
          workplace_id, entity_type, entity_id, revision, deleted_at_ms, deleted_at_seq, deleted_by_device_id, last_known_summary
        ) values (
          p_workplace_id, 'account_matcher', v_tomb ->> 'entityId', v_rev, (v_tomb ->> 'deletedAt')::bigint,
          v_server_seq, p_origin_device_id, v_tomb ->> 'lastKnownSummary'
        )
        on conflict (workplace_id, entity_type, entity_id) do update set
          revision = excluded.revision,
          deleted_at_ms = excluded.deleted_at_ms,
          deleted_at_seq = excluded.deleted_at_seq,
          deleted_by_device_id = excluded.deleted_by_device_id;
        v_new_revisions := v_new_revisions || jsonb_build_object('account_matcher:' || (v_tomb ->> 'entityId'), v_rev);
        v_tombstones := v_tombstones || jsonb_build_array(v_tomb);
      end loop;
      v_entities := jsonb_build_object(
        'accounts', coalesce(v_payload -> 'sourceAccounts', '[]'::jsonb) || coalesce(v_payload -> 'movedChildren', '[]'::jsonb),
        'accountMetadata', coalesce(v_payload -> 'retargetedAccountMetadata', '[]'::jsonb),
        'removedAccountMetadataIds', coalesce(v_payload -> 'removedSourceMetadataIds', '[]'::jsonb),
        'transactions', coalesce(v_payload -> 'retargetedTransactions', '[]'::jsonb),
        'journalMetadata', coalesce(v_payload -> 'retargetedJournalMetadata', '[]'::jsonb),
        'plannedPayments', coalesce(v_payload -> 'plannedPayments', '[]'::jsonb),
        'budgets', coalesce(v_payload -> 'budgets', '[]'::jsonb),
        'budgetScopes', coalesce(v_payload -> 'budgetScopes', '[]'::jsonb),
        'removedBudgetScopeIds', coalesce(v_payload -> 'removedBudgetScopeIds', '[]'::jsonb),
        'accountMatchers', coalesce(v_payload -> 'accountMatchers', '[]'::jsonb)
      );

    when 'account_matcher.upsert' then
      perform sync_internal.assert_allowed_keys(v_payload, array['accountMatcher'], 'account_matcher.upsert');
      v_rev := sync_internal.upsert_account_matcher_row(p_workplace_id, v_payload -> 'accountMatcher');
      v_new_revisions := v_new_revisions || jsonb_build_object('account_matcher:' || (v_payload -> 'accountMatcher' ->> 'id'), v_rev);
      v_entities := jsonb_build_object('accountMatchers', jsonb_build_array(v_payload -> 'accountMatcher'));

    when 'account_matcher.delete' then
      perform sync_internal.assert_allowed_keys(v_payload, array['tombstone'], 'account_matcher.delete');
      v_tomb := v_payload -> 'tombstone';
      if (v_tomb ->> 'entityType') <> 'account_matcher' or (v_tomb ->> 'workplaceId') <> p_workplace_id::text then
        raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: invalid account_matcher tombstone';
      end if;
      select revision into v_rev from public.workplace_account_matchers
      where workplace_id = p_workplace_id and id = v_tomb ->> 'entityId';
      v_rev := coalesce(v_rev, 0) + 1;
      delete from public.workplace_account_matchers where workplace_id = p_workplace_id and id = v_tomb ->> 'entityId';
      insert into sync_internal.workplace_tombstones (
        workplace_id, entity_type, entity_id, revision, deleted_at_ms, deleted_at_seq, deleted_by_device_id, last_known_summary
      ) values (
        p_workplace_id, 'account_matcher', v_tomb ->> 'entityId', v_rev, (v_tomb ->> 'deletedAt')::bigint,
        v_server_seq, p_origin_device_id, v_tomb ->> 'lastKnownSummary'
      )
      on conflict (workplace_id, entity_type, entity_id) do update set
        revision = excluded.revision,
        deleted_at_ms = excluded.deleted_at_ms,
        deleted_at_seq = excluded.deleted_at_seq,
        deleted_by_device_id = excluded.deleted_by_device_id;
      v_new_revisions := v_new_revisions || jsonb_build_object('account_matcher:' || (v_tomb ->> 'entityId'), v_rev);
      v_tombstones := jsonb_build_array(v_tomb);

    when 'budget.upsert' then
      perform sync_internal.assert_allowed_keys(v_payload, array['budget','budgetScopes'], 'budget.upsert');
      v_rev := sync_internal.upsert_budget_row(p_workplace_id, v_payload -> 'budget');
      delete from public.workplace_budget_scopes
      where workplace_id = p_workplace_id and budget_id = v_payload -> 'budget' ->> 'id';
      for v_elem in select * from jsonb_array_elements(coalesce(v_payload -> 'budgetScopes', '[]'::jsonb)) loop
        perform sync_internal.upsert_budget_scope_row(p_workplace_id, v_elem);
      end loop;
      v_new_revisions := v_new_revisions || jsonb_build_object('budget:' || (v_payload -> 'budget' ->> 'id'), v_rev);
      v_entities := jsonb_build_object(
        'budgets', jsonb_build_array(v_payload -> 'budget'),
        'budgetScopes', coalesce(v_payload -> 'budgetScopes', '[]'::jsonb),
        'replaceBudgetScopeBudgetIds', jsonb_build_array(v_payload -> 'budget' ->> 'id')
      );

    when 'budget.delete' then
      perform sync_internal.assert_allowed_keys(v_payload, array['tombstone','budget','budgetScopes'], 'budget.delete');
      v_tomb := v_payload -> 'tombstone';
      if (v_tomb ->> 'entityType') <> 'budget' or (v_tomb ->> 'workplaceId') <> p_workplace_id::text then
        raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: invalid budget tombstone';
      end if;
      select revision into v_rev from public.workplace_budgets
      where workplace_id = p_workplace_id and id = v_tomb ->> 'entityId';
      v_rev := coalesce(v_rev, 0) + 1;
      delete from public.workplace_budget_scopes where workplace_id = p_workplace_id and budget_id = v_tomb ->> 'entityId';
      delete from public.workplace_budgets where workplace_id = p_workplace_id and id = v_tomb ->> 'entityId';
      insert into sync_internal.workplace_tombstones (
        workplace_id, entity_type, entity_id, revision, deleted_at_ms, deleted_at_seq, deleted_by_device_id, last_known_summary
      ) values (
        p_workplace_id, 'budget', v_tomb ->> 'entityId', v_rev, (v_tomb ->> 'deletedAt')::bigint,
        v_server_seq, p_origin_device_id, v_tomb ->> 'lastKnownSummary'
      )
      on conflict (workplace_id, entity_type, entity_id) do update set
        revision = excluded.revision,
        deleted_at_ms = excluded.deleted_at_ms,
        deleted_at_seq = excluded.deleted_at_seq,
        deleted_by_device_id = excluded.deleted_by_device_id;
      v_new_revisions := v_new_revisions || jsonb_build_object('budget:' || (v_tomb ->> 'entityId'), v_rev);
      v_tombstones := jsonb_build_array(v_tomb);

    when 'planned_payment.upsert', 'planned_payment.delete' then
      perform sync_internal.assert_allowed_keys(
        v_payload,
        array['plannedPayment','deletedJournals','deletedTransactions'],
        v_kind
      );
      v_rev := sync_internal.upsert_planned_payment_row(p_workplace_id, v_payload -> 'plannedPayment');
      v_new_revisions := v_new_revisions || jsonb_build_object('planned_payment:' || (v_payload -> 'plannedPayment' ->> 'id'), v_rev);
      for v_elem in select * from jsonb_array_elements(coalesce(v_payload -> 'deletedJournals', '[]'::jsonb)) loop
        v_rev := sync_internal.upsert_journal_row(p_workplace_id, v_elem, null);
        v_new_revisions := v_new_revisions || jsonb_build_object('journal:' || (v_elem ->> 'id'), v_rev);
      end loop;
      for v_elem in select * from jsonb_array_elements(coalesce(v_payload -> 'deletedTransactions', '[]'::jsonb)) loop
        perform sync_internal.upsert_transaction_row(p_workplace_id, v_elem);
      end loop;
      v_entities := jsonb_build_object(
        'plannedPayments', jsonb_build_array(v_payload -> 'plannedPayment'),
        'journals', coalesce(v_payload -> 'deletedJournals', '[]'::jsonb),
        'transactions', coalesce(v_payload -> 'deletedTransactions', '[]'::jsonb)
      );

    when 'planned_payment.occurrence_settle' then
      perform sync_internal.assert_allowed_keys(
        v_payload,
        array[
          'plannedPaymentId','occurrenceDay','journal','retiredPlannedJournal',
          'additionalSkippedJournals','transactions','journalMetadata',
          'openItems','settlementAllocations','inboxRecords','plannedPayment'
        ],
        'planned_payment.occurrence_settle'
      );
      v_occ_day := (v_payload ->> 'occurrenceDay')::bigint;
      if v_occ_day is null or v_occ_day < 0 then
        raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: occurrenceDay required';
      end if;
      -- Enforce contract §5: never allow two active POSTED journals for one occurrence.
      if v_payload -> 'journal' is not null and jsonb_typeof(v_payload -> 'journal') = 'object' then
        perform sync_internal.assert_planned_occurrence_safe(
          p_workplace_id, v_payload -> 'journal', v_payload -> 'journalMetadata', v_occ_day
        );
      end if;

      v_entities := jsonb_build_object('journals', '[]'::jsonb);
      if v_payload -> 'retiredPlannedJournal' is not null and jsonb_typeof(v_payload -> 'retiredPlannedJournal') = 'object' then
        v_rev := sync_internal.upsert_journal_row(p_workplace_id, v_payload -> 'retiredPlannedJournal', v_occ_day);
        v_new_revisions := v_new_revisions || jsonb_build_object('journal:' || (v_payload -> 'retiredPlannedJournal' ->> 'id'), v_rev);
        v_entities := v_entities || jsonb_build_object('journals', (v_entities -> 'journals') || jsonb_build_array(v_payload -> 'retiredPlannedJournal'));
      end if;
      for v_elem in select * from jsonb_array_elements(coalesce(v_payload -> 'additionalSkippedJournals', '[]'::jsonb)) loop
        v_rev := sync_internal.upsert_journal_row(p_workplace_id, v_elem, null);
        v_new_revisions := v_new_revisions || jsonb_build_object('journal:' || (v_elem ->> 'id'), v_rev);
        v_entities := v_entities || jsonb_build_object('journals', (v_entities -> 'journals') || jsonb_build_array(v_elem));
      end loop;
      if v_payload -> 'journal' is not null and jsonb_typeof(v_payload -> 'journal') = 'object' then
        v_rev := sync_internal.upsert_journal_row(p_workplace_id, v_payload -> 'journal', v_occ_day);
        v_new_revisions := v_new_revisions || jsonb_build_object('journal:' || (v_payload -> 'journal' ->> 'id'), v_rev);
        v_entities := v_entities || jsonb_build_object('journals', (v_entities -> 'journals') || jsonb_build_array(v_payload -> 'journal'));
        v_journal_ids_to_check := array_append(v_journal_ids_to_check, v_payload -> 'journal' ->> 'id');
      end if;
      for v_elem in select * from jsonb_array_elements(coalesce(v_payload -> 'transactions', '[]'::jsonb)) loop
        perform sync_internal.upsert_transaction_row(p_workplace_id, v_elem);
      end loop;
      if v_payload -> 'journalMetadata' is not null and jsonb_typeof(v_payload -> 'journalMetadata') = 'object' then
        perform sync_internal.upsert_journal_metadata_row(p_workplace_id, v_payload -> 'journalMetadata');
        v_entities := v_entities || jsonb_build_object('journalMetadata', jsonb_build_array(v_payload -> 'journalMetadata'));
      end if;
      for v_elem in select * from jsonb_array_elements(coalesce(v_payload -> 'openItems', '[]'::jsonb)) loop
        perform sync_internal.upsert_open_item_row(p_workplace_id, v_elem);
      end loop;
      for v_elem in select * from jsonb_array_elements(coalesce(v_payload -> 'settlementAllocations', '[]'::jsonb)) loop
        perform sync_internal.upsert_settlement_allocation_row(p_workplace_id, v_elem);
      end loop;
      for v_elem in select * from jsonb_array_elements(coalesce(v_payload -> 'inboxRecords', '[]'::jsonb)) loop
        v_rev := sync_internal.upsert_inbox_record_row(p_workplace_id, v_elem);
        v_new_revisions := v_new_revisions || jsonb_build_object('inbox_record:' || (v_elem ->> 'id'), v_rev);
      end loop;
      if v_payload -> 'plannedPayment' is not null and jsonb_typeof(v_payload -> 'plannedPayment') = 'object' then
        perform sync_internal.assert_allowed_keys(
          v_payload -> 'plannedPayment',
          array['id','workplaceId','nextOccurrence','status','updatedAt'],
          'plannedPaymentCursor'
        );
        update public.workplace_planned_payments
        set next_occurrence_ms = greatest(next_occurrence_ms, (v_payload -> 'plannedPayment' ->> 'nextOccurrence')::bigint),
            status = case
              when (v_payload -> 'plannedPayment' ->> 'status') = 'COMPLETED' then 'COMPLETED'
              else status
            end,
            updated_at_ms = greatest(updated_at_ms, (v_payload -> 'plannedPayment' ->> 'updatedAt')::bigint),
            revision = revision + 1
        where workplace_id = p_workplace_id and id = v_payload -> 'plannedPayment' ->> 'id'
        returning * into v_plan_row;
        if found then
          v_new_revisions := v_new_revisions || jsonb_build_object('planned_payment:' || v_plan_row.id, v_plan_row.revision);
          v_entities := v_entities || jsonb_build_object(
            'plannedPayments', jsonb_build_array(jsonb_build_object(
              'id', v_plan_row.id, 'workplaceId', v_plan_row.workplace_id, 'name', v_plan_row.name,
              'description', v_plan_row.description, 'amount', v_plan_row.amount,
              'currencyCode', v_plan_row.currency_code, 'fxMode', v_plan_row.fx_mode,
              'destinationAmount', v_plan_row.destination_amount, 'fromAccountId', v_plan_row.from_account_id,
              'toAccountId', v_plan_row.to_account_id, 'intervalN', v_plan_row.interval_n,
              'intervalType', v_plan_row.interval_type, 'startDate', v_plan_row.start_date_ms,
              'endDate', v_plan_row.end_date_ms, 'nextOccurrence', v_plan_row.next_occurrence_ms,
              'status', v_plan_row.status, 'isAutoPost', v_plan_row.is_auto_post,
              'recurrenceDay', v_plan_row.recurrence_day, 'recurrenceMonth', v_plan_row.recurrence_month,
              'createdAt', v_plan_row.created_at_ms, 'updatedAt', v_plan_row.updated_at_ms,
              'deletedAt', v_plan_row.deleted_at_ms
            ))
          );
        end if;
      end if;
      v_entities := v_entities || jsonb_build_object(
        'transactions', coalesce(v_payload -> 'transactions', '[]'::jsonb),
        'openItems', coalesce(v_payload -> 'openItems', '[]'::jsonb),
        'settlementAllocations', coalesce(v_payload -> 'settlementAllocations', '[]'::jsonb),
        'inboxRecords', coalesce(v_payload -> 'inboxRecords', '[]'::jsonb)
      );

    when 'journal.upsert' then
      perform sync_internal.assert_allowed_keys(
        v_payload,
        array['journal','transactions','journalMetadata','openItems','settlementAllocations','inboxRecords'],
        'journal.upsert'
      );
      perform sync_internal.assert_planned_occurrence_safe(
        p_workplace_id, v_payload -> 'journal', v_payload -> 'journalMetadata', null
      );
      v_occ_day := sync_internal.extract_occurrence_day_ms(
        (v_payload -> 'journal' ->> 'journalDate')::bigint,
        case when v_payload -> 'journalMetadata' is not null then v_payload -> 'journalMetadata' ->> 'metadataJson' else null end,
        null
      );
      v_rev := sync_internal.upsert_journal_row(p_workplace_id, v_payload -> 'journal', v_occ_day);
      v_new_revisions := v_new_revisions || jsonb_build_object('journal:' || (v_payload -> 'journal' ->> 'id'), v_rev);
      v_journal_ids_to_check := array_append(v_journal_ids_to_check, v_payload -> 'journal' ->> 'id');
      for v_elem in select * from jsonb_array_elements(coalesce(v_payload -> 'transactions', '[]'::jsonb)) loop
        perform sync_internal.upsert_transaction_row(p_workplace_id, v_elem);
      end loop;
      if v_payload -> 'journalMetadata' is not null and jsonb_typeof(v_payload -> 'journalMetadata') = 'object' then
        perform sync_internal.upsert_journal_metadata_row(p_workplace_id, v_payload -> 'journalMetadata');
      end if;
      for v_elem in select * from jsonb_array_elements(coalesce(v_payload -> 'openItems', '[]'::jsonb)) loop
        perform sync_internal.upsert_open_item_row(p_workplace_id, v_elem);
      end loop;
      for v_elem in select * from jsonb_array_elements(coalesce(v_payload -> 'settlementAllocations', '[]'::jsonb)) loop
        perform sync_internal.upsert_settlement_allocation_row(p_workplace_id, v_elem);
      end loop;
      for v_elem in select * from jsonb_array_elements(coalesce(v_payload -> 'inboxRecords', '[]'::jsonb)) loop
        v_rev := sync_internal.upsert_inbox_record_row(p_workplace_id, v_elem);
        v_new_revisions := v_new_revisions || jsonb_build_object('inbox_record:' || (v_elem ->> 'id'), v_rev);
      end loop;
      v_entities := jsonb_build_object(
        'journals', jsonb_build_array(v_payload -> 'journal'),
        'transactions', coalesce(v_payload -> 'transactions', '[]'::jsonb),
        'journalMetadata', case when v_payload -> 'journalMetadata' is not null and jsonb_typeof(v_payload -> 'journalMetadata') = 'object' then jsonb_build_array(v_payload -> 'journalMetadata') else '[]'::jsonb end,
        'openItems', coalesce(v_payload -> 'openItems', '[]'::jsonb),
        'settlementAllocations', coalesce(v_payload -> 'settlementAllocations', '[]'::jsonb),
        'inboxRecords', coalesce(v_payload -> 'inboxRecords', '[]'::jsonb)
      );

    when 'journal.reverse' then
      perform sync_internal.assert_allowed_keys(
        v_payload,
        array['originalJournal','reversingJournal','transactions','journalMetadata','openItems','settlementAllocations'],
        'journal.reverse'
      );
      v_rev := sync_internal.upsert_journal_row(p_workplace_id, v_payload -> 'originalJournal', null);
      v_new_revisions := v_new_revisions || jsonb_build_object('journal:' || (v_payload -> 'originalJournal' ->> 'id'), v_rev);
      v_rev := sync_internal.upsert_journal_row(p_workplace_id, v_payload -> 'reversingJournal', null);
      v_new_revisions := v_new_revisions || jsonb_build_object('journal:' || (v_payload -> 'reversingJournal' ->> 'id'), v_rev);
      v_journal_ids_to_check := array_append(v_journal_ids_to_check, v_payload -> 'reversingJournal' ->> 'id');
      for v_elem in select * from jsonb_array_elements(coalesce(v_payload -> 'transactions', '[]'::jsonb)) loop
        perform sync_internal.upsert_transaction_row(p_workplace_id, v_elem);
      end loop;
      if v_payload -> 'journalMetadata' is not null and jsonb_typeof(v_payload -> 'journalMetadata') = 'object' then
        perform sync_internal.upsert_journal_metadata_row(p_workplace_id, v_payload -> 'journalMetadata');
      end if;
      for v_elem in select * from jsonb_array_elements(coalesce(v_payload -> 'openItems', '[]'::jsonb)) loop
        perform sync_internal.upsert_open_item_row(p_workplace_id, v_elem);
      end loop;
      for v_elem in select * from jsonb_array_elements(coalesce(v_payload -> 'settlementAllocations', '[]'::jsonb)) loop
        perform sync_internal.upsert_settlement_allocation_row(p_workplace_id, v_elem);
      end loop;
      v_entities := jsonb_build_object(
        'journals', jsonb_build_array(v_payload -> 'originalJournal', v_payload -> 'reversingJournal'),
        'transactions', coalesce(v_payload -> 'transactions', '[]'::jsonb),
        'journalMetadata', case when v_payload -> 'journalMetadata' is not null and jsonb_typeof(v_payload -> 'journalMetadata') = 'object' then jsonb_build_array(v_payload -> 'journalMetadata') else '[]'::jsonb end,
        'openItems', coalesce(v_payload -> 'openItems', '[]'::jsonb),
        'settlementAllocations', coalesce(v_payload -> 'settlementAllocations', '[]'::jsonb)
      );

    when 'journal.merge' then
      perform sync_internal.assert_allowed_keys(
        v_payload,
        array['journal','transactions','journalMetadata','sourceJournals','retargetedMetadata','inboxRecords','openItems','settlementAllocations'],
        'journal.merge'
      );
      v_rev := sync_internal.upsert_journal_row(p_workplace_id, v_payload -> 'journal', null);
      v_new_revisions := v_new_revisions || jsonb_build_object('journal:' || (v_payload -> 'journal' ->> 'id'), v_rev);
      v_journal_ids_to_check := array_append(v_journal_ids_to_check, v_payload -> 'journal' ->> 'id');
      for v_elem in select * from jsonb_array_elements(coalesce(v_payload -> 'sourceJournals', '[]'::jsonb)) loop
        v_rev := sync_internal.upsert_journal_row(p_workplace_id, v_elem, null);
        v_new_revisions := v_new_revisions || jsonb_build_object('journal:' || (v_elem ->> 'id'), v_rev);
      end loop;
      for v_elem in select * from jsonb_array_elements(coalesce(v_payload -> 'transactions', '[]'::jsonb)) loop
        perform sync_internal.upsert_transaction_row(p_workplace_id, v_elem);
      end loop;
      if v_payload -> 'journalMetadata' is not null and jsonb_typeof(v_payload -> 'journalMetadata') = 'object' then
        perform sync_internal.upsert_journal_metadata_row(p_workplace_id, v_payload -> 'journalMetadata');
      end if;
      for v_elem in select * from jsonb_array_elements(coalesce(v_payload -> 'retargetedMetadata', '[]'::jsonb)) loop
        perform sync_internal.upsert_journal_metadata_row(p_workplace_id, v_elem);
      end loop;
      for v_elem in select * from jsonb_array_elements(coalesce(v_payload -> 'inboxRecords', '[]'::jsonb)) loop
        v_rev := sync_internal.upsert_inbox_record_row(p_workplace_id, v_elem);
        v_new_revisions := v_new_revisions || jsonb_build_object('inbox_record:' || (v_elem ->> 'id'), v_rev);
      end loop;
      for v_elem in select * from jsonb_array_elements(coalesce(v_payload -> 'openItems', '[]'::jsonb)) loop
        perform sync_internal.upsert_open_item_row(p_workplace_id, v_elem);
      end loop;
      for v_elem in select * from jsonb_array_elements(coalesce(v_payload -> 'settlementAllocations', '[]'::jsonb)) loop
        perform sync_internal.upsert_settlement_allocation_row(p_workplace_id, v_elem);
      end loop;
      v_entities := jsonb_build_object(
        'journals', jsonb_build_array(v_payload -> 'journal') || coalesce(v_payload -> 'sourceJournals', '[]'::jsonb),
        'transactions', coalesce(v_payload -> 'transactions', '[]'::jsonb),
        'journalMetadata',
          (case when v_payload -> 'journalMetadata' is not null and jsonb_typeof(v_payload -> 'journalMetadata') = 'object' then jsonb_build_array(v_payload -> 'journalMetadata') else '[]'::jsonb end)
          || coalesce(v_payload -> 'retargetedMetadata', '[]'::jsonb),
        'inboxRecords', coalesce(v_payload -> 'inboxRecords', '[]'::jsonb),
        'openItems', coalesce(v_payload -> 'openItems', '[]'::jsonb),
        'settlementAllocations', coalesce(v_payload -> 'settlementAllocations', '[]'::jsonb)
      );

    when 'journal.plan_attach', 'journal.undo_plan_attach' then
      perform sync_internal.assert_allowed_keys(
        v_payload,
        case when v_kind = 'journal.plan_attach'
          then array['captureJournal','transactions','journalMetadata','retiredPlannedJournal','openItems','settlementAllocations']
          else array['captureJournal','transactions','journalMetadata','restoredPlannedJournal','openItems','settlementAllocations']
        end,
        v_kind
      );
      if v_kind = 'journal.plan_attach' then
        perform sync_internal.assert_planned_occurrence_safe(
          p_workplace_id, v_payload -> 'captureJournal', v_payload -> 'journalMetadata', null
        );
      end if;
      v_occ_day := sync_internal.extract_occurrence_day_ms(
        (v_payload -> 'captureJournal' ->> 'journalDate')::bigint,
        case when v_payload -> 'journalMetadata' is not null then v_payload -> 'journalMetadata' ->> 'metadataJson' else null end,
        null
      );
      v_rev := sync_internal.upsert_journal_row(p_workplace_id, v_payload -> 'captureJournal', v_occ_day);
      v_new_revisions := v_new_revisions || jsonb_build_object('journal:' || (v_payload -> 'captureJournal' ->> 'id'), v_rev);
      v_journal_ids_to_check := array_append(v_journal_ids_to_check, v_payload -> 'captureJournal' ->> 'id');
      v_elem := case when v_kind = 'journal.plan_attach' then v_payload -> 'retiredPlannedJournal' else v_payload -> 'restoredPlannedJournal' end;
      v_rev := sync_internal.upsert_journal_row(p_workplace_id, v_elem, null);
      v_new_revisions := v_new_revisions || jsonb_build_object('journal:' || (v_elem ->> 'id'), v_rev);
      for v_elem in select * from jsonb_array_elements(coalesce(v_payload -> 'transactions', '[]'::jsonb)) loop
        perform sync_internal.upsert_transaction_row(p_workplace_id, v_elem);
      end loop;
      if v_payload -> 'journalMetadata' is not null and jsonb_typeof(v_payload -> 'journalMetadata') = 'object' then
        perform sync_internal.upsert_journal_metadata_row(p_workplace_id, v_payload -> 'journalMetadata');
      end if;
      for v_elem in select * from jsonb_array_elements(coalesce(v_payload -> 'openItems', '[]'::jsonb)) loop
        perform sync_internal.upsert_open_item_row(p_workplace_id, v_elem);
      end loop;
      for v_elem in select * from jsonb_array_elements(coalesce(v_payload -> 'settlementAllocations', '[]'::jsonb)) loop
        perform sync_internal.upsert_settlement_allocation_row(p_workplace_id, v_elem);
      end loop;
      v_entities := jsonb_build_object(
        'journals', jsonb_build_array(
          v_payload -> 'captureJournal',
          case when v_kind = 'journal.plan_attach' then v_payload -> 'retiredPlannedJournal' else v_payload -> 'restoredPlannedJournal' end
        ),
        'transactions', coalesce(v_payload -> 'transactions', '[]'::jsonb),
        'journalMetadata', case when v_payload -> 'journalMetadata' is not null and jsonb_typeof(v_payload -> 'journalMetadata') = 'object' then jsonb_build_array(v_payload -> 'journalMetadata') else '[]'::jsonb end,
        'openItems', coalesce(v_payload -> 'openItems', '[]'::jsonb),
        'settlementAllocations', coalesce(v_payload -> 'settlementAllocations', '[]'::jsonb)
      );

    when 'journal.delete', 'journal.recover' then
      perform sync_internal.assert_allowed_keys(
        v_payload,
        array['journals','transactions','openItems','settlementAllocations'],
        v_kind
      );
      if jsonb_typeof(v_payload -> 'journals') <> 'array' or jsonb_array_length(v_payload -> 'journals') = 0 then
        raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: journals must not be empty';
      end if;
      for v_elem in select * from jsonb_array_elements(v_payload -> 'journals') loop
        if v_kind = 'journal.recover' then
          perform sync_internal.assert_planned_occurrence_safe(p_workplace_id, v_elem, null, null);
        end if;
        v_rev := sync_internal.upsert_journal_row(p_workplace_id, v_elem, null);
        v_new_revisions := v_new_revisions || jsonb_build_object('journal:' || (v_elem ->> 'id'), v_rev);
        if v_kind = 'journal.recover' then
          v_journal_ids_to_check := array_append(v_journal_ids_to_check, v_elem ->> 'id');
        end if;
      end loop;
      for v_elem in select * from jsonb_array_elements(coalesce(v_payload -> 'transactions', '[]'::jsonb)) loop
        perform sync_internal.upsert_transaction_row(p_workplace_id, v_elem);
      end loop;
      for v_elem in select * from jsonb_array_elements(coalesce(v_payload -> 'openItems', '[]'::jsonb)) loop
        perform sync_internal.upsert_open_item_row(p_workplace_id, v_elem);
      end loop;
      for v_elem in select * from jsonb_array_elements(coalesce(v_payload -> 'settlementAllocations', '[]'::jsonb)) loop
        perform sync_internal.upsert_settlement_allocation_row(p_workplace_id, v_elem);
      end loop;
      v_entities := jsonb_build_object(
        'journals', v_payload -> 'journals',
        'transactions', coalesce(v_payload -> 'transactions', '[]'::jsonb),
        'openItems', coalesce(v_payload -> 'openItems', '[]'::jsonb),
        'settlementAllocations', coalesce(v_payload -> 'settlementAllocations', '[]'::jsonb)
      );

    when 'journal.status_update' then
      perform sync_internal.assert_allowed_keys(v_payload, array['journals'], 'journal.status_update');
      if jsonb_typeof(v_payload -> 'journals') <> 'array' or jsonb_array_length(v_payload -> 'journals') = 0 then
        raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: journals must not be empty';
      end if;
      for v_elem in select * from jsonb_array_elements(v_payload -> 'journals') loop
        v_rev := sync_internal.upsert_journal_row(p_workplace_id, v_elem, null);
        v_new_revisions := v_new_revisions || jsonb_build_object('journal:' || (v_elem ->> 'id'), v_rev);
      end loop;
      v_entities := jsonb_build_object('journals', v_payload -> 'journals');

    when 'person.upsert' then
      perform sync_internal.assert_allowed_keys(v_payload, array['person'], 'person.upsert');
      v_rev := sync_internal.upsert_person_row(p_workplace_id, v_payload -> 'person');
      v_new_revisions := v_new_revisions || jsonb_build_object('person:' || (v_payload -> 'person' ->> 'id'), v_rev);
      v_entities := jsonb_build_object('people', jsonb_build_array(v_payload -> 'person'));

    when 'person.create_linked' then
      perform sync_internal.assert_allowed_keys(v_payload, array['person','personAccount','account'], 'person.create_linked');
      v_entities := '{}'::jsonb;
      if v_payload -> 'account' is not null and jsonb_typeof(v_payload -> 'account') = 'object' then
        v_rev := sync_internal.upsert_account_row(p_workplace_id, v_payload -> 'account');
        v_new_revisions := v_new_revisions || jsonb_build_object('account:' || (v_payload -> 'account' ->> 'id'), v_rev);
        v_entities := v_entities || jsonb_build_object('accounts', jsonb_build_array(v_payload -> 'account'));
      end if;
      v_rev := sync_internal.upsert_person_row(p_workplace_id, v_payload -> 'person');
      v_new_revisions := v_new_revisions || jsonb_build_object('person:' || (v_payload -> 'person' ->> 'id'), v_rev);
      v_rev := sync_internal.upsert_person_account_row(p_workplace_id, v_payload -> 'personAccount');
      v_new_revisions := v_new_revisions || jsonb_build_object('person_account:' || (v_payload -> 'personAccount' ->> 'id'), v_rev);
      v_entities := v_entities || jsonb_build_object(
        'people', jsonb_build_array(v_payload -> 'person'),
        'personAccounts', jsonb_build_array(v_payload -> 'personAccount')
      );

    when 'person_account.link', 'person_account.unlink' then
      perform sync_internal.assert_allowed_keys(v_payload, array['personAccount'], v_kind);
      v_rev := sync_internal.upsert_person_account_row(p_workplace_id, v_payload -> 'personAccount');
      v_new_revisions := v_new_revisions || jsonb_build_object('person_account:' || (v_payload -> 'personAccount' ->> 'id'), v_rev);
      v_entities := jsonb_build_object('personAccounts', jsonb_build_array(v_payload -> 'personAccount'));

    when 'inbox_record.upsert' then
      perform sync_internal.assert_allowed_keys(v_payload, array['inboxRecord','journalMetadata'], 'inbox_record.upsert');
      v_rev := sync_internal.upsert_inbox_record_row(p_workplace_id, v_payload -> 'inboxRecord');
      v_new_revisions := v_new_revisions || jsonb_build_object('inbox_record:' || (v_payload -> 'inboxRecord' ->> 'id'), v_rev);
      v_entities := jsonb_build_object('inboxRecords', jsonb_build_array(v_payload -> 'inboxRecord'));
      if v_payload -> 'journalMetadata' is not null and jsonb_typeof(v_payload -> 'journalMetadata') = 'object' then
        perform sync_internal.upsert_journal_metadata_row(p_workplace_id, v_payload -> 'journalMetadata');
        v_entities := v_entities || jsonb_build_object('journalMetadata', jsonb_build_array(v_payload -> 'journalMetadata'));
      end if;

    when 'audit.append' then
      perform sync_internal.assert_allowed_keys(v_payload, array['auditEvents'], 'audit.append');
      if v_payload -> 'auditEvents' is not null and jsonb_typeof(v_payload -> 'auditEvents') = 'array' then
        perform sync_internal.validate_publish_chunk_records('auditLogs', v_payload -> 'auditEvents', p_workplace_id);
        v_audit_events := v_audit_events || (v_payload -> 'auditEvents');
      end if;
  end case;

  -- 6. Validate active POSTED journals touched by this action are balanced.
  foreach v_jid in array v_journal_ids_to_check loop
    perform sync_internal.assert_posted_journal_balanced(p_workplace_id, v_jid);
  end loop;

  -- 7. Append audit events idempotently (never conflicts).
  for v_elem in select * from jsonb_array_elements(v_audit_events) loop
    insert into public.workplace_audit_logs (
      workplace_id, id, entity_type, entity_id, action, changes,
      timestamp_ms, created_at_ms, source, event_type, correlation_id,
      acting_user_id, origin_device_id, server_accepted_at_ms, sync_action_id
    ) values (
      p_workplace_id,
      v_elem ->> 'id', v_elem ->> 'entityType', v_elem ->> 'entityId',
      v_elem ->> 'action', v_elem ->> 'changes',
      (v_elem ->> 'timestamp')::bigint, (v_elem ->> 'createdAt')::bigint,
      v_elem ->> 'source', v_elem ->> 'eventType', v_elem ->> 'correlationId',
      p_user_id, p_origin_device_id, v_now_ms, v_action_id::text
    )
    on conflict (workplace_id, id) do nothing;
    v_accepted_audits := v_accepted_audits || jsonb_build_array(v_elem ->> 'id');
    v_audit_list := v_audit_list || jsonb_build_array(v_elem);
  end loop;

  -- 8. Record strictly ordered change-feed event (emits Realtime wake-up hint).
  insert into public.workplace_sync_events (
    workplace_id, server_seq, action_id, kind,
    acting_user_id, origin_device_id, client_edited_at_ms, server_accepted_at_ms,
    revisions_json, entities_json, tombstones_json, audit_logs_json
  ) values (
    p_workplace_id, v_server_seq, v_action_id, v_kind,
    p_user_id, p_origin_device_id, v_client_edited_at, v_now_ms,
    v_new_revisions, v_entities, v_tombstones, v_audit_list
  );

  v_result := jsonb_build_object(
    'actionId', v_action_id,
    'status', 'applied',
    'serverSeq', v_server_seq,
    'serverAcceptedAt', v_now_ms,
    'actingUserId', p_user_id,
    'newRevisions', v_new_revisions,
    'acceptedAuditIds', v_accepted_audits
  );

  insert into sync_internal.workplace_action_receipts (
    workplace_id, action_id, kind, acting_user_id, origin_device_id, status, server_seq, result_json
  ) values (
    p_workplace_id, v_action_id, v_kind, p_user_id, p_origin_device_id, 'applied', v_server_seq, v_result
  );

  return v_result;
end $$;

-- 6. Public RPC: push_workplace_actions
--    Processes each action in its own subtransaction so independent actions make progress
--    even when another action conflicts or is rejected.
create function public.push_workplace_actions(
  p_contract_version text,
  p_workplace_id uuid,
  p_origin_device_id uuid,
  p_client_schema_version integer,
  p_actions jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user_id uuid;
  v_action jsonb;
  v_res jsonb;
  v_results jsonb := '[]'::jsonb;
  v_err_msg text;
  v_conflict_id text;
  v_agg_state jsonb;
  v_last_seq bigint;
  v_now_ms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
begin
  if p_contract_version is distinct from 'workplace-sync.v1' then
    raise exception using errcode = '22023', message = 'CONTRACT_VERSION_UNSUPPORTED';
  end if;
  if p_client_schema_version is null or p_client_schema_version < 1 then
    raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: clientSchemaVersion invalid';
  end if;
  v_user_id := sync_internal.require_workplace_owner(p_workplace_id, p_origin_device_id);

  if p_actions is null or jsonb_typeof(p_actions) <> 'array' or jsonb_array_length(p_actions) = 0 then
    raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: actions must be a non-empty array';
  end if;

  -- Serialize incremental mutations per Workplace for strictly monotonic serverSeq.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('workplace_sync:' || p_workplace_id::text));

  for v_action in select * from jsonb_array_elements(p_actions) loop
    begin
      v_res := sync_internal.process_single_workplace_action(
        p_workplace_id, v_user_id, p_origin_device_id, v_action
      );
      v_results := v_results || jsonb_build_array(v_res);
    exception when others then
      v_err_msg := sqlerrm;
      select current_checkpoint into v_last_seq from public.workplaces where id = p_workplace_id;

      if v_err_msg like 'PLANNED_OCCURRENCE_CONFLICT:%' then
        v_conflict_id := substring(v_err_msg from length('PLANNED_OCCURRENCE_CONFLICT:') + 1);
        v_agg_state := sync_internal.get_aggregate_state(p_workplace_id, 'journal', v_conflict_id);
        v_res := jsonb_build_object(
          'actionId', v_action ->> 'actionId',
          'status', 'conflict',
          'conflict', jsonb_build_object(
            'conflictId', gen_random_uuid()::text,
            'actionId', v_action ->> 'actionId',
            'workplaceId', p_workplace_id,
            'aggregateKey', 'journal:' || v_conflict_id,
            'entityType', 'journal',
            'entityId', v_conflict_id,
            'conflictReason', 'planned_occurrence_diverged',
            'acceptedRevision', coalesce((v_agg_state ->> 'revision')::integer, 1),
            'acceptedSeq', greatest(1, coalesce(v_last_seq, 1)),
            'acceptedAt', v_now_ms,
            'acceptedByDeviceId', null,
            'acceptedState', coalesce(v_agg_state -> 'state', '{}'::jsonb),
            'proposedBaseRevision', null,
            'proposedActionKind', coalesce(v_action ->> 'kind', 'planned_payment.occurrence_settle')
          )
        );
        v_results := v_results || jsonb_build_array(v_res);
      elsif v_err_msg like 'SYNC_UNIQUE_CONFLICT:%' then
        v_conflict_id := substring(v_err_msg from length('SYNC_UNIQUE_CONFLICT:person_account:') + 1);
        v_agg_state := sync_internal.get_aggregate_state(p_workplace_id, 'person_account', v_conflict_id);
        v_res := jsonb_build_object(
          'actionId', v_action ->> 'actionId',
          'status', 'conflict',
          'conflict', jsonb_build_object(
            'conflictId', gen_random_uuid()::text,
            'actionId', v_action ->> 'actionId',
            'workplaceId', p_workplace_id,
            'aggregateKey', 'person_account:' || v_conflict_id,
            'entityType', 'person_account',
            'entityId', v_conflict_id,
            'conflictReason', 'unique_constraint',
            'acceptedRevision', coalesce((v_agg_state ->> 'revision')::integer, 1),
            'acceptedSeq', greatest(1, coalesce(v_last_seq, 1)),
            'acceptedAt', v_now_ms,
            'acceptedByDeviceId', null,
            'acceptedState', coalesce(v_agg_state -> 'state', '{}'::jsonb),
            'proposedBaseRevision', null,
            'proposedActionKind', coalesce(v_action ->> 'kind', 'person_account.link')
          )
        );
        v_results := v_results || jsonb_build_array(v_res);
      else
        v_res := jsonb_build_object(
          'actionId', v_action ->> 'actionId',
          'status', 'rejected_validation',
          'errorCode', 'INVALID_ACTION_PAYLOAD',
          'errorMessage', v_err_msg
        );
        v_results := v_results || jsonb_build_array(v_res);
      end if;
    end;
  end loop;

  return jsonb_build_object(
    'contractVersion', 'workplace-sync.v1',
    'workplaceId', p_workplace_id,
    'results', v_results
  );
end $$;

-- 7. Public RPC: pull_workplace_changes
--    Returns strictly ordered accepted events after p_after_seq for cursor-based catch-up.
create function public.pull_workplace_changes(
  p_contract_version text,
  p_workplace_id uuid,
  p_origin_device_id uuid,
  p_after_seq bigint default 0,
  p_limit integer default 100
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_user_id uuid;
  v_latest_seq bigint;
  v_after_seq bigint := greatest(0, coalesce(p_after_seq, 0));
  v_limit integer := greatest(1, least(coalesce(p_limit, 100), 500));
  v_entries jsonb;
  v_has_more boolean := false;
  v_next_seq bigint := v_after_seq;
begin
  if p_contract_version is distinct from 'workplace-sync.v1' then
    raise exception using errcode = '22023', message = 'CONTRACT_VERSION_UNSUPPORTED';
  end if;
  v_user_id := sync_internal.require_workplace_owner(p_workplace_id, p_origin_device_id);

  select current_checkpoint into v_latest_seq
  from public.workplaces
  where id = p_workplace_id;
  if not found then
    raise exception using errcode = '42501', message = 'WORKPLACE_ACCESS_DENIED';
  end if;

  with paged as (
    select
      server_seq, action_id, kind, acting_user_id, origin_device_id,
      client_edited_at_ms, server_accepted_at_ms,
      revisions_json, entities_json, tombstones_json, audit_logs_json
    from public.workplace_sync_events
    where workplace_id = p_workplace_id
      and server_seq > v_after_seq
    order by server_seq asc
    limit v_limit + 1
  ),
  trimmed as (
    select * from paged order by server_seq asc limit v_limit
  )
  select
    coalesce(jsonb_agg(jsonb_build_object(
      'serverSeq', server_seq,
      'actionId', action_id,
      'kind', kind,
      'actingUserId', acting_user_id,
      'originDeviceId', origin_device_id,
      'clientEditedAt', client_edited_at_ms,
      'serverAcceptedAt', server_accepted_at_ms,
      'revisions', revisions_json,
      'entities', entities_json,
      'tombstones', tombstones_json,
      'auditLogs', audit_logs_json
    ) order by server_seq asc), '[]'::jsonb),
    (select count(*) from paged) > v_limit,
    coalesce((select max(server_seq) from trimmed), v_after_seq)
  into v_entries, v_has_more, v_next_seq
  from trimmed;

  return jsonb_build_object(
    'contractVersion', 'workplace-sync.v1',
    'workplaceId', p_workplace_id,
    'fromSeq', v_after_seq,
    'nextSeq', v_next_seq,
    'hasMore', v_has_more,
    'latestServerSeq', v_latest_seq,
    'entries', v_entries
  );
end $$;

revoke all on all tables in schema sync_internal from public, anon, authenticated;
revoke all on all functions in schema sync_internal from public, anon, authenticated;

revoke all on function
  public.push_workplace_actions(text, uuid, uuid, integer, jsonb),
  public.pull_workplace_changes(text, uuid, uuid, bigint, integer)
from public, anon;

grant execute on function
  public.push_workplace_actions(text, uuid, uuid, integer, jsonb),
  public.pull_workplace_changes(text, uuid, uuid, bigint, integer)
to authenticated;
