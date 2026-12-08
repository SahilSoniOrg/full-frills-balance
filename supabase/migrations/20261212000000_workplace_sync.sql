-- Baseline schema for workplace-sync.v2.
-- Supabase Auth IDs are the User IDs; Postgres owns access, lifecycle, revisions, ordering, and attribution.
-- Workplace records and audit payloads remain opaque client-owned JSON.

create schema if not exists sync_internal;
revoke all on schema sync_internal from public, anon, authenticated;

create table public.devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  installation_key text not null,
  platform text not null check (platform in ('ios', 'android', 'web', 'unknown')),
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, installation_key),
  unique (user_id, id),
  check (id <> user_id)
);

create table public.workplaces (
  id uuid primary key,
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  published_by_device_id uuid not null,
  incarnation_id uuid not null default gen_random_uuid(),
  published_at_ms bigint not null,
  current_checkpoint bigint not null check (current_checkpoint >= 1),
  deletion_requested_at_ms bigint,
  deletion_expires_at_ms bigint,
  created_at_ms bigint not null,
  updated_at_ms bigint not null,
  -- Defer the owner/device relation so auth.users cascades can remove both rows together.
  foreign key (owner_user_id, published_by_device_id)
    references public.devices(user_id, id)
    on delete no action
    deferrable initially deferred,
  check (id <> owner_user_id),
  check (id <> published_by_device_id),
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
  primary key (workplace_id, user_id),
  check (workplace_id <> user_id)
);

create unique index uq_workplace_single_owner
  on public.workplace_memberships (workplace_id)
  where role = 'owner';

create index idx_workplaces_deletion_expires
  on public.workplaces (deletion_expires_at_ms asc)
  where deletion_expires_at_ms is not null;

create table public.workplace_records (
  workplace_id uuid not null references public.workplaces(id) on delete cascade,
  record_key text not null,
  revision integer not null check (revision >= 1),
  server_seq bigint not null check (server_seq >= 1),
  deleted boolean not null default false,
  acting_user_id uuid references auth.users(id) on delete set null,
  origin_device_id uuid references public.devices(id) on delete set null,
  updated_at_ms bigint not null,
  payload jsonb,
  foreign key (acting_user_id, origin_device_id)
    references public.devices(user_id, id)
    deferrable initially deferred,
  primary key (workplace_id, record_key)
);

create index idx_workplace_records_checkpoint
  on public.workplace_records (workplace_id, server_seq, record_key);

create table public.workplace_audit_events (
  workplace_id uuid not null references public.workplaces(id) on delete cascade,
  id text not null,
  server_seq bigint not null check (server_seq >= 1),
  acting_user_id uuid references auth.users(id) on delete set null,
  origin_device_id uuid references public.devices(id) on delete set null,
  server_accepted_at_ms bigint not null,
  payload jsonb not null,
  -- Preserve cross-member history while rejecting actor/device pairs that never belonged together.
  foreign key (acting_user_id, origin_device_id)
    references public.devices(user_id, id)
    deferrable initially deferred,
  primary key (workplace_id, id)
);

create index idx_workplace_audit_events_order
  on public.workplace_audit_events (workplace_id, server_seq asc, id asc);

create table public.workplace_sync_events (
  workplace_id uuid not null references public.workplaces(id) on delete cascade,
  server_seq bigint not null check (server_seq >= 1),
  action_id uuid not null,
  acting_user_id uuid references auth.users(id) on delete set null,
  origin_device_id uuid references public.devices(id) on delete set null,
  client_edited_at_ms bigint not null,
  server_accepted_at_ms bigint not null,
  writes_json jsonb not null,
  audit_events_json jsonb not null,
  foreign key (acting_user_id, origin_device_id)
    references public.devices(user_id, id)
    deferrable initially deferred,
  primary key (workplace_id, server_seq),
  unique (workplace_id, action_id)
);

create table sync_internal.workplace_conflict_receipts (
  workplace_id uuid not null references public.workplaces(id) on delete cascade,
  action_id uuid not null,
  result_json jsonb not null,
  created_at timestamptz not null default now(),
  primary key (workplace_id, action_id)
);

create table public.workplace_sync_hints (
  workplace_id uuid primary key references public.workplaces(id) on delete cascade,
  server_seq bigint not null check (server_seq >= 1),
  created_at timestamptz not null default now()
);

create function sync_internal.is_active_device(p_user_id uuid, p_device_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.devices d
    where d.id = p_device_id
      and d.user_id = p_user_id
  )
$$;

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
     or not sync_internal.is_active_device(v_user_id, p_origin_device_id) then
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

