-- Ordered change feed, action receipts, conflict resolution and Realtime wake-up hints.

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

-- Internal idempotency receipts and hard-delete tombstones.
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

-- Internal helpers for aggregate inspection, dependency checks, and upserts.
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

-- Keep revisions monotonic when a tombstoned matcher or budget is reinstated.

create function sync_internal.upsert_account_matcher_row(p_workplace_id uuid, r jsonb)
returns integer language plpgsql set search_path = '' as $$
declare
  v_rev integer;
  v_tomb_rev integer;
begin
  perform sync_internal.validate_publish_chunk_records('accountMatchers', jsonb_build_array(r), p_workplace_id);
  select revision into v_tomb_rev
  from sync_internal.workplace_tombstones
  where workplace_id = p_workplace_id
    and entity_type = 'account_matcher'
    and entity_id = r ->> 'id';
  delete from sync_internal.workplace_tombstones
  where workplace_id = p_workplace_id
    and entity_type = 'account_matcher'
    and entity_id = r ->> 'id';
  insert into public.workplace_account_matchers (
    workplace_id, id, account_id, definition_json, conditions_key,
    is_enabled, provenance, created_at_ms, updated_at_ms, revision
  ) values (
    p_workplace_id, r ->> 'id', r ->> 'accountId', r ->> 'definitionJson', r ->> 'conditionsKey',
    (r ->> 'isEnabled')::boolean, r ->> 'provenance',
    (r ->> 'createdAt')::bigint, (r ->> 'updatedAt')::bigint,
    greatest(1, coalesce(v_tomb_rev, 0) + 1)
  )
  on conflict (workplace_id, id) do update set
    account_id = excluded.account_id,
    definition_json = excluded.definition_json,
    conditions_key = excluded.conditions_key,
    is_enabled = excluded.is_enabled,
    provenance = excluded.provenance,
    updated_at_ms = excluded.updated_at_ms,
    revision = greatest(public.workplace_account_matchers.revision, coalesce(v_tomb_rev, 0)) + 1
  returning revision into v_rev;
  return v_rev;
end $$;

create function sync_internal.upsert_budget_row(p_workplace_id uuid, r jsonb)
returns integer language plpgsql set search_path = '' as $$
declare
  v_rev integer;
  v_tomb_rev integer;
begin
  perform sync_internal.validate_publish_chunk_records('budgets', jsonb_build_array(r), p_workplace_id);
  select revision into v_tomb_rev
  from sync_internal.workplace_tombstones
  where workplace_id = p_workplace_id
    and entity_type = 'budget'
    and entity_id = r ->> 'id';
  delete from sync_internal.workplace_tombstones
  where workplace_id = p_workplace_id
    and entity_type = 'budget'
    and entity_id = r ->> 'id';
  insert into public.workplace_budgets (
    workplace_id, id, name, amount, currency_code, start_month,
    interval_type, interval_n, start_date_ms, recurrence_day, recurrence_month,
    active, asset_account_ids, created_at_ms, updated_at_ms, revision
  ) values (
    p_workplace_id, r ->> 'id', r ->> 'name', (r ->> 'amount')::double precision, r ->> 'currencyCode',
    r ->> 'startMonth', r ->> 'intervalType', (r ->> 'intervalN')::integer,
    (r ->> 'startDate')::bigint, (r ->> 'recurrenceDay')::integer, (r ->> 'recurrenceMonth')::integer,
    (r ->> 'active')::boolean, coalesce(r -> 'assetAccountIds', '[]'::jsonb),
    (r ->> 'createdAt')::bigint, (r ->> 'updatedAt')::bigint,
    greatest(1, coalesce(v_tomb_rev, 0) + 1)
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
    revision = greatest(public.workplace_budgets.revision, coalesce(v_tomb_rev, 0)) + 1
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

-- Return the canonical active journal claiming (workplace_id, planned_payment_id, occurrence_day_ms).
-- Priority: POSTED > SKIPPED > PLANNED (tie-break: created_at_ms asc, id asc).
create function sync_internal.get_planned_occurrence_canonical(
  p_workplace_id uuid,
  p_planned_payment_id text,
  p_occurrence_day_ms bigint,
  p_exclude_journal_id text default null
) returns setof public.workplace_journals language sql stable set search_path = '' as $$
  select j.*
  from public.workplace_journals j
  where j.workplace_id = p_workplace_id
    and j.planned_payment_id = p_planned_payment_id
    and j.occurrence_day_ms = p_occurrence_day_ms
    and j.deleted_at_ms is null
    and j.status in ('POSTED', 'SKIPPED', 'PLANNED')
    and (p_exclude_journal_id is null or j.id <> p_exclude_journal_id)
  order by
    case j.status
      when 'POSTED' then 1
      when 'SKIPPED' then 2
      when 'PLANNED' then 3
      else 4
    end asc,
    j.created_at_ms asc,
    j.id asc
  limit 1;
$$;

-- Return complete journal conflict state (journal + active transactions) for planned_occurrence_diverged.
create function sync_internal.get_journal_conflict_state(
  p_workplace_id uuid,
  p_journal_id text
) returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v_jrn public.workplace_journals%rowtype;
  v_txs jsonb;
begin
  select * into v_jrn
  from public.workplace_journals
  where workplace_id = p_workplace_id and id = p_journal_id;
  if not found then
    return '{}'::jsonb;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', t.id,
    'workplaceId', t.workplace_id,
    'journalId', t.journal_id,
    'accountId', t.account_id,
    'amount', t.amount,
    'transactionType', t.transaction_type,
    'currencyCode', t.currency_code,
    'transactionDate', t.transaction_date_ms,
    'notes', t.notes,
    'exchangeRate', t.exchange_rate,
    'createdAt', t.created_at_ms,
    'updatedAt', t.updated_at_ms,
    'deletedAt', t.deleted_at_ms
  ) order by t.created_at_ms asc, t.id asc), '[]'::jsonb)
  into v_txs
  from public.workplace_transactions t
  where t.workplace_id = p_workplace_id
    and t.journal_id = p_journal_id
    and t.deleted_at_ms is null;

  return jsonb_build_object(
    'deleted', v_jrn.deleted_at_ms is not null,
    'journal', jsonb_build_object(
      'id', v_jrn.id,
      'workplaceId', v_jrn.workplace_id,
      'journalDate', v_jrn.journal_date_ms,
      'description', v_jrn.description,
      'notes', v_jrn.notes,
      'currencyCode', v_jrn.currency_code,
      'status', v_jrn.status,
      'originalJournalId', v_jrn.original_journal_id,
      'reversingJournalId', v_jrn.reversing_journal_id,
      'plannedPaymentId', v_jrn.planned_payment_id,
      'totalAmount', v_jrn.total_amount,
      'transactionCount', v_jrn.transaction_count,
      'displayType', v_jrn.display_type,
      'createdAt', v_jrn.created_at_ms,
      'updatedAt', v_jrn.updated_at_ms,
      'deletedAt', v_jrn.deleted_at_ms
    ),
    'transactions', v_txs
  );
end $$;

