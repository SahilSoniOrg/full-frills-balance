import type { SupabaseClient } from '@supabase/supabase-js';
import { database } from '@/src/data/database/Database';
import Account from '@/src/data/models/Account';
import AuditLog from '@/src/data/models/AuditLog';
import BalanceRebuildIntent from '@/src/data/models/BalanceRebuildIntent';
import Budget from '@/src/data/models/Budget';
import BudgetScope from '@/src/data/models/BudgetScope';
import Journal from '@/src/data/models/Journal';
import SyncEntityRevision from '@/src/data/models/SyncEntityRevision';
import Transaction from '@/src/data/models/Transaction';
import Workplace from '@/src/data/models/Workplace';
import WorkplaceSyncState from '@/src/data/models/WorkplaceSyncState';
import { syncConflictRepository } from '@/src/data/repositories/SyncConflictRepository';
import { syncOutboxRepository } from '@/src/data/repositories/SyncOutboxRepository';
import { syncPullApplyRepository } from '@/src/data/repositories/SyncPullApplyRepository';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { Q } from '@nozbe/watermelondb';
import {
  AccountSubtype,
  AccountType,
  AuditAction,
  JournalDisplayType,
  JournalStatus,
  TransactionType,
} from '@/src/types/enums';
import {
  asAccountId,
  asBudgetId,
  asJournalId,
  asPlannedPaymentId,
  asWorkplaceId,
} from '@/src/types/ids';
import { CloudAuthService } from '../CloudAuthService';
import {
  SYNC_CONTRACT_VERSION,
  type CloudUserId,
  type DeviceEnrollment,
  type DeviceEnrollmentId,
  type SyncPullChangeEntry,
} from '../contracts';
import { formatSyncAggregateKey, parseSyncActionId } from '../outboxContracts';
import { WorkplaceIncrementalSyncService } from '../WorkplaceIncrementalSyncService';

jest.mock('@/src/services/RebuildQueueService', () => ({
  rebuildQueueService: {
    start: jest.fn(() => () => {}),
    flush: jest.fn().mockResolvedValue(undefined),
  },
}));

const NOW = 1796300000000;
const WP_ID = asWorkplaceId('11111111-1111-4111-8111-111111111111');
const USER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' as CloudUserId;
const DEVICE_A = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' as DeviceEnrollmentId;
const DEVICE_B = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' as DeviceEnrollmentId;
const ACC_BANK = asAccountId('acc-bank-1');
const ACC_FOOD = asAccountId('acc-food-1');
const JRN_EXISTING = asJournalId('jrn-existing-1');
const JRN_A = asJournalId('jrn-device-a-1');
const JRN_B = asJournalId('jrn-device-b-1');
const PLAN_1 = asPlannedPaymentId('plan-rent-1');
const OCCURRENCE_DAY = 1796256000000;

const ENROLLMENT_A: DeviceEnrollment = {
  userId: USER_A,
  deviceId: DEVICE_A,
  installationKey: '12121212-1212-4121-8121-121212121212',
  platform: 'ios',
  enrolledAt: '2026-12-01T00:00:00Z',
  isNew: false,
};

function makeJournalPayload(
  id: string,
  description: string,
  amount: number,
  plannedPaymentId: string | null = null,
) {
  return {
    id,
    workplaceId: WP_ID,
    journalDate: NOW,
    description,
    notes: null,
    currencyCode: 'INR',
    status: JournalStatus.POSTED,
    originalJournalId: null,
    reversingJournalId: null,
    plannedPaymentId,
    totalAmount: amount,
    transactionCount: 2,
    displayType: JournalDisplayType.EXPENSE,
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
  };
}

function makeTxPair(journalId: string, amount: number, prefix: string) {
  return [
    {
      id: `${prefix}-1`,
      workplaceId: WP_ID,
      journalId,
      accountId: ACC_FOOD,
      amount,
      transactionType: TransactionType.DEBIT,
      currencyCode: 'INR',
      transactionDate: NOW,
      notes: null,
      exchangeRate: null,
      createdAt: NOW,
      updatedAt: NOW,
      deletedAt: null,
    },
    {
      id: `${prefix}-2`,
      workplaceId: WP_ID,
      journalId,
      accountId: ACC_BANK,
      amount,
      transactionType: TransactionType.CREDIT,
      currencyCode: 'INR',
      transactionDate: NOW,
      notes: null,
      exchangeRate: null,
      createdAt: NOW,
      updatedAt: NOW,
      deletedAt: null,
    },
  ];
}

function makeAudit(id: string, entityId: string) {
  return {
    id,
    workplaceId: WP_ID,
    entityType: 'journal',
    entityId,
    action: AuditAction.CREATE,
    changes: JSON.stringify({ schemaVersion: 2, action: 'CREATE' }),
    timestamp: NOW,
    createdAt: NOW,
    source: 'app',
    eventType: 'journal.created',
    correlationId: null,
  };
}

interface StoredReceipt {
  result: Record<string, unknown>;
}

/**
 * In-memory simulator of the Postgres PR 5 push_workplace_actions and pull_workplace_changes RPCs.
 */
