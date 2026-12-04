-- PR 9b: Cloud Workplace deletion lifecycle (active / deletion_pending),
-- 30-day retention lock, Owner restore before server deadline, and scheduled permanent purge.

-- 1. Model cloud Workplace lifecycle explicitly with server-clock timestamps.
alter table public.workplaces
  add column if not exists lifecycle_status text not null default 'active'
    check (lifecycle_status in ('active', 'deletion_pending')),
  add column if not exists deletion_requested_at timestamptz,
  add column if not exists deletion_expires_at timestamptz,
  add column if not exists deletion_requested_by_device_id uuid references public.devices(id);

alter table public.workplaces
  drop constraint if exists chk_workplaces_lifecycle_timestamps;

alter table public.workplaces
  add constraint chk_workplaces_lifecycle_timestamps check (
    (
      lifecycle_status = 'active'
      and deletion_requested_at is null
      and deletion_expires_at is null
      and deletion_requested_by_device_id is null
    )
    or (
      lifecycle_status = 'deletion_pending'
      and deletion_requested_at is not null
      and deletion_expires_at is not null
      and deletion_expires_at > deletion_requested_at
    )
  );

create index if not exists idx_workplaces_deletion_expires
  on public.workplaces (deletion_expires_at asc)
  where lifecycle_status = 'deletion_pending';

-- 2. Internal helper enforcing active-only access for sync, snapshot, and normal Workplace access.
create or replace function sync_internal.require_active_workplace_owner(
  p_workplace_id uuid,
  p_origin_device_id uuid
) returns uuid language plpgsql stable security definer set search_path = '' as $$
declare
  v_user_id uuid;
  v_status text;
  v_expires_at timestamptz;
  v_expires_ms bigint;
begin
  v_user_id := sync_internal.require_workplace_owner(p_workplace_id, p_origin_device_id);

  select lifecycle_status, deletion_expires_at
  into v_status, v_expires_at
  from public.workplaces
  where id = p_workplace_id;

  if not found then
    raise exception using errcode = '42501', message = 'WORKPLACE_ACCESS_DENIED';
  end if;

  if v_status = 'deletion_pending' then
    v_expires_ms := (extract(epoch from v_expires_at) * 1000)::bigint;
    if v_expires_at <= now() then
      raise exception using errcode = 'P0001', message = 'WORKPLACE_DELETION_EXPIRED:' || v_expires_ms::text;
    end if;
    raise exception using errcode = 'P0001', message = 'WORKPLACE_DELETION_PENDING:' || v_expires_ms::text;
  end if;

  return v_user_id;
end $$;

-- 3. Enforce active-only access in RLS policy wrapper so direct table/Realtime reads
--    cannot read a Workplace that is pending cloud deletion.
create or replace function public.sync_policy_owned_workplace(p_workplace_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select
    public.sync_policy_active_device()
    and sync_internal.is_workplace_owner(sync_internal.current_user_id(), p_workplace_id)
    and exists (
      select 1
      from public.workplaces w
      where w.id = p_workplace_id
        and w.lifecycle_status = 'active'
    )
$$;

-- 4. Hide pending-deletion Workplaces from normal new-device selection.
create or replace function public.list_owned_workplaces(
  p_contract_version text,
  p_origin_device_id uuid,
  p_client_schema_version integer default null,
  p_client_app_version text default null
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_user_id uuid;
  v_workplaces jsonb;
begin
  if p_contract_version is distinct from 'workplace-sync.v1' then
    raise exception using errcode = '22023', message = 'CONTRACT_VERSION_UNSUPPORTED';
  end if;
  v_user_id := sync_internal.require_enrolled_device(p_origin_device_id);

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'workplaceId', w.id,
        'name', w.name,
        'icon', w.icon,
        'defaultCurrencyCode', w.default_currency_code,
        'updatedAt', w.updated_at_ms,
        'currentCheckpoint', w.current_checkpoint,
        'publishedAt', w.published_at_ms
      ) order by w.updated_at_ms desc, w.id asc
    ),
    '[]'::jsonb
  )
  into v_workplaces
  from public.workplaces w
  join public.workplace_memberships m on m.workplace_id = w.id
  where m.user_id = v_user_id
    and m.role = 'owner'
    and w.lifecycle_status = 'active';

  return jsonb_build_object('contractVersion', 'workplace-sync.v1', 'workplaces', v_workplaces);
end $$;

