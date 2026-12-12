-- Baseline schema for workplace sync.
-- Supabase Auth IDs are the User IDs; Postgres owns access, lifecycle, revisions, ordering, and attribution.
-- Workplace records (including append-only audit_log records) remain opaque client-owned JSON.

create schema if not exists sync_internal;
revoke all on schema sync_internal from public, anon, authenticated;

create table public.devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  installation_key text not null,
  platform text not null check (platform in ('ios', 'android', 'web', 'unknown')),
  device_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, installation_key),
  unique (user_id, id)
);

create table public.workplaces (
  id uuid primary key,
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  published_by_device_id uuid,
  published_at_ms bigint not null,
  current_checkpoint bigint not null check (current_checkpoint >= 1),
  name text not null default 'Workplace',
  icon text not null default 'briefcase',
  default_currency_code text not null default 'INR',
  deletion_requested_at_ms bigint,
  deletion_expires_at_ms bigint,
  updated_at_ms bigint not null,
  -- Allow revoking a device without blocking on historical published_by_device_id attribution.
  constraint workplaces_published_by_device_fkey
    foreign key (owner_user_id, published_by_device_id)
    references public.devices(user_id, id)
    on delete set null (published_by_device_id)
    deferrable initially deferred,
  check (
    (deletion_requested_at_ms is null and deletion_expires_at_ms is null)
    or (
      deletion_requested_at_ms is not null
      and deletion_expires_at_ms is not null
      and deletion_expires_at_ms > deletion_requested_at_ms
    )
  )
);

create table public.workplace_memberships (
  workplace_id uuid not null references public.workplaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner')),
  created_at timestamptz not null default now(),
  primary key (workplace_id, user_id)
);

create unique index uq_workplace_single_owner
  on public.workplace_memberships (workplace_id)
  where role = 'owner';

create index idx_workplaces_deletion_expires
  on public.workplaces (deletion_expires_at_ms asc)
  where deletion_expires_at_ms is not null;

create table public.workplace_records (
  workplace_id uuid not null references public.workplaces(id) on delete cascade,
  record_key text collate "C" not null,
  revision integer not null check (revision >= 1),
  server_seq bigint not null check (server_seq >= 1),
  deleted boolean not null default false,
  acting_user_id uuid,
  origin_device_id uuid,
  updated_at_ms bigint not null,
  payload jsonb,
  check (origin_device_id is null or acting_user_id is not null),
  foreign key (acting_user_id, origin_device_id)
    references public.devices(user_id, id)
    on delete set null (origin_device_id)
    deferrable initially deferred,
  primary key (workplace_id, record_key)
);

create index idx_workplace_records_checkpoint
  on public.workplace_records (workplace_id, server_seq, record_key);

create table sync_internal.applied_actions (
  workplace_id uuid not null references public.workplaces(id) on delete cascade,
  action_id uuid not null,
  server_seq bigint not null check (server_seq >= 1),
  new_revisions_json jsonb not null,
  created_at timestamptz not null default now(),
  primary key (workplace_id, action_id)
);

create index idx_applied_actions_created_at
  on sync_internal.applied_actions (created_at asc);

create table sync_internal.publish_staging_records (
  workplace_id uuid not null,
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  origin_device_id uuid not null,
  attempt_id uuid not null,
  record_key text not null,
  payload jsonb,
  created_at timestamptz not null default now(),
  primary key (workplace_id, owner_user_id, attempt_id, record_key)
);

create index idx_publish_staging_created_at
  on sync_internal.publish_staging_records (created_at asc);

create table public.workplace_sync_hints (
  workplace_id uuid primary key references public.workplaces(id) on delete cascade,
  server_seq bigint not null check (server_seq >= 1),
  created_at timestamptz not null default now()
);


create function sync_internal.is_workplace_owner(p_user_id uuid, p_workplace_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.workplace_memberships m
    where m.workplace_id = p_workplace_id
      and m.user_id = p_user_id
      and m.role = 'owner'
  )
$$;