class MockIncrementalSyncServer {
  checkpoint = 1;
  revisions = new Map<string, number>([
    [`workplace:${WP_ID}`, 1],
    [`account:${ACC_BANK}`, 1],
    [`account:${ACC_FOOD}`, 1],
    [`journal:${JRN_EXISTING}`, 1],
  ]);
  events: SyncPullChangeEntry[] = [];
  receipts = new Map<string, StoredReceipt>();
  postedOccurrences = new Map<string, string>(); // `${planId}:${occDay}` -> journalId
  dropNextPushResponse = false;
  unsupportedContract = false;
  missingSeqStatus: 'applied' | 'duplicate_idempotent' | null = null;

  pushCalls = 0;
  pullCalls = 0;

  pushRaw(
    originDeviceId: DeviceEnrollmentId,
    actions: {
      actionId: string;
      kind: string;
      clientEditedAt: number;
      baseRevisions: Record<string, number | null>;
      dependencies: string[];
      payload: Record<string, unknown>;
      auditEvents: { id: string }[];
    }[],
  ) {
    const results: Record<string, unknown>[] = [];
    for (const action of actions) {
      const existingReceipt = this.receipts.get(action.actionId);
      if (existingReceipt) {
        results.push({ ...existingReceipt.result, status: 'duplicate_idempotent' });
        continue;
      }

      // Check dependencies
      const missingDep = action.dependencies.find(dep => !this.revisions.has(dep));
      if (missingDep) {
        results.push({
          actionId: action.actionId,
          status: 'rejected_dependency',
          missingDependency: missingDep,
          errorCode: 'MISSING_DEPENDENCY',
          errorMessage: `Missing dependency: ${missingDep}`,
        });
        continue;
      }

      // Check baseRevisions
      let conflictResult: Record<string, unknown> | null = null;
      for (const [key, expected] of Object.entries(action.baseRevisions)) {
        const current = this.revisions.get(key) ?? null;
        if (current !== null && expected !== current) {
          const [entityType, entityId] = key.split(':');
          conflictResult = {
            actionId: action.actionId,
            status: 'conflict',
            conflict: {
              conflictId: `cnf-${action.actionId.slice(0, 8)}`,
              actionId: action.actionId,
              workplaceId: WP_ID,
              aggregateKey: key,
              entityType,
              entityId,
              conflictReason: 'revision_mismatch',
              acceptedRevision: current,
              acceptedSeq: this.checkpoint,
              acceptedAt: NOW,
              acceptedByDeviceId: DEVICE_B,
              acceptedState: { revision: current },
              proposedBaseRevision: expected,
              proposedActionKind: action.kind,
            },
          };
          break;
        }
      }
      if (conflictResult) {
        results.push(conflictResult);
        continue;
      }

      // Check Planned Payment occurrence uniqueness
      if (action.kind === 'planned_payment.occurrence_settle') {
        const planId = String(action.payload.plannedPaymentId);
        const occDay = Number(action.payload.occurrenceDay);
        const journal = action.payload.journal as { id: string; status: string } | null;
        if (journal && journal.status === 'POSTED') {
          const occKey = `${planId}:${occDay}`;
          const existingJrnId = this.postedOccurrences.get(occKey);
          if (existingJrnId && existingJrnId !== journal.id) {
            results.push({
              actionId: action.actionId,
              status: 'conflict',
              conflict: {
                conflictId: `cnf-occ-${action.actionId.slice(0, 8)}`,
                actionId: action.actionId,
                workplaceId: WP_ID,
                aggregateKey: `journal:${existingJrnId}`,
                entityType: 'journal',
                entityId: existingJrnId,
                conflictReason: 'planned_occurrence_diverged',
                acceptedRevision: this.revisions.get(`journal:${existingJrnId}`) ?? 1,
                acceptedSeq: this.checkpoint,
                acceptedAt: NOW,
                acceptedByDeviceId: DEVICE_B,
                acceptedState: { journal: { id: existingJrnId, status: 'POSTED' } },
                proposedBaseRevision: null,
                proposedActionKind: action.kind,
              },
            });
            continue;
          }
          this.postedOccurrences.set(occKey, journal.id);
        }
      }

      this.checkpoint += 1;
      const serverSeq = this.checkpoint;
      const newRevisions: Record<string, number> = {};
      const entities: Record<string, unknown> = {};
      const tombstones: unknown[] = [];

      if (action.kind === 'journal.upsert' || action.kind === 'planned_payment.occurrence_settle') {
        const journal = action.payload.journal as { id: string } | null;
        if (journal) {
          const key = `journal:${journal.id}`;
          const rev = (this.revisions.get(key) ?? 0) + 1;
          this.revisions.set(key, rev);
          newRevisions[key] = rev;
          entities.journals = [journal];
        }
        entities.transactions = action.payload.transactions ?? [];
      } else if (action.kind === 'budget.delete') {
        const tomb = action.payload.tombstone as { entityId: string };
        const key = `budget:${tomb.entityId}`;
        const rev = (this.revisions.get(key) ?? 0) + 1;
        this.revisions.set(key, rev);
        newRevisions[key] = rev;
        tombstones.push(tomb);
      }

      this.events.push({
        serverSeq,
        actionId: action.actionId,
        kind: action.kind,
        actingUserId: USER_A,
        originDeviceId,
        clientEditedAt: action.clientEditedAt,
        serverAcceptedAt: NOW + serverSeq,
        revisions: newRevisions,
        entities,
        tombstones,
        auditLogs: action.auditEvents,
      });

      const res = {
        actionId: action.actionId,
        status: 'applied',
        serverSeq,
        serverAcceptedAt: NOW + serverSeq,
        actingUserId: USER_A,
        newRevisions,
        acceptedAuditIds: action.auditEvents.map(a => a.id),
      };
      this.receipts.set(action.actionId, { result: res });
      results.push(res);
    }
    return results;
  }