-- 5. Enforce pending-deletion lock in authorize_workplace_access.
create or replace function public.authorize_workplace_access(
  p_contract_version text,
  p_workplace_id uuid,
  p_origin_device_id uuid
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_user_id uuid;
begin
  if p_contract_version is distinct from 'workplace-sync.v1' then
    raise exception using errcode = '22023', message = 'CONTRACT_VERSION_UNSUPPORTED';
  end if;
  v_user_id := sync_internal.require_active_workplace_owner(p_workplace_id, p_origin_device_id);
  return jsonb_build_object(
    'contractVersion', 'workplace-sync.v1',
    'workplaceId', p_workplace_id,
    'actingUserId', v_user_id,
    'originDeviceId', p_origin_device_id,
    'role', 'owner'
  );
end $$;

-- 6. Enforce pending-deletion lock in begin_workplace_publish and finalize_workplace_publish.
create or replace function public.begin_workplace_publish(
  p_contract_version text,
  p_origin_device_id uuid,
  p_idempotency_key text,
  p_client_schema_version integer,
  p_client_app_version text,
  p_client_published_at_ms bigint,
  p_workplace jsonb,
  p_workplace_settings jsonb,
  p_expected_chunk_count integer
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user_id uuid;
  v_workplace_id uuid;
  v_existing sync_internal.publish_sessions%rowtype;
  v_existing_wp public.workplaces%rowtype;
  v_session_id uuid;
  v_expires_ms bigint;
begin
  if p_contract_version is distinct from 'workplace-sync.v1' then
    raise exception using errcode = '22023', message = 'CONTRACT_VERSION_UNSUPPORTED';
  end if;
  v_user_id := sync_internal.require_enrolled_device(p_origin_device_id);
  if p_idempotency_key is null or trim(p_idempotency_key) = '' then
    raise exception using errcode = '22023', message = 'INVALID_SNAPSHOT_PAYLOAD: idempotencyKey required';
  end if;
  if p_client_schema_version is null or p_client_schema_version < 1 then
    raise exception using errcode = '22023', message = 'INVALID_SNAPSHOT_PAYLOAD: clientSchemaVersion invalid';
  end if;
  if p_client_app_version is null or trim(p_client_app_version) = '' then
    raise exception using errcode = '22023', message = 'INVALID_SNAPSHOT_PAYLOAD: clientAppVersion required';
  end if;
  if p_client_published_at_ms is null or p_client_published_at_ms < 0 then
    raise exception using errcode = '22023', message = 'INVALID_SNAPSHOT_PAYLOAD: clientPublishedAt invalid';
  end if;
  if p_expected_chunk_count is null or p_expected_chunk_count < 1 then
    raise exception using errcode = '22023', message = 'INVALID_SNAPSHOT_PAYLOAD: expectedChunkCount must be >= 1';
  end if;

  perform sync_internal.assert_allowed_keys(
    p_workplace,
    array['id','name','icon','defaultCurrencyCode','createdAt','updatedAt'],
    'workplace'
  );
  perform sync_internal.assert_allowed_keys(
    p_workplace_settings,
    array['workplaceId','autoSettlePeopleBalances','automaticTransactionCapture','openCaptureMerchants','captureDescriptionDefaults','captureCategoryDefaults','dismissedPatternIds','accountMatcherSuppressions','safeToSpendDays'],
    'workplaceSettings'
  );

  begin
    v_workplace_id := (p_workplace ->> 'id')::uuid;
  exception when invalid_text_representation then
    raise exception using errcode = '22023', message = 'INVALID_SNAPSHOT_PAYLOAD: workplace.id must be a UUID';
  end;
  if v_workplace_id is null or coalesce(p_workplace_settings ->> 'workplaceId', '') <> v_workplace_id::text then
    raise exception using errcode = '22023', message = 'INVALID_SNAPSHOT_PAYLOAD: workplaceSettings.workplaceId mismatch';
  end if;
  if coalesce(trim(p_workplace ->> 'name'), '') = '' or coalesce(trim(p_workplace ->> 'defaultCurrencyCode'), '') = '' then
    raise exception using errcode = '22023', message = 'INVALID_SNAPSHOT_PAYLOAD: workplace name and defaultCurrencyCode required';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('publish:' || v_user_id::text || ':' || p_idempotency_key));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('workplace_sync:' || v_workplace_id::text));

  select * into v_existing_wp from public.workplaces where id = v_workplace_id;
  if found and v_existing_wp.lifecycle_status = 'deletion_pending' then
    if sync_internal.is_workplace_owner(v_user_id, v_workplace_id) then
      v_expires_ms := (extract(epoch from v_existing_wp.deletion_expires_at) * 1000)::bigint;
      if v_existing_wp.deletion_expires_at <= now() then
        raise exception using errcode = 'P0001', message = 'WORKPLACE_DELETION_EXPIRED:' || v_expires_ms::text;
      end if;
      raise exception using errcode = 'P0001', message = 'WORKPLACE_DELETION_PENDING:' || v_expires_ms::text;
    end if;
    raise exception using errcode = '23505', message = 'WORKPLACE_ALREADY_PUBLISHED';
  end if;

  select * into v_existing
  from sync_internal.publish_sessions
  where user_id = v_user_id and idempotency_key = p_idempotency_key;

  if found then
    if v_existing.workplace_id <> v_workplace_id then
      raise exception using errcode = '23505', message = 'PUBLISH_IDEMPOTENCY_CONFLICT';
    end if;
    if v_existing.status = 'completed' then
      return jsonb_build_object(
        'contractVersion', 'workplace-sync.v1',
        'sessionId', v_existing.id,
        'status', 'completed',
        'workplaceId', v_existing.workplace_id,
        'result', v_existing.result_json
      );
    end if;
    update sync_internal.publish_sessions
    set origin_device_id = p_origin_device_id,
        expected_chunk_count = p_expected_chunk_count,
        workplace_payload = p_workplace,
        workplace_settings_payload = p_workplace_settings,
        status = 'staging'
    where id = v_existing.id;
    return jsonb_build_object(
      'contractVersion', 'workplace-sync.v1',
      'sessionId', v_existing.id,
      'status', 'staging',
      'workplaceId', v_existing.workplace_id
    );
  end if;

  if v_existing_wp.id is not null then
    raise exception using errcode = '23505', message = 'WORKPLACE_ALREADY_PUBLISHED';
  end if;

  insert into sync_internal.publish_sessions (
    idempotency_key, user_id, origin_device_id, workplace_id,
    contract_version, client_schema_version, client_app_version,
    client_published_at_ms, expected_chunk_count,
    workplace_payload, workplace_settings_payload, status
  ) values (
    p_idempotency_key, v_user_id, p_origin_device_id, v_workplace_id,
    p_contract_version, p_client_schema_version, p_client_app_version,
    p_client_published_at_ms, p_expected_chunk_count,
    p_workplace, p_workplace_settings, 'staging'
  ) returning id into v_session_id;

  return jsonb_build_object(
    'contractVersion', 'workplace-sync.v1',
    'sessionId', v_session_id,
    'status', 'staging',
    'workplaceId', v_workplace_id
  );
end $$;

