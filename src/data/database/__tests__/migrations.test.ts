import { journalPersistenceService } from '@/src/services/journal/JournalPersistenceService';
import { AccountType, TransactionType } from '@/src/types/enums';
import { WorkplaceId } from '@/src/types/ids';

import type { AppSchema } from '@nozbe/watermelondb';
import { database } from '@/src/data/database/Database';
import { schema } from '@/src/data/database/schema';
import { migrations } from '@/src/data/database/migrations';
import { workplaceRepository } from '@/src/data/repositories/WorkplaceRepository';

import { accountQueryRepository, accountWriteRepository } from '@/src/data/repositories/account';
import { transactionQueryRepository } from '@/src/data/repositories/transaction';
import { prepareAccountFieldUpdate } from '@/src/services/accounts/accountHierarchyCommands';
import { balanceReadService } from '@/src/services/balance/balanceReadService';
import { rebuildQueueService } from '@/src/services/RebuildQueueService';
import { foldBalances } from '@/src/domain/accounting/BalanceEffects';
import { resetDatabase } from '@/src/testing/resetDatabase';

import { runMigrationSqlFixture } from './migrationSqlHarness';

const LOKI_SCHEMA_VERSION_KEY = '_loki_schema_version';
const EXPECTED_SCHEMA_VERSION = 43;

function assertSchemaStructureMatches(actual: AppSchema, expected: AppSchema): void {
  expect(actual.version).toBe(expected.version);
  expect(Object.keys(actual.tables).sort()).toEqual(Object.keys(expected.tables).sort());

  for (const tableName of Object.keys(expected.tables)) {
    const expectedColumns = expected.tables[tableName].columnArray.map(c => c.name).sort();
    const actualColumns = actual.tables[tableName].columnArray.map(c => c.name).sort();
    expect(actualColumns).toEqual(expectedColumns);
  }
}

