import { migrations } from '../migrations';
import { SYNC_TABLES } from '../workplaceSyncSchema';
import { runMigrationSqlFixture } from './migrationSqlHarness';

test('v42 creates the compact sync tables and audit attribution columns', () => {
  const migration = migrations.sortedMigrations.find(item => item.toVersion === 42);
  expect(migration).toBeDefined();
  expect(SYNC_TABLES.map(table => table.name)).toEqual([
    'workplace_sync_states',
    'sync_outbox_actions',
    'sync_entity_revisions',
    'sync_conflicts',
  ]);

  const outboxColumns = SYNC_TABLES.find(
    table => table.name === 'sync_outbox_actions',
  )?.columns.map(column => column.name);
  const syncStateColumns = SYNC_TABLES.find(
    table => table.name === 'workplace_sync_states',
  )?.columns.map(column => column.name);
  const conflictColumns = SYNC_TABLES.find(table => table.name === 'sync_conflicts')?.columns.map(
    column => column.name,
  );
  expect(outboxColumns).toEqual(expect.arrayContaining(['action_payload_json']));
  expect(outboxColumns).not.toContain('audit_events_json');
  expect(outboxColumns).not.toEqual(
    expect.arrayContaining([
      'action_id',
      'primary_aggregate_key',
      'aggregate_keys_json',
      'dependencies_json',
      'before_images_json',
      'occurrence_claims_json',
    ]),
  );
  expect(outboxColumns).not.toEqual(
    expect.arrayContaining(['last_attempt_at', 'server_accepted_at', 'client_edited_at']),
  );
  expect(syncStateColumns).toEqual(
    expect.arrayContaining([
      'cloud_deletion_expires_at',
      'pending_publish_id',
      'pending_publish_snapshot_json',
    ]),
  );
  expect(syncStateColumns).not.toEqual(
    expect.arrayContaining([
      'cloud_device_enrollment_id',
      'cloud_deletion_requested_at',
      'cloud_incarnation_id',
      'pending_publish_json',
    ]),
  );
  expect(conflictColumns).toEqual(
    expect.arrayContaining([
      'record_key',
      'accepted_deleted',
      'accepted_payload_json',
      'proposed_base_revision',
      'proposed_deleted',
      'proposed_payload_json',
    ]),
  );
  expect(conflictColumns).not.toEqual(
    expect.arrayContaining([
      'observed_at_seq',
      'accepted_at',
      'accepted_by_device_id',
      'accepted_seq',
    ]),
  );

  const result = runMigrationSqlFixture(
    `
db.execute("CREATE TABLE audit_logs (id TEXT PRIMARY KEY)")
apply_steps(payload['steps'])
db.row_factory = sqlite3.Row
print(json.dumps(dict(
  audit_columns=[row[1] for row in db.execute('PRAGMA table_info(audit_logs)')],
  outbox_columns=[row[1] for row in db.execute('PRAGMA table_info(sync_outbox_actions)')],
  sync_columns=[row[1] for row in db.execute('PRAGMA table_info(workplace_sync_states)')],
  conflict_columns=[row[1] for row in db.execute('PRAGMA table_info(sync_conflicts)')],
  triggers=[row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='trigger' AND tbl_name IN ('workplace_sync_states', 'sync_outbox_actions', 'sync_entity_revisions', 'sync_conflicts')")],
  indexes=[row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='index'")]
)))
`,
    { steps: migration?.steps },
  );

  expect(result.status).toBe(0);
  expect(result.stderr).toBe('');
  const data = JSON.parse(result.stdout);
  expect(data.audit_columns).toEqual(
    expect.arrayContaining(['acting_user_id', 'origin_device_id']),
  );
  expect(data.outbox_columns).not.toContain('action_id');
  expect(data.sync_columns).toContain('pending_publish_id');
  expect(data.sync_columns).toContain('pending_publish_snapshot_json');
  expect(data.sync_columns).not.toContain('cloud_incarnation_id');
  expect(data.sync_columns).not.toContain('pending_publish_json');
  expect(data.conflict_columns).toContain('proposed_payload_json');
  expect(data.triggers).toEqual([]);
  expect(data.indexes).not.toContain('idx_sync_outbox_actions_wp_action');
  expect(data.indexes).not.toContain('idx_sync_conflicts_wp_action');
});

test('v43 preserves every v42 sync state column and legacy rows with unknown owners', () => {
  const v42 = migrations.sortedMigrations.find(item => item.toVersion === 42);
  const v43 = migrations.sortedMigrations.find(item => item.toVersion === 43);
  const result = runMigrationSqlFixture(
    `
db.execute("CREATE TABLE audit_logs (id TEXT PRIMARY KEY)")
apply_steps(payload['v42'])
before = [row[1] for row in db.execute('PRAGMA table_info(workplace_sync_states)')]
db.execute("INSERT INTO workplace_sync_states (id, workplace_id, cloud_workplace_id, pending_publish_id, sync_mode, last_accepted_checkpoint) VALUES ('wp', 'wp', 'cloud', 'pending', 'automatic', 7)")
apply_steps(payload['v43'])
after = [row[1] for row in db.execute('PRAGMA table_info(workplace_sync_states)')]
row = db.execute("SELECT cloud_workplace_id, pending_publish_id, last_accepted_checkpoint, cloud_account_user_id FROM workplace_sync_states WHERE id = 'wp'").fetchone()
print(json.dumps(dict(before=before, after=after, row=row)))
`,
    { v42: v42?.steps, v43: v43?.steps },
  );
  expect(result.status).toBe(0);
  const data = JSON.parse(result.stdout);
  expect(data.before).not.toContain('cloud_account_user_id');
  expect(data.after).toEqual([...data.before, 'cloud_account_user_id']);
  expect(data.row).toEqual(['cloud', 'pending', 7, null]);
  const current = SYNC_TABLES.find(table => table.name === 'workplace_sync_states')!;
  expect(data.before.slice(3).sort()).toEqual(
    current.columns
      .map(column => column.name)
      .filter(name => name !== 'cloud_account_user_id')
      .sort(),
  );
});
