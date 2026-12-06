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
  installation_key uuid not null, platform text not null check (platform in ('ios','android','web','unknown')),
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

create index if not exists idx_workplaces_deletion_expires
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

create function sync_internal.assert_sync_client_compatibility(
  p_contract_version text
) returns void language plpgsql immutable security definer set search_path = '' as $$
begin
  if p_contract_version is distinct from 'workplace-sync.v1' then
    raise exception using errcode = '22023', message = 'CONTRACT_VERSION_UNSUPPORTED';
  end if;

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
do $$
declare v_table text;
begin
  foreach v_table in array array['users', 'user_identities', 'devices', 'workplaces', 'workplace_memberships'] loop
    execute format('create policy deny_insert on public.%I for insert to authenticated with check (false)', v_table);
    execute format('create policy deny_update on public.%I for update to authenticated using (false) with check (false)', v_table);
    execute format('create policy deny_delete on public.%I for delete to authenticated using (false)', v_table);
  end loop;
end $$;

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
create function public.enroll_device(p_installation_key uuid, p_platform text, p_device_name text default null, p_app_version text default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_user_id uuid; v_device public.devices%rowtype; v_is_new boolean := false;
begin
  if p_installation_key is null then raise exception using errcode = '22023', message = 'INSTALLATION_KEY_REQUIRED'; end if;
  if p_platform is null or p_platform not in ('ios','android','web','unknown') then raise exception using errcode = '22023', message = 'INVALID_PLATFORM'; end if;
  v_user_id := (public.resolve_current_user()->>'userId')::uuid;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('device_enroll:' || v_user_id::text || ':' || p_installation_key::text));
  select * into v_device from public.devices where user_id = v_user_id and installation_key = p_installation_key;
  if found then
    if v_device.revoked_at is not null then raise exception using errcode = '42501', message = 'DEVICE_REVOKED'; end if;
    update public.devices set last_seen_at = now(), updated_at = now(), platform = p_platform, device_name = coalesce(p_device_name, device_name), app_version = coalesce(p_app_version, app_version) where id = v_device.id returning * into v_device;
  else
    insert into public.devices(user_id, installation_key, platform, device_name, app_version) values (v_user_id, p_installation_key, p_platform, p_device_name, p_app_version) returning * into v_device;
    v_is_new := true;
  end if;
  return jsonb_build_object('userId',v_user_id,'deviceId',v_device.id,'installationKey',v_device.installation_key,'platform',v_device.platform,'enrolledAt',v_device.created_at,'isNew',v_is_new);
end $$;

create function public.list_owned_workplaces(
  p_contract_version text,
  p_origin_device_id uuid
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_user_id uuid;
  v_workplaces jsonb;
begin
  perform sync_internal.assert_sync_client_compatibility(p_contract_version);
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

create function public.authorize_workplace_access(
  p_contract_version text,
  p_workplace_id uuid,
  p_origin_device_id uuid
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_user_id uuid;
begin
  perform sync_internal.assert_sync_client_compatibility(p_contract_version);
  v_user_id := sync_internal.require_active_workplace_owner(p_workplace_id, p_origin_device_id);
  return jsonb_build_object(
    'contractVersion', 'workplace-sync.v1',
    'workplaceId', p_workplace_id,
    'actingUserId', v_user_id,
    'originDeviceId', p_origin_device_id,
    'role', 'owner'
  );
end $$;

revoke all on function public.resolve_current_user(), public.enroll_device(uuid,text,text,text), public.list_owned_workplaces(text,uuid), public.authorize_workplace_access(text,uuid,uuid) from public, anon;
grant execute on function public.resolve_current_user(), public.enroll_device(uuid,text,text,text), public.list_owned_workplaces(text,uuid), public.authorize_workplace_access(text,uuid,uuid) to authenticated;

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
  minimum_payment_amount double precision,
  minimum_balance_amount double precision,
  credit_limit_amount double precision,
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
  amount double precision not null,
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
  amount double precision not null,
  currency_code text not null,
  fx_mode text check (fx_mode is null or fx_mode in ('automatic', 'fixed', 'manual')),
  destination_amount double precision,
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
  workplace_id uuid, id text, name text, description text, amount double precision,
  currency_code text, fx_mode text, destination_amount double precision, from_account_id text,
  to_account_id text, interval_n integer, interval_type text, start_date_ms bigint,
  end_date_ms bigint, next_occurrence_ms bigint, status text, is_auto_post boolean,
  recurrence_day integer, recurrence_month integer, created_at_ms bigint,
  updated_at_ms bigint, deleted_at_ms bigint, revision integer
) language sql immutable set search_path = '' as $$
  select
    p_workplace_id,
    r ->> 'id', r ->> 'name', r ->> 'description', (r ->> 'amount')::double precision,
    r ->> 'currencyCode', r ->> 'fxMode', (r ->> 'destinationAmount')::double precision,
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
  total_amount double precision not null,
  transaction_count integer not null check (transaction_count >= 0),
  display_type text not null,
  created_at_ms bigint not null,
  updated_at_ms bigint not null,
  deleted_at_ms bigint,
  revision integer not null default 1 check (revision >= 1),
  occurrence_day_ms bigint,
  primary key (workplace_id, id)
);

create unique index if not exists uq_workplace_journals_active_posted_occurrence
  on public.workplace_journals (workplace_id, planned_payment_id, occurrence_day_ms)
  where deleted_at_ms is null
    and status = 'POSTED'
    and planned_payment_id is not null
    and occurrence_day_ms is not null;
-- Index for fast canonical occurrence lookup per (workplace_id, planned_payment_id, occurrence_day_ms).
create index if not exists idx_workplace_journals_planned_occurrence
  on public.workplace_journals (workplace_id, planned_payment_id, occurrence_day_ms)
  where planned_payment_id is not null
    and occurrence_day_ms is not null;