create or replace function public.finalize_workplace_publish(
  p_contract_version text,
  p_origin_device_id uuid,
  p_session_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user_id uuid;
  v_session sync_internal.publish_sessions%rowtype;
  v_existing_wp public.workplaces%rowtype;
  v_chunk_count integer;
  v_now_ms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  v_expires_ms bigint;
  v_wp jsonb;
  v_revisions jsonb := '{}'::jsonb;
  v_audit_ids jsonb := '[]'::jsonb;
  v_result jsonb;
  v_unbalanced_journal text;
  v_bad_ref text;
begin
  if p_contract_version is distinct from 'workplace-sync.v1' then
    raise exception using errcode = '22023', message = 'CONTRACT_VERSION_UNSUPPORTED';
  end if;
  v_user_id := sync_internal.require_enrolled_device(p_origin_device_id);

  select * into v_session
  from sync_internal.publish_sessions
  where id = p_session_id and user_id = v_user_id
  for update;

  if not found then
    raise exception using errcode = '42501', message = 'PUBLISH_SESSION_NOT_FOUND';
  end if;
  if v_session.origin_device_id <> p_origin_device_id then
    raise exception using errcode = '42501', message = 'DEVICE_NOT_ENROLLED';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('workplace_sync:' || v_session.workplace_id::text));

  select * into v_existing_wp from public.workplaces where id = v_session.workplace_id;
  if found and v_existing_wp.lifecycle_status = 'deletion_pending' then
    if sync_internal.is_workplace_owner(v_user_id, v_session.workplace_id) then
      v_expires_ms := (extract(epoch from v_existing_wp.deletion_expires_at) * 1000)::bigint;
      if v_existing_wp.deletion_expires_at <= now() then
        raise exception using errcode = 'P0001', message = 'WORKPLACE_DELETION_EXPIRED:' || v_expires_ms::text;
      end if;
      raise exception using errcode = 'P0001', message = 'WORKPLACE_DELETION_PENDING:' || v_expires_ms::text;
    end if;
    raise exception using errcode = '23505', message = 'WORKPLACE_ALREADY_PUBLISHED';
  end if;

  if v_session.status = 'completed' then
    return v_session.result_json;
  end if;

  select count(*) into v_chunk_count
  from sync_internal.publish_session_chunks
  where session_id = v_session.id;

  if v_chunk_count <> v_session.expected_chunk_count then
    raise exception using errcode = '22023', message = 'INCOMPLETE_PUBLISH_SNAPSHOT';
  end if;

  if v_existing_wp.id is not null then
    raise exception using errcode = '23505', message = 'WORKPLACE_ALREADY_PUBLISHED';
  end if;

  v_wp := v_session.workplace_payload;

  insert into public.workplaces (
    id, name, icon, default_currency_code,
    revision, current_checkpoint,
    published_by_device_id, published_at_ms,
    created_at_ms, updated_at_ms,
    lifecycle_status
  ) values (
    v_session.workplace_id,
    v_wp ->> 'name',
    coalesce(nullif(v_wp ->> 'icon', ''), 'briefcase'),
    v_wp ->> 'defaultCurrencyCode',
    1,
    1,
    p_origin_device_id,
    v_now_ms,
    (v_wp ->> 'createdAt')::bigint,
    (v_wp ->> 'updatedAt')::bigint,
    'active'
  );

  insert into public.workplace_memberships (workplace_id, user_id, role)
  values (v_session.workplace_id, v_user_id, 'owner');

  insert into public.workplace_settings (workplace_id, settings_json, revision, updated_at_ms)
  values (v_session.workplace_id, v_session.workplace_settings_payload, 1, v_now_ms);

  insert into public.workplace_accounts (
    workplace_id, id, name, account_type, account_subtype, currency_code,
    parent_account_id, description, icon, color, order_num,
    reconciled_at_ms, archived_at_ms, created_at_ms, updated_at_ms, deleted_at_ms, revision
  )
  select
    v_session.workplace_id,
    r ->> 'id', r ->> 'name', r ->> 'accountType', r ->> 'accountSubtype', r ->> 'currencyCode',
    r ->> 'parentAccountId', r ->> 'description', r ->> 'icon', r ->> 'color',
    (r ->> 'orderNum')::double precision,
    (r ->> 'reconciledAt')::bigint, (r ->> 'archivedAt')::bigint,
    (r ->> 'createdAt')::bigint, (r ->> 'updatedAt')::bigint, (r ->> 'deletedAt')::bigint, 1
  from sync_internal.publish_session_chunks c,
       lateral jsonb_array_elements(c.records) r
  where c.session_id = v_session.id and c.entity_type = 'accounts';

  insert into public.workplace_account_metadata (
    workplace_id, id, account_id, statement_day, due_day,
    minimum_payment_amount, minimum_balance_amount, credit_limit_amount,
    apr_bps, emi_day, loan_tenure_months, autopay_enabled, grace_period_days,
    pay_from_account_id, min_payment_only, minimum_payment_percent, notes,
    created_at_ms, updated_at_ms
  )
  select
    v_session.workplace_id,
    r ->> 'id', r ->> 'accountId', (r ->> 'statementDay')::integer, (r ->> 'dueDay')::integer,
    (r ->> 'minimumPaymentAmount')::double precision, (r ->> 'minimumBalanceAmount')::double precision,
    (r ->> 'creditLimitAmount')::double precision, (r ->> 'aprBps')::integer,
    (r ->> 'emiDay')::integer, (r ->> 'loanTenureMonths')::integer,
    (r ->> 'autopayEnabled')::boolean, (r ->> 'gracePeriodDays')::integer,
    r ->> 'payFromAccountId', (r ->> 'minPaymentOnly')::boolean,
    (r ->> 'minimumPaymentPercent')::double precision, r ->> 'notes',
    (r ->> 'createdAt')::bigint, (r ->> 'updatedAt')::bigint
  from sync_internal.publish_session_chunks c,
       lateral jsonb_array_elements(c.records) r
  where c.session_id = v_session.id and c.entity_type = 'accountMetadata';

  insert into public.workplace_account_matchers (
    workplace_id, id, account_id, definition_json, conditions_key,
    is_enabled, provenance, created_at_ms, updated_at_ms, revision
  )
  select
    v_session.workplace_id,
    r ->> 'id', r ->> 'accountId', r ->> 'definitionJson', r ->> 'conditionsKey',
    (r ->> 'isEnabled')::boolean, r ->> 'provenance',
    (r ->> 'createdAt')::bigint, (r ->> 'updatedAt')::bigint, 1
  from sync_internal.publish_session_chunks c,
       lateral jsonb_array_elements(c.records) r
  where c.session_id = v_session.id and c.entity_type = 'accountMatchers';

  insert into public.workplace_budgets (
    workplace_id, id, name, amount, currency_code, start_month,
    interval_type, interval_n, start_date_ms, recurrence_day, recurrence_month,
    active, asset_account_ids, created_at_ms, updated_at_ms, revision
  )
  select
    v_session.workplace_id,
    r ->> 'id', r ->> 'name', (r ->> 'amount')::double precision, r ->> 'currencyCode',
    r ->> 'startMonth', r ->> 'intervalType', (r ->> 'intervalN')::integer,
    (r ->> 'startDate')::bigint, (r ->> 'recurrenceDay')::integer, (r ->> 'recurrenceMonth')::integer,
    (r ->> 'active')::boolean, coalesce(r -> 'assetAccountIds', '[]'::jsonb),
    (r ->> 'createdAt')::bigint, (r ->> 'updatedAt')::bigint, 1
  from sync_internal.publish_session_chunks c,
       lateral jsonb_array_elements(c.records) r
  where c.session_id = v_session.id and c.entity_type = 'budgets';

  insert into public.workplace_budget_scopes (
    workplace_id, id, budget_id, account_id, created_at_ms, updated_at_ms
  )
  select
    v_session.workplace_id,
    r ->> 'id', r ->> 'budgetId', r ->> 'accountId',
    (r ->> 'createdAt')::bigint, (r ->> 'updatedAt')::bigint
  from sync_internal.publish_session_chunks c,
       lateral jsonb_array_elements(c.records) r
  where c.session_id = v_session.id and c.entity_type = 'budgetScopes';

  insert into public.workplace_planned_payments (
    workplace_id, id, name, description, amount, currency_code, fx_mode,
    destination_amount, from_account_id, to_account_id, interval_n, interval_type,
    start_date_ms, end_date_ms, next_occurrence_ms, status, is_auto_post,
    recurrence_day, recurrence_month, created_at_ms, updated_at_ms, deleted_at_ms, revision
  )
  select
    v_session.workplace_id,
    r ->> 'id', r ->> 'name', r ->> 'description', (r ->> 'amount')::double precision,
    r ->> 'currencyCode', r ->> 'fxMode', (r ->> 'destinationAmount')::double precision,
    r ->> 'fromAccountId', r ->> 'toAccountId', (r ->> 'intervalN')::integer, r ->> 'intervalType',
    (r ->> 'startDate')::bigint, (r ->> 'endDate')::bigint, (r ->> 'nextOccurrence')::bigint,
    r ->> 'status', (r ->> 'isAutoPost')::boolean,
    (r ->> 'recurrenceDay')::integer, (r ->> 'recurrenceMonth')::integer,
    (r ->> 'createdAt')::bigint, (r ->> 'updatedAt')::bigint, (r ->> 'deletedAt')::bigint, 1
  from sync_internal.publish_session_chunks c,
       lateral jsonb_array_elements(c.records) r
  where c.session_id = v_session.id and c.entity_type = 'plannedPayments';

  insert into public.workplace_journals (
    workplace_id, id, journal_date_ms, description, notes, currency_code, status,
    original_journal_id, reversing_journal_id, planned_payment_id,
    total_amount, transaction_count, display_type,
    created_at_ms, updated_at_ms, deleted_at_ms, revision
  )
  select
    v_session.workplace_id,
    r ->> 'id', (r ->> 'journalDate')::bigint, r ->> 'description', r ->> 'notes',
    r ->> 'currencyCode', r ->> 'status', r ->> 'originalJournalId', r ->> 'reversingJournalId',
    r ->> 'plannedPaymentId', (r ->> 'totalAmount')::double precision,
    (r ->> 'transactionCount')::integer, r ->> 'displayType',
    (r ->> 'createdAt')::bigint, (r ->> 'updatedAt')::bigint, (r ->> 'deletedAt')::bigint, 1
  from sync_internal.publish_session_chunks c,
       lateral jsonb_array_elements(c.records) r
  where c.session_id = v_session.id and c.entity_type = 'journals';

  insert into public.workplace_transactions (
    workplace_id, id, journal_id, account_id, amount, transaction_type,
    currency_code, transaction_date_ms, notes, exchange_rate,
    created_at_ms, updated_at_ms, deleted_at_ms
  )
  select
    v_session.workplace_id,
    r ->> 'id', r ->> 'journalId', r ->> 'accountId', (r ->> 'amount')::double precision,
    r ->> 'transactionType', r ->> 'currencyCode', (r ->> 'transactionDate')::bigint,
    r ->> 'notes', (r ->> 'exchangeRate')::double precision,
    (r ->> 'createdAt')::bigint, (r ->> 'updatedAt')::bigint, (r ->> 'deletedAt')::bigint
  from sync_internal.publish_session_chunks c,
       lateral jsonb_array_elements(c.records) r
  where c.session_id = v_session.id and c.entity_type = 'transactions';

  insert into public.workplace_journal_metadata (
    workplace_id, id, journal_id, import_source, original_sms_id, metadata_json,
    reference_number, capture_review_state, has_historical_sms_evidence,
    created_at_ms, updated_at_ms
  )
  select
    v_session.workplace_id,
    r ->> 'id', r ->> 'journalId', r ->> 'importSource', r ->> 'originalSmsId',
    r ->> 'metadataJson', r ->> 'referenceNumber', r ->> 'captureReviewState',
    (r ->> 'hasHistoricalSmsEvidence')::boolean,
    (r ->> 'createdAt')::bigint, (r ->> 'updatedAt')::bigint
  from sync_internal.publish_session_chunks c,
       lateral jsonb_array_elements(c.records) r
  where c.session_id = v_session.id and c.entity_type = 'journalMetadata';

  insert into public.workplace_people (
    workplace_id, id, name, notes, icon, color, default_currency_code,
    payment_handle, phone, email, is_pinned, archived_at_ms,
    created_at_ms, updated_at_ms, deleted_at_ms, revision
  )
  select
    v_session.workplace_id,
    r ->> 'id', r ->> 'name', r ->> 'notes', r ->> 'icon', r ->> 'color',
    r ->> 'defaultCurrencyCode', r ->> 'paymentHandle', r ->> 'phone', r ->> 'email',
    (r ->> 'isPinned')::boolean, (r ->> 'archivedAt')::bigint,
    (r ->> 'createdAt')::bigint, (r ->> 'updatedAt')::bigint, (r ->> 'deletedAt')::bigint, 1
  from sync_internal.publish_session_chunks c,
       lateral jsonb_array_elements(c.records) r
  where c.session_id = v_session.id and c.entity_type = 'people';

  insert into public.workplace_person_accounts (
    workplace_id, id, person_id, account_id, created_at_ms, updated_at_ms, deleted_at_ms, revision
  )
  select
    v_session.workplace_id,
    r ->> 'id', r ->> 'personId', r ->> 'accountId',
    (r ->> 'createdAt')::bigint, (r ->> 'updatedAt')::bigint, (r ->> 'deletedAt')::bigint, 1
  from sync_internal.publish_session_chunks c,
       lateral jsonb_array_elements(c.records) r
  where c.session_id = v_session.id and c.entity_type = 'personAccounts';

  insert into public.workplace_open_items (
    workplace_id, id, person_id, originating_journal_id, account_id,
    direction, original_amount, currency_code, created_at_ms, updated_at_ms, deleted_at_ms
  )
  select
    v_session.workplace_id,
    r ->> 'id', r ->> 'personId', r ->> 'originatingJournalId', r ->> 'accountId',
    r ->> 'direction', (r ->> 'originalAmount')::double precision, r ->> 'currencyCode',
    (r ->> 'createdAt')::bigint, (r ->> 'updatedAt')::bigint, (r ->> 'deletedAt')::bigint
  from sync_internal.publish_session_chunks c,
       lateral jsonb_array_elements(c.records) r
  where c.session_id = v_session.id and c.entity_type = 'openItems';

  insert into public.workplace_settlement_allocations (
    workplace_id, id, person_id, open_item_id, settlement_journal_id, account_id,
    allocation_kind, amount, is_active, created_at_ms, updated_at_ms, deleted_at_ms
  )
  select
    v_session.workplace_id,
    r ->> 'id', r ->> 'personId', r ->> 'openItemId', r ->> 'settlementJournalId',
    r ->> 'accountId', r ->> 'allocationKind', (r ->> 'amount')::double precision,
    (r ->> 'isActive')::boolean,
    (r ->> 'createdAt')::bigint, (r ->> 'updatedAt')::bigint, (r ->> 'deletedAt')::bigint
  from sync_internal.publish_session_chunks c,
       lateral jsonb_array_elements(c.records) r
  where c.session_id = v_session.id and c.entity_type = 'settlementAllocations';

  insert into public.workplace_transaction_inbox_records (
    workplace_id, id, channel, device_source_id, input_date_ms, input_fingerprint,
    parse_status, parsed_amount, parsed_currency_code, parsed_merchant, parsed_account_source,
    reference_number, direction, processing_status, linked_journal_id, duplicate_journal_id,
    duplicate_confidence, parse_confidence, parse_reason, metadata_json,
    first_seen_at_ms, last_scanned_at_ms, processed_at_ms, created_at_ms, updated_at_ms, revision
  )
  select
    v_session.workplace_id,
    r ->> 'id', r ->> 'channel', r ->> 'deviceSourceId', (r ->> 'inputDate')::bigint,
    r ->> 'inputFingerprint', r ->> 'parseStatus', (r ->> 'parsedAmount')::double precision,
    r ->> 'parsedCurrencyCode', r ->> 'parsedMerchant', r ->> 'parsedAccountSource',
    r ->> 'referenceNumber', r ->> 'direction', r ->> 'processingStatus',
    r ->> 'linkedJournalId', r ->> 'duplicateJournalId',
    (r ->> 'duplicateConfidence')::double precision, (r ->> 'parseConfidence')::double precision,
    r ->> 'parseReason', r ->> 'metadataJson',
    (r ->> 'firstSeenAt')::bigint, (r ->> 'lastScannedAt')::bigint, (r ->> 'processedAt')::bigint,
    (r ->> 'createdAt')::bigint, (r ->> 'updatedAt')::bigint, 1
  from sync_internal.publish_session_chunks c,
       lateral jsonb_array_elements(c.records) r
  where c.session_id = v_session.id and c.entity_type = 'transactionInboxRecords';

  insert into public.workplace_audit_logs (
    workplace_id, id, entity_type, entity_id, action, changes,
    timestamp_ms, created_at_ms, source, event_type, correlation_id,
    acting_user_id, origin_device_id, server_accepted_at_ms, sync_action_id
  )
  select
    v_session.workplace_id,
    r ->> 'id', r ->> 'entityType', r ->> 'entityId', r ->> 'action', r ->> 'changes',
    (r ->> 'timestamp')::bigint, (r ->> 'createdAt')::bigint,
    r ->> 'source', r ->> 'eventType', r ->> 'correlationId',
    v_user_id, p_origin_device_id, v_now_ms, null
  from sync_internal.publish_session_chunks c,
       lateral jsonb_array_elements(c.records) r
  where c.session_id = v_session.id and c.entity_type = 'auditLogs';

  select t.id into v_bad_ref
  from public.workplace_transactions t
  where t.workplace_id = v_session.workplace_id
    and (
      not exists (select 1 from public.workplace_journals j where j.workplace_id = v_session.workplace_id and j.id = t.journal_id)
      or not exists (select 1 from public.workplace_accounts a where a.workplace_id = v_session.workplace_id and a.id = t.account_id)
    )
  limit 1;
  if v_bad_ref is not null then
    raise exception using errcode = '22023', message = 'INVALID_SNAPSHOT_PAYLOAD: broken transaction reference on ' || v_bad_ref;
  end if;

  select bs.id into v_bad_ref
  from public.workplace_budget_scopes bs
  where bs.workplace_id = v_session.workplace_id
    and (
      not exists (select 1 from public.workplace_budgets b where b.workplace_id = v_session.workplace_id and b.id = bs.budget_id)
      or not exists (select 1 from public.workplace_accounts a where a.workplace_id = v_session.workplace_id and a.id = bs.account_id)
    )
  limit 1;
  if v_bad_ref is not null then
    raise exception using errcode = '22023', message = 'INVALID_SNAPSHOT_PAYLOAD: broken budget scope reference on ' || v_bad_ref;
  end if;

  select pa.id into v_bad_ref
  from public.workplace_person_accounts pa
  where pa.workplace_id = v_session.workplace_id
    and (
      not exists (select 1 from public.workplace_people p where p.workplace_id = v_session.workplace_id and p.id = pa.person_id)
      or not exists (select 1 from public.workplace_accounts a where a.workplace_id = v_session.workplace_id and a.id = pa.account_id)
    )
  limit 1;
  if v_bad_ref is not null then
    raise exception using errcode = '22023', message = 'INVALID_SNAPSHOT_PAYLOAD: broken person account reference on ' || v_bad_ref;
  end if;

  select j.id into v_unbalanced_journal
  from public.workplace_journals j
  where j.workplace_id = v_session.workplace_id
    and j.deleted_at_ms is null
    and j.status = 'POSTED'
    and (
      (select count(*) from public.workplace_transactions t
       where t.workplace_id = v_session.workplace_id and t.journal_id = j.id and t.deleted_at_ms is null) < 2
      or abs(
        coalesce((
          select sum(
            case when t.transaction_type = 'DEBIT'
              then t.amount * coalesce(t.exchange_rate, 1)
              else -t.amount * coalesce(t.exchange_rate, 1)
            end
          )
          from public.workplace_transactions t
          where t.workplace_id = v_session.workplace_id and t.journal_id = j.id and t.deleted_at_ms is null
        ), 0)
      ) > 0.01
    )
  limit 1;
  if v_unbalanced_journal is not null then
    raise exception using errcode = '22023', message = 'INVALID_SNAPSHOT_PAYLOAD: unbalanced POSTED journal ' || v_unbalanced_journal;
  end if;

  select coalesce(jsonb_object_agg(k, 1), '{}'::jsonb) into v_revisions
  from (
    select 'workplace:' || v_session.workplace_id::text as k
    union all
    select 'workplace_settings:' || v_session.workplace_id::text
    union all
    select 'account:' || id from public.workplace_accounts where workplace_id = v_session.workplace_id
    union all
    select 'account_matcher:' || id from public.workplace_account_matchers where workplace_id = v_session.workplace_id
    union all
    select 'budget:' || id from public.workplace_budgets where workplace_id = v_session.workplace_id
    union all
    select 'planned_payment:' || id from public.workplace_planned_payments where workplace_id = v_session.workplace_id
    union all
    select 'journal:' || id from public.workplace_journals where workplace_id = v_session.workplace_id
    union all
    select 'person:' || id from public.workplace_people where workplace_id = v_session.workplace_id
    union all
    select 'person_account:' || id from public.workplace_person_accounts where workplace_id = v_session.workplace_id
    union all
    select 'inbox_record:' || id from public.workplace_transaction_inbox_records where workplace_id = v_session.workplace_id
  ) keys;

  select coalesce(jsonb_agg(id order by timestamp_ms asc, id asc), '[]'::jsonb) into v_audit_ids
  from public.workplace_audit_logs
  where workplace_id = v_session.workplace_id;

  v_result := jsonb_build_object(
    'contractVersion', 'workplace-sync.v1',
    'workplaceId', v_session.workplace_id,
    'ownerUserId', v_user_id,
    'publishedByDeviceId', p_origin_device_id,
    'serverAcceptedAt', v_now_ms,
    'checkpoint', 1,
    'revisions', v_revisions,
    'acceptedAuditIds', v_audit_ids
  );

  update sync_internal.publish_sessions
  set status = 'completed',
      result_json = v_result,
      completed_at = now()
  where id = v_session.id;

  delete from sync_internal.publish_session_chunks where session_id = v_session.id;

  return v_result;
