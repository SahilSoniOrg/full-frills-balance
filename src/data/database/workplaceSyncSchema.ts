import { tableSchema } from '@nozbe/watermelondb';

export const workplaceSyncStatesColumns = [
  { name: 'workplace_id', type: 'string', isIndexed: true },
  { name: 'cloud_workplace_id', type: 'string', isOptional: true, isIndexed: true },
  { name: 'cloud_device_enrollment_id', type: 'string', isOptional: true },
  { name: 'sync_mode', type: 'string' },
  { name: 'contract_version', type: 'string', isOptional: true },
  { name: 'last_accepted_checkpoint', type: 'number' },
  { name: 'last_synced_at', type: 'number', isOptional: true },
  { name: 'last_sync_error', type: 'string', isOptional: true },
  { name: 'sync_paused_reason', type: 'string', isOptional: true },
  { name: 'cloud_deletion_requested_at', type: 'number', isOptional: true },
  { name: 'cloud_deletion_expires_at', type: 'number', isOptional: true },
  { name: 'created_at', type: 'number', isIndexed: true },
  { name: 'updated_at', type: 'number' },
] satisfies Parameters<typeof tableSchema>[0]['columns'];

export const workplaceSyncStatesSql = `
CREATE UNIQUE INDEX IF NOT EXISTS idx_workplace_sync_states_workplace ON workplace_sync_states (workplace_id);
CREATE TRIGGER IF NOT EXISTS trg_workplace_sync_states_workplace_id_check BEFORE INSERT ON workplace_sync_states FOR EACH ROW WHEN NEW.workplace_id IS NULL OR NEW.workplace_id = '' BEGIN SELECT RAISE(ABORT, 'Workplace ID cannot be empty on workplace_sync_states'); END;
`;
export const workplaceSyncStatesTable = tableSchema({
  name: 'workplace_sync_states',
  columns: workplaceSyncStatesColumns,
  unsafeSql: sql => `${sql};
${workplaceSyncStatesSql}`,
});

export const syncOutboxActionsColumns = [
  { name: 'workplace_id', type: 'string', isIndexed: true },
  { name: 'action_id', type: 'string', isIndexed: true },
  { name: 'sequence_num', type: 'number', isIndexed: true },
  { name: 'kind', type: 'string', isIndexed: true },
  { name: 'status', type: 'string', isIndexed: true },
  { name: 'primary_aggregate_key', type: 'string', isIndexed: true },
  { name: 'aggregate_keys_json', type: 'string' },
  { name: 'base_revisions_json', type: 'string' },
  { name: 'dependencies_json', type: 'string' },
  { name: 'prerequisite_action_ids_json', type: 'string' },
  { name: 'payload_json', type: 'string' },
  { name: 'audit_events_json', type: 'string' },
  { name: 'client_edited_at', type: 'number', isIndexed: true },
  { name: 'attempt_count', type: 'number' },
  { name: 'last_attempt_at', type: 'number', isOptional: true },
  { name: 'next_retry_at', type: 'number', isOptional: true, isIndexed: true },
  { name: 'last_error_code', type: 'string', isOptional: true },
  { name: 'last_error_message', type: 'string', isOptional: true },
  { name: 'server_seq', type: 'number', isOptional: true, isIndexed: true },
  { name: 'server_accepted_at', type: 'number', isOptional: true },
  { name: 'created_at', type: 'number', isIndexed: true },
  { name: 'updated_at', type: 'number' },
] satisfies Parameters<typeof tableSchema>[0]['columns'];

export const syncOutboxActionsSql = `
CREATE UNIQUE INDEX IF NOT EXISTS idx_sync_outbox_actions_wp_action ON sync_outbox_actions (workplace_id, action_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sync_outbox_actions_wp_seq ON sync_outbox_actions (workplace_id, sequence_num);
CREATE INDEX IF NOT EXISTS idx_sync_outbox_actions_wp_status_seq ON sync_outbox_actions (workplace_id, status, sequence_num ASC);
CREATE TRIGGER IF NOT EXISTS trg_sync_outbox_actions_workplace_id_check BEFORE INSERT ON sync_outbox_actions FOR EACH ROW WHEN NEW.workplace_id IS NULL OR NEW.workplace_id = '' BEGIN SELECT RAISE(ABORT, 'Workplace ID cannot be empty on sync_outbox_actions'); END;
`;
export const syncOutboxActionsTable = tableSchema({
  name: 'sync_outbox_actions',
  columns: syncOutboxActionsColumns,
  unsafeSql: sql => `${sql};
${syncOutboxActionsSql}`,
});

