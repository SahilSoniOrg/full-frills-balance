-- Tombstones are scoped to an account and retained until that account is deleted.
create table sync_internal.revoked_installations (
  user_id uuid not null references auth.users(id) on delete cascade,
  installation_key text not null,
  revoked_at timestamptz not null default now(),
  primary key (user_id, installation_key)
);
revoke all on sync_internal.revoked_installations from public, anon, authenticated;

create or replace function public.enroll_device(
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

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_user_id::text || ':' || p_installation_key, 0));
  if exists (select 1 from sync_internal.revoked_installations r
             where r.user_id = v_user_id and r.installation_key = p_installation_key) then
    raise exception using errcode = '42501', message = 'INSTALLATION_REVOKED';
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
  returning id into v_deleted_id;

  if v_deleted_id is null then
    raise exception using errcode = '42501', message = 'DEVICE_NOT_ENROLLED';
  end if;

  insert into sync_internal.revoked_installations (user_id, installation_key)
  values (v_user_id, v_installation_key) on conflict do nothing;

  return jsonb_build_object(
    'protocolVersion', 1,
    'revokedDeviceId', v_deleted_id
  );
end
$$;
