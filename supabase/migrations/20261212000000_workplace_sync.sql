-- Workplace sync baseline for contract workplace-sync.v1.
-- Apply on a fresh database. App and backend may change together before the first ship.

-- Identity, device enrollment, and ownership.

create schema if not exists sync_internal;
revoke all on schema sync_internal from public, anon, authenticated;

create table public.users (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.user_identities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references public.users(id) on delete cascade,
  auth_subject uuid not null unique references auth.users(id) on delete cascade,
  check (user_id <> auth_subject),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.devices (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references public.users(id) on delete cascade,
  installation_key text not null, platform text not null check (platform in ('ios','android','web','unknown')),
  device_name text, app_version text, revoked_at timestamptz, last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (user_id, installation_key), unique (id, user_id), check (id <> user_id)
);
create table public.workplaces (
  id uuid primary key, name text not null, icon text not null default 'briefcase', default_currency_code text not null,
  revision integer not null default 1 check (revision >= 1), current_checkpoint bigint not null default 0 check (current_checkpoint >= 0),
  published_by_device_id uuid not null references public.devices(id), published_at_ms bigint not null,
  created_at_ms bigint not null, updated_at_ms bigint not null,
  server_created_at timestamptz not null default now(), server_updated_at timestamptz not null default now(),
  lifecycle_status text not null default 'active'
    check (lifecycle_status in ('active', 'deletion_pending')),
  deletion_requested_at timestamptz,
  deletion_expires_at timestamptz,
  deletion_requested_by_device_id uuid references public.devices(id),
  check (id <> published_by_device_id),
  constraint chk_workplaces_lifecycle_timestamps check (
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
  )
);
create table public.workplace_memberships (
  workplace_id uuid not null references public.workplaces(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade, role text not null check (role in ('owner')),
  created_at timestamptz not null default now(), primary key (workplace_id, user_id), check (workplace_id <> user_id)
);
create unique index uq_workplace_single_owner on public.workplace_memberships (workplace_id) where role = 'owner';

create index idx_workplaces_deletion_expires
  on public.workplaces (deletion_expires_at asc)
  where lifecycle_status = 'deletion_pending';

create function sync_internal.current_user_id() returns uuid language sql stable security definer set search_path = '' as $$
  select user_id from public.user_identities where auth_subject = auth.uid()
$$;
create function sync_internal.request_device_id() returns uuid language plpgsql stable security definer set search_path = '' as $$
declare v_value text;
begin
  v_value := (current_setting('request.headers', true)::jsonb ->> 'x-ffb-device-id');
  return v_value::uuid;
exception when invalid_text_representation then return null;
end $$;
create function sync_internal.is_active_device(p_user_id uuid, p_device_id uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.devices where id = p_device_id and user_id = p_user_id and revoked_at is null)
$$;
create function sync_internal.is_workplace_owner(p_user_id uuid, p_workplace_id uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.workplace_memberships where workplace_id = p_workplace_id and user_id = p_user_id and role = 'owner')
$$;
create function sync_internal.require_enrolled_device(p_origin_device_id uuid) returns uuid language plpgsql stable security definer set search_path = '' as $$
declare v_user_id uuid;
begin
  if auth.uid() is null then raise exception using errcode = '42501', message = 'UNAUTHENTICATED'; end if;
  v_user_id := sync_internal.current_user_id();
  if v_user_id is null then raise exception using errcode = '42501', message = 'UNAUTHENTICATED'; end if;
  if sync_internal.request_device_id() is distinct from p_origin_device_id or not sync_internal.is_active_device(v_user_id, p_origin_device_id) then raise exception using errcode = '42501', message = 'DEVICE_NOT_ENROLLED'; end if;
  return v_user_id;
end $$;
create function sync_internal.require_workplace_owner(p_workplace_id uuid, p_origin_device_id uuid) returns uuid language plpgsql stable security definer set search_path = '' as $$
declare v_user_id uuid;
begin
  v_user_id := sync_internal.require_enrolled_device(p_origin_device_id);
  if not sync_internal.is_workplace_owner(v_user_id, p_workplace_id) then raise exception using errcode = '42501', message = 'WORKPLACE_ACCESS_DENIED'; end if;
  return v_user_id;
end $$;

create function sync_internal.require_active_workplace_owner(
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

revoke all on all functions in schema sync_internal from public, anon, authenticated;

-- RLS executes as the caller, so exposed wrappers enforce identity and device checks
-- without granting access to the private schema or its privileged primitives.
create function public.sync_policy_user_id() returns uuid language sql stable security definer set search_path = '' as $$ select sync_internal.current_user_id() $$;
create function public.sync_policy_active_device() returns boolean language sql stable security definer set search_path = '' as $$ select sync_internal.is_active_device(sync_internal.current_user_id(), sync_internal.request_device_id()) $$;

create function public.sync_policy_owned_workplace(p_workplace_id uuid)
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

revoke all on function public.sync_policy_user_id(), public.sync_policy_active_device(), public.sync_policy_owned_workplace(uuid) from public, anon;
grant execute on function public.sync_policy_user_id(), public.sync_policy_active_device(), public.sync_policy_owned_workplace(uuid) to authenticated;

alter table public.users enable row level security;
alter table public.user_identities enable row level security;
alter table public.devices enable row level security;
alter table public.workplaces enable row level security;
alter table public.workplace_memberships enable row level security;
revoke all on public.users, public.user_identities, public.devices, public.workplaces, public.workplace_memberships from anon, authenticated;
grant select on public.users, public.user_identities, public.devices, public.workplaces, public.workplace_memberships to authenticated;
create policy users_read on public.users for select to authenticated using (id = public.sync_policy_user_id());
create policy identities_read on public.user_identities for select to authenticated using (user_id = public.sync_policy_user_id());
create policy devices_read on public.devices for select to authenticated using (user_id = public.sync_policy_user_id());
create policy workplaces_read on public.workplaces for select to authenticated using (public.sync_policy_owned_workplace(id));
create policy memberships_read on public.workplace_memberships for select to authenticated using (user_id = public.sync_policy_user_id() and public.sync_policy_active_device());
create function public.resolve_current_user() returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_auth_uid uuid := auth.uid(); v_user_id uuid;
begin
  if v_auth_uid is null then raise exception using errcode = '42501', message = 'UNAUTHENTICATED'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('user_identity:' || v_auth_uid::text));
  select user_id into v_user_id from public.user_identities where auth_subject = v_auth_uid;
  if v_user_id is null then
    insert into public.users default values returning id into v_user_id;
    insert into public.user_identities(user_id, auth_subject) values (v_user_id, v_auth_uid);
  end if;
  return jsonb_build_object('userId', v_user_id);
end $$;
create function public.enroll_device(p_installation_key text, p_platform text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_user_id uuid; v_device public.devices%rowtype; v_is_new boolean := false;
begin
  if p_installation_key is null then raise exception using errcode = '22023', message = 'INSTALLATION_KEY_REQUIRED'; end if;
  if p_platform is null or p_platform not in ('ios','android','web','unknown') then raise exception using errcode = '22023', message = 'INVALID_PLATFORM'; end if;
  v_user_id := (public.resolve_current_user()->>'userId')::uuid;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('device_enroll:' || v_user_id::text || ':' || p_installation_key::text));
  select * into v_device from public.devices where user_id = v_user_id and installation_key = p_installation_key;
  if found then
    if v_device.revoked_at is not null then raise exception using errcode = '42501', message = 'DEVICE_REVOKED'; end if;
    update public.devices set last_seen_at = now(), updated_at = now(), platform = p_platform where id = v_device.id returning * into v_device;
  else
    insert into public.devices(user_id, installation_key, platform) values (v_user_id, p_installation_key, p_platform) returning * into v_device;
    v_is_new := true;
  end if;
  return jsonb_build_object('userId',v_user_id,'deviceId',v_device.id,'installationKey',v_device.installation_key,'platform',v_device.platform,'enrolledAt',v_device.created_at,'isNew',v_is_new);
end $$;

create function public.list_owned_workplaces(
  p_origin_device_id uuid
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_user_id uuid;
  v_workplaces jsonb;
begin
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

  return jsonb_build_object('workplaces', v_workplaces);
end $$;

revoke all on function public.resolve_current_user(), public.enroll_device(text,text), public.list_owned_workplaces(uuid) from public, anon;
grant execute on function public.resolve_current_user(), public.enroll_device(text,text), public.list_owned_workplaces(uuid) to authenticated;

-- Cloud book tables, staged publish, checkpoint-pinned downloads, and cloud deletion.

create table public.workplace_settings (
  workplace_id uuid primary key references public.workplaces(id) on delete cascade,
  settings_json jsonb not null,
  revision integer not null default 1 check (revision >= 1),
  updated_at_ms bigint not null,
  server_created_at timestamptz not null default now(),
  server_updated_at timestamptz not null default now()
);

create table public.workplace_accounts (
  workplace_id uuid not null references public.workplaces(id) on delete cascade,
  id text not null,
  name text not null,
  account_type text not null,
  account_subtype text,
  currency_code text not null,
  parent_account_id text,
  description text,
  icon text,
  color text,
  order_num double precision,
  reconciled_at_ms bigint,
  archived_at_ms bigint,
  created_at_ms bigint not null,
  updated_at_ms bigint not null,
  deleted_at_ms bigint,
  revision integer not null default 1 check (revision >= 1),
  primary key (workplace_id, id)
);

create table public.workplace_account_metadata (
  workplace_id uuid not null references public.workplaces(id) on delete cascade,
  id text not null,
  account_id text not null,
  statement_day integer,
  due_day integer,
  minimum_payment_amount numeric,
  minimum_balance_amount numeric,
  credit_limit_amount numeric,
  apr_bps integer,
  emi_day integer,
  loan_tenure_months integer,
  autopay_enabled boolean,
  grace_period_days integer,
  pay_from_account_id text,
  min_payment_only boolean,
  minimum_payment_percent double precision,
  notes text,
  created_at_ms bigint not null,
  updated_at_ms bigint not null,
  primary key (workplace_id, id),
  unique (workplace_id, account_id)
);

create table public.workplace_account_matchers (
  workplace_id uuid not null references public.workplaces(id) on delete cascade,
  id text not null,
  account_id text not null,
  definition_json text not null,
  conditions_key text not null,
  is_enabled boolean not null,
  provenance text not null,
  created_at_ms bigint not null,
  updated_at_ms bigint not null,
  revision integer not null default 1 check (revision >= 1),
  primary key (workplace_id, id)
);

create table public.workplace_budgets (
  workplace_id uuid not null references public.workplaces(id) on delete cascade,
  id text not null,
  name text not null,
  amount numeric not null,
  currency_code text not null,
  start_month text not null,
  interval_type text not null,
  interval_n integer not null check (interval_n >= 1),
  start_date_ms bigint,
  recurrence_day integer,
  recurrence_month integer,
  active boolean not null,
  asset_account_ids jsonb not null default '[]'::jsonb,
  created_at_ms bigint not null,
  updated_at_ms bigint not null,
  revision integer not null default 1 check (revision >= 1),
  primary key (workplace_id, id)
);

create table public.workplace_budget_scopes (
  workplace_id uuid not null references public.workplaces(id) on delete cascade,
  id text not null,
  budget_id text not null,
  account_id text not null,
  created_at_ms bigint not null,
  updated_at_ms bigint not null,
  primary key (workplace_id, id)
);

create table public.workplace_planned_payments (
  workplace_id uuid not null references public.workplaces(id) on delete cascade,
  id text not null,
  name text not null,
  description text,
  amount numeric not null,
  currency_code text not null,
  fx_mode text check (fx_mode is null or fx_mode in ('automatic', 'fixed', 'manual')),
  destination_amount numeric,
  from_account_id text not null,
  to_account_id text,
  interval_n integer not null check (interval_n >= 1),
  interval_type text not null,
  start_date_ms bigint not null,
  end_date_ms bigint,
  next_occurrence_ms bigint not null,
  status text not null,
  is_auto_post boolean not null,
  recurrence_day integer,
  recurrence_month integer,
  created_at_ms bigint not null,
  updated_at_ms bigint not null,
  deleted_at_ms bigint,
  revision integer not null default 1 check (revision >= 1),
  primary key (workplace_id, id)
);

create function sync_internal.project_accounts_row(p_workplace_id uuid, r jsonb)
returns table (
  workplace_id uuid, id text, name text, account_type text, account_subtype text,
  currency_code text, parent_account_id text, description text, icon text, color text,
  order_num double precision, reconciled_at_ms bigint, archived_at_ms bigint,
  created_at_ms bigint, updated_at_ms bigint, deleted_at_ms bigint, revision integer
) language sql immutable set search_path = '' as $$
  select
    p_workplace_id,
    r ->> 'id', r ->> 'name', r ->> 'accountType', r ->> 'accountSubtype', r ->> 'currencyCode',
    r ->> 'parentAccountId', r ->> 'description', r ->> 'icon', r ->> 'color',
    (r ->> 'orderNum')::double precision,
    (r ->> 'reconciledAt')::bigint, (r ->> 'archivedAt')::bigint,
    (r ->> 'createdAt')::bigint, (r ->> 'updatedAt')::bigint, (r ->> 'deletedAt')::bigint, 1
$$;

create function sync_internal.project_planned_payments_row(p_workplace_id uuid, r jsonb)
returns table (
  workplace_id uuid, id text, name text, description text, amount numeric,
  currency_code text, fx_mode text, destination_amount numeric, from_account_id text,
  to_account_id text, interval_n integer, interval_type text, start_date_ms bigint,
  end_date_ms bigint, next_occurrence_ms bigint, status text, is_auto_post boolean,
  recurrence_day integer, recurrence_month integer, created_at_ms bigint,
  updated_at_ms bigint, deleted_at_ms bigint, revision integer
) language sql immutable set search_path = '' as $$
  select
    p_workplace_id,
    r ->> 'id', r ->> 'name', r ->> 'description', (r ->> 'amount')::numeric,
    r ->> 'currencyCode', r ->> 'fxMode', (r ->> 'destinationAmount')::numeric,
    r ->> 'fromAccountId', r ->> 'toAccountId', (r ->> 'intervalN')::integer, r ->> 'intervalType',
    (r ->> 'startDate')::bigint, (r ->> 'endDate')::bigint, (r ->> 'nextOccurrence')::bigint,
    r ->> 'status', (r ->> 'isAutoPost')::boolean,
    (r ->> 'recurrenceDay')::integer, (r ->> 'recurrenceMonth')::integer,
    (r ->> 'createdAt')::bigint, (r ->> 'updatedAt')::bigint, (r ->> 'deletedAt')::bigint, 1
$$;

create table public.workplace_journals (
  workplace_id uuid not null references public.workplaces(id) on delete cascade,
  id text not null,
  journal_date_ms bigint not null,
  description text,
  notes text,
  currency_code text not null,
  status text not null check (status in ('POSTED', 'REVERSED', 'PLANNED', 'SKIPPED', 'PAUSED')),
  original_journal_id text,
  reversing_journal_id text,
  planned_payment_id text,
  total_amount numeric not null,
  transaction_count integer not null check (transaction_count >= 0),
  display_type text not null,
  created_at_ms bigint not null,
  updated_at_ms bigint not null,
  deleted_at_ms bigint,
  revision integer not null default 1 check (revision >= 1),
  occurrence_day_ms bigint,
  primary key (workplace_id, id)
);

create unique index uq_workplace_journals_active_posted_occurrence
  on public.workplace_journals (workplace_id, planned_payment_id, occurrence_day_ms)
  where deleted_at_ms is null
    and status = 'POSTED'
    and planned_payment_id is not null
    and occurrence_day_ms is not null;
-- Index for fast canonical occurrence lookup per (workplace_id, planned_payment_id, occurrence_day_ms).
create index idx_workplace_journals_planned_occurrence
  on public.workplace_journals (workplace_id, planned_payment_id, occurrence_day_ms)
  where planned_payment_id is not null
    and occurrence_day_ms is not null;

-- Excludes running_balance (derived local projection).
create table public.workplace_transactions (
  workplace_id uuid not null references public.workplaces(id) on delete cascade,
  id text not null,
  journal_id text not null,
  account_id text not null,
  amount numeric not null check (amount > 0),
  transaction_type text not null check (transaction_type in ('DEBIT', 'CREDIT')),
  currency_code text not null,
  transaction_date_ms bigint not null,
  notes text,
  exchange_rate numeric,
  created_at_ms bigint not null,
  updated_at_ms bigint not null,
  deleted_at_ms bigint,
  primary key (workplace_id, id)
);
create index idx_workplace_transactions_journal on public.workplace_transactions (workplace_id, journal_id);

-- Excludes original_sms_sender, original_sms_body, and email import_source.
create table public.workplace_journal_metadata (
  workplace_id uuid not null references public.workplaces(id) on delete cascade,
  id text not null,
  journal_id text not null,
  import_source text check (import_source is null or import_source <> 'email'),
  original_sms_id text,
  metadata_json text,
  reference_number text,
  capture_review_state text,
  has_historical_sms_evidence boolean,
  created_at_ms bigint not null,
  updated_at_ms bigint not null,
  primary key (workplace_id, id)
);

-- Person.email is explicitly allowlisted as contact information.
create table public.workplace_people (
  workplace_id uuid not null references public.workplaces(id) on delete cascade,
  id text not null,
  name text not null,
  notes text,
  icon text,
  color text,
  default_currency_code text,
  payment_handle text,
  phone text,
  email text,
  is_pinned boolean,
  archived_at_ms bigint,
  created_at_ms bigint not null,
  updated_at_ms bigint not null,
  deleted_at_ms bigint,
  revision integer not null default 1 check (revision >= 1),
  primary key (workplace_id, id)
);

create table public.workplace_person_accounts (
  workplace_id uuid not null references public.workplaces(id) on delete cascade,
  id text not null,
  person_id text not null,
  account_id text not null,
  created_at_ms bigint not null,
  updated_at_ms bigint not null,
  deleted_at_ms bigint,
  revision integer not null default 1 check (revision >= 1),
  primary key (workplace_id, id)
);

create table public.workplace_open_items (
  workplace_id uuid not null references public.workplaces(id) on delete cascade,
  id text not null,
  person_id text not null,
  originating_journal_id text not null,
  account_id text not null,
  direction text not null check (direction in ('receivable', 'payable')),
  original_amount numeric not null check (original_amount > 0),
  currency_code text not null,
  created_at_ms bigint not null,
  updated_at_ms bigint not null,
  deleted_at_ms bigint,
  primary key (workplace_id, id)
);

create table public.workplace_settlement_allocations (
  workplace_id uuid not null references public.workplaces(id) on delete cascade,
  id text not null,
  person_id text not null,
  open_item_id text not null,
  settlement_journal_id text not null,
  account_id text not null,
  allocation_kind text not null check (allocation_kind in ('repayment', 'write_off', 'auto_settle')),
  amount numeric not null check (amount > 0),
  is_active boolean not null,
  created_at_ms bigint not null,
  updated_at_ms bigint not null,
  deleted_at_ms bigint,
  primary key (workplace_id, id)
);

-- Excludes email channel, raw_body, and sender_address.
create table public.workplace_transaction_inbox_records (
  workplace_id uuid not null references public.workplaces(id) on delete cascade,
  id text not null,
  channel text not null check (channel in ('sms', 'voice')),
  device_source_id text not null,
  input_date_ms bigint not null,
  input_fingerprint text not null,
  parse_status text not null,
  parsed_amount numeric,
  parsed_currency_code text,
  parsed_merchant text,
  parsed_account_source text,
  reference_number text,
  direction text not null,
  processing_status text not null,
  linked_journal_id text,
  duplicate_journal_id text,
  duplicate_confidence double precision,
  parse_confidence double precision,
  parse_reason text,
  metadata_json text,
  first_seen_at_ms bigint not null,
  last_scanned_at_ms bigint not null,
  processed_at_ms bigint,
  created_at_ms bigint not null,
  updated_at_ms bigint not null,
  revision integer not null default 1 check (revision >= 1),
  primary key (workplace_id, id)
);

-- Append-only audit logs with separate cloud provenance columns; historical changes preserved verbatim.
create table public.workplace_audit_logs (
  workplace_id uuid not null references public.workplaces(id) on delete cascade,
  id text not null,
  entity_type text not null,
  entity_id text not null,
  action text not null,
  changes text not null,
  timestamp_ms bigint not null,
  created_at_ms bigint not null,
  source text,
  event_type text,
  correlation_id text,
  acting_user_id uuid references public.users(id),
  origin_device_id uuid references public.devices(id),
  server_accepted_at_ms bigint not null,
  sync_action_id text,
  primary key (workplace_id, id)
);
create index idx_workplace_audit_logs_order on public.workplace_audit_logs (workplace_id, timestamp_ms asc, id asc);

-- RLS is enabled as a backstop; book rows are served only through checkpoint-pinned RPCs.
  do $$
declare v_table text;
begin
  foreach v_table in array array[
    'workplace_settings',
    'workplace_accounts',
    'workplace_account_metadata',
    'workplace_account_matchers',
    'workplace_budgets',
    'workplace_budget_scopes',
    'workplace_planned_payments',
    'workplace_journals',
    'workplace_transactions',
    'workplace_journal_metadata',
    'workplace_people',
    'workplace_person_accounts',
    'workplace_open_items',
    'workplace_settlement_allocations',
    'workplace_transaction_inbox_records',
    'workplace_audit_logs'
  ] loop
    execute format('alter table public.%I enable row level security', v_table);
    execute format('revoke all on public.%I from anon, authenticated', v_table);
  end loop;
end $$;

-- Internal staging tables for consistent, invisible-until-finalized snapshot upload.
create table sync_internal.publish_sessions (
  id uuid primary key default gen_random_uuid(),
  idempotency_key text not null,
  attempt_id uuid not null,
  user_id uuid not null references public.users(id) on delete cascade,
  origin_device_id uuid not null references public.devices(id) on delete cascade,
  workplace_id uuid not null,
  expected_chunk_count integer not null check (expected_chunk_count >= 1),
  workplace_payload jsonb not null,
  workplace_settings_payload jsonb not null,
  status text not null default 'staging' check (status in ('staging', 'completed')),
  result_json jsonb,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (user_id, idempotency_key)
);

create table sync_internal.publish_session_chunks (
  session_id uuid not null references sync_internal.publish_sessions(id) on delete cascade,
  chunk_index integer not null check (chunk_index >= 0),
  entity_type text not null,
  records jsonb not null,
  created_at timestamptz not null default now(),
  primary key (session_id, chunk_index)
);

-- Internal validation helpers.
create function sync_internal.assert_allowed_keys(p_obj jsonb, p_allowed text[], p_label text)
returns void language plpgsql immutable set search_path = '' as $$
declare v_key text;
begin
  if p_obj is null or jsonb_typeof(p_obj) <> 'object' then
    raise exception using errcode = '22023', message = 'INVALID_SNAPSHOT_PAYLOAD: expected object for ' || p_label;
  end if;
  for v_key in select jsonb_object_keys(p_obj) loop
    if not (v_key = any(p_allowed)) then
      raise exception using errcode = '22023', message = 'INVALID_SNAPSHOT_PAYLOAD: unexpected field "' || v_key || '" on ' || p_label;
    end if;
  end loop;
end $$;

create function sync_internal.assert_no_excluded_json_keys(p_val jsonb, p_label text)
returns void language plpgsql immutable set search_path = '' as $$
declare
  v_key text;
  v_norm text;
  v_child jsonb;
  v_elem jsonb;
  v_source jsonb;
begin
  if p_val is null then return; end if;
  if jsonb_typeof(p_val) = 'array' then
    for v_elem in select * from jsonb_array_elements(p_val) loop
      perform sync_internal.assert_no_excluded_json_keys(v_elem, p_label);
    end loop;
    return;
  end if;
  if jsonb_typeof(p_val) <> 'object' then return; end if;

  for v_key, v_child in select key, value from jsonb_each(p_val) loop
    v_norm := lower(replace(replace(v_key, '_', ''), '-', ''));
    if v_norm in (
      'rawsmsbody', 'rawsmssender', 'originalsmsbody', 'originalsmssender',
      'rawbody', 'senderaddress', 'emailsubject', 'gmailmessageid', 'gmailthreadid',
      'body', 'message', 'messagebody', 'smsbody', 'smssender', 'sender'
    ) then
      raise exception using errcode = '22023', message = 'INVALID_SNAPSHOT_PAYLOAD: excluded raw SMS/email key "' || v_key || '" on ' || p_label;
    end if;
    if v_norm = 'importsource' and jsonb_typeof(v_child) = 'string' and (v_child #>> '{}') = 'email' then
      raise exception using errcode = '22023', message = 'INVALID_SNAPSHOT_PAYLOAD: excluded email importSource on ' || p_label;
    end if;
    if v_norm = 'transactioncapture' and jsonb_typeof(v_child) = 'object' and jsonb_typeof(v_child -> 'sources') = 'array' then
      for v_source in select * from jsonb_array_elements(v_child -> 'sources') loop
        if jsonb_typeof(v_source) = 'object' and (v_source ->> 'channel') = 'email' then
          raise exception using errcode = '22023', message = 'INVALID_SNAPSHOT_PAYLOAD: excluded email capture source on ' || p_label;
        end if;
      end loop;
    end if;
    perform sync_internal.assert_no_excluded_json_keys(v_child, p_label || '.' || v_key);
  end loop;
end $$;

-- One wire-to-row map drives ingress allowlists and every database-to-wire serializer.
create function sync_internal.entity_wire_map(p_entity_type text)
returns jsonb language sql immutable set search_path = '' as $$
  select case p_entity_type
    when 'workplace' then '{"id":"id","name":"name","icon":"icon","default_currency_code":"defaultCurrencyCode","created_at_ms":"createdAt","updated_at_ms":"updatedAt"}'::jsonb
    when 'workplaceSettings' then '{"settings_json":"workplaceSettings"}'::jsonb
    when 'accounts' then '{"id":"id","workplace_id":"workplaceId","name":"name","account_type":"accountType","account_subtype":"accountSubtype","currency_code":"currencyCode","parent_account_id":"parentAccountId","description":"description","icon":"icon","color":"color","order_num":"orderNum","reconciled_at_ms":"reconciledAt","archived_at_ms":"archivedAt","created_at_ms":"createdAt","updated_at_ms":"updatedAt","deleted_at_ms":"deletedAt"}'::jsonb
    when 'accountMetadata' then '{"id":"id","workplace_id":"workplaceId","account_id":"accountId","statement_day":"statementDay","due_day":"dueDay","minimum_payment_amount":"minimumPaymentAmount","minimum_balance_amount":"minimumBalanceAmount","credit_limit_amount":"creditLimitAmount","apr_bps":"aprBps","emi_day":"emiDay","loan_tenure_months":"loanTenureMonths","autopay_enabled":"autopayEnabled","grace_period_days":"gracePeriodDays","pay_from_account_id":"payFromAccountId","min_payment_only":"minPaymentOnly","minimum_payment_percent":"minimumPaymentPercent","notes":"notes","created_at_ms":"createdAt","updated_at_ms":"updatedAt"}'::jsonb
    when 'accountMatchers' then '{"id":"id","workplace_id":"workplaceId","account_id":"accountId","definition_json":"definitionJson","conditions_key":"conditionsKey","is_enabled":"isEnabled","provenance":"provenance","created_at_ms":"createdAt","updated_at_ms":"updatedAt"}'::jsonb
    when 'budgets' then '{"id":"id","workplace_id":"workplaceId","name":"name","amount":"amount","currency_code":"currencyCode","start_month":"startMonth","interval_type":"intervalType","interval_n":"intervalN","start_date_ms":"startDate","recurrence_day":"recurrenceDay","recurrence_month":"recurrenceMonth","active":"active","asset_account_ids":"assetAccountIds","created_at_ms":"createdAt","updated_at_ms":"updatedAt"}'::jsonb
    when 'budgetScopes' then '{"id":"id","workplace_id":"workplaceId","budget_id":"budgetId","account_id":"accountId","created_at_ms":"createdAt","updated_at_ms":"updatedAt"}'::jsonb
    when 'plannedPayments' then '{"id":"id","workplace_id":"workplaceId","name":"name","description":"description","amount":"amount","currency_code":"currencyCode","fx_mode":"fxMode","destination_amount":"destinationAmount","from_account_id":"fromAccountId","to_account_id":"toAccountId","interval_n":"intervalN","interval_type":"intervalType","start_date_ms":"startDate","end_date_ms":"endDate","next_occurrence_ms":"nextOccurrence","status":"status","is_auto_post":"isAutoPost","recurrence_day":"recurrenceDay","recurrence_month":"recurrenceMonth","created_at_ms":"createdAt","updated_at_ms":"updatedAt","deleted_at_ms":"deletedAt"}'::jsonb
    when 'journals' then '{"id":"id","workplace_id":"workplaceId","journal_date_ms":"journalDate","description":"description","notes":"notes","currency_code":"currencyCode","status":"status","original_journal_id":"originalJournalId","reversing_journal_id":"reversingJournalId","planned_payment_id":"plannedPaymentId","total_amount":"totalAmount","transaction_count":"transactionCount","display_type":"displayType","created_at_ms":"createdAt","updated_at_ms":"updatedAt","deleted_at_ms":"deletedAt"}'::jsonb
    when 'transactions' then '{"id":"id","workplace_id":"workplaceId","journal_id":"journalId","account_id":"accountId","amount":"amount","transaction_type":"transactionType","currency_code":"currencyCode","transaction_date_ms":"transactionDate","notes":"notes","exchange_rate":"exchangeRate","created_at_ms":"createdAt","updated_at_ms":"updatedAt","deleted_at_ms":"deletedAt"}'::jsonb
    when 'journalMetadata' then '{"id":"id","workplace_id":"workplaceId","journal_id":"journalId","import_source":"importSource","original_sms_id":"originalSmsId","metadata_json":"metadataJson","reference_number":"referenceNumber","capture_review_state":"captureReviewState","has_historical_sms_evidence":"hasHistoricalSmsEvidence","created_at_ms":"createdAt","updated_at_ms":"updatedAt"}'::jsonb
    when 'people' then '{"id":"id","workplace_id":"workplaceId","name":"name","notes":"notes","icon":"icon","color":"color","default_currency_code":"defaultCurrencyCode","payment_handle":"paymentHandle","phone":"phone","email":"email","is_pinned":"isPinned","archived_at_ms":"archivedAt","created_at_ms":"createdAt","updated_at_ms":"updatedAt","deleted_at_ms":"deletedAt"}'::jsonb
    when 'personAccounts' then '{"id":"id","workplace_id":"workplaceId","person_id":"personId","account_id":"accountId","created_at_ms":"createdAt","updated_at_ms":"updatedAt","deleted_at_ms":"deletedAt"}'::jsonb
    when 'openItems' then '{"id":"id","workplace_id":"workplaceId","person_id":"personId","originating_journal_id":"originatingJournalId","account_id":"accountId","direction":"direction","original_amount":"originalAmount","currency_code":"currencyCode","created_at_ms":"createdAt","updated_at_ms":"updatedAt","deleted_at_ms":"deletedAt"}'::jsonb
    when 'settlementAllocations' then '{"id":"id","workplace_id":"workplaceId","person_id":"personId","open_item_id":"openItemId","settlement_journal_id":"settlementJournalId","account_id":"accountId","allocation_kind":"allocationKind","amount":"amount","is_active":"isActive","created_at_ms":"createdAt","updated_at_ms":"updatedAt","deleted_at_ms":"deletedAt"}'::jsonb
    when 'inboxRecords' then '{"id":"id","workplace_id":"workplaceId","channel":"channel","device_source_id":"deviceSourceId","input_date_ms":"inputDate","input_fingerprint":"inputFingerprint","parse_status":"parseStatus","parsed_amount":"parsedAmount","parsed_currency_code":"parsedCurrencyCode","parsed_merchant":"parsedMerchant","parsed_account_source":"parsedAccountSource","reference_number":"referenceNumber","direction":"direction","processing_status":"processingStatus","linked_journal_id":"linkedJournalId","duplicate_journal_id":"duplicateJournalId","duplicate_confidence":"duplicateConfidence","parse_confidence":"parseConfidence","parse_reason":"parseReason","metadata_json":"metadataJson","first_seen_at_ms":"firstSeenAt","last_scanned_at_ms":"lastScannedAt","processed_at_ms":"processedAt","created_at_ms":"createdAt","updated_at_ms":"updatedAt"}'::jsonb
    when 'transactionInboxRecords' then '{"id":"id","workplace_id":"workplaceId","channel":"channel","device_source_id":"deviceSourceId","input_date_ms":"inputDate","input_fingerprint":"inputFingerprint","parse_status":"parseStatus","parsed_amount":"parsedAmount","parsed_currency_code":"parsedCurrencyCode","parsed_merchant":"parsedMerchant","parsed_account_source":"parsedAccountSource","reference_number":"referenceNumber","direction":"direction","processing_status":"processingStatus","linked_journal_id":"linkedJournalId","duplicate_journal_id":"duplicateJournalId","duplicate_confidence":"duplicateConfidence","parse_confidence":"parseConfidence","parse_reason":"parseReason","metadata_json":"metadataJson","first_seen_at_ms":"firstSeenAt","last_scanned_at_ms":"lastScannedAt","processed_at_ms":"processedAt","created_at_ms":"createdAt","updated_at_ms":"updatedAt"}'::jsonb
    when 'auditLogs' then '{"id":"id","workplace_id":"workplaceId","entity_type":"entityType","entity_id":"entityId","action":"action","changes":"changes","timestamp_ms":"timestamp","created_at_ms":"createdAt","source":"source","event_type":"eventType","correlation_id":"correlationId"}'::jsonb
    else null
  end
$$;

create function sync_internal.entity_wire_keys(p_entity_type text)
returns text[] language plpgsql immutable set search_path = '' as $$
declare v_keys text[];
begin
  select array_agg(value order by value) into v_keys
  from jsonb_each_text(sync_internal.entity_wire_map(p_entity_type));
  if v_keys is null then
    raise exception using errcode = '22023', message = 'INVALID_SNAPSHOT_PAYLOAD: unknown or excluded entity collection "' || coalesce(p_entity_type, '') || '"';
  end if;
  return v_keys;
end $$;

create function sync_internal.serialize_entity_row(p_entity_type text, p_row jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  v_field record;
  v_serialized jsonb := '{}'::jsonb;
begin
  if p_entity_type in ('workplaceSettings', 'workplace_settings') then
    return p_row -> 'settings_json';
  end if;
  for v_field in
    select key as row_key, value as wire_key
    from jsonb_each_text(sync_internal.entity_wire_map(p_entity_type))
  loop
    if p_row ? v_field.row_key then
      v_serialized := v_serialized || jsonb_build_object(v_field.wire_key, p_row -> v_field.row_key);
    end if;
  end loop;
  return v_serialized;
end $$;

create function sync_internal.serialize_entity_rows(p_workplace_id uuid, p_entity_type text)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v_table text;
  v_rows jsonb;
begin
  v_table := case p_entity_type
    when 'accounts' then 'workplace_accounts'
    when 'accountMetadata' then 'workplace_account_metadata'
    when 'accountMatchers' then 'workplace_account_matchers'
    when 'budgets' then 'workplace_budgets'
    when 'budgetScopes' then 'workplace_budget_scopes'
    when 'plannedPayments' then 'workplace_planned_payments'
    when 'journals' then 'workplace_journals'
    when 'transactions' then 'workplace_transactions'
    when 'journalMetadata' then 'workplace_journal_metadata'
    when 'people' then 'workplace_people'
    when 'personAccounts' then 'workplace_person_accounts'
    when 'openItems' then 'workplace_open_items'
    when 'settlementAllocations' then 'workplace_settlement_allocations'
    when 'transactionInboxRecords' then 'workplace_transaction_inbox_records'
    else null
  end;
  if v_table is null then
    raise exception using errcode = '22023', message = 'INVALID_SNAPSHOT_PAYLOAD: unknown entity collection';
  end if;
  execute format(
    'select coalesce(jsonb_agg(sync_internal.serialize_entity_row(%L, to_jsonb(r)) order by r.created_at_ms, r.id), ''[]''::jsonb) from public.%I r where r.workplace_id = $1',
    p_entity_type,
    v_table
  ) into v_rows using p_workplace_id;
  return v_rows;
end $$;

create function sync_internal.validate_publish_chunk_records(p_entity_type text, p_records jsonb, p_workplace_id uuid)
returns void language plpgsql immutable set search_path = '' as $$
declare
  v_allowed text[];
  v_rec jsonb;
  v_parsed jsonb;
begin
  if p_records is null or jsonb_typeof(p_records) <> 'array' then
    raise exception using errcode = '22023', message = 'INVALID_SNAPSHOT_PAYLOAD: chunk records must be an array';
  end if;

  v_allowed := sync_internal.entity_wire_keys(p_entity_type);

  for v_rec in select * from jsonb_array_elements(p_records) loop
    perform sync_internal.assert_allowed_keys(v_rec, v_allowed, p_entity_type);
    if coalesce(v_rec ->> 'workplaceId', '') <> p_workplace_id::text then
      raise exception using errcode = '22023', message = 'INVALID_SNAPSHOT_PAYLOAD: workplaceId mismatch on ' || p_entity_type;
    end if;
    if coalesce(trim(v_rec ->> 'id'), '') = '' then
      raise exception using errcode = '22023', message = 'INVALID_SNAPSHOT_PAYLOAD: missing id on ' || p_entity_type;
    end if;

    if p_entity_type = 'transactionInboxRecords' then
      if (v_rec ->> 'channel') not in ('sms', 'voice') then
        raise exception using errcode = '22023', message = 'INVALID_SNAPSHOT_PAYLOAD: excluded inbox channel';
      end if;
      if v_rec ->> 'metadataJson' is not null then
        begin
          v_parsed := (v_rec ->> 'metadataJson')::jsonb;
        exception when invalid_text_representation then
          raise exception using errcode = '22023', message = 'INVALID_SNAPSHOT_PAYLOAD: invalid metadataJson';
        end;
        perform sync_internal.assert_no_excluded_json_keys(v_parsed, 'transactionInboxRecords.metadataJson');
      end if;
    elsif p_entity_type = 'journalMetadata' then
      if (v_rec ->> 'importSource') = 'email' then
        raise exception using errcode = '22023', message = 'INVALID_SNAPSHOT_PAYLOAD: excluded email importSource';
      end if;
      if v_rec ->> 'metadataJson' is not null then
        begin
          v_parsed := (v_rec ->> 'metadataJson')::jsonb;
        exception when invalid_text_representation then
          raise exception using errcode = '22023', message = 'INVALID_SNAPSHOT_PAYLOAD: invalid metadataJson';
        end;
        perform sync_internal.assert_no_excluded_json_keys(v_parsed, 'journalMetadata.metadataJson');
      end if;
    elsif p_entity_type = 'auditLogs' then
      if (v_rec ->> 'entityType') not in (
        'workplace','workplace_settings','account','account_matcher','budget',
        'planned_payment','journal','transaction','person','person_account',
        'open_item','settlement_allocation','transaction_inbox_record'
      ) then
        raise exception using errcode = '22023', message = 'INVALID_SNAPSHOT_PAYLOAD: excluded audit entityType';
      end if;
      begin
        v_parsed := (v_rec ->> 'changes')::jsonb;
      exception when invalid_text_representation then
        raise exception using errcode = '22023', message = 'INVALID_SNAPSHOT_PAYLOAD: invalid audit changes JSON';
      end;
      perform sync_internal.assert_no_excluded_json_keys(v_parsed, 'auditLogs.changes');
      if (v_rec ->> 'entityType') = 'transaction_inbox_record' and (
        coalesce(v_parsed #>> '{after,channel}', '') = 'email' or
        coalesce(v_parsed #>> '{before,channel}', '') = 'email' or
        coalesce(v_parsed #>> '{details,channel}', '') = 'email'
      ) then
        raise exception using errcode = '22023', message = 'INVALID_SNAPSHOT_PAYLOAD: excluded email audit event';
      end if;
    elsif p_entity_type = 'journals' then
      if (v_rec ->> 'status') not in ('POSTED', 'REVERSED', 'PLANNED', 'SKIPPED', 'PAUSED') then
        raise exception using errcode = '22023', message = 'INVALID_SNAPSHOT_PAYLOAD: invalid journal status';
      end if;
    end if;
  end loop;
end $$;

create function sync_internal.validate_write_bundle(p_workplace_id uuid, p_bundle jsonb)
returns void language plpgsql immutable set search_path = '' as $$
declare
  v_entities jsonb := coalesce(p_bundle -> 'entities', '{}'::jsonb);
  v_records jsonb;
  v_key text;
  v_type text;
  v_elem jsonb;
  v_claim jsonb;
  v_allowed_claim_keys text[];
begin
  perform sync_internal.assert_allowed_keys(
    v_entities,
    array[
      'workplace','workplaceSettings','accounts','accountMetadata','clearedAccountMetadataAccountIds',
      'removedAccountMetadataIds','accountMatchers','budgets','budgetScopes',
      'replaceBudgetScopeBudgetIds','removedBudgetScopeIds','plannedPayments','journals',
      'transactions','journalMetadata','people','personAccounts','openItems',
      'settlementAllocations','inboxRecords'
    ],
    'entities'
  );

  if v_entities ? 'workplace' then
    perform sync_internal.assert_allowed_keys(v_entities -> 'workplace', sync_internal.entity_wire_keys('workplace'), 'workplace');
    if coalesce(v_entities -> 'workplace' ->> 'id', '') <> p_workplace_id::text then
      raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: workplaceId mismatch';
    end if;
  end if;
  if v_entities ? 'workplaceSettings' then
    perform sync_internal.assert_allowed_keys(
      v_entities -> 'workplaceSettings',
      array['workplaceId','autoSettlePeopleBalances','automaticTransactionCapture','openCaptureMerchants','captureDescriptionDefaults','captureCategoryDefaults','dismissedPatternIds','accountMatcherSuppressions','safeToSpendDays'],
      'workplaceSettings'
    );
    if coalesce(v_entities -> 'workplaceSettings' ->> 'workplaceId', '') <> p_workplace_id::text then
      raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: workplaceSettings.workplaceId mismatch';
    end if;
  end if;

  for v_key, v_type in
    select * from (values
      ('accounts','accounts'), ('accountMetadata','accountMetadata'), ('accountMatchers','accountMatchers'),
      ('budgets','budgets'), ('budgetScopes','budgetScopes'), ('plannedPayments','plannedPayments'),
      ('journals','journals'), ('transactions','transactions'), ('journalMetadata','journalMetadata'),
      ('people','people'), ('personAccounts','personAccounts'), ('openItems','openItems'),
      ('settlementAllocations','settlementAllocations'), ('inboxRecords','transactionInboxRecords')
    ) collections(entity_key, validator_type)
  loop
    if v_entities ? v_key then
      v_records := v_entities -> v_key;
      perform sync_internal.validate_publish_chunk_records(v_type, v_records, p_workplace_id);
    end if;
  end loop;

  for v_key in select unnest(array[
    'clearedAccountMetadataAccountIds','removedAccountMetadataIds',
    'replaceBudgetScopeBudgetIds','removedBudgetScopeIds'
  ]) loop
    if v_entities ? v_key and jsonb_typeof(v_entities -> v_key) <> 'array' then
      raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: ' || v_key || ' must be an array';
    end if;
  end loop;

  if jsonb_typeof(coalesce(p_bundle -> 'tombstones', '[]'::jsonb)) <> 'array' then
    raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: tombstones must be an array';
  end if;
  for v_elem in select * from jsonb_array_elements(coalesce(p_bundle -> 'tombstones', '[]'::jsonb)) loop
    perform sync_internal.assert_allowed_keys(v_elem, array['entityType','entityId','workplaceId','deletedAt','lastKnownSummary'], 'tombstone');
    if v_elem ->> 'entityType' not in ('budget','account_matcher')
       or coalesce(v_elem ->> 'workplaceId','') <> p_workplace_id::text
       or coalesce(trim(v_elem ->> 'entityId'),'') = ''
       or coalesce((v_elem ->> 'deletedAt')::bigint, -1) < 0 then
      raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: invalid tombstone';
    end if;
  end loop;

  if jsonb_typeof(coalesce(p_bundle -> 'auditEvents', '[]'::jsonb)) <> 'array' then
    raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: auditEvents must be an array';
  end if;
  if jsonb_array_length(coalesce(p_bundle -> 'auditEvents', '[]'::jsonb)) > 0 then
    perform sync_internal.validate_publish_chunk_records('auditLogs', p_bundle -> 'auditEvents', p_workplace_id);
  end if;

  if jsonb_typeof(coalesce(p_bundle -> 'occurrenceClaims', '[]'::jsonb)) <> 'array' then
    raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: occurrenceClaims must be an array';
  end if;
  for v_claim in select * from jsonb_array_elements(coalesce(p_bundle -> 'occurrenceClaims', '[]'::jsonb)) loop
    v_allowed_claim_keys := case v_claim ->> 'kind'
      when 'journal' then array['plannedPaymentId','occurrenceDayMs','kind','journalId','advanceCursor']
      when 'no_destination' then array['plannedPaymentId','occurrenceDayMs','kind']
      else null
    end;
    if v_allowed_claim_keys is null then
      raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: invalid occurrence claim kind';
    end if;
    perform sync_internal.assert_allowed_keys(v_claim, v_allowed_claim_keys, 'occurrenceClaim');
    if coalesce(trim(v_claim ->> 'plannedPaymentId'), '') = ''
       or coalesce((v_claim ->> 'occurrenceDayMs')::bigint, -1) < 0
       or (v_claim ->> 'kind' = 'journal' and coalesce(trim(v_claim ->> 'journalId'), '') = '')
       or (v_claim ->> 'kind' = 'journal' and (not (v_claim ? 'advanceCursor') or jsonb_typeof(v_claim -> 'advanceCursor') <> 'boolean'))
       or (v_claim ? 'advanceCursor' and jsonb_typeof(v_claim -> 'advanceCursor') <> 'boolean') then
      raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: invalid occurrence claim';
    end if;
  end loop;
end $$;

create function sync_internal.assert_active_references(
  p_workplace_id uuid,
  p_error_prefix text default 'INVALID_ACTION_PAYLOAD'
) returns void language plpgsql set search_path = '' as $$
declare
  v_bad_ref text;
begin
  select a.id into v_bad_ref
  from public.workplace_accounts a
  where a.workplace_id = p_workplace_id and a.parent_account_id is not null
    and not exists (
      select 1 from public.workplace_accounts parent
      where parent.workplace_id = p_workplace_id and parent.id = a.parent_account_id
    )
  limit 1;
  if v_bad_ref is not null then
    raise exception using errcode = '22023', message = p_error_prefix || ': broken account parent reference on ' || v_bad_ref;
  end if;

  select m.id into v_bad_ref
  from public.workplace_account_metadata m
  where m.workplace_id = p_workplace_id and m.pay_from_account_id is not null
    and not exists (
      select 1 from public.workplace_accounts a
      where a.workplace_id = p_workplace_id and a.id = m.pay_from_account_id
    )
  limit 1;
  if v_bad_ref is not null then
    raise exception using errcode = '22023', message = p_error_prefix || ': broken account metadata reference on ' || v_bad_ref;
  end if;

  select m.id into v_bad_ref
  from public.workplace_account_matchers m
  where m.workplace_id = p_workplace_id
    and not exists (
      select 1 from public.workplace_accounts a
      where a.workplace_id = p_workplace_id and a.id = m.account_id
    )
  limit 1;
  if v_bad_ref is not null then
    raise exception using errcode = '22023', message = p_error_prefix || ': broken account matcher reference on ' || v_bad_ref;
  end if;

  select b.id into v_bad_ref
  from public.workplace_budgets b
  cross join lateral jsonb_array_elements_text(coalesce(b.asset_account_ids, '[]'::jsonb)) asset(account_id)
  where b.workplace_id = p_workplace_id
    and not exists (
      select 1 from public.workplace_accounts a
      where a.workplace_id = p_workplace_id and a.id = asset.account_id
    )
  limit 1;
  if v_bad_ref is not null then
    raise exception using errcode = '22023', message = p_error_prefix || ': broken budget asset reference on ' || v_bad_ref;
  end if;

  select s.id into v_bad_ref
  from public.workplace_budget_scopes s
  where s.workplace_id = p_workplace_id
    and (
      not exists (select 1 from public.workplace_budgets b where b.workplace_id = p_workplace_id and b.id = s.budget_id)
      or not exists (select 1 from public.workplace_accounts a where a.workplace_id = p_workplace_id and a.id = s.account_id)
    )
  limit 1;
  if v_bad_ref is not null then
    raise exception using errcode = '22023', message = p_error_prefix || ': broken budget scope reference on ' || v_bad_ref;
  end if;

  select p.id into v_bad_ref
  from public.workplace_planned_payments p
  where p.workplace_id = p_workplace_id
    and (
      not exists (select 1 from public.workplace_accounts a where a.workplace_id = p_workplace_id and a.id = p.from_account_id)
      or (p.to_account_id is not null and not exists (
        select 1 from public.workplace_accounts a where a.workplace_id = p_workplace_id and a.id = p.to_account_id
      ))
    )
  limit 1;
  if v_bad_ref is not null then
    raise exception using errcode = '22023', message = p_error_prefix || ': broken planned payment reference on ' || v_bad_ref;
  end if;

  select j.id into v_bad_ref
  from public.workplace_journals j
  where j.workplace_id = p_workplace_id and j.planned_payment_id is not null
    and not exists (
      select 1 from public.workplace_planned_payments p
      where p.workplace_id = p_workplace_id and p.id = j.planned_payment_id
    )
  limit 1;
  if v_bad_ref is not null then
    raise exception using errcode = '22023', message = p_error_prefix || ': broken planned journal reference on ' || v_bad_ref;
  end if;

  select t.id into v_bad_ref
  from public.workplace_transactions t
  where t.workplace_id = p_workplace_id
    and (
      not exists (select 1 from public.workplace_journals j where j.workplace_id = p_workplace_id and j.id = t.journal_id)
      or not exists (select 1 from public.workplace_accounts a where a.workplace_id = p_workplace_id and a.id = t.account_id)
    )
  limit 1;
  if v_bad_ref is not null then
    raise exception using errcode = '22023', message = p_error_prefix || ': broken transaction reference on ' || v_bad_ref;
  end if;

  select pa.id into v_bad_ref
  from public.workplace_person_accounts pa
  where pa.workplace_id = p_workplace_id
    and (
      not exists (select 1 from public.workplace_people p where p.workplace_id = p_workplace_id and p.id = pa.person_id)
      or not exists (select 1 from public.workplace_accounts a where a.workplace_id = p_workplace_id and a.id = pa.account_id)
    )
  limit 1;
  if v_bad_ref is not null then
    raise exception using errcode = '22023', message = p_error_prefix || ': broken person account reference on ' || v_bad_ref;
  end if;

  select i.id into v_bad_ref
  from public.workplace_open_items i
  where i.workplace_id = p_workplace_id
    and (
      not exists (select 1 from public.workplace_people p where p.workplace_id = p_workplace_id and p.id = i.person_id)
      or not exists (select 1 from public.workplace_accounts a where a.workplace_id = p_workplace_id and a.id = i.account_id)
      or not exists (select 1 from public.workplace_journals j where j.workplace_id = p_workplace_id and j.id = i.originating_journal_id)
    )
  limit 1;
  if v_bad_ref is not null then
    raise exception using errcode = '22023', message = p_error_prefix || ': broken open item reference on ' || v_bad_ref;
  end if;

  select s.id into v_bad_ref
  from public.workplace_settlement_allocations s
  where s.workplace_id = p_workplace_id
    and (
      not exists (select 1 from public.workplace_people p where p.workplace_id = p_workplace_id and p.id = s.person_id)
      or not exists (select 1 from public.workplace_accounts a where a.workplace_id = p_workplace_id and a.id = s.account_id)
      or not exists (select 1 from public.workplace_open_items i where i.workplace_id = p_workplace_id and i.id = s.open_item_id)
      or not exists (select 1 from public.workplace_journals j where j.workplace_id = p_workplace_id and j.id = s.settlement_journal_id)
    )
  limit 1;
  if v_bad_ref is not null then
    raise exception using errcode = '22023', message = p_error_prefix || ': broken settlement allocation reference on ' || v_bad_ref;
  end if;

  select i.id into v_bad_ref
  from public.workplace_transaction_inbox_records i
  where i.workplace_id = p_workplace_id
    and (
      (i.linked_journal_id is not null and not exists (
        select 1 from public.workplace_journals j where j.workplace_id = p_workplace_id and j.id = i.linked_journal_id
      ))
      or (i.duplicate_journal_id is not null and not exists (
        select 1 from public.workplace_journals j where j.workplace_id = p_workplace_id and j.id = i.duplicate_journal_id
      ))
    )
  limit 1;
  if v_bad_ref is not null then
    raise exception using errcode = '22023', message = p_error_prefix || ': broken inbox journal reference on ' || v_bad_ref;
  end if;
end $$;

create function public.begin_workplace_publish(
  p_origin_device_id uuid,
  p_idempotency_key text,
  p_attempt_id uuid,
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
  v_user_id := sync_internal.require_enrolled_device(p_origin_device_id);
  if p_idempotency_key is null or trim(p_idempotency_key) = '' then
    raise exception using errcode = '22023', message = 'INVALID_SNAPSHOT_PAYLOAD: idempotencyKey required';
  end if;
  if p_attempt_id is null then
    raise exception using errcode = '22023', message = 'INVALID_SNAPSHOT_PAYLOAD: attemptId required';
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
  where user_id = v_user_id and idempotency_key = p_idempotency_key
  for update;

  if found then
    if v_existing.workplace_id <> v_workplace_id then
      raise exception using errcode = '23505', message = 'PUBLISH_IDEMPOTENCY_CONFLICT';
    end if;
    if v_existing.status = 'completed' then
      return jsonb_build_object(
        'sessionId', v_existing.id,
        'status', 'completed',
        'workplaceId', v_existing.workplace_id,
        'result', v_existing.result_json
      );
    end if;
    if v_existing.attempt_id is distinct from p_attempt_id then
      delete from sync_internal.publish_session_chunks where session_id = v_existing.id;
      update sync_internal.publish_sessions
      set attempt_id = p_attempt_id,
          origin_device_id = p_origin_device_id,
          expected_chunk_count = p_expected_chunk_count,
          workplace_payload = p_workplace,
          workplace_settings_payload = p_workplace_settings
      where id = v_existing.id;
    elsif v_existing.origin_device_id is distinct from p_origin_device_id
       or v_existing.expected_chunk_count is distinct from p_expected_chunk_count
       or v_existing.workplace_payload is distinct from p_workplace
       or v_existing.workplace_settings_payload is distinct from p_workplace_settings then
      raise exception using errcode = '22023', message = 'PUBLISH_ATTEMPT_MANIFEST_MISMATCH';
    end if;
    return jsonb_build_object(
      'sessionId', v_existing.id,
      'status', 'staging',
      'workplaceId', v_existing.workplace_id,
      'attemptId', p_attempt_id
    );
  end if;

  if v_existing_wp.id is not null then
    raise exception using errcode = '23505', message = 'WORKPLACE_ALREADY_PUBLISHED';
  end if;

  insert into sync_internal.publish_sessions (
    idempotency_key, attempt_id, user_id, origin_device_id, workplace_id,
    expected_chunk_count,
    workplace_payload, workplace_settings_payload, status
  ) values (
    p_idempotency_key, p_attempt_id, v_user_id, p_origin_device_id, v_workplace_id,
    p_expected_chunk_count,
    p_workplace, p_workplace_settings, 'staging'
  ) returning id into v_session_id;

  return jsonb_build_object(
    'sessionId', v_session_id,
    'status', 'staging',
    'workplaceId', v_workplace_id,
    'attemptId', p_attempt_id
  );
end $$;

-- Upload a staged snapshot chunk (idempotent per session_id + chunk_index).
create function public.upload_workplace_publish_chunk(
  p_origin_device_id uuid,
  p_session_id uuid,
  p_attempt_id uuid,
  p_chunk_index integer,
  p_entity_type text,
  p_records jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user_id uuid;
  v_session sync_internal.publish_sessions%rowtype;
begin
  v_user_id := sync_internal.require_enrolled_device(p_origin_device_id);

  select * into v_session
  from sync_internal.publish_sessions
  where id = p_session_id and user_id = v_user_id
  for update;

  if not found then
    raise exception using errcode = '42501', message = 'PUBLISH_SESSION_NOT_FOUND';
  end if;
  if v_session.attempt_id is distinct from p_attempt_id then
    raise exception using errcode = '22023', message = 'PUBLISH_ATTEMPT_MISMATCH';
  end if;
  if v_session.status = 'completed' then
    return jsonb_build_object(
      'sessionId', v_session.id,
      'attemptId', v_session.attempt_id,
      'chunkIndex', p_chunk_index,
      'recordCount', coalesce(jsonb_array_length(p_records), 0)
    );
  end if;
  if v_session.origin_device_id <> p_origin_device_id then
    raise exception using errcode = '42501', message = 'DEVICE_NOT_ENROLLED';
  end if;
  if p_chunk_index is null or p_chunk_index < 0 or p_chunk_index >= v_session.expected_chunk_count then
    raise exception using errcode = '22023', message = 'INVALID_SNAPSHOT_PAYLOAD: chunkIndex out of bounds';
  end if;

  perform sync_internal.validate_publish_chunk_records(p_entity_type, p_records, v_session.workplace_id);

  insert into sync_internal.publish_session_chunks (session_id, chunk_index, entity_type, records)
  values (v_session.id, p_chunk_index, p_entity_type, p_records)
  on conflict (session_id, chunk_index) do nothing;

  if not exists (
    select 1 from sync_internal.publish_session_chunks
    where session_id = v_session.id
      and chunk_index = p_chunk_index
      and entity_type = p_entity_type
      and records = p_records
  ) then
    raise exception using errcode = '22023', message = 'PUBLISH_CHUNK_MISMATCH';
  end if;

  return jsonb_build_object(
    'sessionId', v_session.id,
    'attemptId', v_session.attempt_id,
    'chunkIndex', p_chunk_index,
    'recordCount', jsonb_array_length(p_records)
  );
end $$;

-- Mirror client getCurrencyPrecision / convertJournalCurrencyAmount minor-unit rounding.
create function sync_internal.currency_precision(p_code text)
returns integer language sql immutable set search_path = '' as $$
  select case upper(coalesce(p_code, ''))
    when 'AFN' then 0 when 'BIF' then 0 when 'CLP' then 0 when 'COP' then 0
    when 'DJF' then 0 when 'GNF' then 0 when 'ISK' then 0 when 'JPY' then 0
    when 'KMF' then 0 when 'KRW' then 0 when 'PYG' then 0 when 'RWF' then 0
    when 'UGX' then 0 when 'VND' then 0 when 'VUV' then 0 when 'XAF' then 0
    when 'XOF' then 0 when 'XPF' then 0
    when 'BHD' then 3 when 'IQD' then 3 when 'JOD' then 3 when 'KWD' then 3
    when 'LYD' then 3 when 'OMR' then 3 when 'TND' then 3
    when 'CLF' then 4
    else 2
  end
$$;

create function sync_internal.assert_posted_journal_balanced(
  p_workplace_id uuid,
  p_journal_id text,
  p_error_prefix text default 'INVALID_ACTION_PAYLOAD'
) returns void language plpgsql set search_path = '' as $$
declare
  v_jrn public.workplace_journals%rowtype;
  v_tx_count integer;
  v_diff numeric;
  v_precision integer;
begin
  select * into v_jrn from public.workplace_journals
  where workplace_id = p_workplace_id and id = p_journal_id;
  if not found or v_jrn.deleted_at_ms is not null or v_jrn.status <> 'POSTED' then
    return;
  end if;
  v_precision := sync_internal.currency_precision(v_jrn.currency_code);
  select count(*),
    abs(coalesce(sum(
      case when t.transaction_type = 'DEBIT'
        then round(t.amount * coalesce(t.exchange_rate, 1), v_precision)
        else -round(t.amount * coalesce(t.exchange_rate, 1), v_precision)
      end
    ), 0))
  into v_tx_count, v_diff
  from public.workplace_transactions t
  where t.workplace_id = p_workplace_id and t.journal_id = p_journal_id and t.deleted_at_ms is null;

  -- After per-line rounding, client requires exact zero debit/credit totals.
  if v_tx_count < 2 or v_diff <> 0 then
    raise exception using errcode = '22023', message = p_error_prefix || ': unbalanced POSTED journal ' || p_journal_id;
  end if;
end $$;

create function public.finalize_workplace_publish(
  p_origin_device_id uuid,
  p_session_id uuid,
  p_attempt_id uuid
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
  v_user_id := sync_internal.require_enrolled_device(p_origin_device_id);

  select * into v_session
  from sync_internal.publish_sessions
  where id = p_session_id and user_id = v_user_id
  for update;

  if not found then
    raise exception using errcode = '42501', message = 'PUBLISH_SESSION_NOT_FOUND';
  end if;
  if v_session.attempt_id is distinct from p_attempt_id then
    raise exception using errcode = '22023', message = 'PUBLISH_ATTEMPT_MISMATCH';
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
  select projected.*
  from sync_internal.publish_session_chunks c,
       lateral jsonb_array_elements(c.records) r,
       lateral sync_internal.project_accounts_row(v_session.workplace_id, r) projected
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
    (r ->> 'minimumPaymentAmount')::numeric, (r ->> 'minimumBalanceAmount')::numeric,
    (r ->> 'creditLimitAmount')::numeric, (r ->> 'aprBps')::integer,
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
    r ->> 'id', r ->> 'name', (r ->> 'amount')::numeric, r ->> 'currencyCode',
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
  select projected.*
  from sync_internal.publish_session_chunks c,
       lateral jsonb_array_elements(c.records) r,
       lateral sync_internal.project_planned_payments_row(v_session.workplace_id, r) projected
  where c.session_id = v_session.id and c.entity_type = 'plannedPayments';

  insert into public.workplace_journals (
    workplace_id, id, journal_date_ms, description, notes, currency_code, status,
    original_journal_id, reversing_journal_id, planned_payment_id, occurrence_day_ms,
    total_amount, transaction_count, display_type,
    created_at_ms, updated_at_ms, deleted_at_ms, revision
  )
  select
    v_session.workplace_id,
    r ->> 'id', (r ->> 'journalDate')::bigint, r ->> 'description', r ->> 'notes',
    r ->> 'currencyCode', r ->> 'status', r ->> 'originalJournalId', r ->> 'reversingJournalId',
    r ->> 'plannedPaymentId',
    case
      when r ->> 'plannedPaymentId' is not null then
        sync_internal.extract_occurrence_day_ms(
          (r ->> 'journalDate')::bigint,
          (
            select meta ->> 'metadataJson'
            from sync_internal.publish_session_chunks mc,
                 lateral jsonb_array_elements(mc.records) meta
            where mc.session_id = v_session.id
              and mc.entity_type = 'journalMetadata'
              and meta ->> 'journalId' = r ->> 'id'
            limit 1
          ),
          null
        )
      else null
    end,
    (r ->> 'totalAmount')::numeric,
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
    r ->> 'id', r ->> 'journalId', r ->> 'accountId', (r ->> 'amount')::numeric,
    r ->> 'transactionType', r ->> 'currencyCode', (r ->> 'transactionDate')::bigint,
    r ->> 'notes', (r ->> 'exchangeRate')::numeric,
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
    r ->> 'direction', (r ->> 'originalAmount')::numeric, r ->> 'currencyCode',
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
    r ->> 'accountId', r ->> 'allocationKind', (r ->> 'amount')::numeric,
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
    r ->> 'inputFingerprint', r ->> 'parseStatus', (r ->> 'parsedAmount')::numeric,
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

  perform sync_internal.assert_active_references(v_session.workplace_id, 'INVALID_SNAPSHOT_PAYLOAD');

  for v_unbalanced_journal in
    select j.id
    from public.workplace_journals j
    where j.workplace_id = v_session.workplace_id
      and j.deleted_at_ms is null
      and j.status = 'POSTED'
  loop
    perform sync_internal.assert_posted_journal_balanced(
      v_session.workplace_id,
      v_unbalanced_journal,
      'INVALID_SNAPSHOT_PAYLOAD'
    );
  end loop;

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
    'workplaceId', v_session.workplace_id,
    'ownerUserId', v_user_id,
    'publishedByDeviceId', p_origin_device_id,
    'serverAcceptedAt', v_now_ms,
    'checkpoint', 1,
    'revisions', v_revisions,
    'acceptedAuditIds', v_audit_ids,
    'attemptId', v_session.attempt_id
  );

  update sync_internal.publish_sessions
  set status = 'completed',
      result_json = v_result,
      completed_at = now()
  where id = v_session.id;

  delete from sync_internal.publish_session_chunks where session_id = v_session.id;

  return v_result;
end $$;

create function public.get_workplace_snapshot(
  p_workplace_id uuid,
  p_origin_device_id uuid,
  p_audit_limit integer default 500,
  p_audit_cursor text default null,
  p_expected_checkpoint bigint default null
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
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
  -- Serialize with push_workplace_actions so multi-table snapshot reads are not torn.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('workplace_sync:' || p_workplace_id::text));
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
    coalesce(jsonb_agg(sync_internal.serialize_entity_row('auditLogs', to_jsonb(trimmed)) order by timestamp_ms asc, id asc), '[]'::jsonb),
    (select count(*) from paged) > v_limit,
    (select timestamp_ms::text || ':' || id from trimmed order by timestamp_ms desc, id desc limit 1)
  into v_audit_rows, v_has_more, v_next_cursor
  from trimmed;

  if not v_has_more then
    v_next_cursor := null;
  end if;

  if p_audit_cursor is not null then
    return jsonb_build_object(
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
    'workplaceId', v_wp.id,
    'checkpoint', v_wp.current_checkpoint,
    'serverSnapshotAt', v_now_ms,
    'revisions', v_revisions,
    'snapshot', jsonb_build_object(
      'workplace', sync_internal.serialize_entity_row('workplace', to_jsonb(v_wp)),
      'workplaceSettings', v_settings,
      'accounts', sync_internal.serialize_entity_rows(p_workplace_id, 'accounts'),
      'accountMetadata', sync_internal.serialize_entity_rows(p_workplace_id, 'accountMetadata'),
      'accountMatchers', sync_internal.serialize_entity_rows(p_workplace_id, 'accountMatchers'),
      'budgets', sync_internal.serialize_entity_rows(p_workplace_id, 'budgets'),
      'budgetScopes', sync_internal.serialize_entity_rows(p_workplace_id, 'budgetScopes'),
      'plannedPayments', sync_internal.serialize_entity_rows(p_workplace_id, 'plannedPayments'),
      'journals', sync_internal.serialize_entity_rows(p_workplace_id, 'journals'),
      'transactions', sync_internal.serialize_entity_rows(p_workplace_id, 'transactions'),
      'journalMetadata', sync_internal.serialize_entity_rows(p_workplace_id, 'journalMetadata'),
      'people', sync_internal.serialize_entity_rows(p_workplace_id, 'people'),
      'personAccounts', sync_internal.serialize_entity_rows(p_workplace_id, 'personAccounts'),
      'openItems', sync_internal.serialize_entity_rows(p_workplace_id, 'openItems'),
      'settlementAllocations', sync_internal.serialize_entity_rows(p_workplace_id, 'settlementAllocations'),
      'transactionInboxRecords', sync_internal.serialize_entity_rows(p_workplace_id, 'transactionInboxRecords'),
      'auditLogs', v_audit_rows
    ),
    'hasMoreAuditLogs', v_has_more,
    'nextAuditCursor', v_next_cursor
  );
end $$;

revoke all on function
  public.begin_workplace_publish(uuid, text, uuid, jsonb, jsonb, integer),
  public.upload_workplace_publish_chunk(uuid, uuid, uuid, integer, text, jsonb),
  public.finalize_workplace_publish(uuid, uuid, uuid),
  public.get_workplace_snapshot(uuid, uuid, integer, text, bigint)
from public, anon;

grant execute on function
  public.begin_workplace_publish(uuid, text, uuid, jsonb, jsonb, integer),
  public.upload_workplace_publish_chunk(uuid, uuid, uuid, integer, text, jsonb),
  public.finalize_workplace_publish(uuid, uuid, uuid),
  public.get_workplace_snapshot(uuid, uuid, integer, text, bigint)
to authenticated;

-- Owner-only, enrolled-device cloud Workplace deletion request (idempotent, 30-day retention).
create function public.request_workplace_deletion(
  p_workplace_id uuid,
  p_origin_device_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user_id uuid;
  v_wp public.workplaces%rowtype;
  v_now timestamptz := now();
  v_expires timestamptz;
begin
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
    'workplaceId', p_workplace_id,
    'lifecycleStatus', 'deletion_pending',
    'deletionRequestedAt', (extract(epoch from v_now) * 1000)::bigint,
    'deletionExpiresAt', (extract(epoch from v_expires) * 1000)::bigint,
    'alreadyPending', false
  );
end $$;

-- Owner-only, enrolled-device listing of pending-deletion Workplaces for inspection and restore.
create function public.list_pending_deletion_workplaces(
  p_origin_device_id uuid
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_user_id uuid;
  v_now timestamptz := now();
  v_workplaces jsonb;
begin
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
    'workplaces', v_workplaces
  );
end $$;

-- Owner-only, enrolled-device lifecycle inspection for one Workplace.
--     Returns identical 'not_found' for non-existent, purged, or non-owned IDs (no cross-user leak).
create function public.get_workplace_lifecycle_status(
  p_workplace_id uuid,
  p_origin_device_id uuid
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_user_id uuid;
  v_wp public.workplaces%rowtype;
  v_now timestamptz := now();
begin
  v_user_id := sync_internal.require_enrolled_device(p_origin_device_id);

  select w.* into v_wp
  from public.workplaces w
  join public.workplace_memberships m on m.workplace_id = w.id
  where w.id = p_workplace_id
    and m.user_id = v_user_id
    and m.role = 'owner';

  if not found then
    return jsonb_build_object(
      'workplaceId', p_workplace_id,
      'lifecycleStatus', 'not_found',
      'deletionRequestedAt', null,
      'deletionExpiresAt', null,
      'canRestore', false
    );
  end if;

  if v_wp.lifecycle_status = 'active' then
    return jsonb_build_object(
      'workplaceId', v_wp.id,
      'lifecycleStatus', 'active',
      'deletionRequestedAt', null,
      'deletionExpiresAt', null,
      'canRestore', false
    );
  end if;

  return jsonb_build_object(
    'workplaceId', v_wp.id,
    'lifecycleStatus', case when v_wp.deletion_expires_at > v_now then 'deletion_pending' else 'deletion_expired' end,
    'deletionRequestedAt', (extract(epoch from v_wp.deletion_requested_at) * 1000)::bigint,
    'deletionExpiresAt', (extract(epoch from v_wp.deletion_expires_at) * 1000)::bigint,
    'canRestore', (v_wp.deletion_expires_at > v_now)
  );
end $$;

-- Owner-only, enrolled-device restore strictly before the server-side deletion deadline.
create function public.restore_workplace(
  p_workplace_id uuid,
  p_origin_device_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user_id uuid;
  v_wp public.workplaces%rowtype;
  v_now timestamptz := now();
  v_expires_ms bigint;
begin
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
    'workplaceId', p_workplace_id,
    'lifecycleStatus', 'active',
    'restored', true,
    'alreadyActive', false
  );
end $$;

-- Idempotent, transactionally safe permanent purge of expired cloud Workplaces
--     and all Workplace-owned data (including sync_internal.publish_sessions).
create function sync_internal.purge_expired_workplaces(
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
create function public.purge_expired_workplaces(
  p_batch_limit integer default 100
) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  return sync_internal.purge_expired_workplaces(p_batch_limit);
end $$;

revoke all on all tables in schema sync_internal from public, anon, authenticated;
revoke all on all functions in schema sync_internal from public, anon, authenticated;

revoke all on function
  public.request_workplace_deletion(uuid, uuid),
  public.list_pending_deletion_workplaces(uuid),
  public.get_workplace_lifecycle_status(uuid, uuid),
  public.restore_workplace(uuid, uuid),
  public.purge_expired_workplaces(integer)
from public, anon, authenticated;

grant execute on function
  public.request_workplace_deletion(uuid, uuid),
  public.list_pending_deletion_workplaces(uuid),
  public.get_workplace_lifecycle_status(uuid, uuid),
  public.restore_workplace(uuid, uuid)
to authenticated;

grant execute on function
  public.purge_expired_workplaces(integer)
to service_role;

-- Wire automatic purge to Supabase's supported pg_cron scheduler (runs hourly).
create extension if not exists pg_cron with schema pg_catalog;

do $$
begin
  perform cron.schedule(
    'purge-expired-cloud-workplaces',
    '15 * * * *',
    $cron$select sync_internal.purge_expired_workplaces(100);$cron$
  );
end $$;

-- Ordered change feed, action receipts, conflict resolution, and Realtime wake-up hints.

create table public.workplace_sync_events (
  workplace_id uuid not null references public.workplaces(id) on delete cascade,
  server_seq bigint not null check (server_seq >= 1),
  action_id uuid not null,
  acting_user_id uuid not null references public.users(id),
  origin_device_id uuid not null references public.devices(id),
  client_edited_at_ms bigint not null,
  server_accepted_at_ms bigint not null,
  revisions_json jsonb not null default '{}'::jsonb,
  entities_json jsonb not null default '{}'::jsonb,
  tombstones_json jsonb not null default '[]'::jsonb,
  audit_logs_json jsonb not null default '[]'::jsonb,
  occurrence_resolutions_json jsonb not null default '[]'::jsonb,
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

-- Internal idempotency receipts and hard-delete tombstones.
create table sync_internal.workplace_action_receipts (
  workplace_id uuid not null references public.workplaces(id) on delete cascade,
  action_id uuid not null,
  acting_user_id uuid not null references public.users(id),
  origin_device_id uuid not null references public.devices(id),
  status text not null check (status in ('applied', 'conflict')),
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
  v_collection text;
  v_row jsonb;
  v_rev integer;
  v_deleted boolean := false;
  v_tomb sync_internal.workplace_tombstones%rowtype;
  v_state jsonb;
  v_entities jsonb;
  v_related_transactions jsonb;
begin
  case p_entity_type
    when 'workplace' then
      v_collection := 'workplace';
      select to_jsonb(w), w.revision into v_row, v_rev
      from public.workplaces w where w.id = p_workplace_id and w.id::text = p_entity_id;
    when 'workplace_settings' then
      v_collection := 'workplaceSettings';
      select to_jsonb(s), s.revision into v_row, v_rev
      from public.workplace_settings s where s.workplace_id = p_workplace_id and s.workplace_id::text = p_entity_id;
    when 'account' then
      v_collection := 'accounts';
      select to_jsonb(a), a.revision into v_row, v_rev
      from public.workplace_accounts a where a.workplace_id = p_workplace_id and a.id = p_entity_id;
    when 'account_matcher' then
      v_collection := 'accountMatchers';
      select to_jsonb(m), m.revision into v_row, v_rev
      from public.workplace_account_matchers m where m.workplace_id = p_workplace_id and m.id = p_entity_id;
    when 'budget' then
      v_collection := 'budgets';
      select to_jsonb(b), b.revision into v_row, v_rev
      from public.workplace_budgets b where b.workplace_id = p_workplace_id and b.id = p_entity_id;
    when 'planned_payment' then
      v_collection := 'plannedPayments';
      select to_jsonb(p), p.revision into v_row, v_rev
      from public.workplace_planned_payments p where p.workplace_id = p_workplace_id and p.id = p_entity_id;
    when 'journal' then
      v_collection := 'journals';
      select to_jsonb(j), j.revision into v_row, v_rev
      from public.workplace_journals j where j.workplace_id = p_workplace_id and j.id = p_entity_id;
    when 'person' then
      v_collection := 'people';
      select to_jsonb(p), p.revision into v_row, v_rev
      from public.workplace_people p where p.workplace_id = p_workplace_id and p.id = p_entity_id;
    when 'person_account' then
      v_collection := 'personAccounts';
      select to_jsonb(pa), pa.revision into v_row, v_rev
      from public.workplace_person_accounts pa where pa.workplace_id = p_workplace_id and pa.id = p_entity_id;
    when 'inbox_record' then
      v_collection := 'inboxRecords';
      select to_jsonb(i), i.revision into v_row, v_rev
      from public.workplace_transaction_inbox_records i where i.workplace_id = p_workplace_id and i.id = p_entity_id;
    else
      return jsonb_build_object(
        'exists', false, 'revision', null, 'deleted', true,
        'state', jsonb_build_object('entities', '{}'::jsonb, 'tombstones', '[]'::jsonb)
      );
  end case;

  if v_rev is null and p_entity_type in ('account_matcher', 'budget') then
    select * into v_tomb from sync_internal.workplace_tombstones t
    where t.workplace_id = p_workplace_id
      and t.entity_type = p_entity_type
      and t.entity_id = p_entity_id;
    if found then
      v_rev := v_tomb.revision;
      v_state := jsonb_build_object(
        'entities', '{}'::jsonb,
        'tombstones', jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
          'entityType', v_tomb.entity_type,
          'entityId', v_tomb.entity_id,
          'workplaceId', v_tomb.workplace_id,
          'deletedAt', v_tomb.deleted_at_ms,
          'lastKnownSummary', v_tomb.last_known_summary
        )))
      );
      return jsonb_build_object('exists', true, 'revision', v_rev, 'deleted', true, 'state', v_state);
    end if;
  end if;

  if v_rev is null then
    return jsonb_build_object(
      'exists', false, 'revision', null, 'deleted', true,
      'state', jsonb_build_object('entities', '{}'::jsonb, 'tombstones', '[]'::jsonb)
    );
  end if;

  v_deleted := coalesce(v_row ->> 'deleted_at_ms', '') <> '';
  v_entities := jsonb_build_object(
    v_collection,
    case when p_entity_type in ('workplace', 'workplace_settings')
      then sync_internal.serialize_entity_row(v_collection, v_row)
      else jsonb_build_array(sync_internal.serialize_entity_row(v_collection, v_row))
    end
  );
  if p_entity_type = 'account' then
    v_entities := v_entities || jsonb_build_object(
      'accountMetadata',
      coalesce((
        select jsonb_agg(sync_internal.serialize_entity_row('accountMetadata', to_jsonb(m)) order by m.created_at_ms, m.id)
        from public.workplace_account_metadata m
        where m.workplace_id = p_workplace_id and m.account_id = p_entity_id
      ), '[]'::jsonb)
    );
  elsif p_entity_type = 'budget' then
    v_entities := v_entities || jsonb_build_object(
      'budgetScopes',
      coalesce((
        select jsonb_agg(sync_internal.serialize_entity_row('budgetScopes', to_jsonb(s)) order by s.created_at_ms, s.id)
        from public.workplace_budget_scopes s
        where s.workplace_id = p_workplace_id and s.budget_id = p_entity_id
      ), '[]'::jsonb)
    );
  elsif p_entity_type = 'journal' then
    select coalesce(jsonb_agg(sync_internal.serialize_entity_row('transactions', to_jsonb(t)) order by t.created_at_ms, t.id), '[]'::jsonb)
    into v_related_transactions
    from public.workplace_transactions t
    where t.workplace_id = p_workplace_id and t.journal_id = p_entity_id;
    v_entities := v_entities || jsonb_build_object(
      'transactions', v_related_transactions,
      'journalMetadata', coalesce((
        select jsonb_agg(sync_internal.serialize_entity_row('journalMetadata', to_jsonb(m)) order by m.created_at_ms, m.id)
        from public.workplace_journal_metadata m
        where m.workplace_id = p_workplace_id and m.journal_id = p_entity_id
      ), '[]'::jsonb),
      'openItems', coalesce((
        select jsonb_agg(sync_internal.serialize_entity_row('openItems', to_jsonb(o)) order by o.created_at_ms, o.id)
        from public.workplace_open_items o
        where o.workplace_id = p_workplace_id and o.originating_journal_id = p_entity_id
      ), '[]'::jsonb),
      'settlementAllocations', coalesce((
        select jsonb_agg(sync_internal.serialize_entity_row('settlementAllocations', to_jsonb(a)) order by a.created_at_ms, a.id)
        from public.workplace_settlement_allocations a
        where a.workplace_id = p_workplace_id and a.settlement_journal_id = p_entity_id
      ), '[]'::jsonb)
    );
  end if;
  v_state := jsonb_build_object('entities', v_entities, 'tombstones', '[]'::jsonb);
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
  insert into public.workplace_accounts (
    workplace_id, id, name, account_type, account_subtype, currency_code,
    parent_account_id, description, icon, color, order_num,
    reconciled_at_ms, archived_at_ms, created_at_ms, updated_at_ms, deleted_at_ms, revision
  )
  select projected.* from sync_internal.project_accounts_row(p_workplace_id, r) projected
  where true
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
    (r ->> 'minimumPaymentAmount')::numeric, (r ->> 'minimumBalanceAmount')::numeric,
    (r ->> 'creditLimitAmount')::numeric, (r ->> 'aprBps')::integer,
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

create function sync_internal.consume_tombstone_revision(
  p_workplace_id uuid,
  p_entity_type text,
  p_entity_id text
) returns integer language plpgsql set search_path = '' as $$
declare v_tomb_rev integer;
begin
  select revision into v_tomb_rev
  from sync_internal.workplace_tombstones
  where workplace_id = p_workplace_id
    and entity_type = p_entity_type
    and entity_id = p_entity_id;
  delete from sync_internal.workplace_tombstones
  where workplace_id = p_workplace_id
    and entity_type = p_entity_type
    and entity_id = p_entity_id;
  return coalesce(v_tomb_rev, 0);
end $$;

create function sync_internal.upsert_account_matcher_row(p_workplace_id uuid, r jsonb)
returns integer language plpgsql set search_path = '' as $$
declare
  v_rev integer;
  v_tomb_rev integer;
begin
  v_tomb_rev := sync_internal.consume_tombstone_revision(p_workplace_id, 'account_matcher', r ->> 'id');
  insert into public.workplace_account_matchers (
    workplace_id, id, account_id, definition_json, conditions_key,
    is_enabled, provenance, created_at_ms, updated_at_ms, revision
  ) values (
    p_workplace_id, r ->> 'id', r ->> 'accountId', r ->> 'definitionJson', r ->> 'conditionsKey',
    (r ->> 'isEnabled')::boolean, r ->> 'provenance',
    (r ->> 'createdAt')::bigint, (r ->> 'updatedAt')::bigint,
    greatest(1, v_tomb_rev + 1)
  )
  on conflict (workplace_id, id) do update set
    account_id = excluded.account_id,
    definition_json = excluded.definition_json,
    conditions_key = excluded.conditions_key,
    is_enabled = excluded.is_enabled,
    provenance = excluded.provenance,
    updated_at_ms = excluded.updated_at_ms,
    revision = greatest(public.workplace_account_matchers.revision, v_tomb_rev) + 1
  returning revision into v_rev;
  return v_rev;
end $$;

create function sync_internal.upsert_budget_row(p_workplace_id uuid, r jsonb)
returns integer language plpgsql set search_path = '' as $$
declare
  v_rev integer;
  v_tomb_rev integer;
begin
  v_tomb_rev := sync_internal.consume_tombstone_revision(p_workplace_id, 'budget', r ->> 'id');
  insert into public.workplace_budgets (
    workplace_id, id, name, amount, currency_code, start_month,
    interval_type, interval_n, start_date_ms, recurrence_day, recurrence_month,
    active, asset_account_ids, created_at_ms, updated_at_ms, revision
  ) values (
    p_workplace_id, r ->> 'id', r ->> 'name', (r ->> 'amount')::numeric, r ->> 'currencyCode',
    r ->> 'startMonth', r ->> 'intervalType', (r ->> 'intervalN')::integer,
    (r ->> 'startDate')::bigint, (r ->> 'recurrenceDay')::integer, (r ->> 'recurrenceMonth')::integer,
    (r ->> 'active')::boolean, coalesce(r -> 'assetAccountIds', '[]'::jsonb),
    (r ->> 'createdAt')::bigint, (r ->> 'updatedAt')::bigint,
    greatest(1, v_tomb_rev + 1)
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
    revision = greatest(public.workplace_budgets.revision, v_tomb_rev) + 1
  returning revision into v_rev;
  return v_rev;
end $$;

create function sync_internal.upsert_budget_scope_row(p_workplace_id uuid, r jsonb)
returns void language plpgsql set search_path = '' as $$
begin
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
  insert into public.workplace_planned_payments (
    workplace_id, id, name, description, amount, currency_code, fx_mode,
    destination_amount, from_account_id, to_account_id, interval_n, interval_type,
    start_date_ms, end_date_ms, next_occurrence_ms, status, is_auto_post,
    recurrence_day, recurrence_month, created_at_ms, updated_at_ms, deleted_at_ms, revision
  )
  select projected.* from sync_internal.project_planned_payments_row(p_workplace_id, r) projected
  where true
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
    r ->> 'plannedPaymentId', v_occ_day, (r ->> 'totalAmount')::numeric,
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
  insert into public.workplace_transactions (
    workplace_id, id, journal_id, account_id, amount, transaction_type,
    currency_code, transaction_date_ms, notes, exchange_rate,
    created_at_ms, updated_at_ms, deleted_at_ms
  ) values (
    p_workplace_id, r ->> 'id', r ->> 'journalId', r ->> 'accountId', (r ->> 'amount')::numeric,
    r ->> 'transactionType', r ->> 'currencyCode', (r ->> 'transactionDate')::bigint,
    r ->> 'notes', (r ->> 'exchangeRate')::numeric,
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
  insert into public.workplace_open_items (
    workplace_id, id, person_id, originating_journal_id, account_id,
    direction, original_amount, currency_code, created_at_ms, updated_at_ms, deleted_at_ms
  ) values (
    p_workplace_id, r ->> 'id', r ->> 'personId', r ->> 'originatingJournalId', r ->> 'accountId',
    r ->> 'direction', (r ->> 'originalAmount')::numeric, r ->> 'currencyCode',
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
  insert into public.workplace_settlement_allocations (
    workplace_id, id, person_id, open_item_id, settlement_journal_id, account_id,
    allocation_kind, amount, is_active, created_at_ms, updated_at_ms, deleted_at_ms
  ) values (
    p_workplace_id, r ->> 'id', r ->> 'personId', r ->> 'openItemId', r ->> 'settlementJournalId',
    r ->> 'accountId', r ->> 'allocationKind', (r ->> 'amount')::numeric,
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
  insert into public.workplace_transaction_inbox_records (
    workplace_id, id, channel, device_source_id, input_date_ms, input_fingerprint,
    parse_status, parsed_amount, parsed_currency_code, parsed_merchant, parsed_account_source,
    reference_number, direction, processing_status, linked_journal_id, duplicate_journal_id,
    duplicate_confidence, parse_confidence, parse_reason, metadata_json,
    first_seen_at_ms, last_scanned_at_ms, processed_at_ms, created_at_ms, updated_at_ms, revision
  ) values (
    p_workplace_id, r ->> 'id', r ->> 'channel', r ->> 'deviceSourceId', (r ->> 'inputDate')::bigint,
    r ->> 'inputFingerprint', r ->> 'parseStatus', (r ->> 'parsedAmount')::numeric,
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
  v_state jsonb;
begin
  v_state := sync_internal.get_aggregate_state(p_workplace_id, 'journal', p_journal_id) -> 'state';
  return coalesce(v_state, jsonb_build_object('entities', '{}'::jsonb, 'tombstones', '[]'::jsonb, 'deleted', true));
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

    -- One accepted step is exactly compute_next_occurrence_ms. A day-count ceiling
    -- (n*31+1, n*366+1, and the weekly slack) let an incoming cursor skip
    -- ungenerated occurrences, for example Jan 31 -> Mar 4 when February is next.
    -- Daily local-midnight math can differ by one hour across a DST transition;
    -- that is the only accepted difference, and it cannot skip a day.
    if v_expected_next > v_plan.next_occurrence_ms then
      if v_incoming_next is not null
         and v_incoming_next > v_plan.next_occurrence_ms
         and (
           v_incoming_next = v_expected_next
           or (
             upper(coalesce(v_plan.interval_type, 'MONTHLY')) = 'DAILY'
             and abs(v_incoming_next - v_expected_next) <= 3600000
           )
         )
      then
        v_accepted_next := v_incoming_next;
      else
        v_accepted_next := v_expected_next;
      end if;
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
    'plannedPayment', sync_internal.serialize_entity_row('plannedPayments', to_jsonb(v_plan))
  );
end $$;

-- Planned occurrence comparison is shared by every bundle carrying a journal occurrence claim.
create function sync_internal.build_action_conflict(
  p_action_id uuid,
  p_aggregate_key text,
  p_conflict_reason text,
  p_proposed_base_revision integer,
  p_accepted_revision integer,
  p_accepted_seq bigint,
  p_accepted_at bigint,
  p_accepted_by_device_id uuid,
  p_observed_at_seq bigint,
  p_accepted_state jsonb
) returns jsonb language plpgsql volatile set search_path = '' as $$
declare
  v_state jsonb := coalesce(p_accepted_state, jsonb_build_object('entities', '{}'::jsonb, 'tombstones', '[]'::jsonb));
begin
  if jsonb_typeof(v_state -> 'entities') <> 'object' or jsonb_typeof(v_state -> 'tombstones') <> 'array' then
    v_state := jsonb_build_object('entities', '{}'::jsonb, 'tombstones', '[]'::jsonb);
  end if;
  return jsonb_build_object(
    'actionId', p_action_id,
    'status', 'conflict',
    'conflict', jsonb_build_object(
      'conflictId', gen_random_uuid()::text,
      'aggregateKey', p_aggregate_key,
      'conflictReason', p_conflict_reason,
      'proposedBaseRevision', p_proposed_base_revision,
      'acceptedRevision', p_accepted_revision,
      'acceptedSeq', p_accepted_seq,
      'acceptedAt', p_accepted_at,
      'acceptedByDeviceId', p_accepted_by_device_id,
      'observedAtSeq', p_observed_at_seq,
      'acceptedState', v_state
    )
  );
end $$;

create function sync_internal.reconcile_planned_occurrence_claim(
  p_workplace_id uuid,
  p_action_id uuid,
  p_planned_payment_id text,
  p_occurrence_day_ms bigint,
  p_incoming_journal jsonb,
  p_incoming_transactions jsonb,
  p_now_ms bigint
) returns jsonb language plpgsql volatile set search_path = '' as $$
declare
  v_canonical public.workplace_journals%rowtype;
  v_incoming_status text;
  v_current_seq bigint;
  v_accepted_seq bigint;
  v_accepted_at bigint;
  v_accepted_device uuid;
  v_converges boolean := false;
begin
  select * into v_canonical
  from sync_internal.get_planned_occurrence_canonical(
    p_workplace_id, p_planned_payment_id, p_occurrence_day_ms, p_incoming_journal ->> 'id'
  );
  if not found or v_canonical.id is null then return null; end if;

  v_incoming_status := p_incoming_journal ->> 'status';
  if v_incoming_status = 'PLANNED' then
    v_converges := true;
  elsif v_incoming_status = 'SKIPPED' and v_canonical.status = 'SKIPPED' then
    v_converges := true;
  elsif v_incoming_status = 'POSTED' and v_canonical.status = 'POSTED' then
    v_converges := sync_internal.journal_financial_entries_match(
      p_workplace_id,
      v_canonical.id,
      p_incoming_journal ->> 'currencyCode',
      p_incoming_journal ->> 'id',
      p_incoming_transactions
    );
  elsif (v_incoming_status = 'POSTED' and v_canonical.status = 'SKIPPED')
     or (v_incoming_status = 'SKIPPED' and v_canonical.status = 'POSTED') then
    v_converges := false;
  else
    return null;
  end if;

  if v_incoming_status = 'POSTED' and v_canonical.status = 'POSTED' and not v_converges
     or (v_incoming_status = 'POSTED' and v_canonical.status = 'SKIPPED')
     or (v_incoming_status = 'SKIPPED' and v_canonical.status = 'POSTED') then
    select current_checkpoint into v_current_seq from public.workplaces where id = p_workplace_id;
    select server_seq, server_accepted_at_ms, origin_device_id
    into v_accepted_seq, v_accepted_at, v_accepted_device
    from public.workplace_sync_events
    where workplace_id = p_workplace_id and revisions_json ? ('journal:' || v_canonical.id)
    order by server_seq desc limit 1;
    return sync_internal.build_action_conflict(
      p_action_id,
      'journal:' || v_canonical.id,
      'planned_occurrence_diverged',
      null,
      v_canonical.revision,
      coalesce(v_accepted_seq, v_current_seq, 1),
      coalesce(v_accepted_at, p_now_ms),
      v_accepted_device,
      coalesce(v_current_seq, 0),
      sync_internal.get_journal_conflict_state(p_workplace_id, v_canonical.id)
    );
  end if;

  if v_converges then
    return jsonb_build_object(
      'resolution', jsonb_build_object(
        'plannedPaymentId', p_planned_payment_id,
        'occurrenceDayMs', p_occurrence_day_ms,
        'proposedJournalId', p_incoming_journal ->> 'id',
        'canonicalJournalId', v_canonical.id
      ),
      'canonicalStatus', v_canonical.status,
      'canonicalRevision', v_canonical.revision
    );
  end if;
  return null;
end $$;

create function sync_internal.record_hard_delete_tombstone(
  p_workplace_id uuid,
  p_entity_type text,
  p_tombstone jsonb,
  p_server_seq bigint,
  p_origin_device_id uuid,
  p_current_rev integer
) returns integer language plpgsql set search_path = '' as $$
declare
  v_rev integer := coalesce(p_current_rev, 0) + 1;
begin
  insert into sync_internal.workplace_tombstones (
    workplace_id, entity_type, entity_id, revision, deleted_at_ms, deleted_at_seq, deleted_by_device_id, last_known_summary
  ) values (
    p_workplace_id, p_entity_type, p_tombstone ->> 'entityId', v_rev, (p_tombstone ->> 'deletedAt')::bigint,
    p_server_seq, p_origin_device_id, p_tombstone ->> 'lastKnownSummary'
  )
  on conflict (workplace_id, entity_type, entity_id) do update set
    revision = excluded.revision,
    deleted_at_ms = excluded.deleted_at_ms,
    deleted_at_seq = excluded.deleted_at_seq,
    deleted_by_device_id = excluded.deleted_by_device_id,
    last_known_summary = excluded.last_known_summary;
  return v_rev;
end $$;

create function sync_internal.assert_journal_reversal_invariants(
  p_workplace_id uuid,
  p_journal_id text
) returns void language plpgsql set search_path = '' as $$
declare
  v_journal public.workplace_journals%rowtype;
  v_pair public.workplace_journals%rowtype;
begin
  select * into v_journal from public.workplace_journals
  where workplace_id = p_workplace_id and id = p_journal_id;
  if not found or v_journal.deleted_at_ms is not null then return; end if;
  if v_journal.status = 'REVERSED' and v_journal.reversing_journal_id is null then
    raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: reversed journal has no reversal link';
  end if;
  if v_journal.original_journal_id is not null then
    select * into v_pair from public.workplace_journals
    where workplace_id = p_workplace_id and id = v_journal.original_journal_id;
    if not found or v_pair.reversing_journal_id is distinct from v_journal.id or v_pair.status <> 'REVERSED' then
      raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: broken original journal reversal link';
    end if;
  end if;
  if v_journal.reversing_journal_id is not null then
    select * into v_pair from public.workplace_journals
    where workplace_id = p_workplace_id and id = v_journal.reversing_journal_id;
    if not found or v_pair.original_journal_id is distinct from v_journal.id then
      raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: broken reversing journal link';
    end if;
  end if;
end $$;

create function sync_internal.apply_write_bundle(
  p_workplace_id uuid,
  p_origin_device_id uuid,
  p_server_seq bigint,
  p_now_ms bigint,
  p_bundle jsonb
) returns jsonb language plpgsql set search_path = '' as $$
declare
  v_entities jsonb := coalesce(p_bundle -> 'entities', '{}'::jsonb);
  v_out_entities jsonb := coalesce(p_bundle -> 'entities', '{}'::jsonb);
  v_new_revisions jsonb := '{}'::jsonb;
  v_elem jsonb;
  v_claim jsonb;
  v_tomb jsonb;
  v_stale public.workplace_journals%rowtype;
  v_rev integer;
  v_occ_day bigint;
  v_plan_id text;
  v_journal_id text;
  v_cursor_result jsonb;
  v_cursor_row jsonb;
  v_rows jsonb;
  v_metadata jsonb;
  v_journal_ids text[] := array[]::text[];
  v_touched_account_ids text[] := array[]::text[];
  v_touched_budget_ids text[] := array[]::text[];
  v_touched_journal_ids text[] := array[]::text[];
  v_parent_id text;
  v_id text;
begin
  if v_entities ? 'workplace' then
    update public.workplaces
    set name = v_entities -> 'workplace' ->> 'name',
        icon = coalesce(nullif(v_entities -> 'workplace' ->> 'icon', ''), 'briefcase'),
        default_currency_code = v_entities -> 'workplace' ->> 'defaultCurrencyCode',
        updated_at_ms = (v_entities -> 'workplace' ->> 'updatedAt')::bigint,
        revision = revision + 1,
        server_updated_at = now()
    where id = p_workplace_id
    returning revision into v_rev;
    v_new_revisions := v_new_revisions || jsonb_build_object('workplace:' || p_workplace_id::text, v_rev);
  end if;

  if v_entities ? 'workplaceSettings' then
    insert into public.workplace_settings (workplace_id, settings_json, revision, updated_at_ms)
    values (p_workplace_id, v_entities -> 'workplaceSettings', 1, p_now_ms)
    on conflict (workplace_id) do update set
      settings_json = excluded.settings_json,
      updated_at_ms = excluded.updated_at_ms,
      server_updated_at = now(),
      revision = public.workplace_settings.revision + 1
    returning revision into v_rev;
    v_new_revisions := v_new_revisions || jsonb_build_object('workplace_settings:' || p_workplace_id::text, v_rev);
  end if;

  for v_id in select jsonb_array_elements_text(coalesce(v_entities -> 'clearedAccountMetadataAccountIds', '[]'::jsonb)) loop
    delete from public.workplace_account_metadata where workplace_id = p_workplace_id and account_id = v_id;
    v_touched_account_ids := array_append(v_touched_account_ids, v_id);
  end loop;
  for v_id in select jsonb_array_elements_text(coalesce(v_entities -> 'removedAccountMetadataIds', '[]'::jsonb)) loop
    delete from public.workplace_account_metadata where workplace_id = p_workplace_id and id = v_id returning account_id into v_parent_id;
    if found then
      v_touched_account_ids := array_append(v_touched_account_ids, v_parent_id);
    end if;
  end loop;
  for v_id in select jsonb_array_elements_text(coalesce(v_entities -> 'replaceBudgetScopeBudgetIds', '[]'::jsonb)) loop
    delete from public.workplace_budget_scopes where workplace_id = p_workplace_id and budget_id = v_id;
    v_touched_budget_ids := array_append(v_touched_budget_ids, v_id);
  end loop;
  for v_id in select jsonb_array_elements_text(coalesce(v_entities -> 'removedBudgetScopeIds', '[]'::jsonb)) loop
    delete from public.workplace_budget_scopes where workplace_id = p_workplace_id and id = v_id returning budget_id into v_parent_id;
    if found then
      v_touched_budget_ids := array_append(v_touched_budget_ids, v_parent_id);
    end if;
  end loop;

  for v_elem in select * from jsonb_array_elements(coalesce(v_entities -> 'accounts', '[]'::jsonb)) loop
    v_rev := sync_internal.upsert_account_row(p_workplace_id, v_elem);
    v_new_revisions := v_new_revisions || jsonb_build_object('account:' || (v_elem ->> 'id'), v_rev);
  end loop;
  for v_elem in select * from jsonb_array_elements(coalesce(v_entities -> 'accountMetadata', '[]'::jsonb)) loop
    perform sync_internal.upsert_account_metadata_row(p_workplace_id, v_elem);
    v_touched_account_ids := array_append(v_touched_account_ids, v_elem ->> 'accountId');
  end loop;
  for v_elem in select * from jsonb_array_elements(coalesce(v_entities -> 'accountMatchers', '[]'::jsonb)) loop
    v_rev := sync_internal.upsert_account_matcher_row(p_workplace_id, v_elem);
    v_new_revisions := v_new_revisions || jsonb_build_object('account_matcher:' || (v_elem ->> 'id'), v_rev);
  end loop;
  for v_elem in select * from jsonb_array_elements(coalesce(v_entities -> 'budgets', '[]'::jsonb)) loop
    v_rev := sync_internal.upsert_budget_row(p_workplace_id, v_elem);
    v_new_revisions := v_new_revisions || jsonb_build_object('budget:' || (v_elem ->> 'id'), v_rev);
  end loop;
  for v_elem in select * from jsonb_array_elements(coalesce(v_entities -> 'budgetScopes', '[]'::jsonb)) loop
    perform sync_internal.upsert_budget_scope_row(p_workplace_id, v_elem);
    v_touched_budget_ids := array_append(v_touched_budget_ids, v_elem ->> 'budgetId');
  end loop;
  for v_elem in select * from jsonb_array_elements(coalesce(v_entities -> 'plannedPayments', '[]'::jsonb)) loop
    v_rev := sync_internal.upsert_planned_payment_row(p_workplace_id, v_elem);
    v_new_revisions := v_new_revisions || jsonb_build_object('planned_payment:' || (v_elem ->> 'id'), v_rev);
  end loop;
  for v_elem in select * from jsonb_array_elements(coalesce(v_entities -> 'people', '[]'::jsonb)) loop
    v_rev := sync_internal.upsert_person_row(p_workplace_id, v_elem);
    v_new_revisions := v_new_revisions || jsonb_build_object('person:' || (v_elem ->> 'id'), v_rev);
  end loop;

  for v_elem in select * from jsonb_array_elements(coalesce(v_entities -> 'journals', '[]'::jsonb)) loop
    v_journal_id := v_elem ->> 'id';
    v_plan_id := v_elem ->> 'plannedPaymentId';
    v_metadata := null;
    select value into v_metadata
    from jsonb_array_elements(coalesce(v_entities -> 'journalMetadata', '[]'::jsonb)) value
    where value ->> 'journalId' = v_journal_id
    limit 1;
    v_occ_day := null;
    select (claim ->> 'occurrenceDayMs')::bigint into v_occ_day
    from jsonb_array_elements(coalesce(p_bundle -> 'occurrenceClaims', '[]'::jsonb)) claim
    where claim ->> 'kind' = 'journal' and claim ->> 'journalId' = v_journal_id
    limit 1;
    if v_occ_day is null and v_plan_id is not null then
      v_occ_day := sync_internal.extract_occurrence_day_ms(
        (v_elem ->> 'journalDate')::bigint,
        v_metadata ->> 'metadataJson',
        null
      );
    end if;

    if v_plan_id is not null and (v_elem ->> 'deletedAt') is null then
      perform sync_internal.assert_planned_occurrence_safe(p_workplace_id, v_elem, v_metadata, v_occ_day);
      if v_elem ->> 'status' in ('POSTED','SKIPPED') and v_occ_day is not null then
        for v_stale in
          select * from public.workplace_journals
          where workplace_id = p_workplace_id
            and planned_payment_id = v_plan_id
            and occurrence_day_ms = v_occ_day
            and deleted_at_ms is null
            and status = 'PLANNED'
            and id <> v_journal_id
          for update
        loop
          update public.workplace_journals
          set deleted_at_ms = p_now_ms,
              updated_at_ms = greatest(updated_at_ms, p_now_ms),
              revision = revision + 1
          where workplace_id = p_workplace_id and id = v_stale.id
          returning * into v_stale;
          v_new_revisions := v_new_revisions || jsonb_build_object('journal:' || v_stale.id, v_stale.revision);
          v_journal_ids := array_append(v_journal_ids, v_stale.id);
          v_out_entities := jsonb_set(
            v_out_entities,
            '{journals}',
            coalesce(v_out_entities -> 'journals', '[]'::jsonb) || jsonb_build_array(sync_internal.serialize_entity_row('journals', to_jsonb(v_stale))),
            true
          );
          with updated as (
            update public.workplace_transactions
            set deleted_at_ms = p_now_ms,
                updated_at_ms = greatest(updated_at_ms, p_now_ms)
            where workplace_id = p_workplace_id
              and journal_id = v_stale.id
              and deleted_at_ms is null
            returning *
          )
          select coalesce(jsonb_agg(sync_internal.serialize_entity_row('transactions', to_jsonb(updated)) order by updated.created_at_ms, updated.id), '[]'::jsonb)
          into v_rows from updated;
          if jsonb_array_length(v_rows) > 0 then
            v_out_entities := jsonb_set(v_out_entities, '{transactions}', coalesce(v_out_entities -> 'transactions', '[]'::jsonb) || v_rows, true);
          end if;
        end loop;
      end if;
    end if;

    v_rev := sync_internal.upsert_journal_row(p_workplace_id, v_elem, v_occ_day);
    v_new_revisions := v_new_revisions || jsonb_build_object('journal:' || v_journal_id, v_rev);
    v_journal_ids := array_append(v_journal_ids, v_journal_id);
  end loop;

  for v_elem in select * from jsonb_array_elements(coalesce(v_entities -> 'transactions', '[]'::jsonb)) loop
    perform sync_internal.upsert_transaction_row(p_workplace_id, v_elem);
    v_touched_journal_ids := array_append(v_touched_journal_ids, v_elem ->> 'journalId');
  end loop;
  for v_elem in select * from jsonb_array_elements(coalesce(v_entities -> 'journalMetadata', '[]'::jsonb)) loop
    perform sync_internal.upsert_journal_metadata_row(p_workplace_id, v_elem);
    v_touched_journal_ids := array_append(v_touched_journal_ids, v_elem ->> 'journalId');
  end loop;
  for v_elem in select * from jsonb_array_elements(coalesce(v_entities -> 'personAccounts', '[]'::jsonb)) loop
    v_rev := sync_internal.upsert_person_account_row(p_workplace_id, v_elem);
    v_new_revisions := v_new_revisions || jsonb_build_object('person_account:' || (v_elem ->> 'id'), v_rev);
  end loop;
  for v_elem in select * from jsonb_array_elements(coalesce(v_entities -> 'openItems', '[]'::jsonb)) loop
    perform sync_internal.upsert_open_item_row(p_workplace_id, v_elem);
    v_touched_journal_ids := array_append(v_touched_journal_ids, v_elem ->> 'originatingJournalId');
  end loop;
  for v_elem in select * from jsonb_array_elements(coalesce(v_entities -> 'settlementAllocations', '[]'::jsonb)) loop
    perform sync_internal.upsert_settlement_allocation_row(p_workplace_id, v_elem);
    v_touched_journal_ids := array_append(v_touched_journal_ids, v_elem ->> 'settlementJournalId');
  end loop;
  for v_elem in select * from jsonb_array_elements(coalesce(v_entities -> 'inboxRecords', '[]'::jsonb)) loop
    v_rev := sync_internal.upsert_inbox_record_row(p_workplace_id, v_elem);
    v_new_revisions := v_new_revisions || jsonb_build_object('inbox_record:' || (v_elem ->> 'id'), v_rev);
  end loop;

  for v_claim in select * from jsonb_array_elements(coalesce(p_bundle -> 'occurrenceClaims', '[]'::jsonb)) loop
    if v_claim ->> 'kind' = 'no_destination'
       or (v_claim ->> 'kind' = 'journal' and coalesce((v_claim ->> 'advanceCursor')::boolean, false)) then
      v_plan_id := v_claim ->> 'plannedPaymentId';
      v_cursor_row := null;
      select value into v_cursor_row
      from jsonb_array_elements(coalesce(v_entities -> 'plannedPayments', '[]'::jsonb)) value
      where value ->> 'id' = v_plan_id
      limit 1;
      v_cursor_result := sync_internal.advance_planned_payment_cursor(
        p_workplace_id,
        v_plan_id,
        (v_claim ->> 'occurrenceDayMs')::bigint,
        v_cursor_row,
        p_now_ms
      );
      if coalesce((v_cursor_result ->> 'changed')::boolean, false) then
        v_new_revisions := v_new_revisions || jsonb_build_object(
          'planned_payment:' || v_plan_id,
          (v_cursor_result ->> 'revision')::integer
        );
        v_elem := v_cursor_result -> 'plannedPayment';
        if exists (
          select 1 from jsonb_array_elements(coalesce(v_out_entities -> 'plannedPayments', '[]'::jsonb)) value
          where value ->> 'id' = v_plan_id
        ) then
          select jsonb_agg(case when value ->> 'id' = v_plan_id then v_elem else value end order by ord)
          into v_rows
          from jsonb_array_elements(coalesce(v_out_entities -> 'plannedPayments', '[]'::jsonb)) with ordinality as rows(value, ord);
          v_out_entities := jsonb_set(v_out_entities, '{plannedPayments}', coalesce(v_rows, '[]'::jsonb), true);
        else
          v_out_entities := jsonb_set(v_out_entities, '{plannedPayments}', coalesce(v_out_entities -> 'plannedPayments', '[]'::jsonb) || jsonb_build_array(v_elem), true);
        end if;
      end if;
    end if;
  end loop;

  for v_tomb in select * from jsonb_array_elements(coalesce(p_bundle -> 'tombstones', '[]'::jsonb)) loop
    if v_tomb ->> 'entityType' = 'budget' then
      select revision into v_rev from public.workplace_budgets
      where workplace_id = p_workplace_id and id = v_tomb ->> 'entityId';
      delete from public.workplace_budget_scopes
      where workplace_id = p_workplace_id and budget_id = v_tomb ->> 'entityId';
      delete from public.workplace_budgets
      where workplace_id = p_workplace_id and id = v_tomb ->> 'entityId';
    else
      select revision into v_rev from public.workplace_account_matchers
      where workplace_id = p_workplace_id and id = v_tomb ->> 'entityId';
      delete from public.workplace_account_matchers
      where workplace_id = p_workplace_id and id = v_tomb ->> 'entityId';
    end if;
    v_rev := sync_internal.record_hard_delete_tombstone(
      p_workplace_id, v_tomb ->> 'entityType', v_tomb, p_server_seq, p_origin_device_id, v_rev
    );
    v_new_revisions := v_new_revisions || jsonb_build_object(
      case when v_tomb ->> 'entityType' = 'budget' then 'budget:' else 'account_matcher:' end || (v_tomb ->> 'entityId'),
      v_rev
    );
  end loop;

  for v_id in select distinct unnest(v_touched_account_ids) loop
    if v_id is not null and not (v_new_revisions ? ('account:' || v_id)) then
      update public.workplace_accounts
      set revision = revision + 1,
          updated_at_ms = greatest(updated_at_ms, p_now_ms)
      where workplace_id = p_workplace_id and id = v_id
      returning revision into v_rev;
      if found then
        v_new_revisions := v_new_revisions || jsonb_build_object('account:' || v_id, v_rev);
      end if;
    end if;
  end loop;
  for v_id in select distinct unnest(v_touched_budget_ids) loop
    if v_id is not null and not (v_new_revisions ? ('budget:' || v_id)) then
      update public.workplace_budgets
      set revision = revision + 1,
          updated_at_ms = greatest(updated_at_ms, p_now_ms)
      where workplace_id = p_workplace_id and id = v_id
      returning revision into v_rev;
      if found then
        v_new_revisions := v_new_revisions || jsonb_build_object('budget:' || v_id, v_rev);
      end if;
    end if;
  end loop;
  for v_id in select distinct unnest(v_touched_journal_ids) loop
    if v_id is not null and not (v_new_revisions ? ('journal:' || v_id)) then
      update public.workplace_journals
      set revision = revision + 1,
          updated_at_ms = greatest(updated_at_ms, p_now_ms)
      where workplace_id = p_workplace_id and id = v_id
      returning revision into v_rev;
      if found then
        v_new_revisions := v_new_revisions || jsonb_build_object('journal:' || v_id, v_rev);
        v_journal_ids := array_append(v_journal_ids, v_id);
      end if;
    end if;
  end loop;

  perform sync_internal.assert_active_references(p_workplace_id);

  foreach v_id in array v_journal_ids loop
    perform sync_internal.assert_posted_journal_balanced(p_workplace_id, v_id);
    perform sync_internal.assert_journal_reversal_invariants(p_workplace_id, v_id);
  end loop;

  return jsonb_build_object(
    'newRevisions', v_new_revisions,
    'entities', v_out_entities,
    'tombstones', coalesce(p_bundle -> 'tombstones', '[]'::jsonb)
  );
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
  v_client_edited_at bigint;
  v_base_revisions jsonb;
  v_dependencies jsonb;
  v_entities jsonb;
  v_entities_to_apply jsonb;
  v_audit_events jsonb;
  v_all_claims jsonb;
  v_occurrence_resolutions jsonb := '[]'::jsonb;
  v_merge_entities jsonb := '{}'::jsonb;
  v_merge_result jsonb;
  v_merge_revisions jsonb := '{}'::jsonb;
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
  v_current_seq bigint;
  v_observed_seq bigint;
  v_accepted_seq bigint;
  v_accepted_at bigint;
  v_accepted_device uuid;
  v_conflict jsonb;
  v_elem jsonb;
  v_journal_elem jsonb;
  v_claim jsonb;
  v_existing_claim jsonb;
  v_metadata jsonb;
  v_occurrence_inboxes jsonb;
  v_resolution jsonb;
  v_occ_result jsonb;
  v_proposed_journal_id text;
  v_canonical_journal_id text;
  v_plan_id text;
  v_occ_day bigint;
  v_filtered jsonb;
  v_audit_retargeted jsonb;
  v_apply_bundle jsonb;
  v_apply_result jsonb;
  v_new_revisions jsonb;
  v_event_entities jsonb;
  v_event_tombstones jsonb;
  v_accepted_audits jsonb := '[]'::jsonb;
  v_audit_list jsonb := '[]'::jsonb;
  v_result jsonb;
  v_now_ms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  v_server_seq bigint;
  v_row_count integer;
  v_key text;
begin
  perform sync_internal.assert_allowed_keys(
    p_action,
    array['actionId','clientEditedAt','baseRevisions','dependencies','entities','tombstones','auditEvents','occurrenceClaims'],
    'action'
  );
  begin
    v_action_id := (p_action ->> 'actionId')::uuid;
  exception when invalid_text_representation then
    raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: actionId must be a UUID';
  end;
  if v_action_id is null then
    raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: actionId is required';
  end if;
  begin
    v_client_edited_at := (p_action ->> 'clientEditedAt')::bigint;
  exception when invalid_text_representation then
    raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: invalid clientEditedAt';
  end;
  if v_client_edited_at is null or v_client_edited_at < 0 then
    raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: invalid clientEditedAt';
  end if;
  v_base_revisions := coalesce(p_action -> 'baseRevisions', '{}'::jsonb);
  v_dependencies := coalesce(p_action -> 'dependencies', '[]'::jsonb);
  v_entities := coalesce(p_action -> 'entities', '{}'::jsonb);
  v_audit_events := coalesce(p_action -> 'auditEvents', '[]'::jsonb);
  if jsonb_typeof(v_base_revisions) <> 'object'
     or jsonb_typeof(v_dependencies) <> 'array'
     or jsonb_typeof(v_entities) <> 'object'
     or jsonb_typeof(v_audit_events) <> 'array' then
    raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: malformed action envelope';
  end if;

  select * into v_receipt
  from sync_internal.workplace_action_receipts
  where workplace_id = p_workplace_id and action_id = v_action_id;
  if found then
    if v_receipt.status = 'applied' then
      return v_receipt.result_json || jsonb_build_object('status', 'duplicate_idempotent');
    end if;
    return v_receipt.result_json;
  end if;

  perform sync_internal.validate_write_bundle(p_workplace_id, p_action);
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

  select current_checkpoint into v_observed_seq
  from public.workplaces where id = p_workplace_id;
  v_current_seq := coalesce(v_observed_seq, 0);
  for v_agg_key, v_expected_val in select key, value from jsonb_each(v_base_revisions) loop
    v_sep := position(':' in v_agg_key);
    if v_sep <= 1 or v_sep >= length(v_agg_key) then
      raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: invalid baseRevisions key ' || v_agg_key;
    end if;
    v_ent_type := substring(v_agg_key from 1 for v_sep - 1);
    v_ent_id := substring(v_agg_key from v_sep + 1);
    if v_ent_type not in ('workplace','workplace_settings','account','account_matcher','budget','planned_payment','journal','person','person_account','inbox_record') then
      raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: unsupported baseRevisions aggregate ' || v_ent_type;
    end if;
    if v_expected_val is null or jsonb_typeof(v_expected_val) = 'null' then
      v_expected_rev := null;
    elsif jsonb_typeof(v_expected_val) = 'number'
       and (v_expected_val #>> '{}')::numeric = trunc((v_expected_val #>> '{}')::numeric) then
      v_expected_rev := (v_expected_val #>> '{}')::integer;
    else
      raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: invalid base revision for ' || v_agg_key;
    end if;

    v_agg_state := sync_internal.get_aggregate_state(p_workplace_id, v_ent_type, v_ent_id);
    v_curr_rev := (v_agg_state ->> 'revision')::integer;
    v_curr_deleted := coalesce((v_agg_state ->> 'deleted')::boolean, false);
    if (v_agg_state ->> 'exists')::boolean then
      if v_expected_rev is distinct from v_curr_rev then
        select server_seq, server_accepted_at_ms, origin_device_id
        into v_accepted_seq, v_accepted_at, v_accepted_device
        from public.workplace_sync_events
        where workplace_id = p_workplace_id and revisions_json ? v_agg_key
        order by server_seq desc limit 1;
        v_conflict := sync_internal.build_action_conflict(
          v_action_id,
          v_agg_key,
          case when v_curr_deleted then 'accepted_deletion' else 'revision_mismatch' end,
          v_expected_rev,
          v_curr_rev,
          coalesce(v_accepted_seq, v_current_seq, 1),
          coalesce(v_accepted_at, v_now_ms),
          v_accepted_device,
          v_current_seq,
          v_agg_state -> 'state'
        );
        insert into sync_internal.workplace_action_receipts (
          workplace_id, action_id, acting_user_id, origin_device_id, status, server_seq, result_json
        ) values (p_workplace_id, v_action_id, p_user_id, p_origin_device_id, 'conflict', null, v_conflict);
        return v_conflict;
      end if;
    elsif v_expected_rev is not null then
      select server_seq, server_accepted_at_ms, origin_device_id
      into v_accepted_seq, v_accepted_at, v_accepted_device
      from public.workplace_sync_events
      where workplace_id = p_workplace_id and revisions_json ? v_agg_key
      order by server_seq desc limit 1;
      v_conflict := sync_internal.build_action_conflict(
        v_action_id,
        v_agg_key,
        'accepted_deletion',
        v_expected_rev,
        coalesce(v_curr_rev, v_expected_rev + 1),
        coalesce(v_accepted_seq, v_current_seq, 1),
        coalesce(v_accepted_at, v_now_ms),
        v_accepted_device,
        v_current_seq,
        v_agg_state -> 'state'
      );
      insert into sync_internal.workplace_action_receipts (
        workplace_id, action_id, acting_user_id, origin_device_id, status, server_seq, result_json
      ) values (p_workplace_id, v_action_id, p_user_id, p_origin_device_id, 'conflict', null, v_conflict);
      return v_conflict;
    end if;
  end loop;

  v_all_claims := coalesce(p_action -> 'occurrenceClaims', '[]'::jsonb);
  for v_journal_elem in select * from jsonb_array_elements(coalesce(v_entities -> 'journals', '[]'::jsonb)) loop
    v_plan_id := v_journal_elem ->> 'plannedPaymentId';
    if v_plan_id is null or (v_journal_elem ->> 'deletedAt') is not null then continue; end if;
    select claim into v_existing_claim
    from jsonb_array_elements(v_all_claims) claim
    where claim ->> 'kind' = 'journal' and claim ->> 'journalId' = v_journal_elem ->> 'id'
    limit 1;
    if found then
      if v_existing_claim ->> 'plannedPaymentId' is distinct from v_plan_id then
        raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: occurrence claim plan mismatch';
      end if;
    else
      v_metadata := null;
      select value into v_metadata
      from jsonb_array_elements(coalesce(v_entities -> 'journalMetadata', '[]'::jsonb)) value
      where value ->> 'journalId' = v_journal_elem ->> 'id'
      limit 1;
      v_occ_day := sync_internal.extract_occurrence_day_ms(
        (v_journal_elem ->> 'journalDate')::bigint,
        v_metadata ->> 'metadataJson',
        null
      );
      if v_occ_day is null then
        raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: planned journal has no occurrence day';
      end if;
      v_all_claims := v_all_claims || jsonb_build_array(jsonb_build_object(
        'plannedPaymentId', v_plan_id,
        'occurrenceDayMs', v_occ_day,
        'kind', 'journal',
        'journalId', v_journal_elem ->> 'id',
        'advanceCursor', true
      ));
    end if;
  end loop;

  for v_claim in select * from jsonb_array_elements(v_all_claims) loop
    if v_claim ->> 'kind' = 'no_destination' then continue; end if;
    select value into v_journal_elem
    from jsonb_array_elements(coalesce(v_entities -> 'journals', '[]'::jsonb)) value
    where value ->> 'id' = v_claim ->> 'journalId'
    limit 1;
    if not found or v_journal_elem ->> 'plannedPaymentId' is distinct from v_claim ->> 'plannedPaymentId'
       or (v_journal_elem ->> 'deletedAt') is not null then
      raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: occurrence claim journal mismatch';
    end if;
    v_occ_result := sync_internal.reconcile_planned_occurrence_claim(
      p_workplace_id,
      v_action_id,
      v_claim ->> 'plannedPaymentId',
      (v_claim ->> 'occurrenceDayMs')::bigint,
      v_journal_elem,
      coalesce(v_entities -> 'transactions', '[]'::jsonb),
      v_now_ms
    );
    if v_occ_result ->> 'status' = 'conflict' then
      insert into sync_internal.workplace_action_receipts (
        workplace_id, action_id, acting_user_id, origin_device_id, status, server_seq, result_json
      ) values (p_workplace_id, v_action_id, p_user_id, p_origin_device_id, 'conflict', null, v_occ_result);
      return v_occ_result;
    end if;
    if v_occ_result ? 'resolution' then
      v_occurrence_resolutions := v_occurrence_resolutions || jsonb_build_array(v_occ_result -> 'resolution');
    end if;
  end loop;

  update public.workplaces
  set current_checkpoint = current_checkpoint + 1,
      server_updated_at = now()
  where id = p_workplace_id
  returning current_checkpoint into v_server_seq;

  v_entities_to_apply := v_entities;
  v_audit_retargeted := v_audit_events;
  for v_resolution in select * from jsonb_array_elements(v_occurrence_resolutions) loop
    v_proposed_journal_id := v_resolution ->> 'proposedJournalId';
    v_canonical_journal_id := v_resolution ->> 'canonicalJournalId';
    v_occ_day := (v_resolution ->> 'occurrenceDayMs')::bigint;
    v_metadata := null;
    select value into v_metadata
    from jsonb_array_elements(coalesce(v_entities_to_apply -> 'journalMetadata', '[]'::jsonb)) value
    where value ->> 'journalId' = v_proposed_journal_id
    limit 1;
    select coalesce(jsonb_agg(value order by ord), '[]'::jsonb) into v_occurrence_inboxes
    from jsonb_array_elements(coalesce(v_entities_to_apply -> 'inboxRecords', '[]'::jsonb)) with ordinality as entries(value, ord)
    where value ->> 'linkedJournalId' = v_proposed_journal_id
       or value ->> 'duplicateJournalId' = v_proposed_journal_id;
    v_merge_result := sync_internal.merge_planned_occurrence_evidence(
      p_workplace_id,
      v_canonical_journal_id,
      v_proposed_journal_id,
      v_occ_day,
      v_metadata,
      v_occurrence_inboxes,
      v_now_ms
    );
    v_merge_revisions := v_merge_revisions || coalesce(v_merge_result -> 'inboxRevisions', '{}'::jsonb);
    if v_merge_result -> 'journalMetadata' is not null and jsonb_typeof(v_merge_result -> 'journalMetadata') = 'object' then
      v_merge_entities := v_merge_entities || jsonb_build_object(
        'journalMetadata', coalesce(v_merge_entities -> 'journalMetadata', '[]'::jsonb) || jsonb_build_array(v_merge_result -> 'journalMetadata')
      );
    end if;
    if jsonb_typeof(v_merge_result -> 'inboxRecords') = 'array' and jsonb_array_length(v_merge_result -> 'inboxRecords') > 0 then
      v_merge_entities := v_merge_entities || jsonb_build_object(
        'inboxRecords', coalesce(v_merge_entities -> 'inboxRecords', '[]'::jsonb) || v_merge_result -> 'inboxRecords'
      );
    end if;

    select coalesce(jsonb_agg(value order by ord), '[]'::jsonb) into v_filtered
    from jsonb_array_elements(coalesce(v_entities_to_apply -> 'journals', '[]'::jsonb)) with ordinality as entries(value, ord)
    where value ->> 'id' <> v_proposed_journal_id;
    v_entities_to_apply := jsonb_set(v_entities_to_apply, '{journals}', v_filtered, true);
    select coalesce(jsonb_agg(value order by ord), '[]'::jsonb) into v_filtered
    from jsonb_array_elements(coalesce(v_entities_to_apply -> 'transactions', '[]'::jsonb)) with ordinality as entries(value, ord)
    where value ->> 'journalId' <> v_proposed_journal_id;
    v_entities_to_apply := jsonb_set(v_entities_to_apply, '{transactions}', v_filtered, true);
    select coalesce(jsonb_agg(value order by ord), '[]'::jsonb) into v_filtered
    from jsonb_array_elements(coalesce(v_entities_to_apply -> 'journalMetadata', '[]'::jsonb)) with ordinality as entries(value, ord)
    where value ->> 'journalId' <> v_proposed_journal_id;
    v_entities_to_apply := jsonb_set(v_entities_to_apply, '{journalMetadata}', v_filtered, true);
    select coalesce(jsonb_agg(value order by ord), '[]'::jsonb) into v_filtered
    from jsonb_array_elements(coalesce(v_entities_to_apply -> 'inboxRecords', '[]'::jsonb)) with ordinality as entries(value, ord)
    where value ->> 'linkedJournalId' is distinct from v_proposed_journal_id
      and value ->> 'duplicateJournalId' is distinct from v_proposed_journal_id;
    v_entities_to_apply := jsonb_set(v_entities_to_apply, '{inboxRecords}', v_filtered, true);
    -- Drop proposed-occurrence person-debt rows; canonical already owns the occurrence.
    select coalesce(jsonb_agg(value order by ord), '[]'::jsonb) into v_filtered
    from jsonb_array_elements(coalesce(v_entities_to_apply -> 'openItems', '[]'::jsonb)) with ordinality as entries(value, ord)
    where value ->> 'originatingJournalId' is distinct from v_proposed_journal_id;
    v_entities_to_apply := jsonb_set(v_entities_to_apply, '{openItems}', v_filtered, true);
    select coalesce(jsonb_agg(value order by ord), '[]'::jsonb) into v_filtered
    from jsonb_array_elements(coalesce(v_entities_to_apply -> 'settlementAllocations', '[]'::jsonb)) with ordinality as entries(value, ord)
    where value ->> 'settlementJournalId' is distinct from v_proposed_journal_id;
    v_entities_to_apply := jsonb_set(v_entities_to_apply, '{settlementAllocations}', v_filtered, true);

    select coalesce(jsonb_agg(case
      when value ->> 'entityType' = 'journal' and value ->> 'entityId' = v_proposed_journal_id
        then jsonb_set(value, '{entityId}', to_jsonb(v_canonical_journal_id), true)
      else value end order by ord), '[]'::jsonb)
    into v_audit_retargeted
    from jsonb_array_elements(v_audit_retargeted) with ordinality as events(value, ord);
  end loop;

  v_apply_bundle := p_action || jsonb_build_object(
    'entities', v_entities_to_apply,
    'occurrenceClaims', v_all_claims,
    'auditEvents', v_audit_retargeted
  );
  v_apply_result := sync_internal.apply_write_bundle(
    p_workplace_id,
    p_origin_device_id,
    v_server_seq,
    v_now_ms,
    v_apply_bundle
  );
  v_new_revisions := v_merge_revisions || coalesce(v_apply_result -> 'newRevisions', '{}'::jsonb);
  v_event_entities := coalesce(v_apply_result -> 'entities', '{}'::jsonb);
  if v_merge_entities ? 'journalMetadata' then
    v_event_entities := v_event_entities || jsonb_build_object(
      'journalMetadata', coalesce(v_event_entities -> 'journalMetadata', '[]'::jsonb) || v_merge_entities -> 'journalMetadata'
    );
  end if;
  if v_merge_entities ? 'inboxRecords' then
    v_event_entities := v_event_entities || jsonb_build_object(
      'inboxRecords', coalesce(v_event_entities -> 'inboxRecords', '[]'::jsonb) || v_merge_entities -> 'inboxRecords'
    );
  end if;
  v_event_tombstones := coalesce(v_apply_result -> 'tombstones', '[]'::jsonb);

  for v_elem in select * from jsonb_array_elements(v_audit_retargeted) loop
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
    ) on conflict (workplace_id, id) do nothing;
    get diagnostics v_row_count = row_count;
    if v_row_count > 0 then
      v_accepted_audits := v_accepted_audits || jsonb_build_array(v_elem ->> 'id');
      v_audit_list := v_audit_list || jsonb_build_array(v_elem);
    end if;
  end loop;

  insert into public.workplace_sync_events (
    workplace_id, server_seq, action_id, acting_user_id, origin_device_id,
    client_edited_at_ms, server_accepted_at_ms, revisions_json,
    entities_json, tombstones_json, audit_logs_json, occurrence_resolutions_json
  ) values (
    p_workplace_id, v_server_seq, v_action_id, p_user_id, p_origin_device_id,
    v_client_edited_at, v_now_ms, v_new_revisions,
    v_event_entities, v_event_tombstones, v_audit_list, v_occurrence_resolutions
  );

  v_result := jsonb_build_object(
    'actionId', v_action_id,
    'status', 'applied',
    'serverSeq', v_server_seq,
    'serverAcceptedAt', v_now_ms,
    'actingUserId', p_user_id,
    'newRevisions', v_new_revisions,
    'acceptedAuditIds', v_accepted_audits,
    'occurrenceResolutions', v_occurrence_resolutions
  );
  insert into sync_internal.workplace_action_receipts (
    workplace_id, action_id, acting_user_id, origin_device_id, status, server_seq, result_json
  ) values (p_workplace_id, v_action_id, p_user_id, p_origin_device_id, 'applied', v_server_seq, v_result);
  return v_result;
end $$;

create function public.push_workplace_actions(
  p_workplace_id uuid,
  p_origin_device_id uuid,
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
  v_aggregate_key text;
  v_agg_state jsonb;
  v_current_seq bigint;
  v_accepted_seq bigint;
  v_accepted_at bigint;
  v_accepted_device uuid;
  v_now_ms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
begin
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
      select current_checkpoint into v_current_seq from public.workplaces where id = p_workplace_id;

      if v_err_msg like 'PLANNED_OCCURRENCE_CONFLICT:%' then
        v_conflict_id := substring(v_err_msg from length('PLANNED_OCCURRENCE_CONFLICT:') + 1);
        v_aggregate_key := 'journal:' || v_conflict_id;
        v_agg_state := sync_internal.get_aggregate_state(p_workplace_id, 'journal', v_conflict_id);
      elsif v_err_msg like 'SYNC_UNIQUE_CONFLICT:%' then
        v_conflict_id := substring(v_err_msg from length('SYNC_UNIQUE_CONFLICT:person_account:') + 1);
        v_aggregate_key := 'person_account:' || v_conflict_id;
        v_agg_state := sync_internal.get_aggregate_state(p_workplace_id, 'person_account', v_conflict_id);
      else
        v_aggregate_key := null;
        v_agg_state := null;
      end if;

      if v_aggregate_key is not null then
        select server_seq, server_accepted_at_ms, origin_device_id
        into v_accepted_seq, v_accepted_at, v_accepted_device
        from public.workplace_sync_events
        where workplace_id = p_workplace_id and revisions_json ? v_aggregate_key
        order by server_seq desc limit 1;
        v_res := sync_internal.build_action_conflict(
          (v_action ->> 'actionId')::uuid,
          v_aggregate_key,
          case when v_err_msg like 'PLANNED_OCCURRENCE_CONFLICT:%' then 'planned_occurrence_diverged' else 'unique_constraint' end,
          null,
          coalesce((v_agg_state ->> 'revision')::integer, 1),
          coalesce(v_accepted_seq, v_current_seq, 1),
          coalesce(v_accepted_at, v_now_ms),
          v_accepted_device,
          coalesce(v_current_seq, 0),
          v_agg_state -> 'state'
        );
        v_results := v_results || jsonb_build_array(v_res);
      elsif v_sqlstate in ('22023','22P02','22007','23502','23503','23514')
         or v_err_msg like 'INVALID_ACTION_PAYLOAD:%'
         or v_err_msg like 'INVALID_SNAPSHOT_PAYLOAD:%' then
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

  return jsonb_build_object('workplaceId', p_workplace_id, 'results', v_results);
end $$;

create function public.pull_workplace_changes(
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
  v_user_id := sync_internal.require_active_workplace_owner(p_workplace_id, p_origin_device_id);

  select current_checkpoint into v_latest_seq
  from public.workplaces
  where id = p_workplace_id;
  if not found then
    raise exception using errcode = '42501', message = 'WORKPLACE_ACCESS_DENIED';
  end if;

  with paged as (
    select
      server_seq, action_id, acting_user_id, origin_device_id,
      client_edited_at_ms, server_accepted_at_ms,
      revisions_json, entities_json, tombstones_json, audit_logs_json,
      occurrence_resolutions_json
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
      'actingUserId', acting_user_id,
      'originDeviceId', origin_device_id,
      'clientEditedAt', client_edited_at_ms,
      'serverAcceptedAt', server_accepted_at_ms,
      'revisions', revisions_json,
      'entities', entities_json,
      'tombstones', tombstones_json,
      'auditLogs', audit_logs_json,
      'occurrenceResolutions', occurrence_resolutions_json
    ) order by server_seq asc), '[]'::jsonb),
    (select count(*) from paged) > v_limit,
    coalesce((select max(server_seq) from trimmed), v_after_seq)
  into v_entries, v_has_more, v_next_seq
  from trimmed;

  return jsonb_build_object(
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
  public.push_workplace_actions(uuid, uuid, jsonb),
  public.pull_workplace_changes(uuid, uuid, bigint, integer)
from public, anon;

grant execute on function
  public.push_workplace_actions(uuid, uuid, jsonb),
  public.pull_workplace_changes(uuid, uuid, bigint, integer)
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