end $$;

-- 7. Enforce pending-deletion lock in get_workplace_snapshot.
create or replace function public.get_workplace_snapshot(
  p_contract_version text,
  p_workplace_id uuid,
  p_origin_device_id uuid,
  p_audit_limit integer default 500,
  p_audit_cursor text default null,
  p_expected_checkpoint bigint default null
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_user_id uuid;
  v_wp public.workplaces%rowtype;
  v_settings jsonb;
  v_now_ms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  v_limit integer := greatest(1, least(coalesce(p_audit_limit, 500), 2000));
  v_cursor_ts bigint;
  v_cursor_id text;
  v_audit_rows jsonb;
  v_has_more boolean := false;
  v_next_cursor text := null;
  v_revisions jsonb;
begin
  if p_contract_version is distinct from 'workplace-sync.v1' then
    raise exception using errcode = '22023', message = 'CONTRACT_VERSION_UNSUPPORTED';
  end if;
  v_user_id := sync_internal.require_active_workplace_owner(p_workplace_id, p_origin_device_id);

  select * into v_wp from public.workplaces where id = p_workplace_id;
  if not found then
    raise exception using errcode = '42501', message = 'WORKPLACE_ACCESS_DENIED';
  end if;
  if p_expected_checkpoint is not null and v_wp.current_checkpoint <> p_expected_checkpoint then
    raise exception using errcode = '40001', message = 'SNAPSHOT_CHECKPOINT_CHANGED';
  end if;

  if p_audit_cursor is not null then
    v_cursor_ts := split_part(p_audit_cursor, ':', 1)::bigint;
    v_cursor_id := substring(p_audit_cursor from position(':' in p_audit_cursor) + 1);
  end if;

  with paged as (
    select
      id, workplace_id, entity_type, entity_id, action, changes,
      timestamp_ms, created_at_ms, source, event_type, correlation_id
    from public.workplace_audit_logs
    where workplace_id = p_workplace_id
      and (
        p_audit_cursor is null
        or (timestamp_ms, id) > (v_cursor_ts, v_cursor_id)
      )
    order by timestamp_ms asc, id asc
    limit v_limit + 1
  ),
  trimmed as (
    select * from paged order by timestamp_ms asc, id asc limit v_limit
  )
  select
    coalesce(jsonb_agg(jsonb_build_object(
      'id', id,
      'workplaceId', workplace_id,
      'entityType', entity_type,
      'entityId', entity_id,
      'action', action,
      'changes', changes,
      'timestamp', timestamp_ms,
      'createdAt', created_at_ms,
      'source', source,
      'eventType', event_type,
      'correlationId', correlation_id
    ) order by timestamp_ms asc, id asc), '[]'::jsonb),
    (select count(*) from paged) > v_limit,
    (select timestamp_ms::text || ':' || id from trimmed order by timestamp_ms desc, id desc limit 1)
  into v_audit_rows, v_has_more, v_next_cursor
  from trimmed;

  if not v_has_more then
    v_next_cursor := null;
  end if;

  if p_audit_cursor is not null then
    return jsonb_build_object(
      'contractVersion', 'workplace-sync.v1',
      'workplaceId', v_wp.id,
      'checkpoint', v_wp.current_checkpoint,
      'auditLogs', v_audit_rows,
      'hasMoreAuditLogs', v_has_more,
      'nextAuditCursor', v_next_cursor
    );
  end if;

  select settings_json into v_settings from public.workplace_settings where workplace_id = p_workplace_id;

  select coalesce(jsonb_object_agg(k, rev), '{}'::jsonb) into v_revisions
  from (
    select 'workplace:' || v_wp.id::text as k, v_wp.revision as rev
    union all
    select 'workplace_settings:' || workplace_id::text, revision from public.workplace_settings where workplace_id = p_workplace_id
    union all
    select 'account:' || id, revision from public.workplace_accounts where workplace_id = p_workplace_id
    union all
    select 'account_matcher:' || id, revision from public.workplace_account_matchers where workplace_id = p_workplace_id
    union all
    select 'budget:' || id, revision from public.workplace_budgets where workplace_id = p_workplace_id
    union all
    select 'planned_payment:' || id, revision from public.workplace_planned_payments where workplace_id = p_workplace_id
    union all
    select 'journal:' || id, revision from public.workplace_journals where workplace_id = p_workplace_id
    union all
    select 'person:' || id, revision from public.workplace_people where workplace_id = p_workplace_id
    union all
    select 'person_account:' || id, revision from public.workplace_person_accounts where workplace_id = p_workplace_id
    union all
    select 'inbox_record:' || id, revision from public.workplace_transaction_inbox_records where workplace_id = p_workplace_id
  ) revs;

  return jsonb_build_object(
    'contractVersion', 'workplace-sync.v1',
    'workplaceId', v_wp.id,
    'checkpoint', v_wp.current_checkpoint,
    'serverSnapshotAt', v_now_ms,
    'revisions', v_revisions,
    'snapshot', jsonb_build_object(
      'workplace', jsonb_build_object(
        'id', v_wp.id,
        'name', v_wp.name,
        'icon', v_wp.icon,
        'defaultCurrencyCode', v_wp.default_currency_code,
        'createdAt', v_wp.created_at_ms,
        'updatedAt', v_wp.updated_at_ms
      ),
      'workplaceSettings', v_settings,
      'accounts', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', id, 'workplaceId', workplace_id, 'name', name,
          'accountType', account_type, 'accountSubtype', account_subtype,
          'currencyCode', currency_code, 'parentAccountId', parent_account_id,
          'description', description, 'icon', icon, 'color', color,
          'orderNum', order_num, 'reconciledAt', reconciled_at_ms,
          'archivedAt', archived_at_ms, 'createdAt', created_at_ms,
          'updatedAt', updated_at_ms, 'deletedAt', deleted_at_ms
        ) order by created_at_ms asc, id asc)
        from public.workplace_accounts where workplace_id = p_workplace_id
      ), '[]'::jsonb),
      'accountMetadata', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', id, 'workplaceId', workplace_id, 'accountId', account_id,
          'statementDay', statement_day, 'dueDay', due_day,
          'minimumPaymentAmount', minimum_payment_amount,
          'minimumBalanceAmount', minimum_balance_amount,
          'creditLimitAmount', credit_limit_amount, 'aprBps', apr_bps,
          'emiDay', emi_day, 'loanTenureMonths', loan_tenure_months,
          'autopayEnabled', autopay_enabled, 'gracePeriodDays', grace_period_days,
          'payFromAccountId', pay_from_account_id, 'minPaymentOnly', min_payment_only,
          'minimumPaymentPercent', minimum_payment_percent, 'notes', notes,
          'createdAt', created_at_ms, 'updatedAt', updated_at_ms
        ) order by created_at_ms asc, id asc)
        from public.workplace_account_metadata where workplace_id = p_workplace_id
      ), '[]'::jsonb),
      'accountMatchers', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', id, 'workplaceId', workplace_id, 'accountId', account_id,
          'definitionJson', definition_json, 'conditionsKey', conditions_key,
          'isEnabled', is_enabled, 'provenance', provenance,
          'createdAt', created_at_ms, 'updatedAt', updated_at_ms
        ) order by created_at_ms asc, id asc)
        from public.workplace_account_matchers where workplace_id = p_workplace_id
      ), '[]'::jsonb),
      'budgets', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', id, 'workplaceId', workplace_id, 'name', name,
          'amount', amount, 'currencyCode', currency_code,
          'startMonth', start_month, 'intervalType', interval_type,
          'intervalN', interval_n, 'startDate', start_date_ms,
          'recurrenceDay', recurrence_day, 'recurrenceMonth', recurrence_month,
          'active', active, 'assetAccountIds', asset_account_ids,
          'createdAt', created_at_ms, 'updatedAt', updated_at_ms
        ) order by created_at_ms asc, id asc)
        from public.workplace_budgets where workplace_id = p_workplace_id
      ), '[]'::jsonb),
      'budgetScopes', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', id, 'workplaceId', workplace_id, 'budgetId', budget_id,
          'accountId', account_id, 'createdAt', created_at_ms, 'updatedAt', updated_at_ms
        ) order by created_at_ms asc, id asc)
        from public.workplace_budget_scopes where workplace_id = p_workplace_id
      ), '[]'::jsonb),
      'plannedPayments', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', id, 'workplaceId', workplace_id, 'name', name,
          'description', description, 'amount', amount, 'currencyCode', currency_code,
          'fxMode', fx_mode, 'destinationAmount', destination_amount,
          'fromAccountId', from_account_id, 'toAccountId', to_account_id,
          'intervalN', interval_n, 'intervalType', interval_type,
          'startDate', start_date_ms, 'endDate', end_date_ms,
          'nextOccurrence', next_occurrence_ms, 'status', status,
          'isAutoPost', is_auto_post, 'recurrenceDay', recurrence_day,
          'recurrenceMonth', recurrence_month, 'createdAt', created_at_ms,
          'updatedAt', updated_at_ms, 'deletedAt', deleted_at_ms
        ) order by created_at_ms asc, id asc)
        from public.workplace_planned_payments where workplace_id = p_workplace_id
      ), '[]'::jsonb),
      'journals', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', id, 'workplaceId', workplace_id, 'journalDate', journal_date_ms,
          'description', description, 'notes', notes, 'currencyCode', currency_code,
          'status', status, 'originalJournalId', original_journal_id,
          'reversingJournalId', reversing_journal_id, 'plannedPaymentId', planned_payment_id,
          'totalAmount', total_amount, 'transactionCount', transaction_count,
          'displayType', display_type, 'createdAt', created_at_ms,
          'updatedAt', updated_at_ms, 'deletedAt', deleted_at_ms
        ) order by journal_date_ms asc, id asc)
        from public.workplace_journals where workplace_id = p_workplace_id
      ), '[]'::jsonb),
      'transactions', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', id, 'workplaceId', workplace_id, 'journalId', journal_id,
          'accountId', account_id, 'amount', amount,
          'transactionType', transaction_type, 'currencyCode', currency_code,
          'transactionDate', transaction_date_ms, 'notes', notes,
          'exchangeRate', exchange_rate, 'createdAt', created_at_ms,
          'updatedAt', updated_at_ms, 'deletedAt', deleted_at_ms
        ) order by transaction_date_ms asc, id asc)
        from public.workplace_transactions where workplace_id = p_workplace_id
      ), '[]'::jsonb),
      'journalMetadata', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', id, 'workplaceId', workplace_id, 'journalId', journal_id,
          'importSource', import_source, 'originalSmsId', original_sms_id,
          'metadataJson', metadata_json, 'referenceNumber', reference_number,
          'captureReviewState', capture_review_state,
          'hasHistoricalSmsEvidence', has_historical_sms_evidence,
          'createdAt', created_at_ms, 'updatedAt', updated_at_ms
        ) order by created_at_ms asc, id asc)
        from public.workplace_journal_metadata where workplace_id = p_workplace_id
      ), '[]'::jsonb),
      'people', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', id, 'workplaceId', workplace_id, 'name', name,
          'notes', notes, 'icon', icon, 'color', color,
          'defaultCurrencyCode', default_currency_code,
          'paymentHandle', payment_handle, 'phone', phone, 'email', email,
          'isPinned', is_pinned, 'archivedAt', archived_at_ms,
          'createdAt', created_at_ms, 'updatedAt', updated_at_ms, 'deletedAt', deleted_at_ms
        ) order by created_at_ms asc, id asc)
        from public.workplace_people where workplace_id = p_workplace_id
      ), '[]'::jsonb),
      'personAccounts', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', id, 'workplaceId', workplace_id, 'personId', person_id,
          'accountId', account_id, 'createdAt', created_at_ms,
          'updatedAt', updated_at_ms, 'deletedAt', deleted_at_ms
        ) order by created_at_ms asc, id asc)
        from public.workplace_person_accounts where workplace_id = p_workplace_id
      ), '[]'::jsonb),
      'openItems', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', id, 'workplaceId', workplace_id, 'personId', person_id,
          'originatingJournalId', originating_journal_id, 'accountId', account_id,
          'direction', direction, 'originalAmount', original_amount,
          'currencyCode', currency_code, 'createdAt', created_at_ms,
          'updatedAt', updated_at_ms, 'deletedAt', deleted_at_ms
        ) order by created_at_ms asc, id asc)
        from public.workplace_open_items where workplace_id = p_workplace_id
      ), '[]'::jsonb),
      'settlementAllocations', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', id, 'workplaceId', workplace_id, 'personId', person_id,
          'openItemId', open_item_id, 'settlementJournalId', settlement_journal_id,
          'accountId', account_id, 'allocationKind', allocation_kind,
          'amount', amount, 'isActive', is_active,
          'createdAt', created_at_ms, 'updatedAt', updated_at_ms, 'deletedAt', deleted_at_ms
        ) order by created_at_ms asc, id asc)
        from public.workplace_settlement_allocations where workplace_id = p_workplace_id
      ), '[]'::jsonb),
      'transactionInboxRecords', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', id, 'workplaceId', workplace_id, 'channel', channel,
          'deviceSourceId', device_source_id, 'inputDate', input_date_ms,
          'inputFingerprint', input_fingerprint, 'parseStatus', parse_status,
          'parsedAmount', parsed_amount, 'parsedCurrencyCode', parsed_currency_code,
          'parsedMerchant', parsed_merchant, 'parsedAccountSource', parsed_account_source,
          'referenceNumber', reference_number, 'direction', direction,
          'processingStatus', processing_status, 'linkedJournalId', linked_journal_id,
          'duplicateJournalId', duplicate_journal_id,
          'duplicateConfidence', duplicate_confidence,
          'parseConfidence', parse_confidence, 'parseReason', parse_reason,
          'metadataJson', metadata_json, 'firstSeenAt', first_seen_at_ms,
          'lastScannedAt', last_scanned_at_ms, 'processedAt', processed_at_ms,
          'createdAt', created_at_ms, 'updatedAt', updated_at_ms
        ) order by created_at_ms asc, id asc)
        from public.workplace_transaction_inbox_records where workplace_id = p_workplace_id
      ), '[]'::jsonb),
      'auditLogs', v_audit_rows
    ),
    'hasMoreAuditLogs', v_has_more,
    'nextAuditCursor', v_next_cursor
  );