-- Compare competing POSTED entries by journal.currencyCode and the multiset of active
-- transaction lines by (accountId, transactionType, amount, currencyCode, exchangeRate),
-- ignoring line order and transaction IDs.
create function sync_internal.journal_financial_entries_match(
  p_workplace_id uuid,
  p_canonical_journal_id text,
  p_incoming_currency text,
  p_incoming_journal_id text,
  p_incoming_transactions jsonb
) returns boolean language plpgsql stable set search_path = '' as $$
declare
  v_canonical_currency text;
  v_canonical_lines jsonb;
  v_incoming_lines jsonb;
begin
  select currency_code into v_canonical_currency
  from public.workplace_journals
  where workplace_id = p_workplace_id
    and id = p_canonical_journal_id
    and deleted_at_ms is null;
  if not found then
    return false;
  end if;
  if v_canonical_currency is distinct from p_incoming_currency then
    return false;
  end if;
  if p_incoming_transactions is null or jsonb_typeof(p_incoming_transactions) <> 'array' then
    return false;
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_array(
      t.account_id,
      t.transaction_type,
      round(t.amount::numeric, 6),
      t.currency_code,
      case when t.exchange_rate is null then null else round(t.exchange_rate::numeric, 8) end
    )
    order by
      t.account_id asc,
      t.transaction_type asc,
      round(t.amount::numeric, 6) asc,
      t.currency_code asc,
      case when t.exchange_rate is null then null else round(t.exchange_rate::numeric, 8) end asc nulls first
  ), '[]'::jsonb)
  into v_canonical_lines
  from public.workplace_transactions t
  where t.workplace_id = p_workplace_id
    and t.journal_id = p_canonical_journal_id
    and t.deleted_at_ms is null;

  select coalesce(jsonb_agg(
    jsonb_build_array(
      elem ->> 'accountId',
      elem ->> 'transactionType',
      round((elem ->> 'amount')::numeric, 6),
      elem ->> 'currencyCode',
      case when elem ->> 'exchangeRate' is null then null else round((elem ->> 'exchangeRate')::numeric, 8) end
    )
    order by
      (elem ->> 'accountId') asc,
      (elem ->> 'transactionType') asc,
      round((elem ->> 'amount')::numeric, 6) asc,
      (elem ->> 'currencyCode') asc,
      case when elem ->> 'exchangeRate' is null then null else round((elem ->> 'exchangeRate')::numeric, 8) end asc nulls first
  ), '[]'::jsonb)
  into v_incoming_lines
  from jsonb_array_elements(p_incoming_transactions) elem
  where (elem ->> 'journalId') = p_incoming_journal_id
    and (elem ->> 'deletedAt') is null;

  if jsonb_array_length(v_canonical_lines) < 2 or jsonb_array_length(v_incoming_lines) < 2 then
    return false;
  end if;

  return v_canonical_lines = v_incoming_lines;
end $$;

-- Merge non-conflicting journalMetadata evidence links and inboxRecords onto the canonical journal.
create function sync_internal.merge_planned_occurrence_evidence(
  p_workplace_id uuid,
  p_canonical_journal_id text,
  p_duplicate_journal_id text,
  p_occ_day_ms bigint,
  p_incoming_metadata jsonb,
  p_incoming_inbox_records jsonb,
  p_now_ms bigint
) returns jsonb language plpgsql set search_path = '' as $$
declare
  v_existing_meta public.workplace_journal_metadata%rowtype;
  v_has_existing_meta boolean := false;
  v_existing_json jsonb := '{}'::jsonb;
  v_incoming_json jsonb := '{}'::jsonb;
  v_existing_sources jsonb := '[]'::jsonb;
  v_incoming_sources jsonb := '[]'::jsonb;
  v_merged_sources jsonb := '[]'::jsonb;
  v_src jsonb;
  v_src_key text;
  v_seen_keys text[] := array[]::text[];
  v_meta_changed boolean := false;
  v_out_meta jsonb := null;
  v_new_import_source text;
  v_new_orig_sms_id text;
  v_new_ref_num text;
  v_new_review_state text;
  v_new_has_hist boolean;
  v_merged_json jsonb;
  v_merged_json_text text;
  v_meta_id text;
  v_inbox jsonb;
  v_existing_inbox public.workplace_transaction_inbox_records%rowtype;
  v_retargeted_inbox jsonb;
  v_inbox_rev integer;
  v_out_inbox jsonb := '[]'::jsonb;
  v_inbox_revisions jsonb := '{}'::jsonb;
  v_any_changed boolean := false;