create function sync_internal.assert_workplace_not_deleting(
  p_deletion_requested_at_ms bigint,
  p_deletion_expires_at_ms bigint
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_deletion_requested_at_ms is null then
    return;
  end if;

  if p_deletion_expires_at_ms <= (extract(epoch from clock_timestamp()) * 1000)::bigint then
    raise exception using errcode = 'P0001',
      message = 'WORKPLACE_DELETION_EXPIRED:' || p_deletion_expires_at_ms::text;
  end if;

  raise exception using errcode = 'P0001',
    message = 'WORKPLACE_DELETION_PENDING:' || p_deletion_expires_at_ms::text;
end
$$;

create function sync_internal.require_enrolled_device(p_origin_device_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
begin
  if auth.uid() is null then
    raise exception using errcode = '42501', message = 'UNAUTHENTICATED';
  end if;

  v_user_id := auth.uid();

  if p_origin_device_id is null
     or not exists (
       select 1
       from public.devices d
       where d.id = p_origin_device_id
         and d.user_id = v_user_id
     ) then
    raise exception using errcode = '42501', message = 'DEVICE_NOT_ENROLLED';
  end if;

  return v_user_id;
end
$$;

create function sync_internal.require_workplace_owner(
  p_workplace_id uuid,
  p_origin_device_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
begin
  v_user_id := sync_internal.require_enrolled_device(p_origin_device_id);
  if not sync_internal.is_workplace_owner(v_user_id, p_workplace_id) then
    raise exception using errcode = '42501', message = 'WORKPLACE_ACCESS_DENIED';
  end if;
  return v_user_id;
end
$$;

create function sync_internal.prune_applied_actions(
  p_max_age interval default interval '30 days'
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted integer := 0;
begin
  delete from sync_internal.applied_actions
  where created_at < now() - p_max_age;

  get diagnostics v_deleted = row_count;

  delete from sync_internal.publish_staging_records
  where created_at < now() - interval '24 hours';

  return v_deleted;
end
$$;

create function public.sync_policy_owned_active_hint(p_workplace_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select sync_internal.is_workplace_owner(auth.uid(), p_workplace_id)
    and exists (
      select 1
      from public.workplaces w
      where w.id = p_workplace_id
        and w.deletion_requested_at_ms is null
    )
$$;

revoke all on function
  public.sync_policy_owned_active_hint(uuid)
from public, anon;
grant execute on function
  public.sync_policy_owned_active_hint(uuid)
to authenticated;

alter table public.devices enable row level security;
alter table public.workplaces enable row level security;
alter table public.workplace_memberships enable row level security;
alter table public.workplace_records enable row level security;
alter table public.workplace_sync_hints enable row level security;

revoke all on public.devices, public.workplaces,
  public.workplace_memberships, public.workplace_records,
  public.workplace_sync_hints
from anon, authenticated;

grant select on public.workplace_sync_hints to authenticated;

create policy owned_active_read on public.workplace_sync_hints
  for select to authenticated
  using (public.sync_policy_owned_active_hint(workplace_id));

create function public.enroll_device(
  p_installation_key text,
  p_platform text,
  p_device_name text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_device public.devices%rowtype;
  v_device_name text := left(coalesce(btrim(p_device_name), ''), 120);
begin
  if p_installation_key is null
     or length(p_installation_key) < 1
     or length(p_installation_key) > 255 then
    raise exception using errcode = '22023', message = 'INSTALLATION_KEY_REQUIRED';
  end if;

  if p_platform is null or p_platform not in ('ios', 'android', 'web', 'unknown') then
    raise exception using errcode = '22023', message = 'INVALID_PLATFORM';
  end if;

  v_user_id := auth.uid();
  if v_user_id is null then
    raise exception using errcode = '42501', message = 'UNAUTHENTICATED';
  end if;

  insert into public.devices (user_id, installation_key, platform, device_name)
  values (v_user_id, p_installation_key, p_platform, v_device_name)
  on conflict (user_id, installation_key) do update
  set platform = excluded.platform,
      device_name = case
        when excluded.device_name <> '' then excluded.device_name
        else public.devices.device_name
      end,
      updated_at = now()
  returning * into v_device;

  return jsonb_build_object(
    'protocolVersion', 1,
    'userId', v_user_id,
    'deviceId', v_device.id,
    'installationKey', v_device.installation_key,
    'platform', v_device.platform,
    'deviceName', v_device.device_name
  );
end
$$;

create function public.list_enrolled_devices(p_origin_device_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_devices jsonb;
begin
  v_user_id := sync_internal.require_enrolled_device(p_origin_device_id);

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'deviceId', d.id,
        'platform', d.platform,
        'deviceName', d.device_name,
        'createdAt', (extract(epoch from d.created_at) * 1000)::bigint,
        'updatedAt', (extract(epoch from d.updated_at) * 1000)::bigint,
        'isCurrentDevice', d.id = p_origin_device_id
      )
      order by (d.id = p_origin_device_id) desc, d.updated_at desc, d.id asc
    ),
    '[]'::jsonb
  )
  into v_devices
  from public.devices d
  where d.user_id = v_user_id;

  return jsonb_build_object(
    'protocolVersion', 1,
    'devices', v_devices
  );
end
$$;

create function public.revoke_device(
  p_origin_device_id uuid,
  p_target_device_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_deleted_id uuid;
begin
  v_user_id := sync_internal.require_enrolled_device(p_origin_device_id);

  if p_target_device_id is null then
    raise exception using errcode = '22023', message = 'INVALID_DEVICE_ID';
  end if;

  if p_target_device_id = p_origin_device_id then
    raise exception using errcode = '22023', message = 'CANNOT_REVOKE_CURRENT_DEVICE';
  end if;

  delete from public.devices
  where id = p_target_device_id
    and user_id = v_user_id
  returning id into v_deleted_id;

  if v_deleted_id is null then
    raise exception using errcode = '42501', message = 'DEVICE_NOT_ENROLLED';
  end if;

  return jsonb_build_object(
    'protocolVersion', 1,
    'revokedDeviceId', v_deleted_id
  );
end
$$;

create function public.list_cloud_workplaces(p_origin_device_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_now_ms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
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
        'lifecycleStatus',
          case
            when w.deletion_requested_at_ms is null then 'active'
            when w.deletion_expires_at_ms > v_now_ms then 'deletion_pending'
            else 'deletion_expired'
          end,
        'deletionExpiresAt', w.deletion_expires_at_ms,
        'canRestore', coalesce(w.deletion_expires_at_ms > v_now_ms, false)
      )
      order by
        (w.deletion_requested_at_ms is not null) asc,
        case when w.deletion_requested_at_ms is null then w.updated_at_ms end desc,
        case when w.deletion_requested_at_ms is not null then w.deletion_expires_at_ms end asc,
        w.id asc
    ),
    '[]'::jsonb
  )
  into v_workplaces
  from public.workplaces w
  join public.workplace_memberships m
    on m.workplace_id = w.id
   and m.user_id = v_user_id
   and m.role = 'owner';

  return jsonb_build_object('protocolVersion', 1, 'workplaces', v_workplaces);
end
$$;

create function public.request_workplace_deletion(
  p_workplace_id uuid,
  p_origin_device_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_workplace public.workplaces%rowtype;
  v_now_ms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  v_expires_at_ms bigint;
begin
  v_user_id := sync_internal.require_workplace_owner(p_workplace_id, p_origin_device_id);

  select *
  into v_workplace
  from public.workplaces
  where id = p_workplace_id
  for update;

  if not found then
    raise exception using errcode = '42501', message = 'WORKPLACE_ACCESS_DENIED';
  end if;

  if v_workplace.deletion_requested_at_ms is not null then
    if v_workplace.deletion_expires_at_ms <= v_now_ms then
      raise exception using errcode = 'P0001',
        message = 'WORKPLACE_DELETION_EXPIRED:' || v_workplace.deletion_expires_at_ms::text;
    end if;

    return jsonb_build_object(
      'protocolVersion', 1,
      'workplaceId', v_workplace.id,
      'lifecycleStatus', 'deletion_pending',
      'deletionExpiresAt', v_workplace.deletion_expires_at_ms
    );
  end if;

  v_expires_at_ms := v_now_ms + 30::bigint * 24 * 60 * 60 * 1000;

  update public.workplaces
  set deletion_requested_at_ms = v_now_ms,
      deletion_expires_at_ms = v_expires_at_ms,
      updated_at_ms = v_now_ms
  where id = p_workplace_id;

  return jsonb_build_object(
    'protocolVersion', 1,
    'workplaceId', p_workplace_id,
    'lifecycleStatus', 'deletion_pending',
    'deletionExpiresAt', v_expires_at_ms
  );
end
$$;

create function public.restore_workplace(
  p_workplace_id uuid,
  p_origin_device_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_workplace public.workplaces%rowtype;
  v_now_ms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
begin
  v_user_id := sync_internal.require_workplace_owner(p_workplace_id, p_origin_device_id);

  select *
  into v_workplace
  from public.workplaces
  where id = p_workplace_id
  for update;

  if not found then
    raise exception using errcode = '42501', message = 'WORKPLACE_ACCESS_DENIED';
  end if;

  if v_workplace.deletion_requested_at_ms is null then
    return jsonb_build_object(
      'protocolVersion', 1,
      'workplaceId', v_workplace.id,
      'lifecycleStatus', 'active'
    );
  end if;

  if v_workplace.deletion_expires_at_ms <= v_now_ms then
    raise exception using errcode = 'P0001',
      message = 'WORKPLACE_DELETION_EXPIRED:' || v_workplace.deletion_expires_at_ms::text;
  end if;

  update public.workplaces
  set deletion_requested_at_ms = null,
      deletion_expires_at_ms = null,
      updated_at_ms = v_now_ms
  where id = p_workplace_id;

  return jsonb_build_object(
    'protocolVersion', 1,
    'workplaceId', p_workplace_id,
    'lifecycleStatus', 'active'
  );
end
$$;

create function public.purge_expired_workplaces(p_batch_limit integer default 100)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit integer := greatest(1, least(coalesce(p_batch_limit, 100), 1000));
  v_workplace_id uuid;
  v_purged_ids jsonb := '[]'::jsonb;
  v_purged_count integer := 0;
begin
  for v_workplace_id in
    select w.id
    from public.workplaces w
    where w.deletion_expires_at_ms <= (extract(epoch from clock_timestamp()) * 1000)::bigint
    order by w.deletion_expires_at_ms asc, w.id asc
    limit v_limit
    for update of w skip locked
  loop
    delete from public.workplaces
    where id = v_workplace_id;

    v_purged_ids := v_purged_ids || jsonb_build_array(v_workplace_id);
    v_purged_count := v_purged_count + 1;
  end loop;

  return jsonb_build_object(
    'purgedCount', v_purged_count,
    'purgedWorkplaceIds', v_purged_ids,
    'executedAt', (extract(epoch from clock_timestamp()) * 1000)::bigint
  );
end
$$;

create extension if not exists pg_cron with schema pg_catalog;

do $$
declare
  v_job_id bigint;
begin
  select jobid
  into v_job_id
  from cron.job
  where jobname = 'purge-expired-cloud-workplaces'
  order by jobid
  limit 1;

  if v_job_id is not null then
    perform cron.unschedule(v_job_id);
  end if;

  perform cron.schedule(
    'purge-expired-cloud-workplaces',
    '15 * * * *',
    $cron$select public.purge_expired_workplaces(100); select sync_internal.prune_applied_actions();$cron$
  );
end
$$;

create function public.stage_workplace_publish_chunk(
  p_workplace_id uuid,
  p_origin_device_id uuid,
  p_records jsonb,
  p_attempt_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_records jsonb := coalesce(p_records, '[]'::jsonb);
  v_invalid_record boolean := false;
  v_invalid_key boolean := false;
  v_has_duplicates boolean := false;
  v_staged_count integer := 0;
begin
  v_user_id := sync_internal.require_enrolled_device(p_origin_device_id);

  if p_workplace_id is null
     or p_attempt_id is null
     or jsonb_typeof(v_records) <> 'array'
     or jsonb_array_length(v_records) > 500 then
    raise exception using errcode = '22023', message = 'INVALID_PUBLISH_REQUEST';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('workplace_publish:' || p_workplace_id::text)
  );

  if exists (select 1 from public.workplaces where id = p_workplace_id) then
    if not sync_internal.is_workplace_owner(v_user_id, p_workplace_id) then
      raise exception using errcode = '42501', message = 'WORKPLACE_ACCESS_DENIED';
    end if;
    return jsonb_build_object(
      'protocolVersion', 1,
      'workplaceId', p_workplace_id,
      'stagedCount', 0
    );
  end if;

  with parsed as (
    select
      rec,
      case
        when jsonb_typeof(rec) = 'object'
             and rec ? 'recordKey'
             and jsonb_typeof(rec -> 'recordKey') = 'string'
             and rec ? 'payload'
          then rec ->> 'recordKey'
        else null
      end as record_key
    from jsonb_array_elements(v_records) as rec
  )
  select
    coalesce(bool_or(record_key is null), false),
    coalesce(bool_or(
      record_key is not null and (
        length(record_key) < 1
        or length(record_key) > 512
        or record_key <> btrim(record_key)
        or record_key ~ '[[:cntrl:]]'
      )
    ), false),
    count(*) <> count(distinct record_key)
  into v_invalid_record, v_invalid_key, v_has_duplicates
  from parsed;

  if v_invalid_record then
    raise exception using errcode = '22023', message = 'INVALID_PUBLISH_RECORD';
  end if;
  if v_invalid_key then
    raise exception using errcode = '22023', message = 'INVALID_RECORD_KEY';
  end if;
  if v_has_duplicates then
    raise exception using errcode = '22023', message = 'DUPLICATE_PUBLISH_RECORD_KEY';
  end if;

  insert into sync_internal.publish_staging_records (
    workplace_id,
    owner_user_id,
    origin_device_id,
    attempt_id,
    record_key,
    payload
  )
  select
    p_workplace_id,
    v_user_id,
    p_origin_device_id,
    p_attempt_id,
    rec ->> 'recordKey',
    rec -> 'payload'
  from jsonb_array_elements(v_records) as rec
  on conflict (workplace_id, owner_user_id, attempt_id, record_key) do update
  set payload = excluded.payload,
      origin_device_id = excluded.origin_device_id,
      created_at = now();

  v_staged_count := jsonb_array_length(v_records);

  return jsonb_build_object(
    'protocolVersion', 1,
    'workplaceId', p_workplace_id,
    'stagedCount', v_staged_count
  );
end
$$;

create function public.publish_workplace(
  p_workplace_id uuid,
  p_origin_device_id uuid,
  p_records jsonb,
  p_attempt_id uuid,
  p_expected_record_keys jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_existing public.workplaces%rowtype;
  v_records jsonb := coalesce(p_records, '[]'::jsonb);
  v_workplace_payload jsonb;
  v_name text;
  v_icon text;
  v_currency text;
  v_now_ms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  v_record_count integer := 0;
  v_invalid_record boolean := false;
  v_invalid_key boolean := false;
  v_has_duplicates boolean := false;
  v_merged_keys text[];
  v_expected_keys text[];
begin
  v_user_id := sync_internal.require_enrolled_device(p_origin_device_id);

  if p_workplace_id is null
     or p_attempt_id is null
     or jsonb_typeof(v_records) <> 'array' then
    raise exception using errcode = '22023', message = 'INVALID_PUBLISH_REQUEST';
  end if;
  if p_expected_record_keys is null
     or jsonb_typeof(p_expected_record_keys) <> 'array' then
    raise exception using errcode = '22023', message = 'INVALID_PUBLISH_MANIFEST';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('workplace_publish:' || p_workplace_id::text)
  );

  select *
  into v_existing
  from public.workplaces
  where id = p_workplace_id
  for update;

  if found then
    if not sync_internal.is_workplace_owner(v_user_id, p_workplace_id) then
      raise exception using errcode = '42501', message = 'WORKPLACE_ACCESS_DENIED';
    end if;

    if v_existing.deletion_requested_at_ms is not null then
      if v_existing.deletion_expires_at_ms > v_now_ms then
        raise exception using errcode = 'P0001',
          message = 'WORKPLACE_DELETION_PENDING:' || v_existing.deletion_expires_at_ms::text;
      end if;

      delete from public.workplaces
      where id = p_workplace_id;
    else
      delete from sync_internal.publish_staging_records
      where workplace_id = p_workplace_id
        and owner_user_id = v_user_id;

      select count(*) into v_record_count
      from public.workplace_records
      where workplace_id = p_workplace_id;

      return jsonb_build_object(
        'protocolVersion', 1,
        'workplaceId', p_workplace_id,
        'ownerUserId', v_existing.owner_user_id,
        'publishedByDeviceId', v_existing.published_by_device_id,
        'serverAcceptedAt', v_existing.published_at_ms,
        'currentCheckpoint', v_existing.current_checkpoint,
        'recordCount', v_record_count,
        'alreadyPublished', true
      );
    end if;
  end if;

  with parsed as (
    select
      rec,
      case
        when jsonb_typeof(rec) = 'object'
             and rec ? 'recordKey'
             and jsonb_typeof(rec -> 'recordKey') = 'string'
             and rec ? 'payload'
          then rec ->> 'recordKey'
        else null
      end as record_key
    from jsonb_array_elements(v_records) as rec
  )
  select
    coalesce(bool_or(record_key is null), false),
    coalesce(bool_or(
      record_key is not null and (
        length(record_key) < 1
        or length(record_key) > 512
        or record_key <> btrim(record_key)
        or record_key ~ '[[:cntrl:]]'
      )
    ), false),
    count(*) <> count(distinct record_key)
  into v_invalid_record, v_invalid_key, v_has_duplicates
  from parsed;

  if v_invalid_record then
    raise exception using errcode = '22023', message = 'INVALID_PUBLISH_RECORD';
  end if;
  if v_invalid_key then
    raise exception using errcode = '22023', message = 'INVALID_RECORD_KEY';
  end if;
  if v_has_duplicates then
    raise exception using errcode = '22023', message = 'DUPLICATE_PUBLISH_RECORD_KEY';
  end if;

  with combined as (
    select record_key, payload
    from sync_internal.publish_staging_records
    where workplace_id = p_workplace_id
      and owner_user_id = v_user_id
      and attempt_id = p_attempt_id
    union all
    select rec ->> 'recordKey' as record_key, rec -> 'payload' as payload
    from jsonb_array_elements(v_records) as rec
  )
  select coalesce(array_agg(distinct record_key collate "C" order by record_key collate "C"), '{}')
  into v_merged_keys
  from combined;

  select coalesce(array_agg(distinct key collate "C" order by key collate "C"), '{}')
  into v_expected_keys
  from jsonb_array_elements_text(p_expected_record_keys) as keys(key);
  if v_merged_keys is distinct from v_expected_keys then
    raise exception using errcode = '22023', message = 'INVALID_PUBLISH_MANIFEST';
  end if;

  with combined as (
    select record_key, payload
    from sync_internal.publish_staging_records
    where workplace_id = p_workplace_id
      and owner_user_id = v_user_id
      and attempt_id = p_attempt_id
    union all
    select rec ->> 'recordKey' as record_key, rec -> 'payload' as payload
    from jsonb_array_elements(v_records) as rec
  )
  select payload
  into v_workplace_payload
  from combined
  where record_key like 'workplace:%'
    and jsonb_typeof(payload) = 'object'
  limit 1;

  v_name := coalesce(nullif(btrim(v_workplace_payload ->> 'name'), ''), 'Workplace');
  v_icon := coalesce(nullif(btrim(v_workplace_payload ->> 'icon'), ''), 'briefcase');
  v_currency := coalesce(nullif(btrim(v_workplace_payload ->> 'defaultCurrencyCode'), ''), 'INR');

  insert into public.workplaces (
    id,
    owner_user_id,
    published_by_device_id,
    published_at_ms,
    current_checkpoint,
    name,
    icon,
    default_currency_code,
    updated_at_ms
  )
  values (
    p_workplace_id,
    v_user_id,
    p_origin_device_id,
    v_now_ms,
    1,
    v_name,
    v_icon,
    v_currency,
    v_now_ms
  );

  insert into public.workplace_memberships (workplace_id, user_id, role)
  values (p_workplace_id, v_user_id, 'owner');

  insert into public.workplace_records (
    workplace_id,
    record_key,
    revision,
    server_seq,
    deleted,
    acting_user_id,
    origin_device_id,
    updated_at_ms,
    payload
  )
  select
    p_workplace_id,
    record_key,
    1,
    1,
    false,
    v_user_id,
    p_origin_device_id,
    v_now_ms,
    payload
  from (
    select distinct on (record_key) record_key, payload
    from (
      select rec ->> 'recordKey' as record_key, rec -> 'payload' as payload, 1 as priority
      from jsonb_array_elements(v_records) as rec
      union all
      select record_key, payload, 2 as priority
      from sync_internal.publish_staging_records
      where workplace_id = p_workplace_id
        and owner_user_id = v_user_id
        and attempt_id = p_attempt_id
    ) merged
    order by record_key, priority asc
  ) final_records;

  get diagnostics v_record_count = row_count;

  delete from sync_internal.publish_staging_records
  where workplace_id = p_workplace_id
    and owner_user_id = v_user_id;

  insert into public.workplace_sync_hints (workplace_id, server_seq)
  values (p_workplace_id, 1)
  on conflict (workplace_id) do update
  set server_seq = greatest(public.workplace_sync_hints.server_seq, excluded.server_seq),
      created_at = now();

  return jsonb_build_object(
    'protocolVersion', 1,
    'workplaceId', p_workplace_id,
    'ownerUserId', v_user_id,
    'publishedByDeviceId', p_origin_device_id,
    'serverAcceptedAt', v_now_ms,
    'currentCheckpoint', 1,
    'recordCount', v_record_count,
    'alreadyPublished', false
  );
end
$$;

create function public.get_workplace_snapshot(
  p_workplace_id uuid,
  p_origin_device_id uuid,
  p_after_key text default null,
  p_limit integer default 500
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_checkpoint bigint;
  v_deletion_requested_at_ms bigint;
  v_deletion_expires_at_ms bigint;
  v_limit integer := greatest(1, least(coalesce(p_limit, 500), 500));
  v_records jsonb;
  v_has_more boolean;
  v_next_key text;
begin
  v_user_id := sync_internal.require_workplace_owner(p_workplace_id, p_origin_device_id);

  select current_checkpoint, deletion_requested_at_ms, deletion_expires_at_ms
  into v_checkpoint, v_deletion_requested_at_ms, v_deletion_expires_at_ms
  from public.workplaces
  where id = p_workplace_id
  for share;

  if not found then
    raise exception using errcode = '42501', message = 'WORKPLACE_ACCESS_DENIED';
  end if;

  perform sync_internal.assert_workplace_not_deleting(
    v_deletion_requested_at_ms,
    v_deletion_expires_at_ms
  );

  with paged as (
    select record_key, revision, server_seq, deleted, acting_user_id, origin_device_id, updated_at_ms, payload
    from public.workplace_records
    where workplace_id = p_workplace_id
      and server_seq <= v_checkpoint
      and (p_after_key is null or record_key collate "C" > p_after_key collate "C")
    order by record_key collate "C" asc
    limit v_limit + 1
  ),
  trimmed as (
    select *
    from paged
    order by record_key collate "C" asc
    limit v_limit
  )
  select
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'recordKey', record_key,
          'revision', revision,
          'serverSeq', server_seq,
          'deleted', deleted,
          'actingUserId', acting_user_id,
          'originDeviceId', origin_device_id,
          'updatedAt', updated_at_ms,
          'payload', payload
        )
        order by record_key collate "C" asc
      ),
      '[]'::jsonb
    ),
    (select count(*) from paged) > v_limit,
    case
      when (select count(*) from paged) > v_limit
        then (select record_key from trimmed order by record_key collate "C" desc limit 1)
      else null
    end
  into v_records, v_has_more, v_next_key
  from trimmed;

  return jsonb_build_object(
    'protocolVersion', 1,
    'workplaceId', p_workplace_id,
    'checkpoint', v_checkpoint,
    'records', v_records,
    'hasMore', v_has_more,
    'nextAfterKey', v_next_key
  );
end
$$;

create function public.push_workplace_actions(
  p_workplace_id uuid,
  p_origin_device_id uuid,
  p_actions jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_workplace public.workplaces%rowtype;
  v_action jsonb;
  v_write jsonb;
  v_action_id uuid;
  v_writes jsonb;
  v_workplace_payload jsonb;
  v_record_key text;
  v_base_revision integer;
  v_deleted boolean;
  v_payload jsonb;
  v_current public.workplace_records%rowtype;
  v_new_revision integer;
  v_new_revisions jsonb;
  v_result jsonb;
  v_applied_action sync_internal.applied_actions%rowtype;
  v_conflicts jsonb;
  v_conflict jsonb;
  v_current_checkpoint bigint;
  v_server_seq bigint;
  v_server_accepted_at_ms bigint;
  v_results jsonb := '[]'::jsonb;
begin
  if p_actions is null
     or jsonb_typeof(p_actions) <> 'array'
     or jsonb_array_length(p_actions) = 0 then
    raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: actions must be a non-empty array';
  end if;

  v_user_id := sync_internal.require_workplace_owner(p_workplace_id, p_origin_device_id);

  select *
  into v_workplace
  from public.workplaces
  where id = p_workplace_id
  for update;

  if not found then
    raise exception using errcode = '42501', message = 'WORKPLACE_ACCESS_DENIED';
  end if;

  perform sync_internal.assert_workplace_not_deleting(
    v_workplace.deletion_requested_at_ms,
    v_workplace.deletion_expires_at_ms
  );

  v_current_checkpoint := v_workplace.current_checkpoint;

  for v_action in
    select value from jsonb_array_elements(p_actions)
  loop
    if jsonb_typeof(v_action) <> 'object'
       or not (v_action ? 'actionId')
       or jsonb_typeof(v_action -> 'actionId') <> 'string' then
      raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: invalid action envelope';
    end if;

    v_action_id := (v_action ->> 'actionId')::uuid;

    select *
    into v_applied_action
    from sync_internal.applied_actions
    where workplace_id = p_workplace_id
      and action_id = v_action_id;

    if found then
      v_result := jsonb_build_object(
        'actionId', v_applied_action.action_id,
        'status', 'duplicate_idempotent',
        'serverSeq', v_applied_action.server_seq,
        'newRevisions', v_applied_action.new_revisions_json
      );
      v_results := v_results || jsonb_build_array(v_result);
      continue;
    end if;

    v_writes := coalesce(v_action -> 'writes', '[]'::jsonb);
    if jsonb_typeof(v_writes) <> 'array'
       or jsonb_array_length(v_writes) = 0 then
      raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: writes are required';
    end if;

    if exists (
      select 1
      from jsonb_array_elements(v_writes) as writes(value)
      group by value ->> 'recordKey'
      having count(*) > 1
    ) then
      raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: duplicate recordKey';
    end if;

    v_conflicts := '[]'::jsonb;

    for v_write in
      select value from jsonb_array_elements(v_writes)
    loop
      if jsonb_typeof(v_write) <> 'object'
         or not (v_write ? 'recordKey')
         or jsonb_typeof(v_write -> 'recordKey') <> 'string'
         or not (v_write ? 'deleted')
         or jsonb_typeof(v_write -> 'deleted') <> 'boolean'
         or not (v_write ? 'baseRevision')
         or not (v_write ? 'payload') then
        raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: invalid write';
      end if;

      v_record_key := v_write ->> 'recordKey';
      if v_record_key is null
         or length(v_record_key) < 1
         or length(v_record_key) > 512
         or v_record_key <> btrim(v_record_key)
         or v_record_key ~ '[[:cntrl:]]' then
        raise exception using errcode = '22023', message = 'INVALID_RECORD_KEY';
      end if;

      if jsonb_typeof(v_write -> 'baseRevision') = 'null' then
        v_base_revision := null;
      elsif jsonb_typeof(v_write -> 'baseRevision') = 'number'
            and (v_write ->> 'baseRevision') ~ '^[0-9]+$' then
        v_base_revision := (v_write ->> 'baseRevision')::integer;
      else
        raise exception using errcode = '22023', message = 'INVALID_BASE_REVISION';
      end if;

      select *
      into v_current
      from public.workplace_records r
      where r.workplace_id = p_workplace_id
        and r.record_key = v_record_key;

      if not found then
        if v_base_revision is not null then
          v_conflict := jsonb_build_object(
            'recordKey', v_record_key,
            'conflictReason', 'accepted_deletion',
            'proposedBaseRevision', v_base_revision,
            'acceptedRevision', 0,
            'acceptedDeleted', true,
            'acceptedPayload', null
          );
          v_conflicts := v_conflicts || jsonb_build_array(v_conflict);
        end if;
      elsif v_base_revision is distinct from v_current.revision then
        v_conflict := jsonb_build_object(
          'recordKey', v_record_key,
          'conflictReason',
            case when v_current.deleted then 'accepted_deletion' else 'revision_mismatch' end,
          'proposedBaseRevision', v_base_revision,
          'acceptedRevision', v_current.revision,
          'acceptedDeleted', v_current.deleted,
          'acceptedPayload', v_current.payload
        );
        v_conflicts := v_conflicts || jsonb_build_array(v_conflict);
      end if;
    end loop;

    if jsonb_array_length(v_conflicts) > 0 then
      v_result := jsonb_build_object(
        'actionId', v_action_id,
        'status', 'conflict',
        'conflicts', v_conflicts
      );

      v_results := v_results || jsonb_build_array(v_result);
      continue;
    end if;

    v_server_seq := v_current_checkpoint + 1;
    v_server_accepted_at_ms := (extract(epoch from clock_timestamp()) * 1000)::bigint;
    v_new_revisions := '{}'::jsonb;
    v_workplace_payload := null;

    for v_write in
      select value from jsonb_array_elements(v_writes)
    loop
      v_record_key := v_write ->> 'recordKey';
      v_deleted := (v_write ->> 'deleted')::boolean;
      v_payload := v_write -> 'payload';

      if v_record_key like 'workplace:%'
         and not v_deleted
         and jsonb_typeof(v_payload) = 'object' then
        v_workplace_payload := v_payload;
      end if;

      insert into public.workplace_records (
        workplace_id,
        record_key,
        revision,
        server_seq,
        deleted,
        acting_user_id,
        origin_device_id,
        updated_at_ms,
        payload
      )
      values (
        p_workplace_id,
        v_record_key,
        1,
        v_server_seq,
        v_deleted,
        v_user_id,
        p_origin_device_id,
        v_server_accepted_at_ms,
        v_payload
      )
      on conflict (workplace_id, record_key) do update
      set revision = public.workplace_records.revision + 1,
          server_seq = excluded.server_seq,
          deleted = excluded.deleted,
          acting_user_id = excluded.acting_user_id,
          origin_device_id = excluded.origin_device_id,
          updated_at_ms = excluded.updated_at_ms,
          payload = excluded.payload
      returning revision into v_new_revision;

      v_new_revisions := jsonb_set(
        v_new_revisions,
        array[v_record_key],
        to_jsonb(v_new_revision),
        true
      );
    end loop;

    update public.workplaces
    set current_checkpoint = v_server_seq,
        updated_at_ms = v_server_accepted_at_ms,
        name = coalesce(nullif(btrim(v_workplace_payload ->> 'name'), ''), name),
        icon = coalesce(nullif(btrim(v_workplace_payload ->> 'icon'), ''), icon),
        default_currency_code = coalesce(nullif(btrim(v_workplace_payload ->> 'defaultCurrencyCode'), ''), default_currency_code)
    where id = p_workplace_id;

    insert into sync_internal.applied_actions (
      workplace_id,
      action_id,
      server_seq,
      new_revisions_json
    )
    values (
      p_workplace_id,
      v_action_id,
      v_server_seq,
      v_new_revisions
    );

    insert into public.workplace_sync_hints (workplace_id, server_seq)
    values (p_workplace_id, v_server_seq)
    on conflict (workplace_id) do update
    set server_seq = greatest(public.workplace_sync_hints.server_seq, excluded.server_seq),
        created_at = now();

    v_result := jsonb_build_object(
      'actionId', v_action_id,
      'status', 'applied',
      'serverSeq', v_server_seq,
      'newRevisions', v_new_revisions
    );

    v_current_checkpoint := v_server_seq;
    v_results := v_results || jsonb_build_array(v_result);
  end loop;

  return jsonb_build_object(
    'protocolVersion', 1,
    'workplaceId', p_workplace_id,
    'results', v_results
  );
end
$$;

create function public.pull_workplace_changes(
  p_workplace_id uuid,
  p_origin_device_id uuid,
  p_after_seq bigint default 0,
  p_limit integer default 100
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_checkpoint bigint;
  v_deletion_requested_at_ms bigint;
  v_deletion_expires_at_ms bigint;
  v_after_seq bigint := greatest(0, coalesce(p_after_seq, 0));
  v_limit integer := greatest(1, least(coalesce(p_limit, 100), 500));
  v_records jsonb;
  v_has_more boolean;
  v_next_after_seq bigint;
begin
  v_user_id := sync_internal.require_workplace_owner(p_workplace_id, p_origin_device_id);

  -- Hold a share lock through deletion check, checkpoint capture, and page read.
  select current_checkpoint, deletion_requested_at_ms, deletion_expires_at_ms
  into v_checkpoint, v_deletion_requested_at_ms, v_deletion_expires_at_ms
  from public.workplaces
  where id = p_workplace_id
  for share;

  if not found then
    raise exception using errcode = '42501', message = 'WORKPLACE_ACCESS_DENIED';
  end if;

  perform sync_internal.assert_workplace_not_deleting(
    v_deletion_requested_at_ms,
    v_deletion_expires_at_ms
  );

  with paged_seqs as (
    select distinct server_seq
    from public.workplace_records
    where workplace_id = p_workplace_id
      and server_seq > v_after_seq
    order by server_seq asc
    limit v_limit + 1
  ),
  selected_seqs as (
    select server_seq from paged_seqs order by server_seq asc limit v_limit
  )
  select
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'recordKey', r.record_key,
        'revision', r.revision,
        'serverSeq', r.server_seq,
        'deleted', r.deleted,
        'actingUserId', r.acting_user_id,
        'originDeviceId', r.origin_device_id,
        'updatedAt', r.updated_at_ms,
        'payload', r.payload
      ) order by r.server_seq asc, r.record_key collate "C" asc)
      from public.workplace_records r
      where r.workplace_id = p_workplace_id
        and r.server_seq in (select server_seq from selected_seqs)
    ), '[]'::jsonb),
    (select count(*) from paged_seqs) > v_limit,
    coalesce((select max(server_seq) from selected_seqs), v_after_seq)
  into v_records, v_has_more, v_next_after_seq;

  return jsonb_build_object(
    'protocolVersion', 1,
    'workplaceId', p_workplace_id,
    'checkpoint', v_checkpoint,
    'hasMore', v_has_more,
    'records', v_records,
    'nextAfterSeq', v_next_after_seq
  );
end
$$;

revoke all on all tables in schema sync_internal from public, anon, authenticated;
revoke all on all functions in schema sync_internal from public, anon, authenticated;

revoke all on function
  public.enroll_device(text, text, text),
  public.list_enrolled_devices(uuid),
  public.revoke_device(uuid, uuid),
  public.list_cloud_workplaces(uuid),
  public.request_workplace_deletion(uuid, uuid),
  public.restore_workplace(uuid, uuid),
  public.purge_expired_workplaces(integer),
  public.stage_workplace_publish_chunk(uuid, uuid, jsonb, uuid),
  public.publish_workplace(uuid, uuid, jsonb, uuid, jsonb),
  public.get_workplace_snapshot(uuid, uuid, text, integer),
  public.push_workplace_actions(uuid, uuid, jsonb),
  public.pull_workplace_changes(uuid, uuid, bigint, integer)
from public, anon;

grant execute on function
  public.enroll_device(text, text, text),
  public.list_enrolled_devices(uuid),
  public.revoke_device(uuid, uuid),
  public.list_cloud_workplaces(uuid),
  public.request_workplace_deletion(uuid, uuid),
  public.restore_workplace(uuid, uuid),
  public.stage_workplace_publish_chunk(uuid, uuid, jsonb, uuid),
  public.publish_workplace(uuid, uuid, jsonb, uuid, jsonb),
  public.get_workplace_snapshot(uuid, uuid, text, integer),
  public.push_workplace_actions(uuid, uuid, jsonb),
  public.pull_workplace_changes(uuid, uuid, bigint, integer)
to authenticated;

revoke all on function public.purge_expired_workplaces(integer) from public, anon, authenticated;
grant execute on function public.purge_expired_workplaces(integer) to service_role;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1
       from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'workplace_sync_hints'
     ) then
    alter publication supabase_realtime add table public.workplace_sync_hints;
  end if;
end
$$;