export const syncEntityRevisionsColumns = [
  { name: 'workplace_id', type: 'string', isIndexed: true },
  { name: 'aggregate_key', type: 'string', isIndexed: true },
  { name: 'entity_type', type: 'string', isIndexed: true },
  { name: 'entity_id', type: 'string', isIndexed: true },
  { name: 'revision', type: 'number' },
  { name: 'server_seq', type: 'number', isOptional: true },
  { name: 'created_at', type: 'number', isIndexed: true },
  { name: 'updated_at', type: 'number' },
] satisfies Parameters<typeof tableSchema>[0]['columns'];

export const syncEntityRevisionsSql = `
CREATE UNIQUE INDEX IF NOT EXISTS idx_sync_entity_revisions_wp_aggregate ON sync_entity_revisions (workplace_id, aggregate_key);
CREATE TRIGGER IF NOT EXISTS trg_sync_entity_revisions_workplace_id_check BEFORE INSERT ON sync_entity_revisions FOR EACH ROW WHEN NEW.workplace_id IS NULL OR NEW.workplace_id = '' BEGIN SELECT RAISE(ABORT, 'Workplace ID cannot be empty on sync_entity_revisions'); END;
`;
export const syncEntityRevisionsTable = tableSchema({
  name: 'sync_entity_revisions',
  columns: syncEntityRevisionsColumns,
  unsafeSql: sql => `${sql};
${syncEntityRevisionsSql}`,
});

export const workplaceSettingsColumns = [
  { name: 'workplace_id', type: 'string', isIndexed: true },
  { name: 'settings_json', type: 'string' },
  { name: 'created_at', type: 'number', isIndexed: true },
  { name: 'updated_at', type: 'number' },
] satisfies Parameters<typeof tableSchema>[0]['columns'];

export const workplaceSettingsSql = `
CREATE UNIQUE INDEX IF NOT EXISTS idx_workplace_settings_workplace ON workplace_settings (workplace_id);
CREATE TRIGGER IF NOT EXISTS trg_workplace_settings_workplace_id_check BEFORE INSERT ON workplace_settings FOR EACH ROW WHEN NEW.workplace_id IS NULL OR NEW.workplace_id = '' BEGIN SELECT RAISE(ABORT, 'Workplace ID cannot be empty on workplace_settings'); END;
`;
export const workplaceSettingsTable = tableSchema({
  name: 'workplace_settings',
  columns: workplaceSettingsColumns,
  unsafeSql: sql => `${sql};
${workplaceSettingsSql}`,
});

export const syncConflictsColumns = [
  { name: 'workplace_id', type: 'string', isIndexed: true },
  { name: 'conflict_id', type: 'string', isIndexed: true },
  { name: 'action_id', type: 'string', isIndexed: true },
  { name: 'aggregate_key', type: 'string', isIndexed: true },
  { name: 'entity_type', type: 'string', isIndexed: true },
  { name: 'entity_id', type: 'string', isIndexed: true },
  { name: 'status', type: 'string', isIndexed: true },
  { name: 'conflict_reason', type: 'string', isIndexed: true },
  { name: 'accepted_revision', type: 'number' },
  { name: 'accepted_seq', type: 'number' },
  { name: 'accepted_at', type: 'number' },
  { name: 'accepted_by_device_id', type: 'string', isOptional: true },
  { name: 'accepted_state_json', type: 'string' },
  { name: 'proposed_base_revision', type: 'number', isOptional: true },
  { name: 'proposed_action_kind', type: 'string' },
  { name: 'proposed_action_json', type: 'string' },
  { name: 'created_at', type: 'number', isIndexed: true },
  { name: 'updated_at', type: 'number' },
] satisfies Parameters<typeof tableSchema>[0]['columns'];

export const syncConflictsSql = `
CREATE UNIQUE INDEX IF NOT EXISTS idx_sync_conflicts_wp_conflict ON sync_conflicts (workplace_id, conflict_id);
CREATE INDEX IF NOT EXISTS idx_sync_conflicts_wp_status ON sync_conflicts (workplace_id, status, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_sync_conflicts_wp_action ON sync_conflicts (workplace_id, action_id);
CREATE TRIGGER IF NOT EXISTS trg_sync_conflicts_workplace_id_check BEFORE INSERT ON sync_conflicts FOR EACH ROW WHEN NEW.workplace_id IS NULL OR NEW.workplace_id = '' BEGIN SELECT RAISE(ABORT, 'Workplace ID cannot be empty on sync_conflicts'); END;
`;
export const syncConflictsTable = tableSchema({
  name: 'sync_conflicts',
  columns: syncConflictsColumns,
  unsafeSql: sql => `${sql};
${syncConflictsSql}`,
});