begin
  -- 1. Merge journalMetadata evidence links non-destructively
  if p_incoming_metadata is not null and jsonb_typeof(p_incoming_metadata) = 'object' then
    perform sync_internal.validate_publish_chunk_records(
      'journalMetadata',
      jsonb_build_array(p_incoming_metadata),
      p_workplace_id
    );

    select * into v_existing_meta
    from public.workplace_journal_metadata
    where workplace_id = p_workplace_id
      and journal_id = p_canonical_journal_id
    order by updated_at_ms desc, id asc
    limit 1;
    v_has_existing_meta := found;

    begin
      if (p_incoming_metadata ->> 'metadataJson') is not null then
        v_incoming_json := (p_incoming_metadata ->> 'metadataJson')::jsonb;
      end if;
    exception when others then
      v_incoming_json := '{}'::jsonb;
    end;

    if not v_has_existing_meta then
      -- Canonical has no metadata row yet: retarget incoming metadata to canonical journal.
      v_meta_id := p_incoming_metadata ->> 'id';
      v_merged_json := v_incoming_json || jsonb_build_object('originalPlannedDate', p_occ_day_ms);
      v_out_meta := p_incoming_metadata || jsonb_build_object(
        'journalId', p_canonical_journal_id,
        'metadataJson', v_merged_json::text,
        'updatedAt', greatest(coalesce((p_incoming_metadata ->> 'updatedAt')::bigint, p_now_ms), p_now_ms)
      );
      perform sync_internal.upsert_journal_metadata_row(p_workplace_id, v_out_meta);
      v_meta_changed := true;
    else
      begin
        if v_existing_meta.metadata_json is not null then
          v_existing_json := v_existing_meta.metadata_json::jsonb;
        end if;
      exception when others then
        v_existing_json := '{}'::jsonb;
      end;

      v_existing_sources := coalesce(v_existing_json #> '{transactionCapture,sources}', '[]'::jsonb);
      v_incoming_sources := coalesce(v_incoming_json #> '{transactionCapture,sources}', '[]'::jsonb);
      if jsonb_typeof(v_existing_sources) <> 'array' then
        v_existing_sources := '[]'::jsonb;
      end if;
      if jsonb_typeof(v_incoming_sources) <> 'array' then
        v_incoming_sources := '[]'::jsonb;
      end if;

      for v_src in select * from jsonb_array_elements(v_existing_sources) loop
        v_src_key := coalesce(v_src ->> 'channel', '') || ':' || coalesce(v_src ->> 'sourceId', '') || ':' || coalesce(v_src ->> 'fingerprint', '');
        if not (v_src_key = any(v_seen_keys)) then
          v_seen_keys := array_append(v_seen_keys, v_src_key);
          v_merged_sources := v_merged_sources || jsonb_build_array(v_src);
        end if;
      end loop;

      for v_src in select * from jsonb_array_elements(v_incoming_sources) loop
        if coalesce(v_src ->> 'channel', '') = 'email' then
          continue;
        end if;
        v_src_key := coalesce(v_src ->> 'channel', '') || ':' || coalesce(v_src ->> 'sourceId', '') || ':' || coalesce(v_src ->> 'fingerprint', '');
        if not (v_src_key = any(v_seen_keys)) then
          v_seen_keys := array_append(v_seen_keys, v_src_key);
          v_merged_sources := v_merged_sources || jsonb_build_array(v_src);
          v_meta_changed := true;
        end if;
      end loop;

      v_new_import_source := coalesce(v_existing_meta.import_source, p_incoming_metadata ->> 'importSource');
      v_new_orig_sms_id := coalesce(v_existing_meta.original_sms_id, p_incoming_metadata ->> 'originalSmsId');
      v_new_ref_num := coalesce(v_existing_meta.reference_number, p_incoming_metadata ->> 'referenceNumber');
      v_new_review_state := coalesce(v_existing_meta.capture_review_state, p_incoming_metadata ->> 'captureReviewState');
      v_new_has_hist := coalesce(v_existing_meta.has_historical_sms_evidence, (p_incoming_metadata ->> 'hasHistoricalSmsEvidence')::boolean);

      if v_new_import_source is distinct from v_existing_meta.import_source
         or v_new_orig_sms_id is distinct from v_existing_meta.original_sms_id
         or v_new_ref_num is distinct from v_existing_meta.reference_number
         or v_new_review_state is distinct from v_existing_meta.capture_review_state
         or v_new_has_hist is distinct from v_existing_meta.has_historical_sms_evidence then
        v_meta_changed := true;
      end if;

      v_merged_json := v_existing_json;
      if jsonb_array_length(v_merged_sources) > 0 then
        if v_merged_json -> 'transactionCapture' is not null and jsonb_typeof(v_merged_json -> 'transactionCapture') = 'object' then
          v_merged_json := jsonb_set(v_merged_json, '{transactionCapture,sources}', v_merged_sources, true);
        elsif v_incoming_json -> 'transactionCapture' is not null and jsonb_typeof(v_incoming_json -> 'transactionCapture') = 'object' then
          v_merged_json := jsonb_set(
            v_merged_json,
            '{transactionCapture}',
            jsonb_set(v_incoming_json -> 'transactionCapture', '{sources}', v_merged_sources, true),
            true
          );
          v_meta_changed := true;
        end if;
      end if;
      if (v_merged_json ->> 'originalPlannedDate') is null and p_occ_day_ms is not null then
        v_merged_json := v_merged_json || jsonb_build_object('originalPlannedDate', p_occ_day_ms);
      end if;
      v_merged_json_text := case when v_merged_json = '{}'::jsonb then v_existing_meta.metadata_json else v_merged_json::text end;

      if v_meta_changed then
        v_out_meta := jsonb_build_object(
          'id', v_existing_meta.id,
          'workplaceId', p_workplace_id,
          'journalId', p_canonical_journal_id,
          'importSource', v_new_import_source,
          'originalSmsId', v_new_orig_sms_id,
          'metadataJson', v_merged_json_text,
          'referenceNumber', v_new_ref_num,
          'captureReviewState', v_new_review_state,
          'hasHistoricalSmsEvidence', v_new_has_hist,
          'createdAt', v_existing_meta.created_at_ms,
          'updatedAt', greatest(v_existing_meta.updated_at_ms, p_now_ms)
        );
        perform sync_internal.upsert_journal_metadata_row(p_workplace_id, v_out_meta);
      end if;
    end if;

    if v_meta_changed then
      v_any_changed := true;
    end if;
  end if;

  -- 2. Merge non-conflicting inboxRecords retargeted to canonical journal
  if p_incoming_inbox_records is not null and jsonb_typeof(p_incoming_inbox_records) = 'array' then
    for v_inbox in select * from jsonb_array_elements(p_incoming_inbox_records) loop
      perform sync_internal.validate_publish_chunk_records(
        'transactionInboxRecords',
        jsonb_build_array(v_inbox),
        p_workplace_id
      );

      select * into v_existing_inbox
      from public.workplace_transaction_inbox_records
      where workplace_id = p_workplace_id
        and id = v_inbox ->> 'id';

      -- Skip if already linked to a different canonical journal (conflicting link).
      if found
         and v_existing_inbox.linked_journal_id is not null
         and v_existing_inbox.linked_journal_id <> p_canonical_journal_id
         and v_existing_inbox.linked_journal_id <> p_duplicate_journal_id then
        continue;
      end if;

      -- Skip if already linked to canonical journal (avoid duplicate write).
      if found and v_existing_inbox.linked_journal_id = p_canonical_journal_id then
        continue;
      end if;

      v_retargeted_inbox := v_inbox;
      if (v_retargeted_inbox ->> 'linkedJournalId') = p_duplicate_journal_id then
        v_retargeted_inbox := jsonb_set(v_retargeted_inbox, '{linkedJournalId}', to_jsonb(p_canonical_journal_id), true);
      end if;
      if (v_retargeted_inbox ->> 'duplicateJournalId') = p_duplicate_journal_id then
        v_retargeted_inbox := jsonb_set(v_retargeted_inbox, '{duplicateJournalId}', to_jsonb(p_canonical_journal_id), true);
      end if;
      v_retargeted_inbox := jsonb_set(
        v_retargeted_inbox,
        '{updatedAt}',
        to_jsonb(greatest(coalesce((v_retargeted_inbox ->> 'updatedAt')::bigint, p_now_ms), p_now_ms)),
        true
      );

      v_inbox_rev := sync_internal.upsert_inbox_record_row(p_workplace_id, v_retargeted_inbox);
      v_inbox_revisions := v_inbox_revisions || jsonb_build_object('inbox_record:' || (v_retargeted_inbox ->> 'id'), v_inbox_rev);
      v_out_inbox := v_out_inbox || jsonb_build_array(v_retargeted_inbox);
      v_any_changed := true;
    end loop;
  end if;

  return jsonb_build_object(
    'changed', v_any_changed,
    'metaChanged', v_meta_changed,
    'journalMetadata', v_out_meta,
    'inboxRecords', v_out_inbox,
    'inboxRevisions', v_inbox_revisions
  );
end $$;

-- Compute expected single-step next occurrence in epoch ms (UTC calendar math matching RecurrenceEngine).
create function sync_internal.compute_next_occurrence_ms(
  p_occ_day_ms bigint,
  p_interval_type text,
  p_interval_n integer,
  p_recurrence_day integer default null,
  p_recurrence_month integer default null
) returns bigint language plpgsql immutable set search_path = '' as $$
declare
  v_n integer := greatest(1, coalesce(p_interval_n, 1));
  v_ts timestamp without time zone := (to_timestamp(p_occ_day_ms / 1000.0) at time zone 'UTC');
  v_time_offset_ms bigint;
  v_base_date date;
  v_target_date date;
  v_target_day integer;
  v_target_month integer;
  v_max_day integer;
  v_weekday integer;
  v_diff integer;
begin
  v_base_date := v_ts::date;
  v_time_offset_ms := p_occ_day_ms - (extract(epoch from (v_base_date::timestamp at time zone 'UTC')) * 1000)::bigint;

  case upper(coalesce(p_interval_type, 'MONTHLY'))
    when 'DAILY' then
      v_target_date := v_base_date + (v_n * interval '1 day')::interval;
    when 'WEEKLY' then
      v_target_date := v_base_date + ((v_n * 7) * interval '1 day')::interval;
      if p_recurrence_day is not null then
        v_weekday := extract(dow from v_target_date)::integer;
        v_diff := (p_recurrence_day - v_weekday + 7) % 7;
        v_target_date := v_target_date + (v_diff * interval '1 day')::interval;
      end if;
    when 'MONTHLY' then
      v_target_day := coalesce(p_recurrence_day, extract(day from v_base_date)::integer);
      v_target_date := (date_trunc('month', v_base_date)::date + (v_n * interval '1 month'))::date;
      v_max_day := extract(day from (date_trunc('month', v_target_date) + interval '1 month - 1 day'))::integer;
      v_target_date := (date_trunc('month', v_target_date)::date + ((least(v_target_day, v_max_day) - 1) * interval '1 day'))::date;
    when 'YEARLY' then
      v_target_month := coalesce(p_recurrence_month, extract(month from v_base_date)::integer);
      v_target_day := coalesce(p_recurrence_day, extract(day from v_base_date)::integer);
      v_target_date := make_date(extract(year from v_base_date)::integer + v_n, least(12, greatest(1, v_target_month)), 1);
      v_max_day := extract(day from (date_trunc('month', v_target_date) + interval '1 month - 1 day'))::integer;
      v_target_date := v_target_date + ((least(v_target_day, v_max_day) - 1) * interval '1 day')::interval;
    else
      v_target_date := v_base_date + (v_n * interval '1 month')::interval;
  end case;

  return (extract(epoch from (v_target_date::timestamp at time zone 'UTC')) * 1000)::bigint + v_time_offset_ms;
end $$;

-- Advance a Planned Payment cursor monotonically ONLY for accepted occurrence progress.
-- Never skips ungenerated occurrences, never regresses nextOccurrence, and applies COMPLETED
-- when the accepted cursor passes endDate.
create function sync_internal.advance_planned_payment_cursor(
  p_workplace_id uuid,
  p_planned_payment_id text,
  p_occ_day_ms bigint,
  p_incoming_cursor jsonb,
  p_now_ms bigint
) returns jsonb language plpgsql set search_path = '' as $$
declare
  v_plan public.workplace_planned_payments%rowtype;
  v_incoming_next bigint;
  v_expected_next bigint;
  v_max_allowed_next bigint;
  v_accepted_next bigint;
  v_accepted_status text;
  v_n integer;
  v_changed boolean := false;
begin
  select * into v_plan
  from public.workplace_planned_payments
  where workplace_id = p_workplace_id and id = p_planned_payment_id;
  if not found then
    return jsonb_build_object('found', false, 'changed', false);
  end if;

  if p_incoming_cursor is not null and jsonb_typeof(p_incoming_cursor) = 'object' then
    perform sync_internal.assert_allowed_keys(
      p_incoming_cursor,
      array[
        'id','workplaceId','name','description','amount','currencyCode','fxMode',
        'destinationAmount','fromAccountId','toAccountId','intervalN','intervalType',
        'startDate','endDate','nextOccurrence','status','isAutoPost','recurrenceDay',
        'recurrenceMonth','createdAt','updatedAt','deletedAt'
      ],
      'plannedPaymentCursor'
    );
    v_incoming_next := (p_incoming_cursor ->> 'nextOccurrence')::bigint;
  else
    v_incoming_next := null;
  end if;

  v_accepted_next := v_plan.next_occurrence_ms;
  v_accepted_status := v_plan.status;

  -- Only advance when plan is ACTIVE and this accepted occurrence is at the current cursor
  -- (so an out-of-order future occurrence cannot skip an ungenerated earlier occurrence,
  -- and a stale past occurrence cannot regress the cursor).
  if v_plan.status = 'ACTIVE' and p_occ_day_ms = v_plan.next_occurrence_ms then
    v_n := greatest(1, coalesce(v_plan.interval_n, 1));
    v_expected_next := sync_internal.compute_next_occurrence_ms(
      p_occ_day_ms,
      v_plan.interval_type,
      v_n,
      v_plan.recurrence_day,
      v_plan.recurrence_month
    );

    -- Upper bound for one legitimate schedule step (with DST tolerance) to prevent skipping.
    case upper(coalesce(v_plan.interval_type, 'MONTHLY'))
      when 'DAILY' then
        v_max_allowed_next := p_occ_day_ms + (v_n::bigint * 86400000) + 3600000;
      when 'WEEKLY' then
        v_max_allowed_next := p_occ_day_ms + ((v_n::bigint * 7 + case when v_plan.recurrence_day is not null then 6 else 0 end) * 86400000) + 3600000;
      when 'MONTHLY' then
        v_max_allowed_next := p_occ_day_ms + ((v_n::bigint * 31 + 1) * 86400000);
      when 'YEARLY' then
        v_max_allowed_next := p_occ_day_ms + ((v_n::bigint * 366 + 1) * 86400000);
      else
        v_max_allowed_next := v_expected_next + 86400000;
    end case;

    if v_incoming_next is not null and v_incoming_next > v_plan.next_occurrence_ms then
      if v_incoming_next <= v_max_allowed_next then
        v_accepted_next := v_incoming_next;
      else
        -- Clamp attempts to jump past ungenerated occurrences to one accepted step.
        v_accepted_next := v_expected_next;
      end if;
    elsif v_incoming_next is null then
      -- Advance monotonically by one schedule step for accepted progress at the current cursor.
      v_accepted_next := v_expected_next;
    end if;

    if v_plan.end_date_ms is not null and v_accepted_next > v_plan.end_date_ms then
      v_accepted_status := 'COMPLETED';
    end if;
  end if;

  if v_accepted_next <> v_plan.next_occurrence_ms or v_accepted_status <> v_plan.status then
    update public.workplace_planned_payments
    set next_occurrence_ms = v_accepted_next,
        status = v_accepted_status,
        updated_at_ms = greatest(
          updated_at_ms,
          coalesce((p_incoming_cursor ->> 'updatedAt')::bigint, p_now_ms)
        ),
        revision = revision + 1
    where workplace_id = p_workplace_id and id = p_planned_payment_id
    returning * into v_plan;
    v_changed := true;
  end if;

  return jsonb_build_object(
    'found', true,
    'changed', v_changed,
    'revision', v_plan.revision,
    'nextOccurrence', v_plan.next_occurrence_ms,
    'status', v_plan.status,
    'plannedPayment', jsonb_build_object(
      'id', v_plan.id,
      'workplaceId', v_plan.workplace_id,
      'name', v_plan.name,
      'description', v_plan.description,
      'amount', v_plan.amount,
      'currencyCode', v_plan.currency_code,
      'fxMode', v_plan.fx_mode,
      'destinationAmount', v_plan.destination_amount,
      'fromAccountId', v_plan.from_account_id,
      'toAccountId', v_plan.to_account_id,
      'intervalN', v_plan.interval_n,
      'intervalType', v_plan.interval_type,
      'startDate', v_plan.start_date_ms,
      'endDate', v_plan.end_date_ms,
      'nextOccurrence', v_plan.next_occurrence_ms,
      'status', v_plan.status,
      'isAutoPost', v_plan.is_auto_post,
      'recurrenceDay', v_plan.recurrence_day,
      'recurrenceMonth', v_plan.recurrence_month,
      'createdAt', v_plan.created_at_ms,
      'updatedAt', v_plan.updated_at_ms,
      'deletedAt', v_plan.deleted_at_ms
    )
  );
end $$;

-- Shared convergence evaluator for planned_payment.occurrence_settle, journal.upsert, and journal.plan_attach
-- when an incoming active journal belongs to a Planned Payment occurrence.
-- Returns null when normal mutation should proceed (after retiring any stale PLANNED twin if incoming is POSTED),
-- or returns a finalized action result JSONB (planned_occurrence_converged or conflict) with its receipt persisted.
create function sync_internal.try_converge_planned_occurrence(
  p_workplace_id uuid,
  p_user_id uuid,
  p_origin_device_id uuid,
  p_action_id uuid,
  p_kind text,
  p_client_edited_at bigint,
  p_planned_payment_id text,
  p_occ_day_ms bigint,
  p_incoming_journal jsonb,
  p_incoming_transactions jsonb,
  p_incoming_metadata jsonb,
  p_incoming_inbox_records jsonb,
  p_audit_events jsonb,
  p_now_ms bigint
) returns jsonb language plpgsql set search_path = '' as $$
declare
  v_jrn_id text;
  v_status text;
  v_canonical public.workplace_journals%rowtype;
  v_plan public.workplace_planned_payments%rowtype;
  v_has_plan boolean := false;
  v_last_seq bigint;
  v_last_device uuid;
  v_entries_match boolean;
  v_merge_res jsonb;
  v_audit_inserted boolean := false;
  v_accepted_audits jsonb := '[]'::jsonb;
  v_audit_list jsonb := '[]'::jsonb;
  v_elem jsonb;
  v_retargeted_audit jsonb;
  v_row_count integer;
  v_server_seq bigint := null;
  v_new_revisions jsonb := '{}'::jsonb;
  v_entities jsonb := '{}'::jsonb;
  v_rev integer;
  v_result jsonb;
begin
  if p_incoming_journal is null or jsonb_typeof(p_incoming_journal) <> 'object' then
    return null;
  end if;
  if p_planned_payment_id is null or p_occ_day_ms is null then
    return null;
  end if;
  if (p_incoming_journal ->> 'deletedAt') is not null then
    return null;
  end if;

  v_jrn_id := p_incoming_journal ->> 'id';
  v_status := p_incoming_journal ->> 'status';

  select * into v_canonical
  from sync_internal.get_planned_occurrence_canonical(
    p_workplace_id, p_planned_payment_id, p_occ_day_ms, v_jrn_id
  );
  if not found or v_canonical.id is null then
    return null;
  end if;

  select * into v_plan
  from public.workplace_planned_payments
  where workplace_id = p_workplace_id and id = p_planned_payment_id;
  v_has_plan := found;

  select current_checkpoint into v_last_seq from public.workplaces where id = p_workplace_id;
  select origin_device_id into v_last_device
  from public.workplace_sync_events
  where workplace_id = p_workplace_id
  order by server_seq desc limit 1;

  -- Rule 1 & Rule 2: Duplicate PLANNED generation or late PLANNED copy against PLANNED/POSTED/SKIPPED.
  if v_status = 'PLANNED' then
    v_new_revisions := jsonb_build_object('journal:' || v_canonical.id, v_canonical.revision);
    if v_has_plan then
      v_new_revisions := v_new_revisions || jsonb_build_object('planned_payment:' || v_plan.id, v_plan.revision);
    end if;

    v_result := jsonb_build_object(
      'actionId', p_action_id,
      'status', 'planned_occurrence_converged',
      'canonicalJournalId', v_canonical.id,
      'serverAcceptedAt', p_now_ms,
      'actingUserId', p_user_id,
      'newRevisions', v_new_revisions,
      'acceptedAuditIds', '[]'::jsonb
    );
    if v_has_plan then
      v_result := v_result || jsonb_build_object(
        'nextOccurrence', v_plan.next_occurrence_ms,
        'plannedPaymentStatus', v_plan.status
      );
    end if;

    insert into sync_internal.workplace_action_receipts (
      workplace_id, action_id, kind, acting_user_id, origin_device_id, status, server_seq, result_json
    ) values (
      p_workplace_id, p_action_id, p_kind, p_user_id, p_origin_device_id, 'planned_occurrence_converged', null, v_result
    );
    return v_result;
  end if;

  -- Duplicate SKIPPED against already SKIPPED: converge cleanly.
  if v_status = 'SKIPPED' and v_canonical.status = 'SKIPPED' then
    v_new_revisions := jsonb_build_object('journal:' || v_canonical.id, v_canonical.revision);
    if v_has_plan then
      v_new_revisions := v_new_revisions || jsonb_build_object('planned_payment:' || v_plan.id, v_plan.revision);
    end if;

    v_result := jsonb_build_object(
      'actionId', p_action_id,
      'status', 'planned_occurrence_converged',
      'canonicalJournalId', v_canonical.id,
      'serverAcceptedAt', p_now_ms,
      'actingUserId', p_user_id,
      'newRevisions', v_new_revisions,
      'acceptedAuditIds', '[]'::jsonb
    );
    if v_has_plan then
      v_result := v_result || jsonb_build_object(
        'nextOccurrence', v_plan.next_occurrence_ms,
        'plannedPaymentStatus', v_plan.status
      );
    end if;

    insert into sync_internal.workplace_action_receipts (
      workplace_id, action_id, kind, acting_user_id, origin_device_id, status, server_seq, result_json
    ) values (
      p_workplace_id, p_action_id, p_kind, p_user_id, p_origin_device_id, 'planned_occurrence_converged', null, v_result
    );
    return v_result;
  end if;

  -- Rules 3, 4, 5: Competing POSTED vs accepted POSTED.
  if v_status = 'POSTED' and v_canonical.status = 'POSTED' then
    v_entries_match := sync_internal.journal_financial_entries_match(
      p_workplace_id,
      v_canonical.id,
      p_incoming_journal ->> 'currencyCode',
      v_jrn_id,
      p_incoming_transactions
    );

    if v_entries_match then
      -- Rule 4: Settle once; merge eligible audit events and non-conflicting evidence links.
      v_merge_res := sync_internal.merge_planned_occurrence_evidence(
        p_workplace_id,
        v_canonical.id,
        v_jrn_id,
        p_occ_day_ms,
        p_incoming_metadata,
        p_incoming_inbox_records,
        p_now_ms
      );

      for v_elem in select * from jsonb_array_elements(coalesce(p_audit_events, '[]'::jsonb)) loop
        v_retargeted_audit := v_elem;
        if (v_retargeted_audit ->> 'entityType') = 'journal'
           and (v_retargeted_audit ->> 'entityId') = v_jrn_id then
          v_retargeted_audit := jsonb_set(v_retargeted_audit, '{entityId}', to_jsonb(v_canonical.id), true);
        end if;
        insert into public.workplace_audit_logs (
          workplace_id, id, entity_type, entity_id, action, changes,
          timestamp_ms, created_at_ms, source, event_type, correlation_id,
          acting_user_id, origin_device_id, server_accepted_at_ms, sync_action_id
        ) values (
          p_workplace_id,
          v_retargeted_audit ->> 'id',
          v_retargeted_audit ->> 'entityType',
          v_retargeted_audit ->> 'entityId',
          v_retargeted_audit ->> 'action',
          v_retargeted_audit ->> 'changes',
          (v_retargeted_audit ->> 'timestamp')::bigint,
          (v_retargeted_audit ->> 'createdAt')::bigint,
          v_retargeted_audit ->> 'source',
          v_retargeted_audit ->> 'eventType',
          v_retargeted_audit ->> 'correlationId',
          p_user_id,
          p_origin_device_id,
          p_now_ms,
          p_action_id::text
        )
        on conflict (workplace_id, id) do nothing;
        get diagnostics v_row_count = row_count;
        if v_row_count > 0 then
          v_audit_inserted := true;
          v_audit_list := v_audit_list || jsonb_build_array(v_retargeted_audit);
        end if;
        v_accepted_audits := v_accepted_audits || jsonb_build_array(v_retargeted_audit ->> 'id');
      end loop;

      v_rev := v_canonical.revision;
      if coalesce((v_merge_res ->> 'metaChanged')::boolean, false) then
        update public.workplace_journals
        set revision = revision + 1,
            updated_at_ms = greatest(updated_at_ms, p_now_ms)
        where workplace_id = p_workplace_id and id = v_canonical.id
        returning revision into v_rev;
      end if;

      v_new_revisions := jsonb_build_object('journal:' || v_canonical.id, v_rev)
        || coalesce(v_merge_res -> 'inboxRevisions', '{}'::jsonb);
      if v_has_plan then
        v_new_revisions := v_new_revisions || jsonb_build_object('planned_payment:' || v_plan.id, v_plan.revision);
      end if;

      if coalesce((v_merge_res ->> 'changed')::boolean, false) or v_audit_inserted then
        update public.workplaces
        set current_checkpoint = current_checkpoint + 1,
            server_updated_at = now()
        where id = p_workplace_id
        returning current_checkpoint into v_server_seq;

        if v_merge_res -> 'journalMetadata' is not null and jsonb_typeof(v_merge_res -> 'journalMetadata') = 'object' then
          v_entities := v_entities || jsonb_build_object('journalMetadata', jsonb_build_array(v_merge_res -> 'journalMetadata'));
        end if;
        if v_merge_res -> 'inboxRecords' is not null and jsonb_array_length(v_merge_res -> 'inboxRecords') > 0 then
          v_entities := v_entities || jsonb_build_object('inboxRecords', v_merge_res -> 'inboxRecords');
        end if;

        insert into public.workplace_sync_events (
          workplace_id, server_seq, action_id, kind,
          acting_user_id, origin_device_id, client_edited_at_ms, server_accepted_at_ms,
          revisions_json, entities_json, tombstones_json, audit_logs_json
        ) values (
          p_workplace_id, v_server_seq, p_action_id, p_kind,
          p_user_id, p_origin_device_id, p_client_edited_at, p_now_ms,
          v_new_revisions, v_entities, '[]'::jsonb, v_audit_list
        );
      end if;

      v_result := jsonb_build_object(
        'actionId', p_action_id,
        'status', 'planned_occurrence_converged',
        'canonicalJournalId', v_canonical.id,
        'serverAcceptedAt', p_now_ms,
        'actingUserId', p_user_id,
        'newRevisions', v_new_revisions,
        'acceptedAuditIds', v_accepted_audits
      );
      if v_server_seq is not null then
        v_result := v_result || jsonb_build_object('serverSeq', v_server_seq);
      end if;
      if v_has_plan then
        v_result := v_result || jsonb_build_object(
          'nextOccurrence', v_plan.next_occurrence_ms,
          'plannedPaymentStatus', v_plan.status
        );
      end if;

      insert into sync_internal.workplace_action_receipts (
        workplace_id, action_id, kind, acting_user_id, origin_device_id, status, server_seq, result_json
      ) values (
        p_workplace_id, p_action_id, p_kind, p_user_id, p_origin_device_id, 'planned_occurrence_converged', v_server_seq, v_result
      );
      return v_result;
    end if;

    -- Rule 5: Differing financial entries -> keep accepted posting and return planned_occurrence_diverged.
    v_result := jsonb_build_object(
      'actionId', p_action_id,
      'status', 'conflict',
      'conflict', jsonb_build_object(
        'conflictId', gen_random_uuid()::text,
        'actionId', p_action_id,
        'workplaceId', p_workplace_id,
        'aggregateKey', 'journal:' || v_canonical.id,
        'entityType', 'journal',
        'entityId', v_canonical.id,
        'conflictReason', 'planned_occurrence_diverged',
        'acceptedRevision', v_canonical.revision,
        'acceptedSeq', greatest(1, coalesce(v_last_seq, 1)),
        'acceptedAt', p_now_ms,
        'acceptedByDeviceId', v_last_device,
        'acceptedState', sync_internal.get_journal_conflict_state(p_workplace_id, v_canonical.id),
        'proposedBaseRevision', null,
        'proposedActionKind', p_kind
      )
    );
    insert into sync_internal.workplace_action_receipts (
      workplace_id, action_id, kind, acting_user_id, origin_device_id, status, server_seq, result_json
    ) values (
      p_workplace_id, p_action_id, p_kind, p_user_id, p_origin_device_id, 'conflict', null, v_result
    );
    return v_result;
  end if;

  -- Competing POSTED vs SKIPPED or SKIPPED vs POSTED -> planned_occurrence_diverged conflict.
  if (v_status = 'POSTED' and v_canonical.status = 'SKIPPED')
     or (v_status = 'SKIPPED' and v_canonical.status = 'POSTED') then
    v_result := jsonb_build_object(
      'actionId', p_action_id,
      'status', 'conflict',
      'conflict', jsonb_build_object(
        'conflictId', gen_random_uuid()::text,
        'actionId', p_action_id,
        'workplaceId', p_workplace_id,
        'aggregateKey', 'journal:' || v_canonical.id,
        'entityType', 'journal',
        'entityId', v_canonical.id,
        'conflictReason', 'planned_occurrence_diverged',
        'acceptedRevision', v_canonical.revision,
        'acceptedSeq', greatest(1, coalesce(v_last_seq, 1)),
        'acceptedAt', p_now_ms,
        'acceptedByDeviceId', v_last_device,
        'acceptedState', sync_internal.get_journal_conflict_state(p_workplace_id, v_canonical.id),
        'proposedBaseRevision', null,
        'proposedActionKind', p_kind
      )
    );
    insert into sync_internal.workplace_action_receipts (
      workplace_id, action_id, kind, acting_user_id, origin_device_id, status, server_seq, result_json
    ) values (
      p_workplace_id, p_action_id, p_kind, p_user_id, p_origin_device_id, 'conflict', null, v_result
    );
    return v_result;
  end if;

  -- Otherwise (e.g., incoming POSTED or SKIPPED superseding an existing PLANNED journal):
  -- proceed with normal mutation (which will retire the superseded PLANNED journal).
  return null;
end $$;

-- Process each action atomically, including Planned Payment occurrence convergence.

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
  v_plan_id text;
  v_converged jsonb;
  v_cursor_res jsonb;
  v_stale_planned public.workplace_journals%rowtype;
  v_stale_tx_rows jsonb;
  v_conflict_reason text;
  v_last_seq bigint;
  v_last_device uuid;
  v_wp_updated public.workplaces%rowtype;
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

    -- For planned_payment.occurrence_settle, planned_payment:<id> is monotonic cursor progress,
    -- not a schedule definition conflict (unless the planned payment was deleted).
    if v_kind = 'planned_payment.occurrence_settle'
       and v_ent_type = 'planned_payment'
       and (v_agg_state ->> 'exists')::boolean
       and not v_curr_deleted then
      continue;
    end if;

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

  -- 4b. Pre-mutation Planned Payment occurrence convergence (before reserving server_seq).
  if v_kind = 'planned_payment.occurrence_settle' then
    perform sync_internal.assert_allowed_keys(
      v_payload,
      array[
        'plannedPaymentId','occurrenceDay','journal','retiredPlannedJournal',
        'additionalSkippedJournals','transactions','journalMetadata',
        'openItems','settlementAllocations','inboxRecords','plannedPayment'
      ],
      'planned_payment.occurrence_settle'
    );
    v_plan_id := v_payload ->> 'plannedPaymentId';
    v_occ_day := (v_payload ->> 'occurrenceDay')::bigint;
    if v_occ_day is null or v_occ_day < 0 then
      raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: occurrenceDay required';
    end if;
    if v_payload -> 'journal' is not null and jsonb_typeof(v_payload -> 'journal') = 'object' then
      v_converged := sync_internal.try_converge_planned_occurrence(
        p_workplace_id,
        p_user_id,
        p_origin_device_id,
        v_action_id,
        v_kind,
        v_client_edited_at,
        coalesce(v_plan_id, v_payload -> 'journal' ->> 'plannedPaymentId'),
        v_occ_day,
        v_payload -> 'journal',
        v_payload -> 'transactions',
        v_payload -> 'journalMetadata',
        v_payload -> 'inboxRecords',
        v_audit_events,
        v_now_ms
      );
      if v_converged is not null then
        return v_converged;
      end if;
    end if;
  elsif v_kind = 'journal.upsert'
        and v_payload -> 'journal' is not null
        and jsonb_typeof(v_payload -> 'journal') = 'object'
        and (v_payload -> 'journal' ->> 'plannedPaymentId') is not null then
    v_occ_day := sync_internal.extract_occurrence_day_ms(
      (v_payload -> 'journal' ->> 'journalDate')::bigint,
      case when v_payload -> 'journalMetadata' is not null then v_payload -> 'journalMetadata' ->> 'metadataJson' else null end,
      null
    );
    v_converged := sync_internal.try_converge_planned_occurrence(
      p_workplace_id,
      p_user_id,
      p_origin_device_id,
      v_action_id,
      v_kind,
      v_client_edited_at,
      v_payload -> 'journal' ->> 'plannedPaymentId',
      v_occ_day,
      v_payload -> 'journal',
      v_payload -> 'transactions',
      v_payload -> 'journalMetadata',
      v_payload -> 'inboxRecords',
      v_audit_events,
      v_now_ms
    );
    if v_converged is not null then
      return v_converged;
    end if;
  elsif v_kind = 'journal.plan_attach'
        and v_payload -> 'captureJournal' is not null
        and jsonb_typeof(v_payload -> 'captureJournal') = 'object'
        and (v_payload -> 'captureJournal' ->> 'plannedPaymentId') is not null then
    v_occ_day := sync_internal.extract_occurrence_day_ms(
      (v_payload -> 'captureJournal' ->> 'journalDate')::bigint,
      case when v_payload -> 'journalMetadata' is not null then v_payload -> 'journalMetadata' ->> 'metadataJson' else null end,
      null
    );
    v_converged := sync_internal.try_converge_planned_occurrence(
      p_workplace_id,
      p_user_id,
      p_origin_device_id,
      v_action_id,
      v_kind,
      v_client_edited_at,
      v_payload -> 'captureJournal' ->> 'plannedPaymentId',
      v_occ_day,
      v_payload -> 'captureJournal',
      v_payload -> 'transactions',
      v_payload -> 'journalMetadata',
      '[]'::jsonb,
      v_audit_events,
      v_now_ms
    );
    if v_converged is not null then
      return v_converged;
    end if;
  end if;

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
      -- Safety check: enforce single active POSTED guard before writing.
      if v_payload -> 'journal' is not null and jsonb_typeof(v_payload -> 'journal') = 'object' then
        perform sync_internal.assert_planned_occurrence_safe(
          p_workplace_id, v_payload -> 'journal', v_payload -> 'journalMetadata', v_occ_day
        );
      end if;

      v_entities := jsonb_build_object('journals', '[]'::jsonb, 'transactions', coalesce(v_payload -> 'transactions', '[]'::jsonb));

      -- If an incoming POSTED/SKIPPED journal supersedes an existing active PLANNED journal with a different ID,
      -- retire the stale PLANNED journal atomically so one occurrence never has both active PLANNED and POSTED/SKIPPED.
      if v_payload -> 'journal' is not null
         and jsonb_typeof(v_payload -> 'journal') = 'object'
         and (v_payload -> 'journal' ->> 'deletedAt') is null
         and (v_payload -> 'journal' ->> 'status') in ('POSTED', 'SKIPPED') then
        for v_stale_planned in
          select * from public.workplace_journals
          where workplace_id = p_workplace_id
            and planned_payment_id = coalesce(v_plan_id, v_payload -> 'journal' ->> 'plannedPaymentId')
            and occurrence_day_ms = v_occ_day
            and deleted_at_ms is null
            and status = 'PLANNED'
            and id <> (v_payload -> 'journal' ->> 'id')
        loop
          update public.workplace_journals
          set deleted_at_ms = v_now_ms,
              updated_at_ms = greatest(updated_at_ms, v_now_ms),
              revision = revision + 1
          where workplace_id = p_workplace_id and id = v_stale_planned.id
          returning * into v_stale_planned;

          update public.workplace_transactions
          set deleted_at_ms = v_now_ms,
              updated_at_ms = greatest(updated_at_ms, v_now_ms)
          where workplace_id = p_workplace_id
            and journal_id = v_stale_planned.id
            and deleted_at_ms is null;

          select coalesce(jsonb_agg(jsonb_build_object(
            'id', t.id, 'workplaceId', t.workplace_id, 'journalId', t.journal_id,
            'accountId', t.account_id, 'amount', t.amount, 'transactionType', t.transaction_type,
            'currencyCode', t.currency_code, 'transactionDate', t.transaction_date_ms,
            'notes', t.notes, 'exchangeRate', t.exchange_rate,
            'createdAt', t.created_at_ms, 'updatedAt', t.updated_at_ms, 'deletedAt', t.deleted_at_ms
          )), '[]'::jsonb)
          into v_stale_tx_rows
          from public.workplace_transactions t
          where t.workplace_id = p_workplace_id and t.journal_id = v_stale_planned.id;

          v_new_revisions := v_new_revisions || jsonb_build_object('journal:' || v_stale_planned.id, v_stale_planned.revision);
          v_entities := jsonb_set(
            v_entities,
            '{journals}',
            (v_entities -> 'journals') || jsonb_build_array(jsonb_build_object(
              'id', v_stale_planned.id, 'workplaceId', v_stale_planned.workplace_id,
              'journalDate', v_stale_planned.journal_date_ms, 'description', v_stale_planned.description,
              'notes', v_stale_planned.notes, 'currencyCode', v_stale_planned.currency_code,
              'status', v_stale_planned.status, 'originalJournalId', v_stale_planned.original_journal_id,
              'reversingJournalId', v_stale_planned.reversing_journal_id,
              'plannedPaymentId', v_stale_planned.planned_payment_id,
              'totalAmount', v_stale_planned.total_amount, 'transactionCount', v_stale_planned.transaction_count,
              'displayType', v_stale_planned.display_type, 'createdAt', v_stale_planned.created_at_ms,
              'updatedAt', v_stale_planned.updated_at_ms, 'deletedAt', v_stale_planned.deleted_at_ms
            )),
            true
          );
          v_entities := jsonb_set(
            v_entities,
            '{transactions}',
            (v_entities -> 'transactions') || v_stale_tx_rows,
            true
          );
        end loop;
      end if;

      if v_payload -> 'retiredPlannedJournal' is not null and jsonb_typeof(v_payload -> 'retiredPlannedJournal') = 'object' then
        v_rev := sync_internal.upsert_journal_row(p_workplace_id, v_payload -> 'retiredPlannedJournal', v_occ_day);
        v_new_revisions := v_new_revisions || jsonb_build_object('journal:' || (v_payload -> 'retiredPlannedJournal' ->> 'id'), v_rev);
        v_entities := jsonb_set(v_entities, '{journals}', (v_entities -> 'journals') || jsonb_build_array(v_payload -> 'retiredPlannedJournal'), true);
      end if;
      for v_elem in select * from jsonb_array_elements(coalesce(v_payload -> 'additionalSkippedJournals', '[]'::jsonb)) loop
        v_rev := sync_internal.upsert_journal_row(p_workplace_id, v_elem, null);
        v_new_revisions := v_new_revisions || jsonb_build_object('journal:' || (v_elem ->> 'id'), v_rev);
        v_entities := jsonb_set(v_entities, '{journals}', (v_entities -> 'journals') || jsonb_build_array(v_elem), true);
      end loop;
      if v_payload -> 'journal' is not null and jsonb_typeof(v_payload -> 'journal') = 'object' then
        v_rev := sync_internal.upsert_journal_row(p_workplace_id, v_payload -> 'journal', v_occ_day);
        v_new_revisions := v_new_revisions || jsonb_build_object('journal:' || (v_payload -> 'journal' ->> 'id'), v_rev);
        v_entities := jsonb_set(v_entities, '{journals}', (v_entities -> 'journals') || jsonb_build_array(v_payload -> 'journal'), true);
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
      if coalesce(v_payload -> 'plannedPayment' ->> 'id', v_plan_id) is not null
         and (
           v_payload -> 'journal' is null
           or jsonb_typeof(v_payload -> 'journal') <> 'object'
           or (v_payload -> 'journal' ->> 'deletedAt') is null
         ) then
        v_cursor_res := sync_internal.advance_planned_payment_cursor(
          p_workplace_id,
          coalesce(v_payload -> 'plannedPayment' ->> 'id', v_plan_id),
          v_occ_day,
          v_payload -> 'plannedPayment',
          v_now_ms
        );
        if coalesce((v_cursor_res ->> 'changed')::boolean, false) then
          v_new_revisions := v_new_revisions || jsonb_build_object(
            'planned_payment:' || coalesce(v_payload -> 'plannedPayment' ->> 'id', v_plan_id),
            (v_cursor_res ->> 'revision')::integer
          );
          v_entities := v_entities || jsonb_build_object(
            'plannedPayments', jsonb_build_array(v_cursor_res -> 'plannedPayment')
          );
        end if;
      end if;
      v_entities := v_entities || jsonb_build_object(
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
  v_sqlstate text;
  v_conflict_id text;
  v_agg_state jsonb;
  v_last_seq bigint;
  v_now_ms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
begin
  if p_client_schema_version is null then
    raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: clientSchemaVersion invalid';
  end if;
  perform sync_internal.assert_sync_client_compatibility(p_contract_version, p_client_schema_version);
  if p_actions is null or jsonb_typeof(p_actions) <> 'array' or jsonb_array_length(p_actions) = 0 then
    raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: actions must be a non-empty array';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('workplace_sync:' || p_workplace_id::text));
  v_user_id := sync_internal.require_active_workplace_owner(p_workplace_id, p_origin_device_id);

  for v_action in select * from jsonb_array_elements(p_actions) loop
    begin
      v_res := sync_internal.process_single_workplace_action(
        p_workplace_id, v_user_id, p_origin_device_id, v_action
      );
      v_results := v_results || jsonb_build_array(v_res);
    exception when others then
      get stacked diagnostics v_err_msg = message_text, v_sqlstate = returned_sqlstate;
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
      elsif v_sqlstate in ('22023', '23502', '23503', '23514') or v_err_msg like 'INVALID_ACTION_PAYLOAD:%' then
        v_res := jsonb_build_object(
          'actionId', v_action ->> 'actionId',
          'status', 'rejected_validation',
          'errorCode', 'INVALID_ACTION_PAYLOAD',
          'errorMessage', v_err_msg
        );
        v_results := v_results || jsonb_build_array(v_res);
      else
        raise;
      end if;
    end;
  end loop;

  return jsonb_build_object(
    'contractVersion', 'workplace-sync.v1',
    'workplaceId', p_workplace_id,
    'results', v_results
  );
end $$;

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
  v_user_id := sync_internal.require_active_workplace_owner(p_workplace_id, p_origin_device_id);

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

-- Realtime receives only data-free wake-up hints; full events retain device-gated RLS.
create table public.workplace_sync_hints (
  workplace_id uuid not null references public.workplaces(id) on delete cascade,
  server_seq bigint not null check (server_seq >= 1),
  created_at timestamptz not null default now(),
  primary key (workplace_id, server_seq)
);
alter table public.workplace_sync_hints enable row level security;
revoke all on public.workplace_sync_hints from public, anon, authenticated;
grant select on public.workplace_sync_hints to authenticated;

-- Realtime connections cannot supply the per-device request header used by the full feed.
create function public.sync_policy_owned_active_hint(p_workplace_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select sync_internal.is_workplace_owner(sync_internal.current_user_id(), p_workplace_id)
    and exists (select 1 from public.workplaces w where w.id = p_workplace_id and w.lifecycle_status = 'active')
$$;
revoke all on function public.sync_policy_owned_active_hint(uuid) from public, anon;
grant execute on function public.sync_policy_owned_active_hint(uuid) to authenticated;
create policy owned_active_read on public.workplace_sync_hints for select to authenticated
  using (public.sync_policy_owned_active_hint(workplace_id));

create function sync_internal.emit_workplace_sync_hint() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.workplace_sync_hints (workplace_id, server_seq, created_at)
  values (new.workplace_id, new.server_seq, new.created_at);
  return new;
end $$;
create trigger emit_workplace_sync_hint after insert on public.workplace_sync_events
  for each row execute function sync_internal.emit_workplace_sync_hint();

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'workplace_sync_hints'
    ) then
      alter publication supabase_realtime add table public.workplace_sync_hints;
    end if;
  end if;
end $$;