end $$;

-- 8. Enforce pending-deletion lock transactionally in push_workplace_actions and pull_workplace_changes.
create or replace function public.push_workplace_actions(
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
  if p_actions is null or jsonb_typeof(p_actions) <> 'array' or jsonb_array_length(p_actions) = 0 then
    raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: actions must be a non-empty array';
  end if;

  -- Serialize with deletion/restore/purge before checking active lifecycle state.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('workplace_sync:' || p_workplace_id::text));
  v_user_id := sync_internal.require_active_workplace_owner(p_workplace_id, p_origin_device_id);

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

create or replace function public.pull_workplace_changes(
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

-- 9. Owner-only, enrolled-device cloud Workplace deletion request (idempotent, 30-day retention).
create or replace function public.request_workplace_deletion(
  p_contract_version text,
  p_workplace_id uuid,
  p_origin_device_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user_id uuid;
  v_wp public.workplaces%rowtype;
  v_now timestamptz := now();
  v_expires timestamptz;
begin
  if p_contract_version is distinct from 'workplace-sync.v1' then
    raise exception using errcode = '22023', message = 'CONTRACT_VERSION_UNSUPPORTED';
  end if;
  v_user_id := sync_internal.require_workplace_owner(p_workplace_id, p_origin_device_id);

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('workplace_sync:' || p_workplace_id::text));

  select * into v_wp
  from public.workplaces
  where id = p_workplace_id
  for update;

  if not found then
    raise exception using errcode = '42501', message = 'WORKPLACE_ACCESS_DENIED';
  end if;

  if v_wp.lifecycle_status = 'deletion_pending' then
    -- Strictly idempotent: return the original server timestamps without extending the 30-day deadline.
    return jsonb_build_object(
      'contractVersion', 'workplace-sync.v1',
      'workplaceId', v_wp.id,
      'lifecycleStatus', 'deletion_pending',
      'deletionRequestedAt', (extract(epoch from v_wp.deletion_requested_at) * 1000)::bigint,
      'deletionExpiresAt', (extract(epoch from v_wp.deletion_expires_at) * 1000)::bigint,
      'alreadyPending', true
    );
  end if;

  v_expires := v_now + interval '30 days';

  update public.workplaces
  set lifecycle_status = 'deletion_pending',
      deletion_requested_at = v_now,
      deletion_expires_at = v_expires,
      deletion_requested_by_device_id = p_origin_device_id,
      server_updated_at = v_now
  where id = p_workplace_id;

  return jsonb_build_object(
    'contractVersion', 'workplace-sync.v1',
    'workplaceId', p_workplace_id,
    'lifecycleStatus', 'deletion_pending',
    'deletionRequestedAt', (extract(epoch from v_now) * 1000)::bigint,
    'deletionExpiresAt', (extract(epoch from v_expires) * 1000)::bigint,
    'alreadyPending', false
  );
end $$;

-- 10. Owner-only, enrolled-device listing of pending-deletion Workplaces for inspection and restore.
create or replace function public.list_pending_deletion_workplaces(
  p_contract_version text,
  p_origin_device_id uuid
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_user_id uuid;
  v_now timestamptz := now();
  v_workplaces jsonb;
begin
  if p_contract_version is distinct from 'workplace-sync.v1' then
    raise exception using errcode = '22023', message = 'CONTRACT_VERSION_UNSUPPORTED';
  end if;
  v_user_id := sync_internal.require_enrolled_device(p_origin_device_id);

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'workplaceId', w.id,
        'name', w.name,
        'icon', w.icon,
        'defaultCurrencyCode', w.default_currency_code,
        'updatedAt', w.updated_at_ms,
        'currentCheckpoint', w.current_checkpoint,
        'publishedAt', w.published_at_ms,
        'lifecycleStatus', case when w.deletion_expires_at > v_now then 'deletion_pending' else 'deletion_expired' end,
        'deletionRequestedAt', (extract(epoch from w.deletion_requested_at) * 1000)::bigint,
        'deletionExpiresAt', (extract(epoch from w.deletion_expires_at) * 1000)::bigint,
        'canRestore', (w.deletion_expires_at > v_now)
      ) order by w.deletion_expires_at asc, w.id asc
    ),
    '[]'::jsonb
  )
  into v_workplaces
  from public.workplaces w
  join public.workplace_memberships m on m.workplace_id = w.id
  where m.user_id = v_user_id
    and m.role = 'owner'
    and w.lifecycle_status = 'deletion_pending';

  return jsonb_build_object(
    'contractVersion', 'workplace-sync.v1',
    'workplaces', v_workplaces
  );
