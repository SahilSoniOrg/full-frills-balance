-- Workplace identities, device enrollment, ownership and the first-rollout compatibility floor.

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
  p_contract_version text,
  p_client_schema_version integer default null
) returns void language plpgsql immutable security definer set search_path = '' as $$
begin
  if p_contract_version is distinct from 'workplace-sync.v1' then
    raise exception using errcode = '22023', message = 'CONTRACT_VERSION_UNSUPPORTED';
  end if;

  if p_client_schema_version is not null and p_client_schema_version < 45 then
    raise exception using errcode = '22023', message = 'CLIENT_SCHEMA_VERSION_UNSUPPORTED:min=45';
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
  p_origin_device_id uuid,
  p_client_schema_version integer default null,
  p_client_app_version text default null
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_user_id uuid;
  v_workplaces jsonb;
begin
  perform sync_internal.assert_sync_client_compatibility(p_contract_version, p_client_schema_version);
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

revoke all on function public.resolve_current_user(), public.enroll_device(uuid,text,text,text), public.list_owned_workplaces(text,uuid,integer,text), public.authorize_workplace_access(text,uuid,uuid) from public, anon;
grant execute on function public.resolve_current_user(), public.enroll_device(uuid,text,text,text), public.list_owned_workplaces(text,uuid,integer,text), public.authorize_workplace_access(text,uuid,uuid) to authenticated;

create function public.get_sync_compatibility_matrix()
returns jsonb language sql immutable security definer set search_path = '' as $$
  select jsonb_build_object(
    'currentContractVersion', 'workplace-sync.v1',
    'supportedContractVersions', jsonb_build_array('workplace-sync.v1'),
    'minSupportedClientSchemaVersion', 45,
    'currentClientSchemaVersion', 45,
    'retentionDays', 30,
    'maxPurgeDelayMinutes', 60
  )
$$;

revoke all on function public.get_sync_compatibility_matrix() from public, anon;
grant execute on function public.get_sync_compatibility_matrix() to authenticated, service_role;