  createClient(): SupabaseClient {
    return {
      auth: {
        getSession: jest.fn(async () => ({
          data: { session: { user: { id: USER_A } } },
          error: null,
        })),
      },
      rpc: jest.fn(async (name: string, args: Record<string, unknown> = {}) => {
        if (this.unsupportedContract) {
          return { data: null, error: { message: 'CONTRACT_VERSION_UNSUPPORTED' } };
        }
        if (name === 'push_workplace_actions') {
          this.pushCalls++;
          const actions = args.p_actions as Parameters<MockIncrementalSyncServer['pushRaw']>[1];
          const results = this.missingSeqStatus
            ? actions.map(action => ({ actionId: action.actionId, status: this.missingSeqStatus }))
            : this.pushRaw(args.p_origin_device_id as DeviceEnrollmentId, actions);
          if (this.dropNextPushResponse) {
            this.dropNextPushResponse = false;
            return { data: null, error: { message: 'Network timeout after server commit' } };
          }
          return {
            data: {
              contractVersion: SYNC_CONTRACT_VERSION,
              workplaceId: WP_ID,
              results,
            },
            error: null,
          };
        }
        if (name === 'pull_workplace_changes') {
          this.pullCalls++;
          const afterSeq = Number(args.p_after_seq ?? 0);
          const limit = Number(args.p_limit ?? 100);
          const matching = this.events.filter(e => e.serverSeq > afterSeq);
          const page = matching.slice(0, limit);
          const hasMore = matching.length > limit;
          const nextSeq = page.length > 0 ? page[page.length - 1].serverSeq : afterSeq;
          return {
            data: {
              contractVersion: SYNC_CONTRACT_VERSION,
              workplaceId: WP_ID,
              fromSeq: afterSeq,
              nextSeq,
              hasMore,
              latestServerSeq: this.checkpoint,
              entries: page,
            },
            error: null,
          };
        }
        return { data: null, error: { message: `Unknown RPC ${name}` } };
      }),
    } as unknown as SupabaseClient;
  }
}

async function seedSyncedLocalWorkplace(checkpoint = 1) {
  await database.write(async () => {
    await database.batch(
      database.get<Workplace>('workplaces').prepareCreate(row => {
        row._raw.id = WP_ID;
        row.name = 'Personal';
        row.icon = 'briefcase';
        row.defaultCurrencyCode = 'INR';
      }),
      database.get<Account>('accounts').prepareCreate(row => {
        row._raw.id = ACC_BANK;
        row.workplaceId = WP_ID;
        row.name = 'Bank';
        row.accountType = AccountType.ASSET;
        row.accountSubtype = AccountSubtype.BANK_CHECKING;
        row.currencyCode = 'INR';
      }),
      database.get<Account>('accounts').prepareCreate(row => {
        row._raw.id = ACC_FOOD;
        row.workplaceId = WP_ID;
        row.name = 'Food';
        row.accountType = AccountType.EXPENSE;
        row.accountSubtype = AccountSubtype.OTHER;
        row.currencyCode = 'INR';
      }),
      database.get<Journal>('journals').prepareCreate(row => {
        row._raw.id = JRN_EXISTING;
        row.workplaceId = WP_ID;
        row.journalDate = NOW - 1000;
        row.description = 'Initial Coffee';
        row.currencyCode = 'INR';
        row.status = JournalStatus.POSTED;
        row.totalAmount = 100;
        row.transactionCount = 2;
        row.displayType = JournalDisplayType.EXPENSE;
      }),
      database.get<WorkplaceSyncState>('workplace_sync_states').prepareCreate(row => {
        row._raw.id = WP_ID;
        row.workplaceId = WP_ID;
        row.cloudWorkplaceId = WP_ID;
        row.cloudDeviceEnrollmentId = DEVICE_A;
        row.syncMode = 'automatic';
        row.contractVersion = SYNC_CONTRACT_VERSION;
        row.lastAcceptedCheckpoint = checkpoint;
      }),
      database.get<SyncEntityRevision>('sync_entity_revisions').prepareCreate(row => {
        row._raw.id = `${WP_ID}:journal:${JRN_EXISTING}`;
        row.workplaceId = WP_ID;
        row.aggregateKey = `journal:${JRN_EXISTING}`;
        row.entityType = 'journal';
        row.entityId = JRN_EXISTING;
        row.revision = 1;
        row.serverSeq = 1;
      }),
    );
  });
}