end $$;

-- 11. Owner-only, enrolled-device lifecycle inspection for one Workplace.
--     Returns identical 'not_found' for non-existent, purged, or non-owned IDs (no cross-user leak).
create or replace function public.get_workplace_lifecycle_status(
  p_contract_version text,
  p_workplace_id uuid,
  p_origin_device_id uuid
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_user_id uuid;
  v_wp public.workplaces%rowtype;
  v_now timestamptz := now();
begin
  if p_contract_version is distinct from 'workplace-sync.v1' then
    raise exception using errcode = '22023', message = 'CONTRACT_VERSION_UNSUPPORTED';
  end if;
  v_user_id := sync_internal.require_enrolled_device(p_origin_device_id);

  select w.* into v_wp
  from public.workplaces w
  join public.workplace_memberships m on m.workplace_id = w.id
  where w.id = p_workplace_id
    and m.user_id = v_user_id
    and m.role = 'owner';

  if not found then
    return jsonb_build_object(
      'contractVersion', 'workplace-sync.v1',
      'workplaceId', p_workplace_id,
      'lifecycleStatus', 'not_found',
      'deletionRequestedAt', null,
      'deletionExpiresAt', null,
      'canRestore', false
    );
  end if;

  if v_wp.lifecycle_status = 'active' then
    return jsonb_build_object(
      'contractVersion', 'workplace-sync.v1',
      'workplaceId', v_wp.id,
      'lifecycleStatus', 'active',
      'deletionRequestedAt', null,
      'deletionExpiresAt', null,
      'canRestore', false
    );
  end if;

  return jsonb_build_object(
    'contractVersion', 'workplace-sync.v1',
    'workplaceId', v_wp.id,
    'lifecycleStatus', case when v_wp.deletion_expires_at > v_now then 'deletion_pending' else 'deletion_expired' end,
    'deletionRequestedAt', (extract(epoch from v_wp.deletion_requested_at) * 1000)::bigint,
    'deletionExpiresAt', (extract(epoch from v_wp.deletion_expires_at) * 1000)::bigint,
    'canRestore', (v_wp.deletion_expires_at > v_now)
  );
end $$;

-- 12. Owner-only, enrolled-device restore strictly before the server-side deletion deadline.
create or replace function public.restore_workplace(
  p_contract_version text,
  p_workplace_id uuid,
  p_origin_device_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user_id uuid;
  v_wp public.workplaces%rowtype;
  v_now timestamptz := now();
  v_expires_ms bigint;
begin
  if p_contract_version is distinct from 'workplace-sync.v1' then
    raise exception using errcode = '22023', message = 'CONTRACT_VERSION_UNSUPPORTED';
  end if;
  v_user_id := sync_internal.require_workplace_owner(p_workplace_id, p_origin_device_id);

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('workplace_sync:' || p_workplace_id::text));

  select * into v_wp
  from public.workplaces
  where id = p_workplace_id
  for update;

  if not found then
    raise exception using errcode = '42501', message = 'WORKPLACE_ACCESS_DENIED';
  end if;

  if v_wp.lifecycle_status = 'active' then
    return jsonb_build_object(
      'contractVersion', 'workplace-sync.v1',
      'workplaceId', v_wp.id,
      'lifecycleStatus', 'active',
      'restored', false,
      'alreadyActive', true
    );
  end if;

  if v_wp.deletion_expires_at <= v_now then
    v_expires_ms := (extract(epoch from v_wp.deletion_expires_at) * 1000)::bigint;
    raise exception using errcode = 'P0001', message = 'WORKPLACE_DELETION_EXPIRED:' || v_expires_ms::text;
  end if;

  update public.workplaces
  set lifecycle_status = 'active',
      deletion_requested_at = null,
      deletion_expires_at = null,
      deletion_requested_by_device_id = null,
      server_updated_at = v_now
  where id = p_workplace_id;

  return jsonb_build_object(
    'contractVersion', 'workplace-sync.v1',
    'workplaceId', p_workplace_id,
    'lifecycleStatus', 'active',
    'restored', true,
    'alreadyActive', false
  );
end $$;

-- 13. Idempotent, transactionally safe permanent purge of expired cloud Workplaces
--     and all Workplace-owned data (including sync_internal.publish_sessions).
create or replace function sync_internal.purge_expired_workplaces(
  p_batch_limit integer default 100
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_limit integer := greatest(1, least(coalesce(p_batch_limit, 100), 1000));
  v_wp_id uuid;
  v_locked_id uuid;
  v_purged_ids jsonb := '[]'::jsonb;
  v_purged_count integer := 0;
begin
  for v_wp_id in
    select id
    from public.workplaces
    where lifecycle_status = 'deletion_pending'
      and deletion_expires_at <= now()
    order by deletion_expires_at asc, id asc
    limit v_limit
  loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('workplace_sync:' || v_wp_id::text));

    select id into v_locked_id
    from public.workplaces
    where id = v_wp_id
      and lifecycle_status = 'deletion_pending'
      and deletion_expires_at <= now()
    for update;

    if found then
      -- Remove non-FK internal staging sessions before cascading public.workplaces delete.
      delete from sync_internal.publish_sessions where workplace_id = v_locked_id;
      delete from public.workplaces where id = v_locked_id;

      v_purged_ids := v_purged_ids || jsonb_build_array(v_locked_id);
      v_purged_count := v_purged_count + 1;
    end if;
  end loop;

  return jsonb_build_object(
    'purgedCount', v_purged_count,
    'purgedWorkplaceIds', v_purged_ids,
    'executedAt', (extract(epoch from clock_timestamp()) * 1000)::bigint
  );
end $$;

-- Service-role-only wrapper for operational/verification invocation of the purge job.
create or replace function public.purge_expired_workplaces(
  p_batch_limit integer default 100
) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  return sync_internal.purge_expired_workplaces(p_batch_limit);
end $$;

revoke all on all functions in schema sync_internal from public, anon, authenticated;

revoke all on function
  public.request_workplace_deletion(text, uuid, uuid),
  public.list_pending_deletion_workplaces(text, uuid),
  public.get_workplace_lifecycle_status(text, uuid, uuid),
  public.restore_workplace(text, uuid, uuid),
  public.purge_expired_workplaces(integer)
from public, anon, authenticated;

grant execute on function
  public.request_workplace_deletion(text, uuid, uuid),
  public.list_pending_deletion_workplaces(text, uuid),
  public.get_workplace_lifecycle_status(text, uuid, uuid),
  public.restore_workplace(text, uuid, uuid)
to authenticated;

grant execute on function
  public.purge_expired_workplaces(integer)
to service_role;

-- 14. Wire automatic purge to Supabase's supported pg_cron scheduler (runs hourly).
create extension if not exists pg_cron with schema pg_catalog;

do $$
declare
  v_job_id bigint;
begin
  for v_job_id in
    select jobid from cron.job where jobname = 'purge-expired-cloud-workplaces'
  loop
    perform cron.unschedule(v_job_id);
  end loop;

  perform cron.schedule(
    'purge-expired-cloud-workplaces',
    '15 * * * *',
    $cron$select sync_internal.purge_expired_workplaces(100);$cron$
  );
end $$;

create or replace function public.get_workplace_purge_schedule_status()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_job record;
begin
  select jobid, jobname, schedule, command, active
  into v_job
  from cron.job
  where jobname = 'purge-expired-cloud-workplaces'
  limit 1;

  if not found then
    return jsonb_build_object('scheduled', false);
  end if;

  return jsonb_build_object(
    'scheduled', true,
    'jobId', v_job.jobid,
    'jobName', v_job.jobname,
    'schedule', v_job.schedule,
    'active', v_job.active
  );
end $$;

revoke all on function public.get_workplace_purge_schedule_status() from public, anon, authenticated;
grant execute on function public.get_workplace_purge_schedule_status() to service_role;
