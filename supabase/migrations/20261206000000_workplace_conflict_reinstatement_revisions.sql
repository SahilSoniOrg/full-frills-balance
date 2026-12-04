-- PR 6: Ensure hard-deleted tombstoned aggregates (budget, account_matcher) advance
-- revision monotonically when reinstated via Keep mine instead of resetting to revision 1.

create or replace function sync_internal.upsert_account_matcher_row(p_workplace_id uuid, r jsonb)
returns integer language plpgsql set search_path = '' as $$
declare
  v_rev integer;
  v_tomb_rev integer;
begin
  perform sync_internal.validate_publish_chunk_records('accountMatchers', jsonb_build_array(r), p_workplace_id);
  select revision into v_tomb_rev
  from sync_internal.workplace_tombstones
  where workplace_id = p_workplace_id
    and entity_type = 'account_matcher'
    and entity_id = r ->> 'id';
  delete from sync_internal.workplace_tombstones
  where workplace_id = p_workplace_id
    and entity_type = 'account_matcher'
    and entity_id = r ->> 'id';
  insert into public.workplace_account_matchers (
    workplace_id, id, account_id, definition_json, conditions_key,
    is_enabled, provenance, created_at_ms, updated_at_ms, revision
  ) values (
    p_workplace_id, r ->> 'id', r ->> 'accountId', r ->> 'definitionJson', r ->> 'conditionsKey',
    (r ->> 'isEnabled')::boolean, r ->> 'provenance',
    (r ->> 'createdAt')::bigint, (r ->> 'updatedAt')::bigint,
    greatest(1, coalesce(v_tomb_rev, 0) + 1)
  )
  on conflict (workplace_id, id) do update set
    account_id = excluded.account_id,
    definition_json = excluded.definition_json,
    conditions_key = excluded.conditions_key,
    is_enabled = excluded.is_enabled,
    provenance = excluded.provenance,
    updated_at_ms = excluded.updated_at_ms,
    revision = greatest(public.workplace_account_matchers.revision, coalesce(v_tomb_rev, 0)) + 1
  returning revision into v_rev;
  return v_rev;
end $$;

create or replace function sync_internal.upsert_budget_row(p_workplace_id uuid, r jsonb)
returns integer language plpgsql set search_path = '' as $$
declare
  v_rev integer;
  v_tomb_rev integer;
begin
  perform sync_internal.validate_publish_chunk_records('budgets', jsonb_build_array(r), p_workplace_id);
  select revision into v_tomb_rev
  from sync_internal.workplace_tombstones
  where workplace_id = p_workplace_id
    and entity_type = 'budget'
    and entity_id = r ->> 'id';
  delete from sync_internal.workplace_tombstones
  where workplace_id = p_workplace_id
    and entity_type = 'budget'
    and entity_id = r ->> 'id';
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
    greatest(1, coalesce(v_tomb_rev, 0) + 1)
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
    revision = greatest(public.workplace_budgets.revision, coalesce(v_tomb_rev, 0)) + 1
  returning revision into v_rev;
  return v_rev;
end $$;