describe('database migrations (LokiJS)', () => {
  it('upgrades v39 with People tables and the settlement intent date in one v40 migration', () => {
    for (const table of ['people', 'person_accounts', 'open_items', 'settlement_allocations']) {
      expect(schema.tables[table]).toBeDefined();
    }
    const v40Migration = migrations.sortedMigrations.find(step => step.toVersion === 40);
    expect(v40Migration).toBeDefined();
    expect(v40Migration?.steps.filter(step => step.type === 'create_table')).toHaveLength(4);
    expect(v40Migration?.steps).toContainEqual(
      expect.objectContaining({
        type: 'add_columns',
        table: 'balance_rebuild_intents',
        columns: [
          expect.objectContaining({
            name: 'people_settlement_journal_date',
            type: 'number',
            isOptional: true,
          }),
        ],
      }),
    );

    const result = runMigrationSqlFixture(
      `
create_table('balance_rebuild_intents', payload['balance_rebuild_intent_columns'])
apply_steps(payload['steps'])
db.execute("INSERT INTO people (id, name, notes, color, created_at, updated_at, workplace_id) VALUES ('p1', 'Pri', 'Roommate', '#2563EB', 1, 2, 'wp1')")
db.row_factory = sqlite3.Row
print(json.dumps(dict(
  person=dict(db.execute('SELECT * FROM people').fetchone()),
  intent_columns=[row[1] for row in db.execute('PRAGMA table_info(balance_rebuild_intents)')],
)))
`,
      {
        steps: v40Migration?.steps,
        balance_rebuild_intent_columns: schema.tables.balance_rebuild_intents.columnArray.filter(
          column => column.name !== 'people_settlement_journal_date',
        ),
      },
    );
    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    expect(JSON.parse(result.stdout)).toMatchObject({
      person: {
        id: 'p1',
        name: 'Pri',
        notes: 'Roommate',
        icon: null,
        color: '#2563EB',
        default_currency_code: null,
        payment_handle: null,
        phone: null,
        email: null,
        is_pinned: null,
      },
      intent_columns: expect.arrayContaining([
        'account_id',
        'from_date',
        'revision',
        'created_at',
        'updated_at',
        'workplace_id',
        'people_settlement_journal_date',
      ]),
    });
  });

  it('upgrades v40 through v42 with settings, budget backfill, and sync tables while preserving existing rows', () => {
    expect(
      migrations.sortedMigrations.map(step => step.toVersion).filter(version => version > 40),
    ).toEqual([41, 42, 43]);
    const v41 = migrations.sortedMigrations.find(step => step.toVersion === 41);
    const v42 = migrations.sortedMigrations.find(step => step.toVersion === 42);
    expect(v42?.steps.filter(step => step.type === 'create_table')).toHaveLength(4);
    const result = runMigrationSqlFixture(
      `
db.execute("CREATE TABLE workplaces (id TEXT PRIMARY KEY, name TEXT)")
db.execute("CREATE TABLE audit_logs (id TEXT PRIMARY KEY)")
db.execute("CREATE TABLE people (id TEXT PRIMARY KEY, name TEXT)")
db.execute("INSERT INTO people VALUES ('p1', 'Pri')")
db.execute("CREATE TABLE budgets (id TEXT PRIMARY KEY, interval_type TEXT, interval_n REAL)")
db.execute("INSERT INTO budgets VALUES ('blank', NULL, NULL), ('empty', '  ', 0), ('weekly', 'WEEKLY', 2)")
apply_steps(payload['v41'])
apply_steps(payload['v42'])
names = [r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type IN ('table', 'index', 'trigger')")]
workplace_columns = [r[1] for r in db.execute("PRAGMA table_info(workplaces)")]
audit_columns = [r[1] for r in db.execute("PRAGMA table_info(audit_logs)")]
people = db.execute("SELECT * FROM people").fetchall()
outbox_columns = [row[1] for row in db.execute("pragma table_info(sync_outbox_actions)")]
conflict_columns = [row[1] for row in db.execute("pragma table_info(sync_conflicts)")]
budgets = [dict(zip(('id', 'interval_type', 'interval_n'), row)) for row in db.execute("SELECT id, interval_type, interval_n FROM budgets ORDER BY id")]
sync_columns = [r[1] for r in db.execute("PRAGMA table_info(workplace_sync_states)")]
print(json.dumps(dict(names=names, workplace_columns=workplace_columns, audit_columns=audit_columns, people=people, sync_columns=sync_columns, outbox_columns=outbox_columns, conflict_columns=conflict_columns, budgets=budgets)))
`,
      { v41: v41?.steps, v42: v42?.steps },
    );
    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    expect(JSON.parse(result.stdout)).toMatchObject({
      names: expect.arrayContaining([
        'workplace_sync_states',
        'sync_outbox_actions',
        'sync_entity_revisions',
        'sync_conflicts',
        'idx_workplace_sync_states_workplace',
        'idx_sync_outbox_actions_wp_seq',
        'idx_sync_outbox_actions_wp_status_seq',
        'idx_sync_entity_revisions_wp_aggregate',
        'idx_sync_conflicts_wp_status',
      ]),
      workplace_columns: expect.arrayContaining(['settings_json']),
      audit_columns: expect.arrayContaining(['acting_user_id', 'origin_device_id']),
      people: [['p1', 'Pri']],
      sync_columns: expect.arrayContaining([
        'cloud_deletion_expires_at',
        'pending_publish_id',
        'pending_publish_snapshot_json',
      ]),
    });
    const columns = JSON.parse(result.stdout);
    expect(columns.outbox_columns).toEqual(expect.arrayContaining(['action_payload_json']));
    expect(columns.outbox_columns).not.toContain('audit_events_json');
    expect(columns.conflict_columns).toEqual(expect.arrayContaining(['replacement_action_id']));
    expect(columns.sync_columns).not.toEqual(
      expect.arrayContaining([
        'cloud_device_enrollment_id',
        'cloud_deletion_requested_at',
        'cloud_incarnation_id',
        'pending_publish_json',
      ]),
    );
    expect(columns.outbox_columns).not.toEqual(
      expect.arrayContaining(['last_attempt_at', 'server_accepted_at', 'client_edited_at']),
    );
    expect(columns.conflict_columns).toEqual(
      expect.arrayContaining(['replacement_action_id', 'proposed_deleted']),
    );
    expect(columns.conflict_columns).not.toEqual(
      expect.arrayContaining([
        'observed_at_seq',
        'accepted_at',
        'accepted_by_device_id',
        'accepted_seq',
      ]),
    );
    expect(columns.budgets).toEqual([
      { id: 'blank', interval_type: 'MONTHLY', interval_n: 1 },
      { id: 'empty', interval_type: 'MONTHLY', interval_n: 1 },
      { id: 'weekly', interval_type: 'WEEKLY', interval_n: 2 },
    ]);
  });

  const workplaceId = 'wp-migration-test' as WorkplaceId;

  beforeEach(async () => {
    await resetDatabase();
  }, 30000);

  afterAll(() => {
    rebuildQueueService.stop();
  });

  it('boots at the current schema version', () => {
    expect(schema.version).toBe(EXPECTED_SCHEMA_VERSION);
    expect(database.schema.version).toBe(EXPECTED_SCHEMA_VERSION);
  });

  it('after unsafeResetDatabase, persisted schema matches schema.ts', async () => {
    assertSchemaStructureMatches(database.schema, schema);

    const persistedVersion = await database.adapter.getLocal(LOKI_SCHEMA_VERSION_KEY);
    expect(Number(persistedVersion)).toBe(EXPECTED_SCHEMA_VERSION);
  });

  it('starts a current-schema install with no Workplace rows', async () => {
    expect(await workplaceRepository.findAll()).toHaveLength(0);
  });

  it('keeps the v23 Personal backfill for legacy upgrades', () => {
    const v23 = migrations.sortedMigrations.find(migration => migration.toVersion === 23);
    const workplaceInsert = v23?.steps.find(
      step => step.type === 'sql' && step.sql.includes('INSERT INTO workplaces'),
    );

    expect(workplaceInsert).toBeDefined();
    expect((workplaceInsert as { sql: string }).sql).toContain("'Personal workplace'");
    expect((workplaceInsert as { sql: string }).sql).toContain(
      'WHERE (SELECT COUNT(*) FROM workplaces) = 0',
    );
  });

  it('supports journal + transaction writes and balance fold after reset', async () => {
    const cash = await accountWriteRepository.create({
      name: 'Cash',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      workplaceId,
    });
    const expense = await accountWriteRepository.create({
      name: 'Food',
      accountType: AccountType.EXPENSE,
      currencyCode: 'USD',
      workplaceId,
    });

    await journalPersistenceService.put(
      {
        description: 'Migration smoke expense',
        journalDate: Date.UTC(2024, 0, 15, 12, 0, 0),
        currencyCode: 'USD',
        transactions: [
          {
            accountId: cash.id,
            amount: 40,
            transactionType: TransactionType.CREDIT,
          },
          {
            accountId: expense.id,
            amount: 40,
            transactionType: TransactionType.DEBIT,
          },
        ],
      },
      workplaceId,
    );

    await rebuildQueueService.flush();

    const cashTransactions = await transactionQueryRepository.findByAccountsAndDateRange(
      workplaceId,
      [cash.id],
      0,
      Number.MAX_SAFE_INTEGER,
    );
    expect(cashTransactions).toHaveLength(1);
    const { final: foldedCashBalance } = foldBalances(0, [
      {
        amount: cashTransactions[0].amount,
        accountType: AccountType.ASSET,
        transactionType: cashTransactions[0].transactionType,
      },
    ]);
    expect(foldedCashBalance).toBe(-40);

    const cashBalance = await balanceReadService.getAccountBalance(cash.id, workplaceId);
    expect(cashBalance.balance).toBe(-40);

    const expenseBalance = await balanceReadService.getAccountBalance(expense.id, workplaceId);
    expect(expenseBalance.balance).toBe(40);
  });

  it('supports persisting and reading custom account color (v31 schema)', async () => {
    const coloredAccount = await accountWriteRepository.create({
      name: 'Custom Colored Asset',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      workplaceId,
      color: '#3B82F6',
    });

    expect(coloredAccount.color).toBe('#3B82F6');
    const fetched = await accountQueryRepository.find(workplaceId, coloredAccount.id);
    expect(fetched?.color).toBe('#3B82F6');
  });

  it('clears custom color when updated back to auto (empty string)', async () => {
    const coloredAccount = await accountWriteRepository.create({
      name: 'Red Asset',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      workplaceId,
      color: '#F87171',
    });

    const prepared = await prepareAccountFieldUpdate(workplaceId, coloredAccount.id, {
      color: '',
    });

    const updated = await accountWriteRepository.update(
      coloredAccount,
      prepared.updatePayload,
      workplaceId,
    );

    expect(updated.account.color).toBe('');
    const fetched = await accountQueryRepository.find(workplaceId, coloredAccount.id);
    expect(fetched?.color).toBe('');
  });
});