-- Excludes running_balance (derived local projection).
create table public.workplace_transactions (
  workplace_id uuid not null references public.workplaces(id) on delete cascade,
  id text not null,
  journal_id text not null,
  account_id text not null,
  amount double precision not null check (amount > 0),
  transaction_type text not null check (transaction_type in ('DEBIT', 'CREDIT')),
  currency_code text not null,
  transaction_date_ms bigint not null,
  notes text,
  exchange_rate double precision,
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
  original_amount double precision not null check (original_amount > 0),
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
  amount double precision not null check (amount > 0),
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
  parsed_amount double precision,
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

-- RLS: owner-only SELECT with active enrolled device; all direct mutations denied.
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
    execute format('grant select on public.%I to authenticated', v_table);
    execute format('create policy owned_read on public.%I for select to authenticated using (public.sync_policy_owned_workplace(workplace_id))', v_table);
    execute format('create policy deny_insert on public.%I for insert to authenticated with check (false)', v_table);
    execute format('create policy deny_update on public.%I for update to authenticated using (false) with check (false)', v_table);
    execute format('create policy deny_delete on public.%I for delete to authenticated using (false)', v_table);
  end loop;
end $$;

-- Internal staging tables for consistent, invisible-until-finalized snapshot upload.
create table sync_internal.publish_sessions (
  id uuid primary key default gen_random_uuid(),
  idempotency_key text not null,
  user_id uuid not null references public.users(id) on delete cascade,
  origin_device_id uuid not null references public.devices(id) on delete cascade,
  workplace_id uuid not null,
  expected_chunk_count integer not null check (expected_chunk_count >= 1),
  workplace_payload jsonb not null,
  workplace_settings_payload jsonb not null,
  status text not null default 'staging' check (status in ('staging', 'completed', 'failed')),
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

  case p_entity_type
    when 'accounts' then
      v_allowed := array['id','workplaceId','name','accountType','accountSubtype','currencyCode','parentAccountId','description','icon','color','orderNum','reconciledAt','archivedAt','createdAt','updatedAt','deletedAt'];
    when 'accountMetadata' then
      v_allowed := array['id','workplaceId','accountId','statementDay','dueDay','minimumPaymentAmount','minimumBalanceAmount','creditLimitAmount','aprBps','emiDay','loanTenureMonths','autopayEnabled','gracePeriodDays','payFromAccountId','minPaymentOnly','minimumPaymentPercent','notes','createdAt','updatedAt'];
    when 'accountMatchers' then
      v_allowed := array['id','workplaceId','accountId','definitionJson','conditionsKey','isEnabled','provenance','createdAt','updatedAt'];
    when 'budgets' then
      v_allowed := array['id','workplaceId','name','amount','currencyCode','startMonth','intervalType','intervalN','startDate','recurrenceDay','recurrenceMonth','active','assetAccountIds','createdAt','updatedAt'];
    when 'budgetScopes' then
      v_allowed := array['id','workplaceId','budgetId','accountId','createdAt','updatedAt'];
    when 'plannedPayments' then
      v_allowed := array['id','workplaceId','name','description','amount','currencyCode','fxMode','destinationAmount','fromAccountId','toAccountId','intervalN','intervalType','startDate','endDate','nextOccurrence','status','isAutoPost','recurrenceDay','recurrenceMonth','createdAt','updatedAt','deletedAt'];
    when 'journals' then
      v_allowed := array['id','workplaceId','journalDate','description','notes','currencyCode','status','originalJournalId','reversingJournalId','plannedPaymentId','totalAmount','transactionCount','displayType','createdAt','updatedAt','deletedAt'];
    when 'transactions' then
      v_allowed := array['id','workplaceId','journalId','accountId','amount','transactionType','currencyCode','transactionDate','notes','exchangeRate','createdAt','updatedAt','deletedAt'];
    when 'journalMetadata' then
      v_allowed := array['id','workplaceId','journalId','importSource','originalSmsId','metadataJson','referenceNumber','captureReviewState','hasHistoricalSmsEvidence','createdAt','updatedAt'];
    when 'people' then
      v_allowed := array['id','workplaceId','name','notes','icon','color','defaultCurrencyCode','paymentHandle','phone','email','isPinned','archivedAt','createdAt','updatedAt','deletedAt'];
    when 'personAccounts' then
      v_allowed := array['id','workplaceId','personId','accountId','createdAt','updatedAt','deletedAt'];
    when 'openItems' then
      v_allowed := array['id','workplaceId','personId','originatingJournalId','accountId','direction','originalAmount','currencyCode','createdAt','updatedAt','deletedAt'];
    when 'settlementAllocations' then
      v_allowed := array['id','workplaceId','personId','openItemId','settlementJournalId','accountId','allocationKind','amount','isActive','createdAt','updatedAt','deletedAt'];
    when 'transactionInboxRecords' then
      v_allowed := array['id','workplaceId','channel','deviceSourceId','inputDate','inputFingerprint','parseStatus','parsedAmount','parsedCurrencyCode','parsedMerchant','parsedAccountSource','referenceNumber','direction','processingStatus','linkedJournalId','duplicateJournalId','duplicateConfidence','parseConfidence','parseReason','metadataJson','firstSeenAt','lastScannedAt','processedAt','createdAt','updatedAt'];
    when 'auditLogs' then
      v_allowed := array['id','workplaceId','entityType','entityId','action','changes','timestamp','createdAt','source','eventType','correlationId'];
    else
      raise exception using errcode = '22023', message = 'INVALID_SNAPSHOT_PAYLOAD: unknown or excluded entity collection "' || coalesce(p_entity_type, '') || '"';
  end case;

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

create function public.begin_workplace_publish(
  p_contract_version text,
  p_origin_device_id uuid,
  p_idempotency_key text,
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
  perform sync_internal.assert_sync_client_compatibility(p_contract_version);
  v_user_id := sync_internal.require_enrolled_device(p_origin_device_id);
  if p_idempotency_key is null or trim(p_idempotency_key) = '' then
    raise exception using errcode = '22023', message = 'INVALID_SNAPSHOT_PAYLOAD: idempotencyKey required';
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
    expected_chunk_count,
    workplace_payload, workplace_settings_payload, status
  ) values (
    p_idempotency_key, v_user_id, p_origin_device_id, v_workplace_id,
    p_expected_chunk_count,
    p_workplace, p_workplace_settings, 'staging'
  ) returning id into v_session_id;

  return jsonb_build_object(
    'contractVersion', 'workplace-sync.v1',
    'sessionId', v_session_id,
    'status', 'staging',
    'workplaceId', v_workplace_id
  );
end $$;

-- Upload a staged snapshot chunk (idempotent per session_id + chunk_index).
create function public.upload_workplace_publish_chunk(
  p_contract_version text,
  p_origin_device_id uuid,
  p_session_id uuid,
  p_chunk_index integer,
  p_entity_type text,
  p_records jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user_id uuid;
  v_session sync_internal.publish_sessions%rowtype;
begin
  perform sync_internal.assert_sync_client_compatibility(p_contract_version);
  v_user_id := sync_internal.require_enrolled_device(p_origin_device_id);

  select * into v_session
  from sync_internal.publish_sessions
  where id = p_session_id and user_id = v_user_id;

  if not found then
    raise exception using errcode = '42501', message = 'PUBLISH_SESSION_NOT_FOUND';
  end if;
  if v_session.status = 'completed' then
    return jsonb_build_object(
      'contractVersion', 'workplace-sync.v1',
      'sessionId', v_session.id,
      'status', 'completed',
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
  on conflict (session_id, chunk_index) do update
    set entity_type = excluded.entity_type,
        records = excluded.records;

  return jsonb_build_object(
    'contractVersion', 'workplace-sync.v1',
    'sessionId', v_session.id,
    'status', 'staging',
    'chunkIndex', p_chunk_index,
    'recordCount', jsonb_array_length(p_records)
  );
end $$;

create function sync_internal.assert_posted_journal_balanced(
  p_workplace_id uuid,
  p_journal_id text,
  p_error_prefix text default 'INVALID_ACTION_PAYLOAD'
) returns void language plpgsql set search_path = '' as $$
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
    raise exception using errcode = '22023', message = p_error_prefix || ': unbalanced POSTED journal ' || p_journal_id;
  end if;
end $$;

create function public.finalize_workplace_publish(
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
  perform sync_internal.assert_sync_client_compatibility(p_contract_version);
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
  select projected.*
  from sync_internal.publish_session_chunks c,
       lateral jsonb_array_elements(c.records) r,
       lateral sync_internal.project_planned_payments_row(v_session.workplace_id, r) projected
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

create function public.get_workplace_snapshot(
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
  perform sync_internal.assert_sync_client_compatibility(p_contract_version);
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

revoke all on function
  public.begin_workplace_publish(text, uuid, text, jsonb, jsonb, integer),
  public.upload_workplace_publish_chunk(text, uuid, uuid, integer, text, jsonb),
  public.finalize_workplace_publish(text, uuid, uuid),
  public.get_workplace_snapshot(text, uuid, uuid, integer, text, bigint)
from public, anon;

grant execute on function
  public.begin_workplace_publish(text, uuid, text, jsonb, jsonb, integer),
  public.upload_workplace_publish_chunk(text, uuid, uuid, integer, text, jsonb),
  public.finalize_workplace_publish(text, uuid, uuid),
  public.get_workplace_snapshot(text, uuid, uuid, integer, text, bigint)
to authenticated;

-- Owner-only, enrolled-device cloud Workplace deletion request (idempotent, 30-day retention).
create function public.request_workplace_deletion(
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
  perform sync_internal.assert_sync_client_compatibility(p_contract_version);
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

-- Owner-only, enrolled-device listing of pending-deletion Workplaces for inspection and restore.
create function public.list_pending_deletion_workplaces(
  p_contract_version text,
  p_origin_device_id uuid
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_user_id uuid;
  v_now timestamptz := now();
  v_workplaces jsonb;
begin
  perform sync_internal.assert_sync_client_compatibility(p_contract_version);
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

-- Owner-only, enrolled-device lifecycle inspection for one Workplace.
--     Returns identical 'not_found' for non-existent, purged, or non-owned IDs (no cross-user leak).
create function public.get_workplace_lifecycle_status(
  p_contract_version text,
  p_workplace_id uuid,
  p_origin_device_id uuid
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_user_id uuid;
  v_wp public.workplaces%rowtype;
  v_now timestamptz := now();
begin
  perform sync_internal.assert_sync_client_compatibility(p_contract_version);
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

-- Owner-only, enrolled-device restore strictly before the server-side deletion deadline.
create function public.restore_workplace(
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
  perform sync_internal.assert_sync_client_compatibility(p_contract_version);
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

-- Wire automatic purge to Supabase's supported pg_cron scheduler (runs hourly).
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

-- Ordered change feed, action receipts, conflict resolution, and Realtime wake-up hints.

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
  perform sync_internal.validate_publish_chunk_records('accountMatchers', jsonb_build_array(r), p_workplace_id);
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
  perform sync_internal.validate_publish_chunk_records('budgets', jsonb_build_array(r), p_workplace_id);
  v_tomb_rev := sync_internal.consume_tombstone_revision(p_workplace_id, 'budget', r ->> 'id');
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

-- Shared action-application helpers extracted from process_single_workplace_action.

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
    deleted_by_device_id = excluded.deleted_by_device_id;
  return v_rev;
end $$;

create function sync_internal.upsert_journal_children(
  p_workplace_id uuid,
  p_payload jsonb
) returns jsonb language plpgsql set search_path = '' as $$
declare
  v_elem jsonb;
  v_rev integer;
  v_inbox_revisions jsonb := '{}'::jsonb;
begin
  for v_elem in select * from jsonb_array_elements(coalesce(p_payload -> 'transactions', '[]'::jsonb)) loop
    perform sync_internal.upsert_transaction_row(p_workplace_id, v_elem);
  end loop;
  if p_payload -> 'journalMetadata' is not null and jsonb_typeof(p_payload -> 'journalMetadata') = 'object' then
    perform sync_internal.upsert_journal_metadata_row(p_workplace_id, p_payload -> 'journalMetadata');
  end if;
  for v_elem in select * from jsonb_array_elements(coalesce(p_payload -> 'openItems', '[]'::jsonb)) loop
    perform sync_internal.upsert_open_item_row(p_workplace_id, v_elem);
  end loop;
  for v_elem in select * from jsonb_array_elements(coalesce(p_payload -> 'settlementAllocations', '[]'::jsonb)) loop
    perform sync_internal.upsert_settlement_allocation_row(p_workplace_id, v_elem);
  end loop;
  for v_elem in select * from jsonb_array_elements(coalesce(p_payload -> 'inboxRecords', '[]'::jsonb)) loop
    v_rev := sync_internal.upsert_inbox_record_row(p_workplace_id, v_elem);
    v_inbox_revisions := v_inbox_revisions || jsonb_build_object('inbox_record:' || (v_elem ->> 'id'), v_rev);
  end loop;
  return v_inbox_revisions;
end $$;

create function sync_internal.apply_account_merge_action(
  p_workplace_id uuid,
  p_origin_device_id uuid,
  p_server_seq bigint,
  p_payload jsonb
) returns jsonb language plpgsql set search_path = '' as $$
declare
  v_elem jsonb;
  v_dep text;
  v_tomb jsonb;
  v_rev integer;
  v_new_revisions jsonb := '{}'::jsonb;
  v_tombstones jsonb := '[]'::jsonb;
  v_entities jsonb;
begin
  perform sync_internal.assert_allowed_keys(
    p_payload,
    array[
      'targetAccountId','sourceAccounts','movedChildren','retargetedAccountMetadata',
      'removedSourceMetadataIds','retargetedTransactions','retargetedJournalMetadata',
      'plannedPayments','budgets','budgetScopes','removedBudgetScopeIds',
      'accountMatchers','deletedAccountMatcherTombstones'
    ],
    'account.merge'
  );
  for v_elem in select * from jsonb_array_elements(coalesce(p_payload -> 'sourceAccounts', '[]'::jsonb)) loop
    v_rev := sync_internal.upsert_account_row(p_workplace_id, v_elem);
    v_new_revisions := v_new_revisions || jsonb_build_object('account:' || (v_elem ->> 'id'), v_rev);
  end loop;
  for v_elem in select * from jsonb_array_elements(coalesce(p_payload -> 'movedChildren', '[]'::jsonb)) loop
    v_rev := sync_internal.upsert_account_row(p_workplace_id, v_elem);
    v_new_revisions := v_new_revisions || jsonb_build_object('account:' || (v_elem ->> 'id'), v_rev);
  end loop;
  for v_elem in select * from jsonb_array_elements(coalesce(p_payload -> 'retargetedAccountMetadata', '[]'::jsonb)) loop
    perform sync_internal.upsert_account_metadata_row(p_workplace_id, v_elem);
  end loop;
  for v_dep in select jsonb_array_elements_text(coalesce(p_payload -> 'removedSourceMetadataIds', '[]'::jsonb)) loop
    delete from public.workplace_account_metadata where workplace_id = p_workplace_id and id = v_dep;
  end loop;
  for v_elem in select * from jsonb_array_elements(coalesce(p_payload -> 'retargetedTransactions', '[]'::jsonb)) loop
    perform sync_internal.upsert_transaction_row(p_workplace_id, v_elem);
  end loop;
  for v_elem in select * from jsonb_array_elements(coalesce(p_payload -> 'retargetedJournalMetadata', '[]'::jsonb)) loop
    perform sync_internal.upsert_journal_metadata_row(p_workplace_id, v_elem);
  end loop;
  for v_elem in select * from jsonb_array_elements(coalesce(p_payload -> 'plannedPayments', '[]'::jsonb)) loop
    v_rev := sync_internal.upsert_planned_payment_row(p_workplace_id, v_elem);
    v_new_revisions := v_new_revisions || jsonb_build_object('planned_payment:' || (v_elem ->> 'id'), v_rev);
  end loop;
  for v_elem in select * from jsonb_array_elements(coalesce(p_payload -> 'budgets', '[]'::jsonb)) loop
    v_rev := sync_internal.upsert_budget_row(p_workplace_id, v_elem);
    v_new_revisions := v_new_revisions || jsonb_build_object('budget:' || (v_elem ->> 'id'), v_rev);
  end loop;
  for v_dep in select jsonb_array_elements_text(coalesce(p_payload -> 'removedBudgetScopeIds', '[]'::jsonb)) loop
    delete from public.workplace_budget_scopes where workplace_id = p_workplace_id and id = v_dep;
  end loop;
  for v_elem in select * from jsonb_array_elements(coalesce(p_payload -> 'budgetScopes', '[]'::jsonb)) loop
    perform sync_internal.upsert_budget_scope_row(p_workplace_id, v_elem);
  end loop;
  for v_elem in select * from jsonb_array_elements(coalesce(p_payload -> 'accountMatchers', '[]'::jsonb)) loop
    v_rev := sync_internal.upsert_account_matcher_row(p_workplace_id, v_elem);
    v_new_revisions := v_new_revisions || jsonb_build_object('account_matcher:' || (v_elem ->> 'id'), v_rev);
  end loop;
  for v_tomb in select * from jsonb_array_elements(coalesce(p_payload -> 'deletedAccountMatcherTombstones', '[]'::jsonb)) loop
    select revision into v_rev from public.workplace_account_matchers
    where workplace_id = p_workplace_id and id = v_tomb ->> 'entityId';
    delete from public.workplace_account_matchers where workplace_id = p_workplace_id and id = v_tomb ->> 'entityId';
    v_rev := sync_internal.record_hard_delete_tombstone(
      p_workplace_id, 'account_matcher', v_tomb, p_server_seq, p_origin_device_id, v_rev
    );
    v_new_revisions := v_new_revisions || jsonb_build_object('account_matcher:' || (v_tomb ->> 'entityId'), v_rev);
    v_tombstones := v_tombstones || jsonb_build_array(v_tomb);
  end loop;
  v_entities := jsonb_build_object(
    'accounts', coalesce(p_payload -> 'sourceAccounts', '[]'::jsonb) || coalesce(p_payload -> 'movedChildren', '[]'::jsonb),
    'accountMetadata', coalesce(p_payload -> 'retargetedAccountMetadata', '[]'::jsonb),
    'removedAccountMetadataIds', coalesce(p_payload -> 'removedSourceMetadataIds', '[]'::jsonb),
    'transactions', coalesce(p_payload -> 'retargetedTransactions', '[]'::jsonb),
    'journalMetadata', coalesce(p_payload -> 'retargetedJournalMetadata', '[]'::jsonb),
    'plannedPayments', coalesce(p_payload -> 'plannedPayments', '[]'::jsonb),
    'budgets', coalesce(p_payload -> 'budgets', '[]'::jsonb),
    'budgetScopes', coalesce(p_payload -> 'budgetScopes', '[]'::jsonb),
    'removedBudgetScopeIds', coalesce(p_payload -> 'removedBudgetScopeIds', '[]'::jsonb),
    'accountMatchers', coalesce(p_payload -> 'accountMatchers', '[]'::jsonb)
  );
  return jsonb_build_object(
    'newRevisions', v_new_revisions,
    'entities', v_entities,
    'tombstones', v_tombstones
  );
end $$;

create function sync_internal.apply_planned_occurrence_settle_action(
  p_workplace_id uuid,
  p_now_ms bigint,
  p_plan_id text,
  p_occ_day bigint,
  p_payload jsonb
) returns jsonb language plpgsql set search_path = '' as $$
declare
  v_stale_planned public.workplace_journals%rowtype;
  v_stale_tx_rows jsonb;
  v_elem jsonb;
  v_rev integer;
  v_cursor_res jsonb;
  v_new_revisions jsonb := '{}'::jsonb;
  v_entities jsonb;
  v_journal_ids_to_check jsonb := '[]'::jsonb;
begin
  -- Safety check: enforce single active POSTED guard before writing.
  if p_payload -> 'journal' is not null and jsonb_typeof(p_payload -> 'journal') = 'object' then
    perform sync_internal.assert_planned_occurrence_safe(
      p_workplace_id, p_payload -> 'journal', p_payload -> 'journalMetadata', p_occ_day
    );
  end if;

  v_entities := jsonb_build_object('journals', '[]'::jsonb, 'transactions', coalesce(p_payload -> 'transactions', '[]'::jsonb));

  -- If an incoming POSTED/SKIPPED journal supersedes an existing active PLANNED journal with a different ID,
  -- retire the stale PLANNED journal atomically so one occurrence never has both active PLANNED and POSTED/SKIPPED.
  if p_payload -> 'journal' is not null
     and jsonb_typeof(p_payload -> 'journal') = 'object'
     and (p_payload -> 'journal' ->> 'deletedAt') is null
     and (p_payload -> 'journal' ->> 'status') in ('POSTED', 'SKIPPED') then
    for v_stale_planned in
      select * from public.workplace_journals
      where workplace_id = p_workplace_id
        and planned_payment_id = coalesce(p_plan_id, p_payload -> 'journal' ->> 'plannedPaymentId')
        and occurrence_day_ms = p_occ_day
        and deleted_at_ms is null
        and status = 'PLANNED'
        and id <> (p_payload -> 'journal' ->> 'id')
    loop
      update public.workplace_journals
      set deleted_at_ms = p_now_ms,
          updated_at_ms = greatest(updated_at_ms, p_now_ms),
          revision = revision + 1
      where workplace_id = p_workplace_id and id = v_stale_planned.id
      returning * into v_stale_planned;

      update public.workplace_transactions
      set deleted_at_ms = p_now_ms,
          updated_at_ms = greatest(updated_at_ms, p_now_ms)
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

  if p_payload -> 'retiredPlannedJournal' is not null and jsonb_typeof(p_payload -> 'retiredPlannedJournal') = 'object' then
    v_rev := sync_internal.upsert_journal_row(p_workplace_id, p_payload -> 'retiredPlannedJournal', p_occ_day);
    v_new_revisions := v_new_revisions || jsonb_build_object('journal:' || (p_payload -> 'retiredPlannedJournal' ->> 'id'), v_rev);
    v_entities := jsonb_set(v_entities, '{journals}', (v_entities -> 'journals') || jsonb_build_array(p_payload -> 'retiredPlannedJournal'), true);
  end if;
  for v_elem in select * from jsonb_array_elements(coalesce(p_payload -> 'additionalSkippedJournals', '[]'::jsonb)) loop
    v_rev := sync_internal.upsert_journal_row(p_workplace_id, v_elem, null);
    v_new_revisions := v_new_revisions || jsonb_build_object('journal:' || (v_elem ->> 'id'), v_rev);
    v_entities := jsonb_set(v_entities, '{journals}', (v_entities -> 'journals') || jsonb_build_array(v_elem), true);
  end loop;
  if p_payload -> 'journal' is not null and jsonb_typeof(p_payload -> 'journal') = 'object' then
    v_rev := sync_internal.upsert_journal_row(p_workplace_id, p_payload -> 'journal', p_occ_day);
    v_new_revisions := v_new_revisions || jsonb_build_object('journal:' || (p_payload -> 'journal' ->> 'id'), v_rev);
    v_entities := jsonb_set(v_entities, '{journals}', (v_entities -> 'journals') || jsonb_build_array(p_payload -> 'journal'), true);
    v_journal_ids_to_check := v_journal_ids_to_check || jsonb_build_array(p_payload -> 'journal' ->> 'id');
  end if;
  v_new_revisions := v_new_revisions || sync_internal.upsert_journal_children(p_workplace_id, p_payload);
  if p_payload -> 'journalMetadata' is not null and jsonb_typeof(p_payload -> 'journalMetadata') = 'object' then
    v_entities := v_entities || jsonb_build_object('journalMetadata', jsonb_build_array(p_payload -> 'journalMetadata'));
  end if;
  if coalesce(p_payload -> 'plannedPayment' ->> 'id', p_plan_id) is not null
     and (
       p_payload -> 'journal' is null
       or jsonb_typeof(p_payload -> 'journal') <> 'object'
       or (p_payload -> 'journal' ->> 'deletedAt') is null
     ) then
    v_cursor_res := sync_internal.advance_planned_payment_cursor(
      p_workplace_id,
      coalesce(p_payload -> 'plannedPayment' ->> 'id', p_plan_id),
      p_occ_day,
      p_payload -> 'plannedPayment',
      p_now_ms
    );
    if coalesce((v_cursor_res ->> 'changed')::boolean, false) then
      v_new_revisions := v_new_revisions || jsonb_build_object(
        'planned_payment:' || coalesce(p_payload -> 'plannedPayment' ->> 'id', p_plan_id),
        (v_cursor_res ->> 'revision')::integer
      );
      v_entities := v_entities || jsonb_build_object(
        'plannedPayments', jsonb_build_array(v_cursor_res -> 'plannedPayment')
      );
    end if;
  end if;
  v_entities := v_entities || jsonb_build_object(
    'openItems', coalesce(p_payload -> 'openItems', '[]'::jsonb),
    'settlementAllocations', coalesce(p_payload -> 'settlementAllocations', '[]'::jsonb),
    'inboxRecords', coalesce(p_payload -> 'inboxRecords', '[]'::jsonb)
  );
  return jsonb_build_object(
    'newRevisions', v_new_revisions,
    'entities', v_entities,
    'journalIdsToCheck', v_journal_ids_to_check
  );
end $$;

create function sync_internal.apply_journal_action(
  p_workplace_id uuid,
  p_kind text,
  p_payload jsonb
) returns jsonb language plpgsql set search_path = '' as $$
declare
  v_elem jsonb;
  v_rev integer;
  v_occ_day bigint;
  v_new_revisions jsonb := '{}'::jsonb;
  v_entities jsonb := '{}'::jsonb;
  v_journal_ids_to_check jsonb := '[]'::jsonb;
begin
  case p_kind
    when 'journal.upsert' then
      perform sync_internal.assert_allowed_keys(
        p_payload,
        array['journal','transactions','journalMetadata','openItems','settlementAllocations','inboxRecords'],
        'journal.upsert'
      );
      perform sync_internal.assert_planned_occurrence_safe(
        p_workplace_id, p_payload -> 'journal', p_payload -> 'journalMetadata', null
      );
      v_occ_day := sync_internal.extract_occurrence_day_ms(
        (p_payload -> 'journal' ->> 'journalDate')::bigint,
        case when p_payload -> 'journalMetadata' is not null then p_payload -> 'journalMetadata' ->> 'metadataJson' else null end,
        null
      );
      v_rev := sync_internal.upsert_journal_row(p_workplace_id, p_payload -> 'journal', v_occ_day);
      v_new_revisions := v_new_revisions || jsonb_build_object('journal:' || (p_payload -> 'journal' ->> 'id'), v_rev);
      v_journal_ids_to_check := v_journal_ids_to_check || jsonb_build_array(p_payload -> 'journal' ->> 'id');
      v_new_revisions := v_new_revisions || sync_internal.upsert_journal_children(p_workplace_id, p_payload);
      v_entities := jsonb_build_object(
        'journals', jsonb_build_array(p_payload -> 'journal'),
        'transactions', coalesce(p_payload -> 'transactions', '[]'::jsonb),
        'journalMetadata', case when p_payload -> 'journalMetadata' is not null and jsonb_typeof(p_payload -> 'journalMetadata') = 'object' then jsonb_build_array(p_payload -> 'journalMetadata') else '[]'::jsonb end,
        'openItems', coalesce(p_payload -> 'openItems', '[]'::jsonb),
        'settlementAllocations', coalesce(p_payload -> 'settlementAllocations', '[]'::jsonb),
        'inboxRecords', coalesce(p_payload -> 'inboxRecords', '[]'::jsonb)
      );

    when 'journal.reverse' then
      perform sync_internal.assert_allowed_keys(
        p_payload,
        array['originalJournal','reversingJournal','transactions','journalMetadata','openItems','settlementAllocations'],
        'journal.reverse'
      );
      v_rev := sync_internal.upsert_journal_row(p_workplace_id, p_payload -> 'originalJournal', null);
      v_new_revisions := v_new_revisions || jsonb_build_object('journal:' || (p_payload -> 'originalJournal' ->> 'id'), v_rev);
      v_rev := sync_internal.upsert_journal_row(p_workplace_id, p_payload -> 'reversingJournal', null);
      v_new_revisions := v_new_revisions || jsonb_build_object('journal:' || (p_payload -> 'reversingJournal' ->> 'id'), v_rev);
      v_journal_ids_to_check := v_journal_ids_to_check || jsonb_build_array(p_payload -> 'reversingJournal' ->> 'id');
      v_new_revisions := v_new_revisions || sync_internal.upsert_journal_children(p_workplace_id, p_payload);
      v_entities := jsonb_build_object(
        'journals', jsonb_build_array(p_payload -> 'originalJournal', p_payload -> 'reversingJournal'),
        'transactions', coalesce(p_payload -> 'transactions', '[]'::jsonb),
        'journalMetadata', case when p_payload -> 'journalMetadata' is not null and jsonb_typeof(p_payload -> 'journalMetadata') = 'object' then jsonb_build_array(p_payload -> 'journalMetadata') else '[]'::jsonb end,
        'openItems', coalesce(p_payload -> 'openItems', '[]'::jsonb),
        'settlementAllocations', coalesce(p_payload -> 'settlementAllocations', '[]'::jsonb)
      );

    when 'journal.merge' then
      perform sync_internal.assert_allowed_keys(
        p_payload,
        array['journal','transactions','journalMetadata','sourceJournals','retargetedMetadata','inboxRecords','openItems','settlementAllocations'],
        'journal.merge'
      );
      v_rev := sync_internal.upsert_journal_row(p_workplace_id, p_payload -> 'journal', null);
      v_new_revisions := v_new_revisions || jsonb_build_object('journal:' || (p_payload -> 'journal' ->> 'id'), v_rev);
      v_journal_ids_to_check := v_journal_ids_to_check || jsonb_build_array(p_payload -> 'journal' ->> 'id');
      for v_elem in select * from jsonb_array_elements(coalesce(p_payload -> 'sourceJournals', '[]'::jsonb)) loop
        v_rev := sync_internal.upsert_journal_row(p_workplace_id, v_elem, null);
        v_new_revisions := v_new_revisions || jsonb_build_object('journal:' || (v_elem ->> 'id'), v_rev);
      end loop;
      v_new_revisions := v_new_revisions || sync_internal.upsert_journal_children(p_workplace_id, p_payload);
      for v_elem in select * from jsonb_array_elements(coalesce(p_payload -> 'retargetedMetadata', '[]'::jsonb)) loop
        perform sync_internal.upsert_journal_metadata_row(p_workplace_id, v_elem);
      end loop;
      v_entities := jsonb_build_object(
        'journals', jsonb_build_array(p_payload -> 'journal') || coalesce(p_payload -> 'sourceJournals', '[]'::jsonb),
        'transactions', coalesce(p_payload -> 'transactions', '[]'::jsonb),
        'journalMetadata',
          (case when p_payload -> 'journalMetadata' is not null and jsonb_typeof(p_payload -> 'journalMetadata') = 'object' then jsonb_build_array(p_payload -> 'journalMetadata') else '[]'::jsonb end)
          || coalesce(p_payload -> 'retargetedMetadata', '[]'::jsonb),
        'inboxRecords', coalesce(p_payload -> 'inboxRecords', '[]'::jsonb),
        'openItems', coalesce(p_payload -> 'openItems', '[]'::jsonb),
        'settlementAllocations', coalesce(p_payload -> 'settlementAllocations', '[]'::jsonb)
      );

    when 'journal.plan_attach', 'journal.undo_plan_attach' then
      perform sync_internal.assert_allowed_keys(
        p_payload,
        case when p_kind = 'journal.plan_attach'
          then array['captureJournal','transactions','journalMetadata','retiredPlannedJournal','openItems','settlementAllocations']
          else array['captureJournal','transactions','journalMetadata','restoredPlannedJournal','openItems','settlementAllocations']
        end,
        p_kind
      );
      if p_kind = 'journal.plan_attach' then
        perform sync_internal.assert_planned_occurrence_safe(
          p_workplace_id, p_payload -> 'captureJournal', p_payload -> 'journalMetadata', null
        );
      end if;
      v_occ_day := sync_internal.extract_occurrence_day_ms(
        (p_payload -> 'captureJournal' ->> 'journalDate')::bigint,
        case when p_payload -> 'journalMetadata' is not null then p_payload -> 'journalMetadata' ->> 'metadataJson' else null end,
        null
      );
      v_rev := sync_internal.upsert_journal_row(p_workplace_id, p_payload -> 'captureJournal', v_occ_day);
      v_new_revisions := v_new_revisions || jsonb_build_object('journal:' || (p_payload -> 'captureJournal' ->> 'id'), v_rev);
      v_journal_ids_to_check := v_journal_ids_to_check || jsonb_build_array(p_payload -> 'captureJournal' ->> 'id');
      v_elem := case when p_kind = 'journal.plan_attach' then p_payload -> 'retiredPlannedJournal' else p_payload -> 'restoredPlannedJournal' end;
      v_rev := sync_internal.upsert_journal_row(p_workplace_id, v_elem, null);
      v_new_revisions := v_new_revisions || jsonb_build_object('journal:' || (v_elem ->> 'id'), v_rev);
      v_new_revisions := v_new_revisions || sync_internal.upsert_journal_children(p_workplace_id, p_payload);
      v_entities := jsonb_build_object(
        'journals', jsonb_build_array(
          p_payload -> 'captureJournal',
          case when p_kind = 'journal.plan_attach' then p_payload -> 'retiredPlannedJournal' else p_payload -> 'restoredPlannedJournal' end
        ),
        'transactions', coalesce(p_payload -> 'transactions', '[]'::jsonb),
        'journalMetadata', case when p_payload -> 'journalMetadata' is not null and jsonb_typeof(p_payload -> 'journalMetadata') = 'object' then jsonb_build_array(p_payload -> 'journalMetadata') else '[]'::jsonb end,
        'openItems', coalesce(p_payload -> 'openItems', '[]'::jsonb),
        'settlementAllocations', coalesce(p_payload -> 'settlementAllocations', '[]'::jsonb)
      );

    when 'journal.delete', 'journal.recover' then
      perform sync_internal.assert_allowed_keys(
        p_payload,
        array['journals','transactions','openItems','settlementAllocations'],
        p_kind
      );
      if jsonb_typeof(p_payload -> 'journals') <> 'array' or jsonb_array_length(p_payload -> 'journals') = 0 then
        raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: journals must not be empty';
      end if;
      for v_elem in select * from jsonb_array_elements(p_payload -> 'journals') loop
        if p_kind = 'journal.recover' then
          perform sync_internal.assert_planned_occurrence_safe(p_workplace_id, v_elem, null, null);
        end if;
        v_rev := sync_internal.upsert_journal_row(p_workplace_id, v_elem, null);
        v_new_revisions := v_new_revisions || jsonb_build_object('journal:' || (v_elem ->> 'id'), v_rev);
        if p_kind = 'journal.recover' then
          v_journal_ids_to_check := v_journal_ids_to_check || jsonb_build_array(v_elem ->> 'id');
        end if;
      end loop;
      v_new_revisions := v_new_revisions || sync_internal.upsert_journal_children(p_workplace_id, p_payload);
      v_entities := jsonb_build_object(
        'journals', p_payload -> 'journals',
        'transactions', coalesce(p_payload -> 'transactions', '[]'::jsonb),
        'openItems', coalesce(p_payload -> 'openItems', '[]'::jsonb),
        'settlementAllocations', coalesce(p_payload -> 'settlementAllocations', '[]'::jsonb)
      );

    when 'journal.status_update' then
      perform sync_internal.assert_allowed_keys(p_payload, array['journals'], 'journal.status_update');
      if jsonb_typeof(p_payload -> 'journals') <> 'array' or jsonb_array_length(p_payload -> 'journals') = 0 then
        raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: journals must not be empty';
      end if;
      for v_elem in select * from jsonb_array_elements(p_payload -> 'journals') loop
        v_rev := sync_internal.upsert_journal_row(p_workplace_id, v_elem, null);
        v_new_revisions := v_new_revisions || jsonb_build_object('journal:' || (v_elem ->> 'id'), v_rev);
      end loop;
      v_entities := jsonb_build_object('journals', p_payload -> 'journals');
  end case;

  return jsonb_build_object(
    'newRevisions', v_new_revisions,
    'entities', v_entities,
    'journalIdsToCheck', v_journal_ids_to_check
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
  v_action_res jsonb;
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
      v_action_res := sync_internal.apply_account_merge_action(
        p_workplace_id, p_origin_device_id, v_server_seq, v_payload
      );
      v_new_revisions := v_new_revisions || (v_action_res -> 'newRevisions');
      v_entities := v_action_res -> 'entities';
      v_tombstones := v_tombstones || (v_action_res -> 'tombstones');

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
      delete from public.workplace_account_matchers where workplace_id = p_workplace_id and id = v_tomb ->> 'entityId';
      v_rev := sync_internal.record_hard_delete_tombstone(
        p_workplace_id, 'account_matcher', v_tomb, v_server_seq, p_origin_device_id, v_rev
      );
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
      delete from public.workplace_budget_scopes where workplace_id = p_workplace_id and budget_id = v_tomb ->> 'entityId';
      delete from public.workplace_budgets where workplace_id = p_workplace_id and id = v_tomb ->> 'entityId';
      v_rev := sync_internal.record_hard_delete_tombstone(
        p_workplace_id, 'budget', v_tomb, v_server_seq, p_origin_device_id, v_rev
      );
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
      v_action_res := sync_internal.apply_planned_occurrence_settle_action(
        p_workplace_id, v_now_ms, v_plan_id, v_occ_day, v_payload
      );
      v_new_revisions := v_new_revisions || (v_action_res -> 'newRevisions');
      v_entities := v_action_res -> 'entities';
      for v_jid in select jsonb_array_elements_text(v_action_res -> 'journalIdsToCheck') loop
        v_journal_ids_to_check := array_append(v_journal_ids_to_check, v_jid);
      end loop;

    when
      'journal.upsert',
      'journal.reverse',
      'journal.merge',
      'journal.plan_attach',
      'journal.undo_plan_attach',
      'journal.delete',
      'journal.recover',
      'journal.status_update'
    then
      v_action_res := sync_internal.apply_journal_action(p_workplace_id, v_kind, v_payload);
      v_new_revisions := v_new_revisions || (v_action_res -> 'newRevisions');
      v_entities := v_action_res -> 'entities';
      for v_jid in select jsonb_array_elements_text(v_action_res -> 'journalIdsToCheck') loop
        v_journal_ids_to_check := array_append(v_journal_ids_to_check, v_jid);
      end loop;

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
  perform sync_internal.assert_sync_client_compatibility(p_contract_version);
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
  perform sync_internal.assert_sync_client_compatibility(p_contract_version);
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
  public.push_workplace_actions(text, uuid, uuid, jsonb),
  public.pull_workplace_changes(text, uuid, uuid, bigint, integer)
from public, anon;

grant execute on function
  public.push_workplace_actions(text, uuid, uuid, jsonb),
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
