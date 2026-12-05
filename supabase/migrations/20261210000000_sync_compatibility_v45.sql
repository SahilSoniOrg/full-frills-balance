-- Report schema v45 as current after adding the local legacy-budget repair migration.
-- The v1 server contract remains additive and continues accepting schema versions >= 42.
create or replace function public.get_sync_compatibility_matrix()
returns jsonb language sql immutable security definer set search_path = '' as $$
  select jsonb_build_object(
    'currentContractVersion', 'workplace-sync.v1',
    'supportedContractVersions', jsonb_build_array('workplace-sync.v1'),
    'minSupportedClientSchemaVersion', 42,
    'currentClientSchemaVersion', 45,
    'retentionDays', 30,
    'maxPurgeDelayMinutes', 60
  )
$$;
