-- PR 10: Sync protocol & client schema compatibility enforcement,
-- machine-readable compatibility matrix RPC, and bounded purge delay metadata.

-- 1. Central compatibility guard for sync contract version and minimum supported client schema version.
--    workplace-sync.v1 supports additive local schema versions >= 42 (v42 baseline, v43 conflicts, v44 deletion metadata).
create or replace function sync_internal.assert_sync_client_compatibility(
  p_contract_version text,
  p_client_schema_version integer default null
) returns void language plpgsql immutable security definer set search_path = '' as $$
begin
  if p_contract_version is distinct from 'workplace-sync.v1' then
    raise exception using errcode = '22023', message = 'CONTRACT_VERSION_UNSUPPORTED';
  end if;

  if p_client_schema_version is not null and p_client_schema_version < 42 then
    raise exception using errcode = '22023', message = 'CLIENT_SCHEMA_VERSION_UNSUPPORTED:min=42';
  end if;
end $$;

-- 2. Authoritative server compatibility matrix metadata for diagnostics and verification.
create or replace function public.get_sync_compatibility_matrix()
returns jsonb language sql immutable security definer set search_path = '' as $$
  select jsonb_build_object(
    'currentContractVersion', 'workplace-sync.v1',
    'supportedContractVersions', jsonb_build_array('workplace-sync.v1'),
    'minSupportedClientSchemaVersion', 42,
    'currentClientSchemaVersion', 44,
    'retentionDays', 30,
    'maxPurgeDelayMinutes', 60
  )
$$;

-- 3. Enforce contract + client schema compatibility in list_owned_workplaces while preserving
--    PR 9b active-only filtering and exact 4-argument signature.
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

-- 4. Enforce contract + client schema compatibility in begin_workplace_publish while preserving
--    PR 9b pending-deletion lock and idempotency semantics.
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
  if p_client_schema_version is null then
    raise exception using errcode = '22023', message = 'INVALID_SNAPSHOT_PAYLOAD: clientSchemaVersion invalid';
  end if;
  perform sync_internal.assert_sync_client_compatibility(p_contract_version, p_client_schema_version);
  v_user_id := sync_internal.require_enrolled_device(p_origin_device_id);
  if p_idempotency_key is null or trim(p_idempotency_key) = '' then
    raise exception using errcode = '22023', message = 'INVALID_SNAPSHOT_PAYLOAD: idempotencyKey required';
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

-- 5. Enforce contract + client schema compatibility in push_workplace_actions while preserving
--    PR 9b transactional pending-deletion lock and PR 5/6/8 conflict handling.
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

-- 6. Expose bounded physical purge delay (<= 60 minutes after exact 30-day expiry lock)
--    in get_workplace_purge_schedule_status().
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
    return jsonb_build_object(
      'scheduled', false,
      'retentionDays', 30,
      'maxPurgeDelayMinutes', 60
    );
  end if;

  return jsonb_build_object(
    'scheduled', true,
    'jobId', v_job.jobid,
    'jobName', v_job.jobname,
    'schedule', v_job.schedule,
    'active', v_job.active,
    'retentionDays', 30,
    'maxPurgeDelayMinutes', 60
  );
end $$;

revoke all on all functions in schema sync_internal from public, anon, authenticated;

revoke all on function public.get_sync_compatibility_matrix() from public, anon;
grant execute on function public.get_sync_compatibility_matrix() to authenticated, service_role;

revoke all on function public.get_workplace_purge_schedule_status() from public, anon, authenticated;
grant execute on function public.get_workplace_purge_schedule_status() to service_role;
