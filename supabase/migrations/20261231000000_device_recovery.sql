-- Keep an opaque reference for recovery. Never return installation keys to other clients.
alter table sync_internal.revoked_installations
  add column registration_id uuid not null default gen_random_uuid() unique,
  add column platform text not null default 'unknown',
  add column device_name text not null default '';

create or replace function public.revoke_device(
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
  v_installation_key text;
  v_device public.devices%rowtype;
begin
  v_user_id := sync_internal.require_enrolled_device(p_origin_device_id);

  if p_target_device_id is null then
    raise exception using errcode = '22023', message = 'INVALID_DEVICE_ID';
  end if;

  if p_target_device_id = p_origin_device_id then
    raise exception using errcode = '22023', message = 'CANNOT_REVOKE_CURRENT_DEVICE';
  end if;

  select installation_key into v_installation_key from public.devices
  where id = p_target_device_id and user_id = v_user_id;
  if v_installation_key is null then
    raise exception using errcode = '42501', message = 'DEVICE_NOT_ENROLLED';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_user_id::text || ':' || v_installation_key, 0));
  v_user_id := sync_internal.require_enrolled_device(p_origin_device_id);

  delete from public.devices
  where id = p_target_device_id
    and user_id = v_user_id
  returning * into v_device;
  v_deleted_id := v_device.id;

  if v_deleted_id is null then
    raise exception using errcode = '42501', message = 'DEVICE_NOT_ENROLLED';
  end if;

  insert into sync_internal.revoked_installations (user_id, installation_key, registration_id, platform, device_name)
  values (v_user_id, v_installation_key, v_device.id, v_device.platform, v_device.device_name) on conflict do nothing;

  return jsonb_build_object(
    'protocolVersion', 1,
    'revokedDeviceId', v_deleted_id
  );
end
$$;

create function public.list_device_registrations(p_origin_device_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user_id uuid := sync_internal.require_enrolled_device(p_origin_device_id);
  v_active jsonb := public.list_enrolled_devices(p_origin_device_id);
  v_removed jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
    'deviceId', registration_id, 'deviceName', device_name, 'platform', platform,
    'removedAt', (extract(epoch from revoked_at) * 1000)::bigint
  ) order by revoked_at desc), '[]'::jsonb)
  into v_removed from sync_internal.revoked_installations where user_id = v_user_id;
  return v_active || jsonb_build_object('removed', v_removed);
end
$$;

-- Retain the review requirement even when the installation was offline for
-- both removal and approval. A fresh device ID alone cannot authorize pushes.
create table sync_internal.returning_installations (
  user_id uuid not null references auth.users(id) on delete cascade,
  installation_key text not null,
  primary key (user_id, installation_key)
);
revoke all on sync_internal.returning_installations from public, anon, authenticated;

create function public.allow_device(p_origin_device_id uuid, p_target_device_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_user_id uuid := sync_internal.require_enrolled_device(p_origin_device_id);
  v_key text;
begin
  select installation_key into v_key from sync_internal.revoked_installations
    where user_id = v_user_id and registration_id = p_target_device_id;
  if v_key is null then
    raise exception using errcode = '42501', message = 'INVALID_DEVICE_ID';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_user_id::text || ':' || v_key, 0));
  perform sync_internal.require_enrolled_device(p_origin_device_id);
  delete from sync_internal.revoked_installations
    where user_id = v_user_id and registration_id = p_target_device_id;
  if not found then
    raise exception using errcode = '42501', message = 'INVALID_DEVICE_ID';
  end if;
  insert into sync_internal.returning_installations values (v_user_id, v_key)
    on conflict do nothing;
  return p_target_device_id;
end
$$;

-- Read-only check for idle clients, including accounts with no automatic sync.
create function public.installation_status(p_user_id uuid, p_installation_key text)
returns text language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or auth.uid() is distinct from p_user_id then
    raise exception using errcode = '42501', message = 'UNAUTHENTICATED';
  end if;
  if exists (select 1 from sync_internal.revoked_installations
    where user_id = p_user_id and installation_key = p_installation_key) then
    return 'revoked';
  end if;
  if exists (select 1 from sync_internal.returning_installations
    where user_id = p_user_id and installation_key = p_installation_key) then
    return 'review';
  end if;
  return 'active';
end
$$;

revoke all on function public.list_device_registrations(uuid), public.allow_device(uuid,uuid),
  public.installation_status(uuid,text) from public, anon;
grant execute on function public.list_device_registrations(uuid), public.allow_device(uuid,uuid),
  public.installation_status(uuid,text) to authenticated;

-- Preserve the existing enrollment and push implementations behind private wrappers.
alter function public.enroll_device(text,text,text) set schema sync_internal;
alter function public.push_workplace_actions(uuid,uuid,jsonb) set schema sync_internal;
revoke all on function sync_internal.enroll_device(text,text,text),
  sync_internal.push_workplace_actions(uuid,uuid,jsonb) from public, anon, authenticated;

create function public.enroll_device(p_installation_key text, p_platform text, p_device_name text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_enrollment jsonb := sync_internal.enroll_device(p_installation_key,p_platform,p_device_name);
begin
  return v_enrollment || jsonb_build_object('reviewRequired',
    public.installation_status(auth.uid(),p_installation_key) = 'review');
end
$$;

create function public.push_workplace_actions(p_workplace_id uuid,p_origin_device_id uuid,p_actions jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform sync_internal.require_enrolled_device(p_origin_device_id);
  if exists (select 1 from public.devices d join sync_internal.returning_installations r
    using (user_id,installation_key) where d.id = p_origin_device_id) then
    raise exception using errcode = '42501', message = 'INSTALLATION_REVIEW_REQUIRED';
  end if;
  return sync_internal.push_workplace_actions(p_workplace_id,p_origin_device_id,p_actions);
end
$$;

-- An explicit null indicates that a proposed creation has no cloud counterpart.
-- The device sends keys only. No proposal is uploaded during review preparation.
create function public.device_review_records(p_workplace_id uuid,p_origin_device_id uuid,p_keys text[])
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform sync_internal.require_workplace_owner(p_workplace_id,p_origin_device_id);
  return (select jsonb_object_agg(k, case when r.record_key is not null then
    jsonb_build_object('recordKey',k,'revision',r.revision,'serverSeq',r.server_seq,
      'deleted',r.deleted,'payload',r.payload,'actingUserId',r.acting_user_id,
      'originDeviceId',r.origin_device_id) end)
    from unnest(p_keys) k left join public.workplace_records r
      on r.workplace_id=p_workplace_id and r.record_key=k);
end
$$;

create function public.finish_device_review(p_origin_device_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := sync_internal.require_enrolled_device(p_origin_device_id);
  v_key text;
begin
  select installation_key into strict v_key from public.devices where id=p_origin_device_id;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_user::text || ':' || v_key, 0));
  perform sync_internal.require_enrolled_device(p_origin_device_id);
  delete from sync_internal.returning_installations where user_id=v_user and installation_key=v_key;
  return p_origin_device_id;
end
$$;

revoke all on function public.enroll_device(text,text,text), public.push_workplace_actions(uuid,uuid,jsonb),
  public.device_review_records(uuid,uuid,text[]), public.finish_device_review(uuid) from public, anon;
grant execute on function public.enroll_device(text,text,text), public.push_workplace_actions(uuid,uuid,jsonb),
  public.device_review_records(uuid,uuid,text[]), public.finish_device_review(uuid) to authenticated;