describe('WorkplaceIncrementalSyncService (PR 5)', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    await database.write(async () => {
      await database.unsafeResetDatabase();
    });
  });

  it('exchanges distinct offline edits between two clients exactly once, stages balance rebuild intents, and advances checkpoint', async () => {
    await seedSyncedLocalWorkplace(1);
    const server = new MockIncrementalSyncServer();

    // Device B pushes an offline journal first (serverSeq = 2)
    const actionBId = parseSyncActionId('018f7c30-0001-7000-8000-000000000001');
    server.pushRaw(DEVICE_B, [
      {
        actionId: actionBId,
        kind: 'journal.upsert',
        clientEditedAt: NOW,
        baseRevisions: { [`journal:${JRN_B}`]: null },
        dependencies: [`account:${ACC_BANK}`, `account:${ACC_FOOD}`],
        payload: {
          journal: makeJournalPayload(JRN_B, 'Device B Lunch', 400),
          transactions: makeTxPair(JRN_B, 400, 'tx-b'),
          journalMetadata: null,
          openItems: [],
          settlementAllocations: [],
          inboxRecords: [],
        },
        auditEvents: [makeAudit('aud-b-1', JRN_B)],
      },
    ]);

    // Device A queues its own independent offline journal
    const actionAId = parseSyncActionId('018f7c30-0002-7000-8000-000000000002');
    await syncOutboxRepository.enqueue({
      workplaceId: WP_ID,
      actionId: actionAId,
      kind: 'journal.upsert',
      primaryAggregateKey: formatSyncAggregateKey('journal', JRN_A),
      baseRevisions: { [formatSyncAggregateKey('journal', JRN_A)]: null },
      dependencies: [
        formatSyncAggregateKey('account', ACC_BANK),
        formatSyncAggregateKey('account', ACC_FOOD),
      ],
      payload: {
        journal: makeJournalPayload(JRN_A, 'Device A Dinner', 600),
        transactions: makeTxPair(JRN_A, 600, 'tx-a'),
        journalMetadata: null,
        openItems: [],
        settlementAllocations: [],
        inboxRecords: [],
      },
      auditEvents: [makeAudit('aud-a-1', JRN_A)],
    });

    const client = server.createClient();
    const service = new WorkplaceIncrementalSyncService(client, new CloudAuthService(client));

    const result = await service.syncWorkplace(WP_ID, {
      enrollment: ENROLLMENT_A,
      allowGatedUpload: true,
    });

    expect(result.pushedAppliedCount).toBe(1);
    expect(result.pulledEntryCount).toBe(2);
    expect(result.checkpoint).toBe(3);

    // Device A now has Device B's journal, transactions, audit log, rebuild intents, and checkpoint 3
    const journals = await database.get<Journal>('journals').query().fetch();
    expect(journals.map(j => j.id)).toContain(JRN_B);
    const txs = await database.get<Transaction>('transactions').query().fetch();
    expect(txs.map(t => t.id)).toEqual(expect.arrayContaining(['tx-b-1', 'tx-b-2']));
    const audits = await database.get<AuditLog>('audit_logs').query().fetch();
    expect(audits.map(a => a.id)).toContain('aud-b-1');
    const intents = await database
      .get<BalanceRebuildIntent>('balance_rebuild_intents')
      .query()
      .fetch();
    expect(intents.map(i => i.accountId)).toEqual(expect.arrayContaining([ACC_BANK, ACC_FOOD]));

    const state = await workplaceSyncStateRepository.findState(WP_ID);
    expect(state?.lastAcceptedCheckpoint).toBe(3);
    // Applied outbox action pruned up to checkpoint
    expect(await syncOutboxRepository.listActions(WP_ID)).toHaveLength(0);
  });

  it.each(['applied', 'duplicate_idempotent'] as const)(
    'requeues a %s result missing its server sequence',
    async status => {
      await seedSyncedLocalWorkplace(1);
      const server = new MockIncrementalSyncServer();
      server.missingSeqStatus = status;
      const actionId = parseSyncActionId('018f7c30-0003-7000-8000-000000000003');
      await syncOutboxRepository.enqueue({
        workplaceId: WP_ID,
        actionId,
        kind: 'journal.upsert',
        primaryAggregateKey: formatSyncAggregateKey('journal', JRN_A),
        baseRevisions: { [formatSyncAggregateKey('journal', JRN_A)]: null },
        dependencies: [
          formatSyncAggregateKey('account', ACC_BANK),
          formatSyncAggregateKey('account', ACC_FOOD),
        ],
        payload: {
          journal: makeJournalPayload(JRN_A, 'Coffee', 150),
          transactions: makeTxPair(JRN_A, 150, 'tx-missing'),
          journalMetadata: null,
          openItems: [],
          settlementAllocations: [],
          inboxRecords: [],
        },
        auditEvents: [],
      });
      const client = server.createClient();
      const service = new WorkplaceIncrementalSyncService(client, new CloudAuthService(client));
      const result = await service.syncWorkplace(WP_ID, {
        enrollment: ENROLLMENT_A,
        allowGatedUpload: true,
        nowMs: NOW,
      });
      expect(result.pushedAppliedCount).toBe(0);
      expect(result.pushedDuplicateCount).toBe(0);
      const actions = await syncOutboxRepository.listActions(WP_ID);
      expect(actions).toHaveLength(1);
      expect(actions[0].status).toBe('pending');
      expect(actions[0].lastErrorCode).toBe('MISSING_SERVER_SEQ');
      expect(actions[0].nextRetryAt).toBeGreaterThan(NOW);
    },
  );

  it('retries after a lost push response without creating a duplicate server action', async () => {
    await seedSyncedLocalWorkplace(1);
    const server = new MockIncrementalSyncServer();
    server.dropNextPushResponse = true;

    const actionId = parseSyncActionId('018f7c30-0003-7000-8000-000000000003');
    await syncOutboxRepository.enqueue({
      workplaceId: WP_ID,
      actionId,
      kind: 'journal.upsert',
      primaryAggregateKey: formatSyncAggregateKey('journal', JRN_A),
      baseRevisions: { [formatSyncAggregateKey('journal', JRN_A)]: null },
      dependencies: [
        formatSyncAggregateKey('account', ACC_BANK),
        formatSyncAggregateKey('account', ACC_FOOD),
      ],
      payload: {
        journal: makeJournalPayload(JRN_A, 'Lost Response Coffee', 150),
        transactions: makeTxPair(JRN_A, 150, 'tx-lost'),
        journalMetadata: null,
        openItems: [],
        settlementAllocations: [],
        inboxRecords: [],
      },
      auditEvents: [makeAudit('aud-lost-1', JRN_A)],
    });

    const client = server.createClient();
    const service = new WorkplaceIncrementalSyncService(client, new CloudAuthService(client));

    // First run: server commits seq 2, response is lost -> action stays pending with backoff
    const first = await service.syncWorkplace(WP_ID, {
      enrollment: ENROLLMENT_A,
      allowGatedUpload: true,
      nowMs: NOW,
    });
    expect(first.pushedAppliedCount).toBe(0);
    expect(server.events).toHaveLength(1);

    // Retry with forceRetry (or after backoff): server returns duplicate_idempotent, no 2nd event
    const retry = await service.syncWorkplace(WP_ID, {
      enrollment: ENROLLMENT_A,
      allowGatedUpload: true,
      forceRetry: true,
      nowMs: NOW + 10_000,
    });
    expect(retry.pushedDuplicateCount + retry.pushedAppliedCount).toBeLessThanOrEqual(1);
    expect(server.events).toHaveLength(1);
    expect(server.checkpoint).toBe(2);
    expect(await syncOutboxRepository.listActions(WP_ID)).toHaveLength(0);
  });

  it('persists a conflict envelope for a stale concurrent edit while unrelated actions still sync', async () => {
    await seedSyncedLocalWorkplace(1);
    const server = new MockIncrementalSyncServer();

    // Device B updates JRN_EXISTING to revision 2 on server
    server.pushRaw(DEVICE_B, [
      {
        actionId: '018f7c30-0004-7000-8000-000000000004',
        kind: 'journal.upsert',
        clientEditedAt: NOW,
        baseRevisions: { [`journal:${JRN_EXISTING}`]: 1 },
        dependencies: [],
        payload: {
          journal: makeJournalPayload(JRN_EXISTING, 'Device B Edited Coffee', 200),
          transactions: makeTxPair(JRN_EXISTING, 200, 'tx-b-edit'),
          journalMetadata: null,
          openItems: [],
          settlementAllocations: [],
          inboxRecords: [],
        },
        auditEvents: [],
      },
    ]);

    // Device A queues (1) a stale edit on JRN_EXISTING (baseRevision 1) and (2) an unrelated new journal JRN_A
    const staleActionId = parseSyncActionId('018f7c30-0005-7000-8000-000000000005');
    const independentActionId = parseSyncActionId('018f7c30-0006-7000-8000-000000000006');

    await syncOutboxRepository.enqueueBatch([
      {
        workplaceId: WP_ID,
        actionId: staleActionId,
        kind: 'journal.upsert',
        primaryAggregateKey: formatSyncAggregateKey('journal', JRN_EXISTING),
        baseRevisions: { [formatSyncAggregateKey('journal', JRN_EXISTING)]: 1 },
        dependencies: [],
        payload: {
          journal: makeJournalPayload(JRN_EXISTING, 'Device A Stale Coffee', 300),
          transactions: makeTxPair(JRN_EXISTING, 300, 'tx-a-stale'),
          journalMetadata: null,
          openItems: [],
          settlementAllocations: [],
          inboxRecords: [],
        },
      },
      {
        workplaceId: WP_ID,
        actionId: independentActionId,
        kind: 'journal.upsert',
        primaryAggregateKey: formatSyncAggregateKey('journal', JRN_A),
        baseRevisions: { [formatSyncAggregateKey('journal', JRN_A)]: null },
        dependencies: [formatSyncAggregateKey('account', ACC_BANK)],
        payload: {
          journal: makeJournalPayload(JRN_A, 'Independent Groceries', 500),
          transactions: makeTxPair(JRN_A, 500, 'tx-a-indep'),
          journalMetadata: null,
          openItems: [],
          settlementAllocations: [],
          inboxRecords: [],
        },
      },
    ]);

    const client = server.createClient();
    const service = new WorkplaceIncrementalSyncService(client, new CloudAuthService(client));

    const result = await service.syncWorkplace(WP_ID, {
      enrollment: ENROLLMENT_A,
      allowGatedUpload: true,
    });

    expect(result.pushedConflictCount).toBe(1);
    expect(result.pushedAppliedCount).toBe(1);

    // Conflict envelope persisted in sync_conflicts with both proposed action and accepted cloud state
    const openConflicts = await syncConflictRepository.listOpenConflicts(WP_ID);
    expect(openConflicts).toHaveLength(1);
    expect(openConflicts[0].actionId).toBe(staleActionId);
    expect(openConflicts[0].conflictReason).toBe('revision_mismatch');
    expect(openConflicts[0].acceptedRevision).toBe(2);
    expect(openConflicts[0].proposedAction).toBeTruthy();

    // Unrelated independent journal synced to server!
    expect(server.events.some(e => e.actionId === independentActionId)).toBe(true);
    // And accepted cloud version of JRN_EXISTING was pulled into local books
    const [jrnExisting] = await database
      .get<Journal>('journals')
      .query()
      .fetch()
      .then(rows => rows.filter(r => r.id === JRN_EXISTING));
    expect(jrnExisting.description).toBe('Device B Edited Coffee');
  });

  it('recovers missed changes from an old checkpoint across multiple pages, applies tombstones, and never overwrites newer unpushed local edits', async () => {
    await seedSyncedLocalWorkplace(1);
    const budgetId = asBudgetId('bdg-1');
    await database.write(async () => {
      await database.batch(
        database.get<Budget>('budgets').prepareCreate(row => {
          row._raw.id = budgetId;
          row.workplaceId = WP_ID;
          row.name = 'Food Budget';
          row.amount = 1000;
          row.currencyCode = 'INR';
          row.startMonth = '2026-12';
          row.intervalType = 'MONTHLY';
          row.intervalN = 1;
          row.active = true;
        }),
        database.get<BudgetScope>('budget_scopes').prepareCreate(row => {
          row._raw.id = 'bs-1';
          row.workplaceId = WP_ID;
          (row._raw as Record<string, unknown>).budget_id = budgetId;
          (row._raw as Record<string, unknown>).account_id = ACC_FOOD;
        }),
      );
    });

    const server = new MockIncrementalSyncServer();
    server.revisions.set(`budget:${budgetId}`, 1);

    // Simulate 2 events on server while Device A was offline/missed Realtime hints:
    // Seq 2: Device A's own earlier action (already applied locally before a newer local edit)
    const ownEarlierActionId = parseSyncActionId('018f7c30-0007-7000-8000-000000000007');
    server.pushRaw(DEVICE_A, [
      {
        actionId: ownEarlierActionId,
        kind: 'journal.upsert',
        clientEditedAt: NOW - 500,
        baseRevisions: { [`journal:${JRN_EXISTING}`]: 1 },
        dependencies: [],
        payload: {
          journal: makeJournalPayload(JRN_EXISTING, 'Older Applied Edit', 120),
          transactions: makeTxPair(JRN_EXISTING, 120, 'tx-old'),
          journalMetadata: null,
          openItems: [],
          settlementAllocations: [],
          inboxRecords: [],
        },
        auditEvents: [makeAudit('aud-dup-1', JRN_EXISTING)],
      },
    ]);
    // Seq 3: Device B hard-deletes budget bdg-1 (tombstone)
    server.pushRaw(DEVICE_B, [
      {
        actionId: '018f7c30-0008-7000-8000-000000000008',
        kind: 'budget.delete',
        clientEditedAt: NOW,
        baseRevisions: { [`budget:${budgetId}`]: 1 },
        dependencies: [],
        payload: {
          tombstone: {
            entityType: 'budget',
            entityId: budgetId,
            workplaceId: WP_ID,
            deletedAt: NOW,
          },
        },
        auditEvents: [],
      },
    ]);

    // Local DB has: ownEarlierActionId marked applied, AND a newer local edit on JRN_EXISTING!
    await syncOutboxRepository.enqueue({
      workplaceId: WP_ID,
      actionId: ownEarlierActionId,
      kind: 'journal.upsert',
      primaryAggregateKey: formatSyncAggregateKey('journal', JRN_EXISTING),
      baseRevisions: { [formatSyncAggregateKey('journal', JRN_EXISTING)]: 1 },
      payload: {
        journal: makeJournalPayload(JRN_EXISTING, 'Older Applied Edit', 120),
        transactions: [],
        journalMetadata: null,
        openItems: [],
        settlementAllocations: [],
        inboxRecords: [],
      },
    });
    await syncOutboxRepository.applyBatchTransitions(WP_ID, [
      {
        kind: 'applied',
        actionId: ownEarlierActionId,
        serverSeq: 2,
        newRevisions: { [`journal:${JRN_EXISTING}`]: 2 },
      },
    ]);
    await database.write(async () => {
      const [jrn] = await database.get<Journal>('journals').query().fetch();
      await jrn.update(row => {
        row.description = 'Newer Unpushed Local Edit';
      });
    });
    const newerActionId = parseSyncActionId('018f7c30-0009-7000-8000-000000000009');
    await syncOutboxRepository.enqueue({
      workplaceId: WP_ID,
      actionId: newerActionId,
      kind: 'journal.upsert',
      primaryAggregateKey: formatSyncAggregateKey('journal', JRN_EXISTING),
      baseRevisions: { [formatSyncAggregateKey('journal', JRN_EXISTING)]: 2 },
      payload: {
        journal: makeJournalPayload(JRN_EXISTING, 'Newer Unpushed Local Edit', 180),
        transactions: makeTxPair(JRN_EXISTING, 180, 'tx-newer'),
        journalMetadata: null,
        openItems: [],
        settlementAllocations: [],
        inboxRecords: [],
      },
    });

    const client = server.createClient();
    const service = new WorkplaceIncrementalSyncService(client, new CloudAuthService(client));

    // Pull with pageSize = 1 to verify multi-page cursor catch-up (without pushing since upload gate is off)
    const result = await service.syncWorkplace(WP_ID, {
      enrollment: ENROLLMENT_A,
      pullPageSize: 1,
    });

    expect(result.pulledEntryCount).toBe(2);
    expect(result.checkpoint).toBe(3);
    // Budget and its scope were tombstoned & removed locally
    expect(await database.get<Budget>('budgets').query().fetch()).toHaveLength(0);
    expect(await database.get<BudgetScope>('budget_scopes').query().fetch()).toHaveLength(0);
    // Newer unpushed local edit on JRN_EXISTING was NOT overwritten by seq 2!
    const [jrn] = await database.get<Journal>('journals').query().fetch();
    expect(jrn.description).toBe('Newer Unpushed Local Edit');
    // Real-user upload gate kept newerActionId pending (not pushed)
    const remainingOutbox = await syncOutboxRepository.listActions(WP_ID);
    expect(remainingOutbox.map(a => a.actionId)).toEqual([newerActionId]);
  });

  it('pauses sync and preserves checkpoint and outbox when server reports unsupported contract version', async () => {
    await seedSyncedLocalWorkplace(5);
    const server = new MockIncrementalSyncServer();
    server.unsupportedContract = true;

    const pendingId = parseSyncActionId('018f7c30-0010-7000-8000-000000000010');
    await syncOutboxRepository.enqueue({
      workplaceId: WP_ID,
      actionId: pendingId,
      kind: 'journal.upsert',
      primaryAggregateKey: formatSyncAggregateKey('journal', JRN_A),
      baseRevisions: { [formatSyncAggregateKey('journal', JRN_A)]: null },
      payload: {
        journal: makeJournalPayload(JRN_A, 'Preserve Me', 99),
        transactions: makeTxPair(JRN_A, 99, 'tx-keep'),
        journalMetadata: null,
        openItems: [],
        settlementAllocations: [],
        inboxRecords: [],
      },
    });

    const client = server.createClient();
    const service = new WorkplaceIncrementalSyncService(client, new CloudAuthService(client));

    const result = await service.syncWorkplace(WP_ID, {
      enrollment: ENROLLMENT_A,
      allowGatedUpload: true,
    });

    expect(result.pausedForUnsupportedContract).toBe(true);
    expect(result.skippedReason).toBe('update_required');

    const state = await workplaceSyncStateRepository.findState(WP_ID);
    expect(state?.syncPausedReason).toBe('update_required');
    expect(state?.lastAcceptedCheckpoint).toBe(5);

    const outbox = await syncOutboxRepository.listActions(WP_ID);
    expect(outbox).toHaveLength(1);
    expect(outbox[0].actionId).toBe(pendingId);
    expect(outbox[0].status).toBe('pending');
  });

  it('prevents two active POSTED journals for the same Planned Payment occurrence by persisting a conflict envelope', async () => {
    await seedSyncedLocalWorkplace(1);
    const server = new MockIncrementalSyncServer();

    // Device B posts occurrence for (WP_ID, PLAN_1, OCCURRENCE_DAY)
    server.pushRaw(DEVICE_B, [
      {
        actionId: '018f7c30-0011-7000-8000-000000000011',
        kind: 'planned_payment.occurrence_settle',
        clientEditedAt: NOW,
        baseRevisions: {},
        dependencies: [],
        payload: {
          plannedPaymentId: PLAN_1,
          occurrenceDay: OCCURRENCE_DAY,
          journal: makeJournalPayload(JRN_B, 'Rent - Device B', 15000, PLAN_1),
          retiredPlannedJournal: null,
          transactions: makeTxPair(JRN_B, 15000, 'tx-rent-b'),
          journalMetadata: null,
          openItems: [],
          settlementAllocations: [],
          inboxRecords: [],
          plannedPayment: null,
        },
        auditEvents: [],
      },
    ]);

    // Device A offline-posts the SAME occurrence with a different journal ID
    const actionAId = parseSyncActionId('018f7c30-0012-7000-8000-000000000012');
    await syncOutboxRepository.enqueue({
      workplaceId: WP_ID,
      actionId: actionAId,
      kind: 'planned_payment.occurrence_settle',
      primaryAggregateKey: formatSyncAggregateKey('journal', JRN_A),
      baseRevisions: {},
      dependencies: [],
      payload: {
        plannedPaymentId: PLAN_1,
        occurrenceDay: OCCURRENCE_DAY,
        journal: makeJournalPayload(JRN_A, 'Rent - Device A', 15500, PLAN_1),
        retiredPlannedJournal: null,
        transactions: makeTxPair(JRN_A, 15500, 'tx-rent-a'),
        journalMetadata: null,
        openItems: [],
        settlementAllocations: [],
        inboxRecords: [],
        plannedPayment: null,
      },
    });

    const client = server.createClient();
    const service = new WorkplaceIncrementalSyncService(client, new CloudAuthService(client));

    const result = await service.syncWorkplace(WP_ID, {
      enrollment: ENROLLMENT_A,
      allowGatedUpload: true,
    });

    expect(result.pushedConflictCount).toBe(1);
    expect(result.pushedAppliedCount).toBe(0);
    expect(server.postedOccurrences.get(`${PLAN_1}:${OCCURRENCE_DAY}`)).toBe(JRN_B);

    const openConflicts = await syncConflictRepository.listOpenConflicts(WP_ID);
    expect(openConflicts).toHaveLength(1);
    expect(openConflicts[0].conflictReason).toBe('planned_occurrence_diverged');
    expect(openConflicts[0].entityId).toBe(JRN_B);
  });

  it('replaces obsolete budget scopes on pull when replaceBudgetScopeBudgetIds is present', async () => {
    await seedSyncedLocalWorkplace(0);
    const budgetId = asBudgetId('bgt-pull-replace-1');
    const oldScopeId = 'bgt-scope-old-1';
    const newScopeId = 'bgt-scope-new-1';

    await syncPullApplyRepository.applyPulledPage({
      workplaceId: WP_ID,
      nextSeq: 1,
      syncedAt: NOW,
      entries: [
        {
          serverSeq: 1,
          actionId: parseSyncActionId('018f7c30-0099-7000-8000-000000000001'),
          actingUserId: USER_A,
          originDeviceId: DEVICE_B,
          kind: 'budget.upsert',
          clientEditedAt: NOW,
          serverAcceptedAt: NOW,
          revisions: { [`budget:${budgetId}`]: 1 },
          entities: {
            budgets: [
              {
                id: budgetId,
                workplaceId: WP_ID,
                name: 'Food',
                amount: 10000,
                currencyCode: 'INR',
                startMonth: '2026-12',
                intervalType: 'MONTH',
                intervalN: 1,
                startDate: NOW,
                recurrenceDay: null,
                recurrenceMonth: null,
                active: true,
                assetAccountIds: [],
                createdAt: NOW,
                updatedAt: NOW,
              },
            ],
            budgetScopes: [
              {
                id: oldScopeId,
                workplaceId: WP_ID,
                budgetId,
                accountId: ACC_FOOD,
                createdAt: NOW,
                updatedAt: NOW,
              },
            ],
          },
          tombstones: [],
          auditLogs: [],
        },
      ],
    });

    await syncPullApplyRepository.applyPulledPage({
      workplaceId: WP_ID,
      nextSeq: 2,
      syncedAt: NOW + 1000,
      entries: [
        {
          serverSeq: 2,
          actionId: parseSyncActionId('018f7c30-0099-7000-8000-000000000002'),
          actingUserId: USER_A,
          originDeviceId: DEVICE_B,
          kind: 'budget.upsert',
          clientEditedAt: NOW + 1000,
          serverAcceptedAt: NOW + 1000,
          revisions: { [`budget:${budgetId}`]: 2 },
          entities: {
            replaceBudgetScopeBudgetIds: [budgetId],
            budgetScopes: [
              {
                id: newScopeId,
                workplaceId: WP_ID,
                budgetId,
                accountId: ACC_BANK,
                createdAt: NOW + 1000,
                updatedAt: NOW + 1000,
              },
            ],
          },
          tombstones: [],
          auditLogs: [],
        },
      ],
    });

    const scopes = await database
      .get<BudgetScope>('budget_scopes')
      .query(Q.where('workplace_id', WP_ID), Q.where('budget_id', budgetId))
      .fetch();
    expect(scopes.map(s => s.id)).toEqual([newScopeId]);
  });
});