create function sync_internal.require_active_workplace_owner(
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
  v_deletion_requested_at_ms bigint;
  v_deletion_expires_at_ms bigint;
begin
  v_user_id := sync_internal.require_workplace_owner(p_workplace_id, p_origin_device_id);

  select deletion_requested_at_ms, deletion_expires_at_ms
  into v_deletion_requested_at_ms, v_deletion_expires_at_ms
  from public.workplaces
  where id = p_workplace_id;

  if not found then
    raise exception using errcode = '42501', message = 'WORKPLACE_ACCESS_DENIED';
  end if;

  perform sync_internal.assert_workplace_not_deleting(
    v_deletion_requested_at_ms,
    v_deletion_expires_at_ms
  );

  return v_user_id;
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

revoke all on all functions in schema sync_internal from public, anon, authenticated;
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
alter table public.workplace_audit_events enable row level security;
alter table public.workplace_sync_events enable row level security;
alter table public.workplace_sync_hints enable row level security;

revoke all on public.devices, public.workplaces,
  public.workplace_memberships, public.workplace_records, public.workplace_audit_events,
  public.workplace_sync_events, public.workplace_sync_hints
from anon, authenticated;

grant select on public.workplace_sync_hints to authenticated;

create policy owned_active_read on public.workplace_sync_hints
  for select to authenticated
  using (public.sync_policy_owned_active_hint(workplace_id));

create function public.enroll_device(p_installation_key text, p_platform text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_device public.devices%rowtype;
  v_is_new boolean := false;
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

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('device_enroll:' || v_user_id::text || ':' || p_installation_key)
  );

  select *
  into v_device
  from public.devices
  where user_id = v_user_id
    and installation_key = p_installation_key;

  if found then
    update public.devices
    set last_seen_at = now(),
        updated_at = now(),
        platform = p_platform
    where id = v_device.id
    returning * into v_device;
  else
    insert into public.devices (user_id, installation_key, platform)
    values (v_user_id, p_installation_key, p_platform)
    returning * into v_device;
    v_is_new := true;
  end if;

  return jsonb_build_object(
    'userId', v_user_id,
    'deviceId', v_device.id,
    'installationKey', v_device.installation_key,
    'platform', v_device.platform,
    'enrolledAt', v_device.created_at,
    'isNew', v_is_new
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
        'incarnationId', w.incarnation_id,
        'name', coalesce(nullif(btrim(r.payload ->> 'name'), ''), 'Workplace'),
        'icon', coalesce(nullif(btrim(r.payload ->> 'icon'), ''), 'briefcase'),
        'defaultCurrencyCode',
          coalesce(nullif(btrim(r.payload ->> 'defaultCurrencyCode'), ''), 'INR'),
        'updatedAt', w.updated_at_ms,
        'currentCheckpoint', w.current_checkpoint,
        'publishedAt', w.published_at_ms,
        'lifecycleStatus',
          case
            when w.deletion_requested_at_ms is null then 'active'
            when w.deletion_expires_at_ms > v_now_ms then 'deletion_pending'
            else 'deletion_expired'
          end,
        'deletionRequestedAt', w.deletion_requested_at_ms,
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
   and m.role = 'owner'
  left join public.workplace_records r
    on r.workplace_id = w.id
   and r.record_key = 'workplace:' || w.id::text;
  return jsonb_build_object('workplaces', v_workplaces);
end
$$;

create function public.request_workplace_deletion(
  p_workplace_id uuid,
  p_origin_device_id uuid,
  p_expected_incarnation_id uuid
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

  if p_expected_incarnation_id is null or p_expected_incarnation_id <> v_workplace.incarnation_id then
    raise exception using errcode = 'P0001', message = 'WORKPLACE_INCARNATION_MISMATCH';
  end if;

  if v_workplace.deletion_requested_at_ms is not null then
    return jsonb_build_object(
      'workplaceId', v_workplace.id,
      'incarnationId', v_workplace.incarnation_id,
      'lifecycleStatus', 'deletion_pending',
      'deletionRequestedAt', v_workplace.deletion_requested_at_ms,
      'deletionExpiresAt', v_workplace.deletion_expires_at_ms,
      'alreadyPending', true
    );
  end if;

  v_expires_at_ms := v_now_ms + 30::bigint * 24 * 60 * 60 * 1000;

  update public.workplaces
  set deletion_requested_at_ms = v_now_ms,
      deletion_expires_at_ms = v_expires_at_ms,
      updated_at_ms = v_now_ms
  where id = p_workplace_id;

  return jsonb_build_object(
    'workplaceId', p_workplace_id,
    'incarnationId', v_workplace.incarnation_id,
    'lifecycleStatus', 'deletion_pending',
    'deletionRequestedAt', v_now_ms,
    'deletionExpiresAt', v_expires_at_ms,
    'alreadyPending', false
  );
end
$$;

create function public.get_workplace_lifecycle_status(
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
  v_user_id := sync_internal.require_enrolled_device(p_origin_device_id);

  -- Distinguish purged Workplace rows from foreign-account access. not_found means the
  -- cloud row is gone; a surviving row owned by someone else must not unlink local state.
  select w.*
  into v_workplace
  from public.workplaces w
  where w.id = p_workplace_id;

  if not found then
    return jsonb_build_object(
      'workplaceId', p_workplace_id,
      'incarnationId', null,
      'lifecycleStatus', 'not_found',
      'deletionRequestedAt', null,
      'deletionExpiresAt', null,
      'canRestore', false
    );
  end if;

  if not sync_internal.is_workplace_owner(v_user_id, p_workplace_id) then
    raise exception using errcode = '42501', message = 'WORKPLACE_ACCESS_DENIED';
  end if;

  if v_workplace.deletion_requested_at_ms is null then
    return jsonb_build_object(
      'workplaceId', v_workplace.id,
      'incarnationId', v_workplace.incarnation_id,
      'lifecycleStatus', 'active',
      'deletionRequestedAt', null,
      'deletionExpiresAt', null,
      'canRestore', false
    );
  end if;

  return jsonb_build_object(
    'workplaceId', v_workplace.id,
    'incarnationId', v_workplace.incarnation_id,
    'lifecycleStatus',
      case
        when v_workplace.deletion_expires_at_ms > v_now_ms then 'deletion_pending'
        else 'deletion_expired'
      end,
    'deletionRequestedAt', v_workplace.deletion_requested_at_ms,
    'deletionExpiresAt', v_workplace.deletion_expires_at_ms,
    'canRestore', v_workplace.deletion_expires_at_ms > v_now_ms
  );
end
$$;

create function public.restore_workplace(
  p_workplace_id uuid,
  p_origin_device_id uuid,
  p_expected_incarnation_id uuid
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

  if p_expected_incarnation_id is null or p_expected_incarnation_id <> v_workplace.incarnation_id then
    raise exception using errcode = 'P0001', message = 'WORKPLACE_INCARNATION_MISMATCH';
  end if;

  if v_workplace.deletion_requested_at_ms is null then
    return jsonb_build_object(
      'workplaceId', v_workplace.id,
      'incarnationId', v_workplace.incarnation_id,
      'lifecycleStatus', 'active',
      'restored', false,
      'alreadyActive', true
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
    'workplaceId', p_workplace_id,
    'incarnationId', v_workplace.incarnation_id,
    'lifecycleStatus', 'active',
    'restored', true,
    'alreadyActive', false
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
    $cron$select public.purge_expired_workplaces(100);$cron$
  );
end
$$;

create function public.publish_workplace(
  p_workplace_id uuid,
  p_origin_device_id uuid,
  p_incarnation_id uuid,
  p_records jsonb default '[]'::jsonb,
  p_audit_events jsonb default '[]'::jsonb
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
  v_audit_events jsonb := coalesce(p_audit_events, '[]'::jsonb);
  v_record jsonb;
  v_audit jsonb;
  v_record_key text;
  v_audit_actor_id uuid;
  v_audit_device_id uuid;
  v_now_ms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  v_record_count integer := 0;
  v_audit_count integer := 0;
begin
  v_user_id := sync_internal.require_enrolled_device(p_origin_device_id);

  if p_workplace_id is null
     or p_incarnation_id is null
     or jsonb_typeof(v_records) <> 'array'
     or jsonb_typeof(v_audit_events) <> 'array' then
    raise exception using errcode = '22023', message = 'INVALID_PUBLISH_REQUEST';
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

      -- Expired cloud retention: allow republish under the caller-provided incarnation.
      delete from public.workplaces
      where id = p_workplace_id;
    else
      select count(*) into v_record_count
      from public.workplace_records
      where workplace_id = p_workplace_id;

      select count(*) into v_audit_count
      from public.workplace_audit_events
      where workplace_id = p_workplace_id;

      return jsonb_build_object(
        'workplaceId', p_workplace_id,
        'incarnationId', v_existing.incarnation_id,
        'ownerUserId', v_existing.owner_user_id,
        'publishedByDeviceId', v_existing.published_by_device_id,
        'serverAcceptedAt', v_existing.published_at_ms,
        'currentCheckpoint', v_existing.current_checkpoint,
        'recordCount', v_record_count,
        'auditCount', v_audit_count,
        'alreadyPublished', true
      );
    end if;
  end if;

  for v_record in
    select value from jsonb_array_elements(v_records)
  loop
    if jsonb_typeof(v_record) <> 'object'
       or not (v_record ? 'recordKey')
       or jsonb_typeof(v_record -> 'recordKey') <> 'string'
       or not (v_record ? 'payload') then
      raise exception using errcode = '22023', message = 'INVALID_PUBLISH_RECORD';
    end if;

    v_record_key := v_record ->> 'recordKey';
    if v_record_key is null
       or length(v_record_key) < 1
       or length(v_record_key) > 512
       or v_record_key <> btrim(v_record_key)
       or v_record_key ~ '[[:cntrl:]]' then
      raise exception using errcode = '22023', message = 'INVALID_RECORD_KEY';
    end if;
  end loop;

  for v_audit in
    select value from jsonb_array_elements(v_audit_events)
  loop
    if jsonb_typeof(v_audit) <> 'object'
       or not (v_audit ? 'id')
       or jsonb_typeof(v_audit -> 'id') <> 'string'
       or length(v_audit ->> 'id') < 1
       or length(v_audit ->> 'id') > 512
       or not (v_audit ? 'payload') then
      raise exception using errcode = '22023', message = 'INVALID_PUBLISH_AUDIT_EVENT';
    end if;

    if v_audit ? 'actingUserId'
       and jsonb_typeof(v_audit -> 'actingUserId') not in ('string', 'null') then
      raise exception using errcode = '22023', message = 'INVALID_AUDIT_ATTRIBUTION';
    end if;
    if v_audit ? 'originDeviceId'
       and jsonb_typeof(v_audit -> 'originDeviceId') not in ('string', 'null') then
      raise exception using errcode = '22023', message = 'INVALID_AUDIT_ATTRIBUTION';
    end if;

    begin
      v_audit_actor_id := case
        when v_audit -> 'actingUserId' is null or v_audit -> 'actingUserId' = 'null'::jsonb then null
        else (v_audit ->> 'actingUserId')::uuid
      end;
      v_audit_device_id := case
        when v_audit -> 'originDeviceId' is null or v_audit -> 'originDeviceId' = 'null'::jsonb then null
        else (v_audit ->> 'originDeviceId')::uuid
      end;
    exception when invalid_text_representation then
      raise exception using errcode = '22023', message = 'INVALID_AUDIT_ATTRIBUTION';
    end;

    if v_audit_actor_id is not null and not exists (
      select 1 from auth.users where id = v_audit_actor_id
    ) then
      raise exception using errcode = '22023', message = 'INVALID_AUDIT_ATTRIBUTION';
    end if;
    if v_audit_device_id is not null and not exists (
      select 1 from public.devices where id = v_audit_device_id
    ) then
      raise exception using errcode = '22023', message = 'INVALID_AUDIT_ATTRIBUTION';
    end if;
    if v_audit_actor_id is not null and v_audit_device_id is not null and not exists (
      select 1 from public.devices
      where user_id = v_audit_actor_id and id = v_audit_device_id
    ) then
      raise exception using errcode = '22023', message = 'INVALID_AUDIT_ATTRIBUTION';
    end if;
  end loop;

  if exists (
    select record_value ->> 'recordKey'
    from jsonb_array_elements(v_records) as staged(record_value)
    group by record_value ->> 'recordKey'
    having count(*) > 1
  ) then
    raise exception using errcode = '22023', message = 'DUPLICATE_PUBLISH_RECORD_KEY';
  end if;

  insert into public.workplaces (
    id,
    owner_user_id,
    published_by_device_id,
    incarnation_id,
    published_at_ms,
    current_checkpoint,
    created_at_ms,
    updated_at_ms
  )
  values (
    p_workplace_id,
    v_user_id,
    p_origin_device_id,
    p_incarnation_id,
    v_now_ms,
    1,
    v_now_ms,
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
    rec ->> 'recordKey',
    1,
    1,
    false,
    v_user_id,
    p_origin_device_id,
    v_now_ms,
    rec -> 'payload'
  from jsonb_array_elements(v_records) as rec;

  v_record_count := jsonb_array_length(v_records);

  insert into public.workplace_audit_events (
    workplace_id,
    id,
    server_seq,
    acting_user_id,
    origin_device_id,
    server_accepted_at_ms,
    payload
  )
  select
    p_workplace_id,
    aud ->> 'id',
    1,
    case when aud ->> 'actingUserId' is null then null else (aud ->> 'actingUserId')::uuid end,
    case when aud ->> 'originDeviceId' is null then null else (aud ->> 'originDeviceId')::uuid end,
    v_now_ms,
    aud -> 'payload'
  from jsonb_array_elements(v_audit_events) as aud
  on conflict (workplace_id, id) do nothing;

  get diagnostics v_audit_count = row_count;

  insert into public.workplace_sync_hints (workplace_id, server_seq)
  values (p_workplace_id, 1)
  on conflict (workplace_id) do update
  set server_seq = greatest(public.workplace_sync_hints.server_seq, excluded.server_seq),
      created_at = now();

  return jsonb_build_object(
    'workplaceId', p_workplace_id,
    'incarnationId', p_incarnation_id,
    'ownerUserId', v_user_id,
    'publishedByDeviceId', p_origin_device_id,
    'serverAcceptedAt', v_now_ms,
    'currentCheckpoint', 1,
    'recordCount', v_record_count,
    'auditCount', v_audit_count,
    'alreadyPublished', false
  );
end
$$;

create function public.get_workplace_snapshot(
  p_workplace_id uuid,
  p_origin_device_id uuid,
  p_expected_incarnation_id uuid default null,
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
  v_incarnation_id uuid;
  v_deletion_requested_at_ms bigint;
  v_deletion_expires_at_ms bigint;
  v_limit integer := greatest(1, least(coalesce(p_limit, 500), 500));
  v_records jsonb;
  v_has_more boolean;
  v_next_key text;
begin
  v_user_id := sync_internal.require_workplace_owner(p_workplace_id, p_origin_device_id);

  select current_checkpoint, incarnation_id, deletion_requested_at_ms, deletion_expires_at_ms
  into v_checkpoint, v_incarnation_id, v_deletion_requested_at_ms, v_deletion_expires_at_ms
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
  if p_expected_incarnation_id is not null and p_expected_incarnation_id <> v_incarnation_id then
    raise exception using errcode = 'P0001', message = 'WORKPLACE_INCARNATION_MISMATCH';
  end if;

  with paged as (
    select record_key, revision, server_seq, deleted, payload
    from public.workplace_records
    where workplace_id = p_workplace_id
      and server_seq <= v_checkpoint
      and (p_after_key is null or record_key > p_after_key)
    order by record_key asc
    limit v_limit + 1
  ),
  trimmed as (
    select *
    from paged
    order by record_key asc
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
          'payload', payload
        )
        order by record_key asc
      ),
      '[]'::jsonb
    ),
    (select count(*) from paged) > v_limit,
    case
      when (select count(*) from paged) > v_limit
        then (select record_key from trimmed order by record_key desc limit 1)
      else null
    end
  into v_records, v_has_more, v_next_key
  from trimmed;

  return jsonb_build_object(
    'workplaceId', p_workplace_id,
    'incarnationId', v_incarnation_id,
    'checkpoint', v_checkpoint,
    'records', v_records,
    'hasMore', v_has_more,
    'nextAfterKey', v_next_key
  );
end
$$;

create function public.get_workplace_audit_page(
  p_workplace_id uuid,
  p_origin_device_id uuid,
  p_expected_incarnation_id uuid,
  p_checkpoint bigint,
  p_after_seq bigint default 0,
  p_after_id text default null,
  p_limit integer default 500
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_current_checkpoint bigint;
  v_incarnation_id uuid;
  v_limit integer := greatest(1, least(coalesce(p_limit, 500), 500));
  v_events jsonb;
  v_has_more boolean;
  v_next_seq bigint;
  v_next_id text;
begin
  v_user_id := sync_internal.require_active_workplace_owner(p_workplace_id, p_origin_device_id);

  -- Hold a share lock through generation check + page read so expiry republish cannot
  -- interleave a new incarnation with this generation's audit rows (matches snapshot).
  select current_checkpoint, incarnation_id
  into v_current_checkpoint, v_incarnation_id
  from public.workplaces
  where id = p_workplace_id
  for share;

  if not found then
    raise exception using errcode = '42501', message = 'WORKPLACE_ACCESS_DENIED';
  end if;

  if p_expected_incarnation_id is null or p_expected_incarnation_id <> v_incarnation_id then
    raise exception using errcode = 'P0001', message = 'WORKPLACE_INCARNATION_MISMATCH';
  end if;

  if p_checkpoint < 1 or p_checkpoint > v_current_checkpoint then
    raise exception using errcode = '22023', message = 'INVALID_AUDIT_CHECKPOINT';
  end if;

  with paged as (
    select id, server_seq, acting_user_id, origin_device_id, server_accepted_at_ms, payload
    from public.workplace_audit_events
    where workplace_id = p_workplace_id
      and server_seq <= p_checkpoint
      and (
        server_seq > greatest(coalesce(p_after_seq, 0), 0)
        or (
          p_after_id is not null
          and server_seq = greatest(coalesce(p_after_seq, 0), 0)
          and id > p_after_id
        )
      )
    order by server_seq asc, id asc
    limit v_limit + 1
  ),
  trimmed as (
    select *
    from paged
    order by server_seq asc, id asc
    limit v_limit
  )
  select
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', id,
          'serverSeq', server_seq,
          'actingUserId', acting_user_id,
          'originDeviceId', origin_device_id,
          'serverAcceptedAt', server_accepted_at_ms,
          'payload', payload
        )
        order by server_seq asc, id asc
      ),
      '[]'::jsonb
    ),
    (select count(*) from paged) > v_limit,
    (select server_seq from trimmed order by server_seq desc, id desc limit 1),
    (select id from trimmed order by server_seq desc, id desc limit 1)
  into v_events, v_has_more, v_next_seq, v_next_id
  from trimmed;

  return jsonb_build_object(
    'workplaceId', p_workplace_id,
    'incarnationId', v_incarnation_id,
    'checkpoint', p_checkpoint,
    'auditEvents', v_events,
    'hasMore', v_has_more,
    'nextAfterSeq', v_next_seq,
    'nextAfterId', v_next_id
  );
end
$$;

create function public.push_workplace_actions(
  p_workplace_id uuid,
  p_origin_device_id uuid,
  p_expected_incarnation_id uuid,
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
  v_audit jsonb;
  v_dependency jsonb;
  v_action_id uuid;
  v_client_edited_at_ms bigint;
  v_writes jsonb;
  v_audit_input jsonb;
  v_dependencies jsonb;
  v_record_key text;
  v_base_revision integer;
  v_deleted boolean;
  v_payload jsonb;
  v_current public.workplace_records%rowtype;
  v_new_revision integer;
  v_new_revisions jsonb;
  v_applied_writes jsonb;
  v_accepted_audits jsonb;
  v_accepted_audit_ids jsonb;
  v_result jsonb;
  v_receipt_json jsonb;
  v_sync_event public.workplace_sync_events%rowtype;
  v_conflicts jsonb;
  v_conflict jsonb;
  v_missing_dependency text;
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

  if p_expected_incarnation_id is null or p_expected_incarnation_id <> v_workplace.incarnation_id then
    raise exception using errcode = 'P0001', message = 'WORKPLACE_INCARNATION_MISMATCH';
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

    select result_json
    into v_receipt_json
    from sync_internal.workplace_conflict_receipts
    where workplace_id = p_workplace_id
      and action_id = v_action_id;

    if found then
      v_results := v_results || jsonb_build_array(
        v_receipt_json || jsonb_build_object('status', 'duplicate_idempotent')
      );
      continue;
    end if;

    select *
    into v_sync_event
    from public.workplace_sync_events
    where workplace_id = p_workplace_id
      and action_id = v_action_id;

    if found then
      v_result := jsonb_build_object(
        'actionId', v_sync_event.action_id,
        'status', 'duplicate_idempotent',
        'serverSeq', v_sync_event.server_seq,
        'serverAcceptedAt', v_sync_event.server_accepted_at_ms,
        'actingUserId', v_sync_event.acting_user_id,
        'newRevisions', coalesce(
          (
            select jsonb_object_agg(
              applied_write.value ->> 'recordKey',
              applied_write.value -> 'revision'
            )
            from jsonb_array_elements(v_sync_event.writes_json) as applied_write(value)
          ),
          '{}'::jsonb
        ),
        'acceptedAuditIds', coalesce(
          (
            select jsonb_agg(audit.value -> 'id' order by audit.ordinality)
            from jsonb_array_elements(v_sync_event.audit_events_json)
              with ordinality as audit(value, ordinality)
          ),
          '[]'::jsonb
        )
      );
      v_results := v_results || jsonb_build_array(v_result);
      continue;
    end if;

    if not (v_action ? 'clientEditedAt')
       or jsonb_typeof(v_action -> 'clientEditedAt') <> 'number'
       or (v_action ->> 'clientEditedAt') !~ '^-?[0-9]+$' then
      raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: invalid clientEditedAt';
    end if;

    v_client_edited_at_ms := (v_action ->> 'clientEditedAt')::bigint;
    v_writes := coalesce(v_action -> 'writes', '[]'::jsonb);
    v_audit_input := coalesce(v_action -> 'auditEvents', '[]'::jsonb);
    v_dependencies := coalesce(v_action -> 'dependencies', '[]'::jsonb);

    if jsonb_typeof(v_writes) <> 'array'
       or jsonb_typeof(v_audit_input) <> 'array'
       or jsonb_typeof(v_dependencies) <> 'array'
       or (
         jsonb_array_length(v_writes) = 0
         and jsonb_array_length(v_audit_input) = 0
       ) then
      raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: writes or auditEvents are required';
    end if;

    if exists (
      select 1
      from jsonb_array_elements(v_writes) as writes(value)
      group by value ->> 'recordKey'
      having count(*) > 1
    ) then
      raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: duplicate recordKey';
    end if;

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

      if v_base_revision is not null and v_base_revision < 0 then
        raise exception using errcode = '22023', message = 'INVALID_BASE_REVISION';
      end if;
    end loop;

    for v_dependency in
      select value from jsonb_array_elements(v_dependencies)
    loop
      if jsonb_typeof(v_dependency) <> 'string'
         or length(v_dependency #>> '{}') < 1
         or length(v_dependency #>> '{}') > 512
         or (v_dependency #>> '{}') <> btrim(v_dependency #>> '{}')
         or (v_dependency #>> '{}') ~ '[[:cntrl:]]' then
        raise exception using errcode = '22023', message = 'INVALID_DEPENDENCY_KEY';
      end if;

      v_record_key := v_dependency #>> '{}';
      if not exists (
        select 1
        from public.workplace_records r
        where r.workplace_id = p_workplace_id
          and r.record_key = v_record_key
          and r.deleted = false
      ) then
        v_missing_dependency := v_record_key;
        exit;
      end if;
    end loop;

    if v_missing_dependency is not null then
      v_result := jsonb_build_object(
        'actionId', v_action_id,
        'status', 'rejected_dependency',
        'missingDependency', v_missing_dependency,
        'errorCode', 'MISSING_DEPENDENCY',
        'errorMessage', 'Missing dependency: ' || v_missing_dependency
      );
      v_results := v_results || jsonb_build_array(v_result);
      v_missing_dependency := null;
      continue;
    end if;

    for v_audit in
      select value from jsonb_array_elements(v_audit_input)
    loop
      if jsonb_typeof(v_audit) <> 'object'
         or not (v_audit ? 'id')
         or jsonb_typeof(v_audit -> 'id') <> 'string'
         or length(v_audit ->> 'id') < 1
         or length(v_audit ->> 'id') > 512
         or not (v_audit ? 'payload') then
        raise exception using errcode = '22023', message = 'INVALID_ACTION_PAYLOAD: invalid auditEvent';
      end if;
    end loop;

    v_conflicts := '[]'::jsonb;

    for v_write in
      select value from jsonb_array_elements(v_writes)
    loop
      v_record_key := v_write ->> 'recordKey';
      v_base_revision := case
        when jsonb_typeof(v_write -> 'baseRevision') = 'null' then null
        else (v_write ->> 'baseRevision')::integer
      end;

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
            'acceptedSeq', v_current_checkpoint,
            'acceptedAt', (extract(epoch from clock_timestamp()) * 1000)::bigint,
            'acceptedByDeviceId', null,
            'observedAtSeq', v_current_checkpoint,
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
          'acceptedSeq', v_current.server_seq,
          'acceptedAt', v_current.updated_at_ms,
          'acceptedByDeviceId', v_current.origin_device_id,
          'observedAtSeq', v_current_checkpoint,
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

      insert into sync_internal.workplace_conflict_receipts (
        workplace_id,
        action_id,
        result_json
      )
      values (
        p_workplace_id,
        v_action_id,
        v_result
      );

      v_results := v_results || jsonb_build_array(v_result);
      continue;
    end if;

    v_server_seq := v_current_checkpoint + 1;
    v_server_accepted_at_ms := (extract(epoch from clock_timestamp()) * 1000)::bigint;
    v_new_revisions := '{}'::jsonb;
    v_applied_writes := '[]'::jsonb;
    v_accepted_audits := '[]'::jsonb;
    v_accepted_audit_ids := '[]'::jsonb;

    for v_write in
      select value from jsonb_array_elements(v_writes)
    loop
      v_record_key := v_write ->> 'recordKey';
      v_deleted := (v_write ->> 'deleted')::boolean;
      v_payload := v_write -> 'payload';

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

      v_applied_writes := v_applied_writes || jsonb_build_array(
        jsonb_build_object(
          'recordKey', v_record_key,
          'revision', v_new_revision,
          'deleted', v_deleted,
          'payload', v_payload
        )
      );
    end loop;

    for v_audit in
      select value from jsonb_array_elements(v_audit_input)
    loop
      insert into public.workplace_audit_events (
        workplace_id,
        id,
        server_seq,
        acting_user_id,
        origin_device_id,
        server_accepted_at_ms,
        payload
      )
      values (
        p_workplace_id,
        v_audit ->> 'id',
        v_server_seq,
        v_user_id,
        p_origin_device_id,
        v_server_accepted_at_ms,
        v_audit -> 'payload'
      )
      on conflict (workplace_id, id) do nothing
      returning id into v_record_key;

      if found then
        v_accepted_audit_ids := v_accepted_audit_ids || jsonb_build_array(v_record_key);
        v_accepted_audits := v_accepted_audits || jsonb_build_array(
          jsonb_build_object(
            'id', v_record_key,
            'actingUserId', v_user_id,
            'originDeviceId', p_origin_device_id,
            'serverAcceptedAt', v_server_accepted_at_ms,
            'payload', v_audit -> 'payload'
          )
        );
      end if;
    end loop;

    update public.workplaces
    set current_checkpoint = v_server_seq,
        updated_at_ms = v_server_accepted_at_ms
    where id = p_workplace_id;

    insert into public.workplace_sync_events (
      workplace_id,
      server_seq,
      action_id,
      acting_user_id,
      origin_device_id,
      client_edited_at_ms,
      server_accepted_at_ms,
      writes_json,
      audit_events_json
    )
    values (
      p_workplace_id,
      v_server_seq,
      v_action_id,
      v_user_id,
      p_origin_device_id,
      v_client_edited_at_ms,
      v_server_accepted_at_ms,
      v_applied_writes,
      v_accepted_audits
    );

    v_result := jsonb_build_object(
      'actionId', v_action_id,
      'status', 'applied',
      'serverSeq', v_server_seq,
      'serverAcceptedAt', v_server_accepted_at_ms,
      'actingUserId', v_user_id,
      'newRevisions', v_new_revisions,
      'acceptedAuditIds', v_accepted_audit_ids
    );

    v_current_checkpoint := v_server_seq;
    v_results := v_results || jsonb_build_array(v_result);
  end loop;

  return jsonb_build_object(
    'workplaceId', p_workplace_id,
    'results', v_results
  );
end
$$;

create function public.pull_workplace_changes(
  p_workplace_id uuid,
  p_origin_device_id uuid,
  p_expected_incarnation_id uuid,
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
  v_incarnation_id uuid;
  v_after_seq bigint := greatest(0, coalesce(p_after_seq, 0));
  v_limit integer := greatest(1, least(coalesce(p_limit, 100), 500));
  v_entries jsonb;
  v_has_more boolean;
begin
  v_user_id := sync_internal.require_active_workplace_owner(p_workplace_id, p_origin_device_id);

  -- Hold a share lock through generation check + page read so expiry republish cannot
  -- interleave a new incarnation with this generation's sync events (matches snapshot).
  select current_checkpoint, incarnation_id
  into v_checkpoint, v_incarnation_id
  from public.workplaces
  where id = p_workplace_id
  for share;

  if not found then
    raise exception using errcode = '42501', message = 'WORKPLACE_ACCESS_DENIED';
  end if;

  if p_expected_incarnation_id is null or p_expected_incarnation_id <> v_incarnation_id then
    raise exception using errcode = 'P0001', message = 'WORKPLACE_INCARNATION_MISMATCH';
  end if;

  with paged as (
    select
      server_seq,
      action_id,
      acting_user_id,
      origin_device_id,
      client_edited_at_ms,
      server_accepted_at_ms,
      writes_json,
      audit_events_json
    from public.workplace_sync_events
    where workplace_id = p_workplace_id
      and server_seq > v_after_seq
    order by server_seq asc
    limit v_limit + 1
  ),
  trimmed as (
    select *
    from paged
    order by server_seq asc
    limit v_limit
  )
  select
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'serverSeq', server_seq,
          'actionId', action_id,
          'actingUserId', acting_user_id,
          'originDeviceId', origin_device_id,
          'clientEditedAt', client_edited_at_ms,
          'serverAcceptedAt', server_accepted_at_ms,
          'writes', writes_json,
          'auditEvents', audit_events_json
        )
        order by server_seq asc
      ),
      '[]'::jsonb
    ),
    (select count(*) from paged) > v_limit
  into v_entries, v_has_more
  from trimmed;

  return jsonb_build_object(
    'workplaceId', p_workplace_id,
    'incarnationId', v_incarnation_id,
    'checkpoint', v_checkpoint,
    'hasMore', v_has_more,
    'entries', v_entries
  );
end
$$;

create function sync_internal.emit_workplace_sync_hint()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.workplace_sync_hints (workplace_id, server_seq)
  values (new.workplace_id, new.server_seq)
  on conflict (workplace_id) do update
  set server_seq = greatest(public.workplace_sync_hints.server_seq, excluded.server_seq),
      created_at = now();
  return new;
end
$$;

create trigger emit_workplace_sync_hint
after insert on public.workplace_sync_events
for each row execute function sync_internal.emit_workplace_sync_hint();

revoke all on all tables in schema sync_internal from public, anon, authenticated;
revoke all on all functions in schema sync_internal from public, anon, authenticated;

revoke all on function
  public.enroll_device(text, text),
  public.list_cloud_workplaces(uuid),
  public.request_workplace_deletion(uuid, uuid, uuid),
  public.get_workplace_lifecycle_status(uuid, uuid),
  public.restore_workplace(uuid, uuid, uuid),
  public.purge_expired_workplaces(integer),
  public.publish_workplace(uuid, uuid, uuid, jsonb, jsonb),
  public.get_workplace_snapshot(uuid, uuid, uuid, text, integer),
  public.get_workplace_audit_page(uuid, uuid, uuid, bigint, bigint, text, integer),
  public.push_workplace_actions(uuid, uuid, uuid, jsonb),
  public.pull_workplace_changes(uuid, uuid, uuid, bigint, integer)
from public, anon;

grant execute on function
  public.enroll_device(text, text),
  public.list_cloud_workplaces(uuid),
  public.request_workplace_deletion(uuid, uuid, uuid),
  public.get_workplace_lifecycle_status(uuid, uuid),
  public.restore_workplace(uuid, uuid, uuid),
  public.publish_workplace(uuid, uuid, uuid, jsonb, jsonb),
  public.get_workplace_snapshot(uuid, uuid, uuid, text, integer),
  public.get_workplace_audit_page(uuid, uuid, uuid, bigint, bigint, text, integer),
  public.push_workplace_actions(uuid, uuid, uuid, jsonb),
  public.pull_workplace_changes(uuid, uuid, uuid, bigint, integer)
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
