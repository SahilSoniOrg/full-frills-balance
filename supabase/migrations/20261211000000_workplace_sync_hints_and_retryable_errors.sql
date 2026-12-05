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
