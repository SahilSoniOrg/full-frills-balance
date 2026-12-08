import { tableSchema } from '@nozbe/watermelondb';

type SyncColumns = Parameters<typeof tableSchema>[0]['columns'];

interface SyncTableDefinition {
  name: string;
  columns: SyncColumns;
  sql: string;
}

function defineSyncTable(definition: SyncTableDefinition) {
  return {
    ...definition,
    schema: tableSchema({
      name: definition.name,
      columns: definition.columns,
      unsafeSql: sql => `${sql};\n${definition.sql}`,
    }),
  };
}

const syncOutboxActions = defineSyncTable({
  name: 'sync_outbox_actions',
  columns: [
    { name: 'workplace_id', type: 'string' },
    { name: 'sequence_num', type: 'number' },
    { name: 'status', type: 'string' },
    { name: 'action_payload_json', type: 'string' },
    { name: 'audit_events_json', type: 'string' },
    { name: 'client_edited_at', type: 'number' },
    { name: 'attempt_count', type: 'number' },
    { name: 'next_retry_at', type: 'number', isOptional: true },
    { name: 'last_error_code', type: 'string', isOptional: true },
    { name: 'last_error_message', type: 'string', isOptional: true },
    { name: 'server_seq', type: 'number', isOptional: true },
    { name: 'created_at', type: 'number' },
    { name: 'updated_at', type: 'number' },
  ],
  sql: `
CREATE UNIQUE INDEX IF NOT EXISTS idx_sync_outbox_actions_wp_seq ON sync_outbox_actions (workplace_id, sequence_num);
CREATE INDEX IF NOT EXISTS idx_sync_outbox_actions_wp_status_seq ON sync_outbox_actions (workplace_id, status, sequence_num ASC);
`,
});

const syncEntityRevisions = defineSyncTable({
  name: 'sync_entity_revisions',
  columns: [
    { name: 'workplace_id', type: 'string' },
    { name: 'aggregate_key', type: 'string' },
    { name: 'revision', type: 'number' },
    { name: 'server_seq', type: 'number', isOptional: true },
    { name: 'created_at', type: 'number' },
    { name: 'updated_at', type: 'number' },
  ],
  sql: `CREATE UNIQUE INDEX IF NOT EXISTS idx_sync_entity_revisions_wp_aggregate ON sync_entity_revisions (workplace_id, aggregate_key);`,
});

const syncConflicts = defineSyncTable({
  name: 'sync_conflicts',
  columns: [
    { name: 'workplace_id', type: 'string' },
    { name: 'action_id', type: 'string' },
    { name: 'record_key', type: 'string' },
    { name: 'status', type: 'string' },
    { name: 'conflict_reason', type: 'string' },
    { name: 'accepted_revision', type: 'number' },
    { name: 'replacement_action_id', type: 'string', isOptional: true },
    { name: 'replacement_accepted_seq', type: 'number', isOptional: true },
    { name: 'accepted_seq', type: 'number' },
    { name: 'accepted_deleted', type: 'boolean' },
    { name: 'accepted_payload_json', type: 'string', isOptional: true },
    { name: 'proposed_base_revision', type: 'number', isOptional: true },
    { name: 'proposed_payload_json', type: 'string', isOptional: true },
    { name: 'created_at', type: 'number' },
    { name: 'updated_at', type: 'number' },
  ],
  sql: `CREATE INDEX IF NOT EXISTS idx_sync_conflicts_wp_status ON sync_conflicts (workplace_id, status, created_at ASC);`,
});

const workplaceSyncStates = defineSyncTable({
  name: 'workplace_sync_states',
  columns: [
    { name: 'workplace_id', type: 'string' },
    { name: 'cloud_workplace_id', type: 'string', isOptional: true, isIndexed: true },
    { name: 'cloud_incarnation_id', type: 'string', isOptional: true },
    { name: 'sync_mode', type: 'string' },
    { name: 'last_accepted_checkpoint', type: 'number' },
    { name: 'last_synced_at', type: 'number', isOptional: true },
    { name: 'last_sync_error', type: 'string', isOptional: true },
    { name: 'sync_paused_reason', type: 'string', isOptional: true },
    { name: 'cloud_deletion_expires_at', type: 'number', isOptional: true },
    { name: 'pending_publish_json', type: 'string', isOptional: true },
    { name: 'created_at', type: 'number' },
    { name: 'updated_at', type: 'number' },
  ],
  sql: `CREATE UNIQUE INDEX IF NOT EXISTS idx_workplace_sync_states_workplace ON workplace_sync_states (workplace_id);`,
});

/** Current sync table schema for fresh installs / schema.ts. */
export const SYNC_TABLES = [
  workplaceSyncStates,
  syncOutboxActions,
  syncEntityRevisions,
  syncConflicts,
] as const;
