import type { SupabaseClient } from '@supabase/supabase-js';
import { database } from '@/src/data/database/Database';
import Account from '@/src/data/models/Account';
import AccountMatcher from '@/src/data/models/AccountMatcher';
import AuditLog from '@/src/data/models/AuditLog';
import BalanceRebuildIntent from '@/src/data/models/BalanceRebuildIntent';
import Budget from '@/src/data/models/Budget';
import BudgetScope from '@/src/data/models/BudgetScope';
import Journal from '@/src/data/models/Journal';
import OpenItem from '@/src/data/models/OpenItem';
import Person from '@/src/data/models/Person';
import PersonAccount from '@/src/data/models/PersonAccount';
import PlannedPayment from '@/src/data/models/PlannedPayment';
import SettlementAllocation from '@/src/data/models/SettlementAllocation';
import SyncEntityRevision from '@/src/data/models/SyncEntityRevision';
import Transaction from '@/src/data/models/Transaction';
import TransactionInboxRecord from '@/src/data/models/TransactionInboxRecord';
import Workplace from '@/src/data/models/Workplace';
import WorkplaceSettings from '@/src/data/models/WorkplaceSettings';
import WorkplaceSyncState from '@/src/data/models/WorkplaceSyncState';
import { syncConflictRepository } from '@/src/data/repositories/SyncConflictRepository';
import { syncOutboxRepository } from '@/src/data/repositories/SyncOutboxRepository';
import { syncPullApplyRepository } from '@/src/data/repositories/SyncPullApplyRepository';
import {
  AccountSubtype,
  AccountType,
  AuditAction,
  type AuditEntityType,
  InboxParseStatus,
  InboxProcessingStatus,
  JournalDisplayType,
  JournalStatus,
  PlannedPaymentInterval,
  PlannedPaymentStatus,
  TransactionDirection,
  TransactionType,
} from '@/src/types/enums';
import {
  asAccountId,
  asBudgetId,
  asJournalId,
  asOpenItemId,
  asPersonAccountId,
  asPersonId,
  asPlannedPaymentId,
  asSettlementAllocationId,
  asTransactionId,
  asWorkplaceId,
} from '@/src/types/ids';
import { Model, Q } from '@nozbe/watermelondb';
import { CloudAuthService } from '../CloudAuthService';
import {
  SYNC_CONFLICT_ENTITY_TYPES,
  SyncConflictAlreadyResolvedError,
  SyncConflictInvariantError,
} from '@/src/services/sync/conflictEntityTypes';
import {
  SYNC_CONTRACT_VERSION,
  type CloudUserId,
  type DeviceEnrollment,
  type DeviceEnrollmentId,
  type SyncPullChangeEntry,
} from '../contracts';
import { formatSyncAggregateKey, parseSyncActionId, type SyncActionKind } from '../outboxContracts';
import { WorkplaceConflictResolutionService } from '../WorkplaceConflictResolutionService';
import { WorkplaceIncrementalSyncService } from '../WorkplaceIncrementalSyncService';

jest.mock('@/src/services/RebuildQueueService', () => ({
  rebuildQueueService: {
    start: jest.fn(() => () => {}),
    flush: jest.fn().mockResolvedValue(undefined),
  },
}));

const NOW = 1796400000000;
const WP_ID = asWorkplaceId('22222222-2222-4222-8222-222222222222');
const USER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' as CloudUserId;
const DEVICE_A = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' as DeviceEnrollmentId;
const DEVICE_B = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' as DeviceEnrollmentId;
const ACC_BANK = asAccountId('acc-bank-1');
const ACC_FOOD = asAccountId('acc-food-1');
const ACC_TEMP = asAccountId('acc-temp-1');
const JRN_1 = asJournalId('jrn-1');
const JRN_2 = asJournalId('jrn-2');
const JRN_INDEP = asJournalId('jrn-indep-1');
const PERSON_1 = asPersonId('per-1');
const PA_1 = asPersonAccountId('pa-1');
const BUDGET_1 = asBudgetId('bdg-1');
const PLAN_1 = asPlannedPaymentId('plan-1');
const MATCHER_1 = 'matcher-1';
const INBOX_1 = 'inbox-1';
const OI_1 = asOpenItemId('oi-1');
const SA_1 = asSettlementAllocationId('sa-1');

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
  overrides: Record<string, unknown> = {},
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
    plannedPaymentId: null,
    totalAmount: amount,
    transactionCount: 2,
    displayType: JournalDisplayType.EXPENSE,
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
    ...overrides,
  };
}

function makeTxPair(
  journalId: string,
  amount: number,
  prefix: string,
  overrides: { debitAccountId?: string; creditAccountId?: string; deletedAt?: number | null } = {},
) {
  return [
    {
      id: `${prefix}-1`,
      workplaceId: WP_ID,
      journalId,
      accountId: overrides.debitAccountId ?? ACC_FOOD,
      amount,
      transactionType: TransactionType.DEBIT,
      currencyCode: 'INR',
      transactionDate: NOW,
      notes: null,
      exchangeRate: null,
      createdAt: NOW,
      updatedAt: NOW,
      deletedAt: overrides.deletedAt ?? null,
    },
    {
      id: `${prefix}-2`,
      workplaceId: WP_ID,
      journalId,
      accountId: overrides.creditAccountId ?? ACC_BANK,
      amount,
      transactionType: TransactionType.CREDIT,
      currencyCode: 'INR',
      transactionDate: NOW,
      notes: null,
      exchangeRate: null,
      createdAt: NOW,
      updatedAt: NOW,
      deletedAt: overrides.deletedAt ?? null,
    },
  ];
}

function makeAccountPayload(id: string, name: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    workplaceId: WP_ID,
    name,
    accountType: AccountType.ASSET,
    accountSubtype: AccountSubtype.BANK_CHECKING,
    currencyCode: 'INR',
    parentAccountId: null,
    description: null,
    icon: null,
    color: null,
    orderNum: 0,
    reconciledAt: null,
    archivedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
    ...overrides,
  };
}

class MockConflictSyncServer {
  checkpoint = 1;
  revisions = new Map<string, number>([
    [`workplace:${WP_ID}`, 1],
    [`workplace_settings:${WP_ID}`, 1],
    [`account:${ACC_BANK}`, 1],
    [`account:${ACC_FOOD}`, 1],
    [`journal:${JRN_1}`, 1],
  ]);
  deletedKeys = new Set<string>();
  entityStates = new Map<string, Record<string, unknown>>();
  events: SyncPullChangeEntry[] = [];
  receipts = new Map<string, Record<string, unknown>>();
  auditIds = new Set<string>();
  postedOccurrences = new Map<string, string>();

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
        results.push(
          existingReceipt.status === 'applied'
            ? { ...existingReceipt, status: 'duplicate_idempotent' }
            : existingReceipt,
        );
        continue;
      }

      const missingDep = action.dependencies.find(
        dep => !this.revisions.has(dep) || this.deletedKeys.has(dep),
      );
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

      let conflictResult: Record<string, unknown> | null = null;
      for (const [key, expected] of Object.entries(action.baseRevisions)) {
        const current = this.revisions.get(key) ?? null;
        if (current !== null && expected !== current) {
          const [entityType, entityId] = key.split(':');
          const isDeleted = this.deletedKeys.has(key);
          conflictResult = {
            actionId: action.actionId,
            status: 'conflict',
            conflict: {
              conflictId: `cnf-${action.actionId}-${current}`,
              actionId: action.actionId,
              workplaceId: WP_ID,
              aggregateKey: key,
              entityType,
              entityId,
              conflictReason: isDeleted ? 'accepted_deletion' : 'revision_mismatch',
              acceptedRevision: current,
              acceptedSeq: this.checkpoint,
              acceptedAt: NOW,
              acceptedByDeviceId: DEVICE_B,
              acceptedState: this.entityStates.get(key) ?? { deleted: isDeleted },
              proposedBaseRevision: expected,
              proposedActionKind: action.kind,
            },
          };
          this.receipts.set(action.actionId, conflictResult);
          break;
        }
      }
      if (conflictResult) {
        results.push(conflictResult);
        continue;
      }

      // Single-active-POSTED Planned Payment guard (PR 5)
      if (action.kind === 'planned_payment.occurrence_settle') {
        const planId = String(action.payload.plannedPaymentId);
        const occDay = Number(action.payload.occurrenceDay);
        const journal = action.payload.journal as { id: string; status: string } | null;
        if (journal && journal.status === 'POSTED') {
          const occKey = `${planId}:${occDay}`;
          const existingId = this.postedOccurrences.get(occKey);
          if (existingId && existingId !== journal.id) {
            const res = {
              actionId: action.actionId,
              status: 'conflict',
              conflict: {
                conflictId: `cnf-occ-${action.actionId}`,
                actionId: action.actionId,
                workplaceId: WP_ID,
                aggregateKey: `journal:${existingId}`,
                entityType: 'journal',
                entityId: existingId,
                conflictReason: 'planned_occurrence_diverged',
                acceptedRevision: this.revisions.get(`journal:${existingId}`) ?? 1,
                acceptedSeq: this.checkpoint,
                acceptedAt: NOW,
                acceptedByDeviceId: DEVICE_B,
                acceptedState: this.entityStates.get(`journal:${existingId}`) ?? {},
                proposedBaseRevision: null,
                proposedActionKind: action.kind,
              },
            };
            this.receipts.set(action.actionId, res);
            results.push(res);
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

      const applyKey = (key: string, state: Record<string, unknown>, deleted = false) => {
        const rev = (this.revisions.get(key) ?? 0) + 1;
        this.revisions.set(key, rev);
        newRevisions[key] = rev;
        this.entityStates.set(key, state);
        if (deleted) this.deletedKeys.add(key);
        else this.deletedKeys.delete(key);
      };

      if (action.kind === 'journal.upsert' || action.kind === 'planned_payment.occurrence_settle') {
        const jrn = action.payload.journal as { id: string; deletedAt?: number | null } | null;
        if (jrn) {
          applyKey(
            `journal:${jrn.id}`,
            {
              deleted: jrn.deletedAt != null,
              journal: jrn,
              transactions: action.payload.transactions ?? [],
            },
            jrn.deletedAt != null,
          );
          entities.journals = [jrn];
        }
        entities.transactions = action.payload.transactions ?? [];
        entities.openItems = action.payload.openItems ?? [];
        entities.settlementAllocations = action.payload.settlementAllocations ?? [];
      } else if (action.kind === 'journal.delete') {
        const jrns = (action.payload.journals as { id: string; deletedAt?: number | null }[]) ?? [];
        for (const jrn of jrns) {
          applyKey(`journal:${jrn.id}`, { deleted: true, journal: jrn }, true);
        }
        entities.journals = jrns;
        entities.transactions = action.payload.transactions ?? [];
        entities.openItems = action.payload.openItems ?? [];
        entities.settlementAllocations = action.payload.settlementAllocations ?? [];
      } else if (action.kind === 'account.upsert' || action.kind === 'account.delete') {
        const acc = action.payload.account as { id: string; deletedAt?: number | null };
        applyKey(
          `account:${acc.id}`,
          { deleted: acc.deletedAt != null, account: acc },
          acc.deletedAt != null,
        );
        entities.accounts = [acc];
      } else if (action.kind === 'workplace.update') {
        const wp = action.payload.workplace as { id: string };
        applyKey(`workplace:${wp.id}`, { workplace: wp }, false);
        entities.workplace = wp;
      } else if (action.kind === 'workplace_settings.update') {
        const ws = action.payload.workplaceSettings as { workplaceId: string };
        applyKey(`workplace_settings:${ws.workplaceId}`, { workplaceSettings: ws }, false);
        entities.workplaceSettings = ws;
      } else if (action.kind === 'account_matcher.upsert') {
        const m = action.payload.accountMatcher as { id: string };
        applyKey(`account_matcher:${m.id}`, { deleted: false, accountMatcher: m }, false);
        entities.accountMatchers = [m];
      } else if (action.kind === 'account_matcher.delete') {
        const t = action.payload.tombstone as { entityId: string };
        applyKey(`account_matcher:${t.entityId}`, { deleted: true, tombstone: t }, true);
        tombstones.push(t);
      } else if (action.kind === 'budget.upsert') {
        const b = action.payload.budget as { id: string };
        applyKey(
          `budget:${b.id}`,
          { deleted: false, budget: b, budgetScopes: action.payload.budgetScopes ?? [] },
          false,
        );
        entities.budgets = [b];
        entities.budgetScopes = action.payload.budgetScopes ?? [];
      } else if (action.kind === 'budget.delete') {
        const t = action.payload.tombstone as { entityId: string };
        applyKey(`budget:${t.entityId}`, { deleted: true, tombstone: t }, true);
        tombstones.push(t);
      } else if (
        action.kind === 'planned_payment.upsert' ||
        action.kind === 'planned_payment.delete'
      ) {
        const pp = action.payload.plannedPayment as { id: string; deletedAt?: number | null };
        applyKey(
          `planned_payment:${pp.id}`,
          { deleted: pp.deletedAt != null, plannedPayment: pp },
          pp.deletedAt != null,
        );
        entities.plannedPayments = [pp];
      } else if (action.kind === 'person.upsert') {
        const p = action.payload.person as { id: string; deletedAt?: number | null };
        applyKey(
          `person:${p.id}`,
          { deleted: p.deletedAt != null, person: p },
          p.deletedAt != null,
        );
        entities.people = [p];
      } else if (action.kind === 'person_account.link' || action.kind === 'person_account.unlink') {
        const pa = action.payload.personAccount as { id: string; deletedAt?: number | null };
        applyKey(
          `person_account:${pa.id}`,
          { deleted: pa.deletedAt != null, personAccount: pa },
          pa.deletedAt != null,
        );
        entities.personAccounts = [pa];
      } else if (action.kind === 'inbox_record.upsert') {
        const inb = action.payload.inboxRecord as { id: string };
        applyKey(`inbox_record:${inb.id}`, { deleted: false, inboxRecord: inb }, false);
        entities.inboxRecords = [inb];
      }

      for (const aud of action.auditEvents) {
        this.auditIds.add(aud.id);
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
      this.receipts.set(action.actionId, res);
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
        if (name === 'push_workplace_actions') {
          const results = this.pushRaw(
            args.p_origin_device_id as DeviceEnrollmentId,
            args.p_actions as Parameters<MockConflictSyncServer['pushRaw']>[1],
          );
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

async function seedBaseWorkplace() {
  await database.write(async () => {
    await database.batch(
      database.get<Workplace>('workplaces').prepareCreate(row => {
        row._raw.id = WP_ID;
        row.name = 'Personal Books';
        row.icon = 'briefcase';
        row.defaultCurrencyCode = 'INR';
      }),
      database.get<WorkplaceSettings>('workplace_settings').prepareCreate(row => {
        row._raw.id = WP_ID;
        row.workplaceId = WP_ID;
        row.settingsJson = JSON.stringify({
          autoSettlePeopleBalances: true,
          dismissedPatternIds: [],
          safeToSpendDays: 30,
        });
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
        row._raw.id = JRN_1;
        row.workplaceId = WP_ID;
        row.journalDate = NOW - 1000;
        row.description = 'Initial Coffee';
        row.currencyCode = 'INR';
        row.status = JournalStatus.POSTED;
        row.totalAmount = 100;
        row.transactionCount = 2;
        row.displayType = JournalDisplayType.EXPENSE;
      }),
      database.get<Transaction>('transactions').prepareCreate(row => {
        row._raw.id = asTransactionId('tx-init-1');
        row.workplaceId = WP_ID;
        row.journalId = JRN_1;
        row.accountId = ACC_FOOD;
        row.amount = 100;
        row.transactionType = TransactionType.DEBIT;
        row.currencyCode = 'INR';
        row.transactionDate = NOW - 1000;
      }),
      database.get<Transaction>('transactions').prepareCreate(row => {
        row._raw.id = asTransactionId('tx-init-2');
        row.workplaceId = WP_ID;
        row.journalId = JRN_1;
        row.accountId = ACC_BANK;
        row.amount = 100;
        row.transactionType = TransactionType.CREDIT;
        row.currencyCode = 'INR';
        row.transactionDate = NOW - 1000;
      }),
      database.get<AuditLog>('audit_logs').prepareCreate(row => {
        row._raw.id = 'aud-prior-1';
        row.workplaceId = WP_ID;
        row.entityType = 'journal' as AuditEntityType;
        row.entityId = JRN_1;
        row.action = AuditAction.CREATE;
        row.changes = JSON.stringify({ schemaVersion: 2, action: 'CREATE' });
        row.timestamp = NOW - 1000;
        row.source = 'app';
        row.eventType = 'journal.created';
      }),
      database.get<WorkplaceSyncState>('workplace_sync_states').prepareCreate(row => {
        row._raw.id = WP_ID;
        row.workplaceId = WP_ID;
        row.cloudWorkplaceId = WP_ID;
        row.cloudDeviceEnrollmentId = DEVICE_A;
        row.syncMode = 'automatic';
        row.contractVersion = SYNC_CONTRACT_VERSION;
        row.lastAcceptedCheckpoint = 1;
      }),
      database.get<SyncEntityRevision>('sync_entity_revisions').prepareCreate(row => {
        row._raw.id = `${WP_ID}:journal:${JRN_1}`;
        row.workplaceId = WP_ID;
        row.aggregateKey = `journal:${JRN_1}`;
        row.entityType = 'journal';
        row.entityId = JRN_1;
        row.revision = 1;
        row.serverSeq = 1;
      }),
      database.get<SyncEntityRevision>('sync_entity_revisions').prepareCreate(row => {
        row._raw.id = `${WP_ID}:account:${ACC_BANK}`;
        row.workplaceId = WP_ID;
        row.aggregateKey = `account:${ACC_BANK}`;
        row.entityType = 'account';
        row.entityId = ACC_BANK;
        row.revision = 1;
        row.serverSeq = 1;
      }),
      database.get<SyncEntityRevision>('sync_entity_revisions').prepareCreate(row => {
        row._raw.id = `${WP_ID}:account:${ACC_FOOD}`;
        row.workplaceId = WP_ID;
        row.aggregateKey = `account:${ACC_FOOD}`;
        row.entityType = 'account';
        row.entityId = ACC_FOOD;
        row.revision = 1;
        row.serverSeq = 1;
      }),
    );
  });
}

describe('WorkplaceConflictResolutionService (PR 6)', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    await database.write(async () => {
      await database.unsafeResetDatabase();
    });
  });

  it('resolves update/update conflicts with Keep cloud and never overwrites a newer cloud revision with an older conflict acceptedState', async () => {
    await seedBaseWorkplace();
    const server = new MockConflictSyncServer();
    const client = server.createClient();
    const syncService = new WorkplaceIncrementalSyncService(client, new CloudAuthService(client));
    const resolutionService = new WorkplaceConflictResolutionService(
      syncConflictRepository,
      syncService,
    );

    // Device B pushes rev 2 of JRN_1
    server.pushRaw(DEVICE_B, [
      {
        actionId: '018f7c40-0001-7000-8000-000000000001',
        kind: 'journal.upsert',
        clientEditedAt: NOW,
        baseRevisions: { [`journal:${JRN_1}`]: 1 },
        dependencies: [],
        payload: {
          journal: makeJournalPayload(JRN_1, 'Cloud Rev 2', 200),
          transactions: makeTxPair(JRN_1, 200, 'tx-c2'),
          journalMetadata: null,
          openItems: [],
          settlementAllocations: [],
          inboxRecords: [],
        },
        auditEvents: [],
      },
    ]);

    // Device A queues stale local edit at baseRevision 1 -> hits conflict at acceptedRevision 2
    const staleActionId = parseSyncActionId('018f7c40-0002-7000-8000-000000000002');
    await syncOutboxRepository.enqueue({
      workplaceId: WP_ID,
      actionId: staleActionId,
      kind: 'journal.upsert',
      primaryAggregateKey: formatSyncAggregateKey('journal', JRN_1),
      baseRevisions: { [formatSyncAggregateKey('journal', JRN_1)]: 1 },
      payload: {
        journal: makeJournalPayload(JRN_1, 'Local Stale Edit', 300),
        transactions: makeTxPair(JRN_1, 300, 'tx-loc'),
        journalMetadata: null,
        openItems: [],
        settlementAllocations: [],
        inboxRecords: [],
      },
    });

    await syncService.syncWorkplace(WP_ID, {
      enrollment: ENROLLMENT_A,
      allowGatedUpload: true,
    });

    const open = await resolutionService.listOpenConflicts(WP_ID);
    expect(open).toHaveLength(1);
    expect(open[0].acceptedRevision).toBe(2);

    // While user is reviewing conflict (rev 2), Device B advances cloud to rev 3 and Device A pulls rev 3!
    server.pushRaw(DEVICE_B, [
      {
        actionId: '018f7c40-0003-7000-8000-000000000003',
        kind: 'journal.upsert',
        clientEditedAt: NOW + 50,
        baseRevisions: { [`journal:${JRN_1}`]: 2 },
        dependencies: [],
        payload: {
          journal: makeJournalPayload(JRN_1, 'Cloud Rev 3 Newest', 250),
          transactions: makeTxPair(JRN_1, 250, 'tx-c3'),
          journalMetadata: null,
          openItems: [],
          settlementAllocations: [],
          inboxRecords: [],
        },
        auditEvents: [],
      },
    ]);
    await syncService.syncWorkplace(WP_ID, {
      enrollment: ENROLLMENT_A,
      allowGatedUpload: true,
    });

    // Now resolve Keep cloud on the rev-2 conflict -> MUST preserve rev-3 cloud state!
    const keepCloudRes = await resolutionService.keepCloud(WP_ID, open[0].conflictId);
    expect(keepCloudRes.alreadyResolved).toBe(false);
    expect(keepCloudRes.appliedAcceptedState).toBe(false);
    expect(keepCloudRes.removedActionIds).toEqual([staleActionId]);

    const [jrn] = await database.get<Journal>('journals').query(Q.where('id', JRN_1)).fetch();
    expect(jrn.description).toBe('Cloud Rev 3 Newest');
    expect(jrn.totalAmount).toBe(250);
    expect(await resolutionService.countOpenConflicts(WP_ID)).toBe(0);
    expect(await syncOutboxRepository.listActions(WP_ID)).toHaveLength(0);

    // Repeated Keep cloud is idempotent; attempting Keep mine on closed conflict throws.
    const repeated = await resolutionService.keepCloud(WP_ID, open[0].conflictId);
    expect(repeated.alreadyResolved).toBe(true);
    await expect(resolutionService.keepMine(WP_ID, open[0].conflictId)).rejects.toThrow(
      SyncConflictAlreadyResolvedError,
    );
  });

  it('resolves Keep mine with a new actionId, detects when cloud revision advances during review, preserves the proposal, and succeeds against the newer revision', async () => {
    await seedBaseWorkplace();
    const server = new MockConflictSyncServer();
    const client = server.createClient();
    const syncService = new WorkplaceIncrementalSyncService(client, new CloudAuthService(client));
    const resolutionService = new WorkplaceConflictResolutionService(
      syncConflictRepository,
      syncService,
    );

    // Device B pushes rev 2
    server.pushRaw(DEVICE_B, [
      {
        actionId: '018f7c40-0010-7000-8000-000000000010',
        kind: 'journal.upsert',
        clientEditedAt: NOW,
        baseRevisions: { [`journal:${JRN_1}`]: 1 },
        dependencies: [],
        payload: {
          journal: makeJournalPayload(JRN_1, 'Cloud Rev 2', 200),
          transactions: makeTxPair(JRN_1, 200, 'tx-r2'),
          journalMetadata: null,
          openItems: [],
          settlementAllocations: [],
          inboxRecords: [],
        },
        auditEvents: [],
      },
    ]);

    // Device A queues stale edit (action A1) -> conflict C1 at acceptedRevision 2
    const actionA1 = parseSyncActionId('018f7c40-0011-7000-8000-000000000011');
    await syncOutboxRepository.enqueue({
      workplaceId: WP_ID,
      actionId: actionA1,
      kind: 'journal.upsert',
      primaryAggregateKey: formatSyncAggregateKey('journal', JRN_1),
      baseRevisions: { [formatSyncAggregateKey('journal', JRN_1)]: 1 },
      payload: {
        journal: makeJournalPayload(JRN_1, 'My Preferred Edit', 350),
        transactions: makeTxPair(JRN_1, 350, 'tx-mine'),
        journalMetadata: null,
        openItems: [],
        settlementAllocations: [],
        inboxRecords: [],
      },
    });
    await syncService.syncWorkplace(WP_ID, {
      enrollment: ENROLLMENT_A,
      allowGatedUpload: true,
    });
    const [c1] = await resolutionService.listOpenConflicts(WP_ID);
    expect(c1.acceptedRevision).toBe(2);

    // While user is deciding, Device B advances cloud to rev 3!
    server.pushRaw(DEVICE_B, [
      {
        actionId: '018f7c40-0012-7000-8000-000000000012',
        kind: 'journal.upsert',
        clientEditedAt: NOW + 100,
        baseRevisions: { [`journal:${JRN_1}`]: 2 },
        dependencies: [],
        payload: {
          journal: makeJournalPayload(JRN_1, 'Cloud Rev 3', 275),
          transactions: makeTxPair(JRN_1, 275, 'tx-r3'),
          journalMetadata: null,
          openItems: [],
          settlementAllocations: [],
          inboxRecords: [],
        },
        auditEvents: [],
      },
    ]);

    // User chooses Keep mine on C1 -> creates NEW actionId A2 against acceptedRevision 2 -> reconflicts at rev 3!
    const firstKeepMine = await resolutionService.keepMine(WP_ID, c1.conflictId, {
      syncImmediately: true,
      syncOptions: { enrollment: ENROLLMENT_A, allowGatedUpload: true },
    });
    expect(firstKeepMine.outcome).toBe('reconflicted');
    expect(firstKeepMine.newActionId).not.toBe(actionA1);
    expect(firstKeepMine.rebasedBaseRevisions[`journal:${JRN_1}`]).toBe(2);
    expect(firstKeepMine.newerConflict).not.toBeNull();
    expect(firstKeepMine.newerConflict!.acceptedRevision).toBe(3);
    expect(firstKeepMine.newerConflict!.actionId).toBe(firstKeepMine.newActionId);

    // Proposal is preserved on the newer conflict C2!
    const c2 = firstKeepMine.newerConflict!;
    const preservedPayload = (
      c2.proposedAction as { payload: { journal: { description: string } } }
    ).payload;
    expect(preservedPayload.journal.description).toBe('My Preferred Edit');

    // Repeated Keep mine on C1 is idempotent (does not create a duplicate action)
    const repeatedC1 = await resolutionService.keepMine(WP_ID, c1.conflictId);
    expect(repeatedC1.alreadyResolved).toBe(true);
    expect(repeatedC1.newActionId).toBeNull();

    // User now chooses Keep mine on C2 (against rev 3) -> succeeds with brand-new actionId A3!
    const secondKeepMine = await resolutionService.keepMine(WP_ID, c2.conflictId, {
      syncImmediately: true,
      syncOptions: { enrollment: ENROLLMENT_A, allowGatedUpload: true },
    });
    expect(secondKeepMine.outcome).toBe('applied');
    expect(secondKeepMine.newActionId).not.toBe(actionA1);
    expect(secondKeepMine.newActionId).not.toBe(firstKeepMine.newActionId);
    expect(secondKeepMine.rebasedBaseRevisions[`journal:${JRN_1}`]).toBe(3);
    expect(await resolutionService.countOpenConflicts(WP_ID)).toBe(0);
    expect(server.revisions.get(`journal:${JRN_1}`)).toBe(4);
  });

  it('reinstates a cloud-deleted journal with its valid transactions, open items, settlement allocations, prior audit history, reinstatement audit event, and reversal-pair protection', async () => {
    await seedBaseWorkplace();
    // Add Person, OpenItem, and a settlement journal/allocation + reversal pair check
    const origJrnId = asJournalId('jrn-orig-rev');
    await database.write(async () => {
      await database.batch(
        database.get<Person>('people').prepareCreate(row => {
          row._raw.id = PERSON_1;
          row.workplaceId = WP_ID;
          row.name = 'Alice';
        }),
        database.get<OpenItem>('open_items').prepareCreate(row => {
          row._raw.id = OI_1;
          row.workplaceId = WP_ID;
          (row._raw as Record<string, unknown>).person_id = PERSON_1;
          (row._raw as Record<string, unknown>).originating_journal_id = JRN_1;
          (row._raw as Record<string, unknown>).account_id = ACC_FOOD;
          row.direction = 'receivable';
          row.originalAmount = 100;
          row.currencyCode = 'INR';
        }),
        database.get<SettlementAllocation>('settlement_allocations').prepareCreate(row => {
          row._raw.id = SA_1;
          row.workplaceId = WP_ID;
          (row._raw as Record<string, unknown>).person_id = PERSON_1;
          (row._raw as Record<string, unknown>).open_item_id = OI_1;
          (row._raw as Record<string, unknown>).settlement_journal_id = JRN_1;
          (row._raw as Record<string, unknown>).account_id = ACC_FOOD;
          row.allocationKind = 'repayment';
          row.amount = 50;
          row.isActive = true;
        }),
      );
    });

    const server = new MockConflictSyncServer();
    const client = server.createClient();
    const syncService = new WorkplaceIncrementalSyncService(client, new CloudAuthService(client));
    const resolutionService = new WorkplaceConflictResolutionService(
      syncConflictRepository,
      syncService,
    );

    // Device B deletes JRN_1 on server (accepted_deletion, rev 2)
    server.pushRaw(DEVICE_B, [
      {
        actionId: '018f7c40-0020-7000-8000-000000000020',
        kind: 'journal.delete',
        clientEditedAt: NOW,
        baseRevisions: { [`journal:${JRN_1}`]: 1 },
        dependencies: [],
        payload: {
          journals: [makeJournalPayload(JRN_1, 'Initial Coffee', 100, { deletedAt: NOW })],
          transactions: makeTxPair(JRN_1, 100, 'tx-init', { deletedAt: NOW }),
          openItems: [
            {
              id: OI_1,
              workplaceId: WP_ID,
              personId: PERSON_1,
              originatingJournalId: JRN_1,
              accountId: ACC_FOOD,
              direction: 'receivable',
              originalAmount: 100,
              currencyCode: 'INR',
              createdAt: NOW - 1000,
              updatedAt: NOW,
              deletedAt: NOW,
            },
          ],
          settlementAllocations: [
            {
              id: SA_1,
              workplaceId: WP_ID,
              personId: PERSON_1,
              openItemId: OI_1,
              settlementJournalId: JRN_1,
              accountId: ACC_FOOD,
              allocationKind: 'repayment',
              amount: 50,
              isActive: false,
              createdAt: NOW - 1000,
              updatedAt: NOW,
              deletedAt: NOW,
            },
          ],
        },
        auditEvents: [],
      },
    ]);

    // Device A offline-edited JRN_1 at baseRevision 1
    const editActionId = parseSyncActionId('018f7c40-0021-7000-8000-000000000021');
    await syncOutboxRepository.enqueue({
      workplaceId: WP_ID,
      actionId: editActionId,
      kind: 'journal.upsert',
      primaryAggregateKey: formatSyncAggregateKey('journal', JRN_1),
      baseRevisions: { [formatSyncAggregateKey('journal', JRN_1)]: 1 },
      payload: {
        journal: makeJournalPayload(JRN_1, 'Reinstated Coffee', 150),
        transactions: makeTxPair(JRN_1, 150, 'tx-rein'),
        journalMetadata: null,
        openItems: [
          {
            id: OI_1,
            workplaceId: WP_ID,
            personId: PERSON_1,
            originatingJournalId: JRN_1,
            accountId: ACC_FOOD,
            direction: 'receivable',
            originalAmount: 150,
            currencyCode: 'INR',
            createdAt: NOW - 1000,
            updatedAt: NOW + 10,
            deletedAt: NOW,
          },
        ],
        settlementAllocations: [
          {
            id: SA_1,
            workplaceId: WP_ID,
            personId: PERSON_1,
            openItemId: OI_1,
            settlementJournalId: JRN_1,
            accountId: ACC_FOOD,
            allocationKind: 'repayment',
            amount: 50,
            isActive: false,
            createdAt: NOW - 1000,
            updatedAt: NOW + 10,
            deletedAt: NOW,
          },
        ],
        inboxRecords: [],
      },
    });

    await syncService.syncWorkplace(WP_ID, {
      enrollment: ENROLLMENT_A,
      allowGatedUpload: true,
    });

    const [conflict] = await resolutionService.listOpenConflicts(WP_ID);
    expect(conflict.conflictReason).toBe('accepted_deletion');

    // Keep mine reinstates JRN_1 + transactions + openItems + settlementAllocations + audit event!
    const keepMine = await resolutionService.keepMine(WP_ID, conflict.conflictId, {
      syncImmediately: true,
      syncOptions: { enrollment: ENROLLMENT_A, allowGatedUpload: true },
    });
    expect(keepMine.outcome).toBe('applied');
    expect(keepMine.createdAuditIds).toHaveLength(1);

    const [restoredJrn] = await database
      .get<Journal>('journals')
      .query(Q.where('id', JRN_1))
      .fetch();
    expect(restoredJrn.description).toBe('Reinstated Coffee');
    expect((restoredJrn._raw as Record<string, unknown>).deleted_at).toBeNull();

    const [restoredOi] = await database
      .get<OpenItem>('open_items')
      .query(Q.where('id', OI_1))
      .fetch();
    expect((restoredOi._raw as Record<string, unknown>).deleted_at).toBeNull();

    const [restoredSa] = await database
      .get<SettlementAllocation>('settlement_allocations')
      .query(Q.where('id', SA_1))
      .fetch();
    expect((restoredSa._raw as Record<string, unknown>).deleted_at).toBeNull();
    expect(restoredSa.isActive).toBe(true);

    // Prior audit history preserved AND reinstatement audit event appended!
    const allAudits = await database.get<AuditLog>('audit_logs').query().fetch();
    expect(allAudits.map(a => a.id)).toContain('aud-prior-1');
    expect(allAudits.map(a => a.id)).toContain(keepMine.createdAuditIds[0]);
    const reinstateAudit = allAudits.find(a => a.id === keepMine.createdAuditIds[0]);
    expect(reinstateAudit?.eventType).toBe('journal.reinstated');

    // Balance rebuild intents staged for both affected accounts
    const rebuildIntents = await database
      .get<BalanceRebuildIntent>('balance_rebuild_intents')
      .query()
      .fetch();
    expect(rebuildIntents.map(i => i.accountId)).toEqual(
      expect.arrayContaining([ACC_BANK, ACC_FOOD]),
    );

    // Reversal creation/undo through conflict resolution is rejected!
    const revConflictActionId = parseSyncActionId('018f7c40-0022-7000-8000-000000000022');
    await syncConflictRepository.recordPushConflict(
      WP_ID,
      {
        conflictId: 'cnf-reversal-reject',
        actionId: revConflictActionId,
        workplaceId: WP_ID,
        aggregateKey: `journal:${origJrnId}`,
        entityType: 'journal',
        entityId: origJrnId,
        conflictReason: 'revision_mismatch',
        acceptedRevision: 2,
        acceptedSeq: 5,
        acceptedAt: NOW,
        acceptedByDeviceId: DEVICE_B,
        acceptedState: { journal: makeJournalPayload(origJrnId, 'Orig', 100) },
        proposedBaseRevision: 1,
        proposedActionKind: 'journal.reverse',
      },
      {
        workplaceId: WP_ID,
        actionId: revConflictActionId,
        sequenceNum: 99,
        kind: 'journal.reverse',
        status: 'pending',
        primaryAggregateKey: formatSyncAggregateKey('journal', origJrnId),
        aggregateKeys: [formatSyncAggregateKey('journal', origJrnId)],
        baseRevisions: { [formatSyncAggregateKey('journal', origJrnId)]: 1 },
        dependencies: [],
        prerequisiteActionIds: [],
        payload: {
          originalJournal: makeJournalPayload(origJrnId, 'Orig', 100),
          reversingJournal: makeJournalPayload(JRN_2, 'Rev', 100, { originalJournalId: origJrnId }),
          transactions: [],
          journalMetadata: null,
          openItems: [],
          settlementAllocations: [],
        },
        auditEvents: [],
        clientEditedAt: NOW,
        attemptCount: 0,
        lastAttemptAt: null,
        nextRetryAt: null,
        lastErrorCode: null,
        lastErrorMessage: null,
        serverSeq: null,
        serverAcceptedAt: null,
        createdAt: NOW,
        updatedAt: NOW,
      },
    );
    await expect(resolutionService.keepMine(WP_ID, 'cnf-reversal-reject')).rejects.toThrow(
      SyncConflictInvariantError,
    );
  });

  it('revalidates dependent held actions after Keep cloud, Keep mine, and Discard my conflicts while unrelated actions keep syncing', async () => {
    await seedBaseWorkplace();
    // Create ACC_TEMP locally at rev 1
    await database.write(async () => {
      await database.batch(
        database.get<Account>('accounts').prepareCreate(row => {
          row._raw.id = ACC_TEMP;
          row.workplaceId = WP_ID;
          row.name = 'Temp Wallet';
          row.accountType = AccountType.ASSET;
          row.accountSubtype = AccountSubtype.CASH;
          row.currencyCode = 'INR';
        }),
        database.get<SyncEntityRevision>('sync_entity_revisions').prepareCreate(row => {
          row._raw.id = `${WP_ID}:account:${ACC_TEMP}`;
          row.workplaceId = WP_ID;
          row.aggregateKey = `account:${ACC_TEMP}`;
          row.entityType = 'account';
          row.entityId = ACC_TEMP;
          row.revision = 1;
          row.serverSeq = 1;
        }),
      );
    });

    const server = new MockConflictSyncServer();
    server.revisions.set(`account:${ACC_TEMP}`, 1);
    const client = server.createClient();
    const syncService = new WorkplaceIncrementalSyncService(client, new CloudAuthService(client));
    const resolutionService = new WorkplaceConflictResolutionService(
      syncConflictRepository,
      syncService,
    );

    // Device B deletes ACC_TEMP on server (rev 2)
    server.pushRaw(DEVICE_B, [
      {
        actionId: '018f7c40-0030-7000-8000-000000000030',
        kind: 'account.delete',
        clientEditedAt: NOW,
        baseRevisions: { [`account:${ACC_TEMP}`]: 1 },
        dependencies: [],
        payload: { account: makeAccountPayload(ACC_TEMP, 'Temp Wallet', { deletedAt: NOW }) },
        auditEvents: [],
      },
    ]);

    // Device A queues: (1) stale edit on ACC_TEMP, (2) held dependent journal using ACC_TEMP, (3) unrelated journal using ACC_BANK/ACC_FOOD
    const accEditId = parseSyncActionId('018f7c40-0031-7000-8000-000000000031');
    const depJrnId = parseSyncActionId('018f7c40-0032-7000-8000-000000000032');
    const indepJrnId = parseSyncActionId('018f7c40-0033-7000-8000-000000000033');

    await syncOutboxRepository.enqueueBatch([
      {
        workplaceId: WP_ID,
        actionId: accEditId,
        kind: 'account.upsert',
        primaryAggregateKey: formatSyncAggregateKey('account', ACC_TEMP),
        baseRevisions: { [formatSyncAggregateKey('account', ACC_TEMP)]: 1 },
        payload: { account: makeAccountPayload(ACC_TEMP, 'Temp Wallet Renamed'), metadata: null },
      },
      {
        workplaceId: WP_ID,
        actionId: depJrnId,
        kind: 'journal.upsert',
        primaryAggregateKey: formatSyncAggregateKey('journal', JRN_2),
        baseRevisions: { [formatSyncAggregateKey('journal', JRN_2)]: null },
        dependencies: [
          formatSyncAggregateKey('account', ACC_TEMP),
          formatSyncAggregateKey('account', ACC_FOOD),
        ],
        prerequisiteActionIds: [accEditId],
        payload: {
          journal: makeJournalPayload(JRN_2, 'Uses Temp Wallet', 50),
          transactions: makeTxPair(JRN_2, 50, 'tx-dep', { creditAccountId: ACC_TEMP }),
          journalMetadata: null,
          openItems: [],
          settlementAllocations: [],
          inboxRecords: [],
        },
      },
      {
        workplaceId: WP_ID,
        actionId: indepJrnId,
        kind: 'journal.upsert',
        primaryAggregateKey: formatSyncAggregateKey('journal', JRN_INDEP),
        baseRevisions: { [formatSyncAggregateKey('journal', JRN_INDEP)]: null },
        dependencies: [
          formatSyncAggregateKey('account', ACC_BANK),
          formatSyncAggregateKey('account', ACC_FOOD),
        ],
        payload: {
          journal: makeJournalPayload(JRN_INDEP, 'Unrelated Lunch', 120),
          transactions: makeTxPair(JRN_INDEP, 120, 'tx-ind'),
          journalMetadata: null,
          openItems: [],
          settlementAllocations: [],
          inboxRecords: [],
        },
      },
    ]);

    // Sync: accEditId conflicts, depJrnId is held, indepJrnId STILL syncs!
    await syncService.syncWorkplace(WP_ID, {
      enrollment: ENROLLMENT_A,
      allowGatedUpload: true,
    });
    expect(server.events.some(e => e.actionId === indepJrnId)).toBe(true);
    expect((await syncOutboxRepository.findByActionId(WP_ID, depJrnId))?.status).toBe('held');

    // Enqueue another unrelated pending action before calling Discard my conflicts
    const unrelatedPendingId = parseSyncActionId('018f7c40-0034-7000-8000-000000000034');
    const jrnUnrelated2 = asJournalId('jrn-indep-2');
    await syncOutboxRepository.enqueue({
      workplaceId: WP_ID,
      actionId: unrelatedPendingId,
      kind: 'journal.upsert',
      primaryAggregateKey: formatSyncAggregateKey('journal', jrnUnrelated2),
      baseRevisions: { [formatSyncAggregateKey('journal', jrnUnrelated2)]: null },
      dependencies: [
        formatSyncAggregateKey('account', ACC_BANK),
        formatSyncAggregateKey('account', ACC_FOOD),
      ],
      payload: {
        journal: makeJournalPayload(jrnUnrelated2, 'Preserved Pending', 90),
        transactions: makeTxPair(jrnUnrelated2, 90, 'tx-ind2'),
        journalMetadata: null,
        openItems: [],
        settlementAllocations: [],
        inboxRecords: [],
      },
    });

    // Discard my conflicts -> closes open conflict, removes ONLY accEditId, preserves unrelatedPendingId,
    // and surfaces depJrnId because ACC_TEMP was deleted in cloud!
    const discardRes = await resolutionService.discardMyConflicts(WP_ID);
    expect(discardRes.discardedConflictIds).toHaveLength(1);
    expect(discardRes.removedActionIds).toEqual([accEditId]);
    expect(discardRes.preservedActionIds).toContain(unrelatedPendingId);
    expect(discardRes.invalidatedActions).toHaveLength(1);
    expect(discardRes.invalidatedActions[0].actionId).toBe(depJrnId);
    expect(discardRes.invalidatedActions[0].errorCode).toBe('DEPENDENCY_MISSING_AFTER_RESOLUTION');

    const surfaced = await syncOutboxRepository.findByActionId(WP_ID, depJrnId);
    expect(surfaced?.status).toBe('failed_validation');

    // Unrelated pending action still syncs cleanly!
    await syncService.syncWorkplace(WP_ID, {
      enrollment: ENROLLMENT_A,
      allowGatedUpload: true,
    });
    expect(server.events.some(e => e.actionId === unrelatedPendingId)).toBe(true);
  });

  it('supports conflicts across every synced entity family via the typed operation map while excluding audit logs and deduplicating replayed audits', async () => {
    await seedBaseWorkplace();
    const server = new MockConflictSyncServer();
    const client = server.createClient();
    const syncService = new WorkplaceIncrementalSyncService(client, new CloudAuthService(client));
    const resolutionService = new WorkplaceConflictResolutionService(
      syncConflictRepository,
      syncService,
    );

    // Seed one record per remaining entity family
    await database.write(async () => {
      await database.batch(
        database.get<AccountMatcher>('account_matchers').prepareCreate(row => {
          row._raw.id = MATCHER_1;
          row.workplaceId = WP_ID;
          row.accountId = ACC_BANK;
          row.definitionJson = JSON.stringify({ version: 1, sender: 'HDFCBK' });
          row.conditionsKey = 'sender:hdfcbk';
          row.isEnabled = true;
          row.provenance = 'user';
        }),
        database.get<Budget>('budgets').prepareCreate(row => {
          row._raw.id = BUDGET_1;
          row.workplaceId = WP_ID;
          row.name = 'Monthly Food';
          row.amount = 5000;
          row.currencyCode = 'INR';
          row.startMonth = '2026-12';
          row.intervalType = 'MONTHLY';
          row.intervalN = 1;
          row.active = true;
        }),
        database.get<BudgetScope>('budget_scopes').prepareCreate(row => {
          row._raw.id = 'bs-1';
          row.workplaceId = WP_ID;
          (row._raw as Record<string, unknown>).budget_id = BUDGET_1;
          (row._raw as Record<string, unknown>).account_id = ACC_FOOD;
        }),
        database.get<PlannedPayment>('planned_payments').prepareCreate(row => {
          row._raw.id = PLAN_1;
          row.workplaceId = WP_ID;
          row.name = 'Rent';
          row.amount = 15000;
          row.currencyCode = 'INR';
          row.fromAccountId = ACC_BANK;
          row.toAccountId = ACC_FOOD;
          row.intervalN = 1;
          row.intervalType = PlannedPaymentInterval.MONTHLY;
          row.startDate = NOW;
          row.nextOccurrence = NOW;
          row.status = PlannedPaymentStatus.ACTIVE;
          row.isAutoPost = true;
        }),
        database.get<Person>('people').prepareCreate(row => {
          row._raw.id = PERSON_1;
          row.workplaceId = WP_ID;
          row.name = 'Bob';
          row.email = 'bob@example.com';
        }),
        database.get<PersonAccount>('person_accounts').prepareCreate(row => {
          row._raw.id = PA_1;
          row.workplaceId = WP_ID;
          (row._raw as Record<string, unknown>).person_id = PERSON_1;
          (row._raw as Record<string, unknown>).account_id = ACC_BANK;
        }),
        database.get<TransactionInboxRecord>('transaction_inbox_records').prepareCreate(row => {
          row._raw.id = INBOX_1;
          row.workplaceId = WP_ID;
          row.channel = 'sms';
          row.deviceSourceId = 'sms-1';
          row.inputDate = NOW;
          row.inputFingerprint = 'sha256:abc';
          row.parseStatus = InboxParseStatus.PARSED;
          row.direction = TransactionDirection.DEBIT;
          row.processingStatus = InboxProcessingStatus.PENDING;
          row.firstSeenAt = NOW;
          row.lastScannedAt = NOW;
        }),
      );
    });

    const entityCases: {
      entityType: (typeof SYNC_CONFLICT_ENTITY_TYPES)[number];
      entityId: string;
      kind: SyncActionKind;
      payload: Record<string, unknown>;
    }[] = [
      {
        entityType: 'workplace',
        entityId: WP_ID,
        kind: 'workplace.update',
        payload: {
          workplace: {
            id: WP_ID,
            name: 'Mine Workplace',
            icon: 'briefcase',
            defaultCurrencyCode: 'INR',
            createdAt: NOW,
            updatedAt: NOW,
          },
        },
      },
      {
        entityType: 'workplace_settings',
        entityId: WP_ID,
        kind: 'workplace_settings.update',
        payload: {
          workplaceSettings: {
            workplaceId: WP_ID,
            autoSettlePeopleBalances: false,
            automaticTransactionCapture: null,
            openCaptureMerchants: [],
            captureDescriptionDefaults: {},
            captureCategoryDefaults: [],
            dismissedPatternIds: ['pat-mine'],
            accountMatcherSuppressions: [],
            safeToSpendDays: 60,
          },
        },
      },
      {
        entityType: 'account',
        entityId: ACC_BANK,
        kind: 'account.upsert',
        payload: { account: makeAccountPayload(ACC_BANK, 'Bank Mine'), metadata: null },
      },
      {
        entityType: 'account_matcher',
        entityId: MATCHER_1,
        kind: 'account_matcher.upsert',
        payload: {
          accountMatcher: {
            id: MATCHER_1,
            workplaceId: WP_ID,
            accountId: ACC_BANK,
            definitionJson: JSON.stringify({ version: 1, sender: 'HDFC' }),
            conditionsKey: 'sender:hdfc',
            isEnabled: true,
            provenance: 'user',
            createdAt: NOW,
            updatedAt: NOW,
          },
        },
      },
      {
        entityType: 'budget',
        entityId: BUDGET_1,
        kind: 'budget.upsert',
        payload: {
          budget: {
            id: BUDGET_1,
            workplaceId: WP_ID,
            name: 'Food Mine',
            amount: 6000,
            currencyCode: 'INR',
            startMonth: '2026-12',
            intervalType: 'MONTHLY',
            intervalN: 1,
            startDate: null,
            recurrenceDay: null,
            recurrenceMonth: null,
            active: true,
            assetAccountIds: [ACC_BANK],
            createdAt: NOW,
            updatedAt: NOW,
          },
          budgetScopes: [
            {
              id: 'bs-1',
              workplaceId: WP_ID,
              budgetId: BUDGET_1,
              accountId: ACC_FOOD,
              createdAt: NOW,
              updatedAt: NOW,
            },
          ],
        },
      },
      {
        entityType: 'planned_payment',
        entityId: PLAN_1,
        kind: 'planned_payment.upsert',
        payload: {
          plannedPayment: {
            id: PLAN_1,
            workplaceId: WP_ID,
            name: 'Rent Mine',
            description: null,
            amount: 16000,
            currencyCode: 'INR',
            fxMode: null,
            destinationAmount: null,
            fromAccountId: ACC_BANK,
            toAccountId: ACC_FOOD,
            intervalN: 1,
            intervalType: PlannedPaymentInterval.MONTHLY,
            startDate: NOW,
            endDate: null,
            nextOccurrence: NOW,
            status: PlannedPaymentStatus.ACTIVE,
            isAutoPost: true,
            recurrenceDay: 1,
            recurrenceMonth: null,
            createdAt: NOW,
            updatedAt: NOW,
            deletedAt: null,
          },
          deletedJournals: [],
          deletedTransactions: [],
        },
      },
      {
        entityType: 'journal',
        entityId: JRN_1,
        kind: 'journal.upsert',
        payload: {
          journal: makeJournalPayload(JRN_1, 'Journal Mine', 175),
          transactions: makeTxPair(JRN_1, 175, 'tx-fam'),
          journalMetadata: null,
          openItems: [],
          settlementAllocations: [],
          inboxRecords: [],
        },
      },
      {
        entityType: 'person',
        entityId: PERSON_1,
        kind: 'person.upsert',
        payload: {
          person: {
            id: PERSON_1,
            workplaceId: WP_ID,
            name: 'Bob Mine',
            notes: null,
            icon: null,
            color: null,
            defaultCurrencyCode: 'INR',
            paymentHandle: null,
            phone: null,
            email: 'bob.mine@example.com',
            isPinned: false,
            archivedAt: null,
            createdAt: NOW,
            updatedAt: NOW,
            deletedAt: null,
          },
        },
      },
      {
        entityType: 'person_account',
        entityId: PA_1,
        kind: 'person_account.link',
        payload: {
          personAccount: {
            id: PA_1,
            workplaceId: WP_ID,
            personId: PERSON_1,
            accountId: ACC_BANK,
            createdAt: NOW,
            updatedAt: NOW,
            deletedAt: null,
          },
        },
      },
      {
        entityType: 'inbox_record',
        entityId: INBOX_1,
        kind: 'inbox_record.upsert',
        payload: {
          inboxRecord: {
            id: INBOX_1,
            workplaceId: WP_ID,
            channel: 'sms',
            deviceSourceId: 'sms-1',
            inputDate: NOW,
            inputFingerprint: 'sha256:abc',
            parseStatus: InboxParseStatus.PARSED,
            parsedAmount: 100,
            parsedCurrencyCode: 'INR',
            parsedMerchant: 'Cafe',
            parsedAccountSource: null,
            referenceNumber: null,
            direction: TransactionDirection.DEBIT,
            processingStatus: InboxProcessingStatus.DISMISSED,
            linkedJournalId: null,
            duplicateJournalId: null,
            duplicateConfidence: null,
            parseConfidence: null,
            parseReason: null,
            metadataJson: null,
            firstSeenAt: NOW,
            lastScannedAt: NOW,
            processedAt: NOW,
            createdAt: NOW,
            updatedAt: NOW,
          },
          journalMetadata: null,
        },
      },
    ];

    // Verify we covered EVERY conflict-eligible entity type
    expect(entityCases.map(c => c.entityType).sort()).toEqual(
      [...SYNC_CONFLICT_ENTITY_TYPES].sort(),
    );

    for (let i = 0; i < entityCases.length; i++) {
      const c = entityCases[i];
      const key = formatSyncAggregateKey(c.entityType, c.entityId);
      server.revisions.set(key, 2); // Server is at rev 2 while local proposes baseRevision 1
      const actId = parseSyncActionId(`018f7c40-100${i}-7000-8000-00000000000${i}`);
      await syncOutboxRepository.enqueue({
        workplaceId: WP_ID,
        actionId: actId,
        kind: c.kind,
        primaryAggregateKey: key,
        baseRevisions: { [key]: 1 },
        payload: c.payload,
      });
    }

    // Push -> all 10 entity families produce open conflicts
    await syncService.syncWorkplace(WP_ID, {
      enrollment: ENROLLMENT_A,
      allowGatedUpload: true,
    });
    const open = await resolutionService.listOpenConflicts(WP_ID);
    expect(open).toHaveLength(entityCases.length);

    // Resolve every single entity family via Keep mine -> all 10 apply cleanly at rev 3!
    for (const conflict of open) {
      const res = await resolutionService.keepMine(WP_ID, conflict.conflictId, {
        syncImmediately: true,
        syncOptions: { enrollment: ENROLLMENT_A, allowGatedUpload: true },
      });
      expect(res.outcome).toBe('applied');
      expect(server.revisions.get(conflict.aggregateKey)).toBe(3);
    }
    expect(await resolutionService.countOpenConflicts(WP_ID)).toBe(0);

    // Audit logs NEVER enter Conflicts
    const badAuditActionId = parseSyncActionId('018f7c40-9999-7000-8000-000000009999');
    await expect(
      syncConflictRepository.recordPushConflict(
        WP_ID,
        {
          conflictId: 'cnf-audit-forbidden',
          actionId: badAuditActionId,
          workplaceId: WP_ID,
          aggregateKey: 'audit:aud-1',
          entityType: 'audit',
          entityId: 'aud-1',
          conflictReason: 'revision_mismatch',
          acceptedRevision: 1,
          acceptedSeq: 1,
          acceptedAt: NOW,
          acceptedByDeviceId: DEVICE_B,
          acceptedState: {},
          proposedBaseRevision: null,
          proposedActionKind: 'audit.append',
        },
        {
          workplaceId: WP_ID,
          actionId: badAuditActionId,
          sequenceNum: 100,
          kind: 'audit.append',
          status: 'pending',
          primaryAggregateKey: formatSyncAggregateKey('audit', 'aud-1'),
          aggregateKeys: [formatSyncAggregateKey('audit', 'aud-1')],
          baseRevisions: {},
          dependencies: [],
          prerequisiteActionIds: [],
          payload: { auditEvents: [] },
          auditEvents: [],
          clientEditedAt: NOW,
          attemptCount: 0,
          lastAttemptAt: null,
          nextRetryAt: null,
          lastErrorCode: null,
          lastErrorMessage: null,
          serverSeq: null,
          serverAcceptedAt: null,
          createdAt: NOW,
          updatedAt: NOW,
        },
      ),
    ).rejects.toThrow(SyncConflictInvariantError);

    // Replayed audit events on pull are idempotently deduplicated (zero duplicates)
    const replayedAudit = {
      id: 'aud-replay-1',
      workplaceId: WP_ID,
      entityType: 'journal',
      entityId: JRN_1,
      action: AuditAction.UPDATE,
      changes: JSON.stringify({ schemaVersion: 2, action: 'UPDATE' }),
      timestamp: NOW,
      createdAt: NOW,
      source: 'app',
      eventType: 'journal.updated',
      correlationId: null,
    };
    await syncPullApplyRepository.applyPulledPage({
      workplaceId: WP_ID,
      nextSeq: server.checkpoint + 1,
      syncedAt: NOW,
      entries: [
        {
          serverSeq: server.checkpoint + 1,
          actionId: '018f7c40-8881-7000-8000-000000008881',
          kind: 'audit.append',
          actingUserId: USER_A,
          originDeviceId: DEVICE_B,
          clientEditedAt: NOW,
          serverAcceptedAt: NOW,
          revisions: {},
          entities: {},
          tombstones: [],
          auditLogs: [replayedAudit, replayedAudit],
        },
      ],
    });
    await syncPullApplyRepository.applyPulledPage({
      workplaceId: WP_ID,
      nextSeq: server.checkpoint + 2,
      syncedAt: NOW + 1,
      entries: [
        {
          serverSeq: server.checkpoint + 2,
          actionId: '018f7c40-8882-7000-8000-000000008882',
          kind: 'audit.append',
          actingUserId: USER_A,
          originDeviceId: DEVICE_B,
          clientEditedAt: NOW,
          serverAcceptedAt: NOW + 1,
          revisions: {},
          entities: {},
          tombstones: [],
          auditLogs: [replayedAudit],
        },
      ],
    });
    const replayMatches = await database
      .get<AuditLog>('audit_logs')
      .query(Q.where('id', 'aud-replay-1'))
      .fetch();
    expect(replayMatches).toHaveLength(1);
    expect(await resolutionService.countOpenConflicts(WP_ID)).toBe(0);
  });

  it('releases and orders dependent held actions after Keep mine and Keep cloud when parent remains active', async () => {
    await seedBaseWorkplace();
    await database.write(async () => {
      await database.batch(
        database.get<Account>('accounts').prepareCreate(row => {
          row._raw.id = ACC_TEMP;
          row.workplaceId = WP_ID;
          row.name = 'Side Wallet';
          row.accountType = AccountType.ASSET;
          row.accountSubtype = AccountSubtype.CASH;
          row.currencyCode = 'INR';
        }),
        database.get<SyncEntityRevision>('sync_entity_revisions').prepareCreate(row => {
          row._raw.id = `${WP_ID}:account:${ACC_TEMP}`;
          row.workplaceId = WP_ID;
          row.aggregateKey = `account:${ACC_TEMP}`;
          row.entityType = 'account';
          row.entityId = ACC_TEMP;
          row.revision = 1;
          row.serverSeq = 1;
        }),
      );
    });

    const server = new MockConflictSyncServer();
    server.revisions.set(`account:${ACC_TEMP}`, 1);
    const client = server.createClient();
    const syncService = new WorkplaceIncrementalSyncService(client, new CloudAuthService(client));
    const resolutionService = new WorkplaceConflictResolutionService(
      syncConflictRepository,
      syncService,
    );

    // Device B renames ACC_TEMP (active at rev 2)
    server.pushRaw(DEVICE_B, [
      {
        actionId: '018f7c40-0040-7000-8000-000000000040',
        kind: 'account.upsert',
        clientEditedAt: NOW,
        baseRevisions: { [`account:${ACC_TEMP}`]: 1 },
        dependencies: [],
        payload: { account: makeAccountPayload(ACC_TEMP, 'Cloud Wallet'), metadata: null },
        auditEvents: [],
      },
    ]);

    // Device A queues stale edit on ACC_TEMP + held journal depending on ACC_TEMP
    const accEditId = parseSyncActionId('018f7c40-0041-7000-8000-000000000041');
    const depJrnId = parseSyncActionId('018f7c40-0042-7000-8000-000000000042');
    await syncOutboxRepository.enqueueBatch([
      {
        workplaceId: WP_ID,
        actionId: accEditId,
        kind: 'account.upsert',
        primaryAggregateKey: formatSyncAggregateKey('account', ACC_TEMP),
        baseRevisions: { [formatSyncAggregateKey('account', ACC_TEMP)]: 1 },
        payload: { account: makeAccountPayload(ACC_TEMP, 'My Wallet'), metadata: null },
      },
      {
        workplaceId: WP_ID,
        actionId: depJrnId,
        kind: 'journal.upsert',
        primaryAggregateKey: formatSyncAggregateKey('journal', JRN_2),
        baseRevisions: { [formatSyncAggregateKey('journal', JRN_2)]: null },
        dependencies: [
          formatSyncAggregateKey('account', ACC_TEMP),
          formatSyncAggregateKey('account', ACC_FOOD),
        ],
        prerequisiteActionIds: [accEditId],
        payload: {
          journal: makeJournalPayload(JRN_2, 'Side Wallet Spend', 80),
          transactions: makeTxPair(JRN_2, 80, 'tx-km-dep', { creditAccountId: ACC_TEMP }),
          journalMetadata: null,
          openItems: [],
          settlementAllocations: [],
          inboxRecords: [],
        },
      },
    ]);

    await syncService.syncWorkplace(WP_ID, {
      enrollment: ENROLLMENT_A,
      allowGatedUpload: true,
    });
    const [conflict] = await resolutionService.listOpenConflicts(WP_ID);
    expect((await syncOutboxRepository.findByActionId(WP_ID, depJrnId))?.status).toBe('held');

    // Keep mine rewrites prerequisiteActionIds to newActionId, orders depJrnId AFTER newActionId,
    // and both sync cleanly in order!
    const keepMine = await resolutionService.keepMine(WP_ID, conflict.conflictId, {
      syncImmediately: false,
    });
    expect(keepMine.releasedActionIds).toEqual([depJrnId]);
    const newActionRow = await syncOutboxRepository.findByActionId(WP_ID, keepMine.newActionId!);
    const releasedDepRow = await syncOutboxRepository.findByActionId(WP_ID, depJrnId);
    expect(releasedDepRow?.status).toBe('pending');
    expect(releasedDepRow?.prerequisiteActionIds).toEqual([keepMine.newActionId]);
    expect(releasedDepRow!.sequenceNum).toBeGreaterThan(newActionRow!.sequenceNum);

    const syncRes = await syncService.syncWorkplace(WP_ID, {
      enrollment: ENROLLMENT_A,
      allowGatedUpload: true,
    });
    expect(syncRes.pushedAppliedCount).toBe(2);
    const newIdx = server.events.findIndex(e => e.actionId === keepMine.newActionId);
    const depIdx = server.events.findIndex(e => e.actionId === depJrnId);
    expect(newIdx).toBeGreaterThan(-1);
    expect(depIdx).toBeGreaterThan(newIdx);
  });

  it('preserves existing reversal pair links during conflict resolution without allowing reversal undo', async () => {
    await seedBaseWorkplace();
    const origId = asJournalId('jrn-rev-orig');
    const revId = asJournalId('jrn-rev-pair');
    await database.write(async () => {
      await database.batch(
        database.get<Journal>('journals').prepareCreate(row => {
          row._raw.id = origId;
          row.workplaceId = WP_ID;
          row.journalDate = NOW - 500;
          row.description = 'Original';
          row.currencyCode = 'INR';
          row.status = JournalStatus.REVERSED;
          row.reversingJournalId = revId;
          row.totalAmount = 200;
          row.transactionCount = 2;
          row.displayType = JournalDisplayType.EXPENSE;
        }),
        database.get<Journal>('journals').prepareCreate(row => {
          row._raw.id = revId;
          row.workplaceId = WP_ID;
          row.journalDate = NOW - 400;
          row.description = 'Reversal of Original';
          row.currencyCode = 'INR';
          row.status = JournalStatus.POSTED;
          row.originalJournalId = origId;
          row.totalAmount = 200;
          row.transactionCount = 2;
          row.displayType = JournalDisplayType.EXPENSE;
        }),
      );
    });

    const resolutionService = new WorkplaceConflictResolutionService();
    const keepLinkActionId = parseSyncActionId('018f7c40-0045-7000-8000-000000000045');
    await syncConflictRepository.recordPushConflict(
      WP_ID,
      {
        conflictId: 'cnf-preserve-rev-link',
        actionId: keepLinkActionId,
        workplaceId: WP_ID,
        aggregateKey: `journal:${revId}`,
        entityType: 'journal',
        entityId: revId,
        conflictReason: 'revision_mismatch',
        acceptedRevision: 2,
        acceptedSeq: 3,
        acceptedAt: NOW,
        acceptedByDeviceId: DEVICE_B,
        acceptedState: {
          journal: makeJournalPayload(revId, 'Cloud Reversal Note', 200, {
            originalJournalId: origId,
          }),
        },
        proposedBaseRevision: 1,
        proposedActionKind: 'journal.upsert',
      },
      {
        workplaceId: WP_ID,
        actionId: keepLinkActionId,
        sequenceNum: 10,
        kind: 'journal.upsert',
        status: 'pending',
        primaryAggregateKey: formatSyncAggregateKey('journal', revId),
        aggregateKeys: [formatSyncAggregateKey('journal', revId)],
        baseRevisions: { [formatSyncAggregateKey('journal', revId)]: 1 },
        dependencies: [],
        prerequisiteActionIds: [],
        payload: {
          journal: makeJournalPayload(revId, 'My Reversal Note', 200, {
            originalJournalId: origId,
          }),
          transactions: makeTxPair(revId, 200, 'tx-rev-keep'),
          journalMetadata: null,
          openItems: [],
          settlementAllocations: [],
          inboxRecords: [],
        },
        auditEvents: [],
        clientEditedAt: NOW,
        attemptCount: 0,
        lastAttemptAt: null,
        nextRetryAt: null,
        lastErrorCode: null,
        lastErrorMessage: null,
        serverSeq: null,
        serverAcceptedAt: null,
        createdAt: NOW,
        updatedAt: NOW,
      },
    );

    const res = await resolutionService.keepMine(WP_ID, 'cnf-preserve-rev-link');
    expect(res.outcome).toBe('queued');
    const [updatedRev] = await database
      .get<Journal>('journals')
      .query(Q.where('id', revId))
      .fetch();
    expect(updatedRev.originalJournalId).toBe(origId);
    expect(updatedRev.description).toBe('My Reversal Note');

    // Attempting to clear originalJournalId (undo reversal link) through Keep mine is rejected!
    const undoLinkActionId = parseSyncActionId('018f7c40-0046-7000-8000-000000000046');
    await syncConflictRepository.recordPushConflict(
      WP_ID,
      {
        conflictId: 'cnf-undo-rev-link',
        actionId: undoLinkActionId,
        workplaceId: WP_ID,
        aggregateKey: `journal:${revId}`,
        entityType: 'journal',
        entityId: revId,
        conflictReason: 'revision_mismatch',
        acceptedRevision: 3,
        acceptedSeq: 4,
        acceptedAt: NOW,
        acceptedByDeviceId: DEVICE_B,
        acceptedState: {
          journal: makeJournalPayload(revId, 'Cloud Reversal Note', 200, {
            originalJournalId: origId,
          }),
        },
        proposedBaseRevision: 2,
        proposedActionKind: 'journal.upsert',
      },
      {
        workplaceId: WP_ID,
        actionId: undoLinkActionId,
        sequenceNum: 11,
        kind: 'journal.upsert',
        status: 'pending',
        primaryAggregateKey: formatSyncAggregateKey('journal', revId),
        aggregateKeys: [formatSyncAggregateKey('journal', revId)],
        baseRevisions: { [formatSyncAggregateKey('journal', revId)]: 2 },
        dependencies: [],
        prerequisiteActionIds: [],
        payload: {
          journal: makeJournalPayload(revId, 'Attempted Undo Reversal', 200, {
            originalJournalId: null,
          }),
          transactions: makeTxPair(revId, 200, 'tx-rev-undo'),
          journalMetadata: null,
          openItems: [],
          settlementAllocations: [],
          inboxRecords: [],
        },
        auditEvents: [],
        clientEditedAt: NOW,
        attemptCount: 0,
        lastAttemptAt: null,
        nextRetryAt: null,
        lastErrorCode: null,
        lastErrorMessage: null,
        serverSeq: null,
        serverAcceptedAt: null,
        createdAt: NOW,
        updatedAt: NOW,
      },
    );
    await expect(resolutionService.keepMine(WP_ID, 'cnf-undo-rev-link')).rejects.toThrow(
      SyncConflictInvariantError,
    );
  });

  it.each(['cloud', 'discard'] as const)(
    'applies partial journal state on %s',
    async resolution => {
      await seedBaseWorkplace();
      const server = new MockConflictSyncServer();
      const key = formatSyncAggregateKey('journal', JRN_1);
      server.revisions.set(key, 2);
      server.entityStates.set(key, { journal: { id: JRN_1, status: 'SKIPPED' } });
      const client = server.createClient();
      const syncService = new WorkplaceIncrementalSyncService(client, new CloudAuthService(client));
      const resolutionService = new WorkplaceConflictResolutionService(
        syncConflictRepository,
        syncService,
      );
      await syncOutboxRepository.enqueue({
        workplaceId: WP_ID,
        actionId: parseSyncActionId('018f7c40-0051-7000-8000-000000000051'),
        kind: 'journal.upsert',
        primaryAggregateKey: key,
        baseRevisions: { [key]: 1 },
        payload: {
          journal: makeJournalPayload(JRN_1, 'Local', 100),
          transactions: makeTxPair(JRN_1, 100, 'tx-partial'),
          journalMetadata: null,
          openItems: [],
          settlementAllocations: [],
          inboxRecords: [],
        },
      });
      await syncService.syncWorkplace(WP_ID, { enrollment: ENROLLMENT_A, allowGatedUpload: true });
      const [conflict] = await resolutionService.listOpenConflicts(WP_ID);
      if (resolution === 'cloud') await resolutionService.keepCloud(WP_ID, conflict.conflictId);
      else await syncConflictRepository.applyDiscardAllConflicts(WP_ID);
      const [journal] = await database.get<Journal>('journals').query(Q.where('id', JRN_1)).fetch();
      expect(journal.status).toBe(JournalStatus.SKIPPED);
    },
  );

  it.each(['cloud', 'discard'] as const)('applies partial inbox state on %s', async resolution => {
    await seedBaseWorkplace();
    await database.write(async () => {
      await database.get<TransactionInboxRecord>('transaction_inbox_records').create(row => {
        row._raw.id = INBOX_1;
        row.workplaceId = WP_ID;
        row.channel = 'sms';
        row.deviceSourceId = 'sms-1';
        row.inputDate = NOW;
        row.inputFingerprint = 'sha256:abc';
        row.parseStatus = InboxParseStatus.PARSED;
        row.direction = TransactionDirection.DEBIT;
        row.processingStatus = InboxProcessingStatus.PENDING;
        row.firstSeenAt = NOW;
        row.lastScannedAt = NOW;
      });
    });
    const server = new MockConflictSyncServer();
    const key = formatSyncAggregateKey('inbox_record', INBOX_1);
    server.revisions.set(key, 2);
    server.entityStates.set(key, {
      inboxRecord: {
        id: INBOX_1,
        workplaceId: WP_ID,
        channel: 'sms',
        processingStatus: 'dismissed',
        linkedJournalId: null,
        updatedAt: NOW,
      },
    });
    const client = server.createClient();
    const syncService = new WorkplaceIncrementalSyncService(client, new CloudAuthService(client));
    const resolutionService = new WorkplaceConflictResolutionService(
      syncConflictRepository,
      syncService,
    );
    await syncOutboxRepository.enqueue({
      workplaceId: WP_ID,
      actionId: parseSyncActionId('018f7c40-0051-7000-8000-000000000051'),
      kind: 'inbox_record.upsert',
      primaryAggregateKey: key,
      baseRevisions: { [key]: 1 },
      payload: {
        inboxRecord: {
          id: INBOX_1,
          workplaceId: WP_ID,
          channel: 'sms',
          deviceSourceId: 'sms-1',
          inputDate: NOW,
          inputFingerprint: 'sha256:abc',
          parseStatus: 'parsed',
          parsedAmount: null,
          parsedCurrencyCode: null,
          parsedMerchant: null,
          parsedAccountSource: null,
          referenceNumber: null,
          direction: 'debit',
          processingStatus: 'pending',
          linkedJournalId: null,
          duplicateJournalId: null,
          duplicateConfidence: null,
          parseConfidence: null,
          parseReason: null,
          metadataJson: null,
          firstSeenAt: NOW,
          lastScannedAt: NOW,
          processedAt: null,
          createdAt: NOW,
          updatedAt: NOW,
        },
        journalMetadata: null,
      },
    });
    await syncService.syncWorkplace(WP_ID, { enrollment: ENROLLMENT_A, allowGatedUpload: true });
    const [conflict] = await resolutionService.listOpenConflicts(WP_ID);
    if (resolution === 'cloud') await resolutionService.keepCloud(WP_ID, conflict.conflictId);
    else await syncConflictRepository.applyDiscardAllConflicts(WP_ID);
    const [inbox] = await database
      .get<TransactionInboxRecord>('transaction_inbox_records')
      .query(Q.where('id', INBOX_1))
      .fetch();
    expect(inbox.processingStatus).toBe(InboxProcessingStatus.DISMISSED);
  });

  it.each(['cloud', 'discard'] as const)(
    'retires a duplicate occurrence on %s',
    async resolution => {
      await seedBaseWorkplace();
      const server = new MockConflictSyncServer();
      const client = server.createClient();
      const syncService = new WorkplaceIncrementalSyncService(client, new CloudAuthService(client));
      const resolutionService = new WorkplaceConflictResolutionService(
        syncConflictRepository,
        syncService,
      );

      const occDay = 1796342400000;
      const jrnCloud = asJournalId('jrn-occ-cloud');
      const jrnLocal = asJournalId('jrn-occ-local');

      // Device B posts occurrence first
      server.pushRaw(DEVICE_B, [
        {
          actionId: '018f7c40-0050-7000-8000-000000000050',
          kind: 'planned_payment.occurrence_settle',
          clientEditedAt: NOW,
          baseRevisions: {},
          dependencies: [],
          payload: {
            plannedPaymentId: PLAN_1,
            occurrenceDay: occDay,
            journal: makeJournalPayload(jrnCloud, 'Rent Cloud', 10000, {
              plannedPaymentId: PLAN_1,
            }),
            retiredPlannedJournal: null,
            transactions: makeTxPair(jrnCloud, 10000, 'tx-oc-c'),
            journalMetadata: null,
            openItems: [],
            settlementAllocations: [],
            inboxRecords: [],
            plannedPayment: null,
          },
          auditEvents: [],
        },
      ]);

      // Device A queues competing POSTED occurrence -> triggers planned_occurrence_diverged conflict
      const localOccActionId = parseSyncActionId('018f7c40-0051-7000-8000-000000000051');
      await syncOutboxRepository.enqueue({
        workplaceId: WP_ID,
        actionId: localOccActionId,
        kind: 'planned_payment.occurrence_settle',
        primaryAggregateKey: formatSyncAggregateKey('journal', jrnLocal),
        baseRevisions: {},
        payload: {
          plannedPaymentId: PLAN_1,
          occurrenceDay: occDay,
          journal: makeJournalPayload(jrnLocal, 'Rent Local', 10500, { plannedPaymentId: PLAN_1 }),
          retiredPlannedJournal: null,
          transactions: makeTxPair(jrnLocal, 10500, 'tx-oc-l'),
          journalMetadata: null,
          openItems: [],
          settlementAllocations: [],
          inboxRecords: [],
          plannedPayment: null,
        },
      });

      await syncService.syncWorkplace(WP_ID, {
        enrollment: ENROLLMENT_A,
        allowGatedUpload: true,
      });
      const [occConflict] = await resolutionService.listOpenConflicts(WP_ID);
      expect(occConflict.conflictReason).toBe('planned_occurrence_diverged');
      expect(occConflict.entityId).toBe(jrnCloud);

      if (resolution === 'discard') {
        await database.write(async () => {
          const existingRevision = await database
            .get<SyncEntityRevision>('sync_entity_revisions')
            .query(Q.where('workplace_id', WP_ID), Q.where('aggregate_key', `journal:${jrnCloud}`))
            .fetch();
          const ops: Model[] = [
            database.get<Journal>('journals').prepareCreate(row => {
              row._raw.id = jrnLocal;
              row.workplaceId = WP_ID;
              row.journalDate = NOW;
              row.currencyCode = 'INR';
              row.status = JournalStatus.POSTED;
              row.totalAmount = 10500;
              row.transactionCount = 1;
              row.displayType = JournalDisplayType.EXPENSE;
            }),
            database.get<Transaction>('transactions').prepareCreate(row => {
              row._raw.id = 'tx-discard-duplicate';
              row.workplaceId = WP_ID;
              row.journalId = jrnLocal;
              row.accountId = ACC_BANK;
              row.amount = 10500;
              row.transactionType = TransactionType.CREDIT;
              row.currencyCode = 'INR';
              row.transactionDate = NOW;
            }),
          ];
          if (existingRevision.length) {
            ops.push(
              existingRevision[0].prepareUpdate(row => {
                row.revision = occConflict.acceptedRevision;
              }),
            );
          } else {
            ops.push(
              database.get<SyncEntityRevision>('sync_entity_revisions').prepareCreate(row => {
                row._raw.id = `${WP_ID}:journal:${jrnCloud}`;
                row.workplaceId = WP_ID;
                row.aggregateKey = `journal:${jrnCloud}`;
                row.entityType = 'journal';
                row.entityId = jrnCloud;
                row.revision = occConflict.acceptedRevision;
                row.serverSeq = occConflict.acceptedSeq;
              }),
            );
          }
          await database.batch(...ops);
        });
        await syncConflictRepository.applyDiscardAllConflicts(WP_ID);
        const [duplicate] = await database
          .get<Journal>('journals')
          .query(Q.where('id', jrnLocal))
          .fetch();
        const [transaction] = await database
          .get<Transaction>('transactions')
          .query(Q.where('id', 'tx-discard-duplicate'))
          .fetch();
        expect((duplicate._raw as Record<string, unknown>).deleted_at).toBeTruthy();
        expect((transaction._raw as Record<string, unknown>).deleted_at).toBeTruthy();
        const intents = await database
          .get<BalanceRebuildIntent>('balance_rebuild_intents')
          .query()
          .fetch();
        expect(intents.map(intent => intent.accountId)).toContain(ACC_BANK);
      } else {
        const res = await resolutionService.keepCloud(WP_ID, occConflict.conflictId);
        expect(res.removedActionIds).toEqual([localOccActionId]);
      }
      expect(await resolutionService.countOpenConflicts(WP_ID)).toBe(0);
      expect(server.postedOccurrences.get(`${PLAN_1}:${occDay}`)).toBe(jrnCloud);
    },
  );

  it('handles conflict detection and resolution within the 500 ms budget on a 10,000-record Workplace', async () => {
    await seedBaseWorkplace();

    // Seed 10,000 records (3,333 journals + 6,666 transactions + base records >= 10,000 rows)
    const JOURNAL_COUNT = 3333;
    const CHUNK = 500;
    const journalsCol = database.get<Journal>('journals');
    const txCol = database.get<Transaction>('transactions');
    for (let start = 0; start < JOURNAL_COUNT; start += CHUNK) {
      const end = Math.min(start + CHUNK, JOURNAL_COUNT);
      await database.write(async () => {
        const ops = [];
        for (let i = start; i < end; i++) {
          const jId = asJournalId(`jrn-bulk-${i}`);
          ops.push(
            journalsCol.prepareCreate(row => {
              row._raw.id = jId;
              row.workplaceId = WP_ID;
              row.journalDate = NOW - i * 1000;
              row.description = `Bulk ${i}`;
              row.currencyCode = 'INR';
              row.status = JournalStatus.POSTED;
              row.totalAmount = 100;
              row.transactionCount = 2;
              row.displayType = JournalDisplayType.EXPENSE;
            }),
            txCol.prepareCreate(row => {
              row._raw.id = asTransactionId(`tx-bulk-${i}-1`);
              row.workplaceId = WP_ID;
              row.journalId = jId;
              row.accountId = ACC_FOOD;
              row.amount = 100;
              row.transactionType = TransactionType.DEBIT;
              row.currencyCode = 'INR';
              row.transactionDate = NOW - i * 1000;
            }),
            txCol.prepareCreate(row => {
              row._raw.id = asTransactionId(`tx-bulk-${i}-2`);
              row.workplaceId = WP_ID;
              row.journalId = jId;
              row.accountId = ACC_BANK;
              row.amount = 100;
              row.transactionType = TransactionType.CREDIT;
              row.currencyCode = 'INR';
              row.transactionDate = NOW - i * 1000;
            }),
          );
        }
        await database.batch(ops);
      });
    }

    const totalJournalRows = await database.get<Journal>('journals').query().fetchCount();
    const totalTxRows = await database.get<Transaction>('transactions').query().fetchCount();
    expect(totalJournalRows + totalTxRows).toBeGreaterThanOrEqual(10_000);

    const resolutionService = new WorkplaceConflictResolutionService();

    // 1. Measure pull-time conflict detection on 10,000-record Workplace
    const targetJrnId = asJournalId('jrn-bulk-2500');
    const localActionId = parseSyncActionId('018f7c40-7001-7000-8000-000000007001');
    await syncOutboxRepository.enqueue({
      workplaceId: WP_ID,
      actionId: localActionId,
      kind: 'journal.upsert',
      primaryAggregateKey: formatSyncAggregateKey('journal', targetJrnId),
      baseRevisions: { [formatSyncAggregateKey('journal', targetJrnId)]: 1 },
      payload: {
        journal: makeJournalPayload(targetJrnId, 'Local Bulk Edit', 220),
        transactions: makeTxPair(targetJrnId, 220, 'tx-b-loc'),
        journalMetadata: null,
        openItems: [],
        settlementAllocations: [],
        inboxRecords: [],
      },
    });

    const tDetectStart = performance.now();
    await syncPullApplyRepository.applyPulledPage({
      workplaceId: WP_ID,
      nextSeq: 2,
      syncedAt: NOW,
      entries: [
        {
          serverSeq: 2,
          actionId: '018f7c40-7002-7000-8000-000000007002',
          kind: 'journal.upsert',
          actingUserId: USER_A,
          originDeviceId: DEVICE_B,
          clientEditedAt: NOW,
          serverAcceptedAt: NOW,
          revisions: { [`journal:${targetJrnId}`]: 2 },
          entities: {
            journals: [makeJournalPayload(targetJrnId, 'Cloud Bulk Edit', 240)],
            transactions: makeTxPair(targetJrnId, 240, 'tx-b-cld'),
          },
          tombstones: [],
          auditLogs: [],
        },
      ],
    });
    const detectMs = performance.now() - tDetectStart;

    const [bulkConflict] = await resolutionService.listOpenConflicts(WP_ID);
    expect(bulkConflict).toBeDefined();

    // 2. Measure Keep mine resolution on 10,000-record Workplace
    const tKeepMineStart = performance.now();
    await resolutionService.keepMine(WP_ID, bulkConflict.conflictId);
    const keepMineMs = performance.now() - tKeepMineStart;

    // 3. Measure Keep cloud resolution on 10,000-record Workplace
    const targetJrn2 = asJournalId('jrn-bulk-3000');
    const localActionId2 = parseSyncActionId('018f7c40-7003-7000-8000-000000007003');
    await syncOutboxRepository.enqueue({
      workplaceId: WP_ID,
      actionId: localActionId2,
      kind: 'journal.upsert',
      primaryAggregateKey: formatSyncAggregateKey('journal', targetJrn2),
      baseRevisions: { [formatSyncAggregateKey('journal', targetJrn2)]: 1 },
      payload: {
        journal: makeJournalPayload(targetJrn2, 'Local Bulk Edit 2', 260),
        transactions: makeTxPair(targetJrn2, 260, 'tx-b2-loc'),
        journalMetadata: null,
        openItems: [],
        settlementAllocations: [],
        inboxRecords: [],
      },
    });
    await syncPullApplyRepository.applyPulledPage({
      workplaceId: WP_ID,
      nextSeq: 3,
      syncedAt: NOW + 1,
      entries: [
        {
          serverSeq: 3,
          actionId: '018f7c40-7004-7000-8000-000000007004',
          kind: 'journal.upsert',
          actingUserId: USER_A,
          originDeviceId: DEVICE_B,
          clientEditedAt: NOW + 1,
          serverAcceptedAt: NOW + 1,
          revisions: { [`journal:${targetJrn2}`]: 2 },
          entities: {
            journals: [makeJournalPayload(targetJrn2, 'Cloud Bulk Edit 2', 280)],
            transactions: makeTxPair(targetJrn2, 280, 'tx-b2-cld'),
          },
          tombstones: [],
          auditLogs: [],
        },
      ],
    });
    const [bulkConflict2] = await resolutionService.listOpenConflicts(WP_ID);
    const tKeepCloudStart = performance.now();
    await resolutionService.keepCloud(WP_ID, bulkConflict2.conflictId);
    const keepCloudMs = performance.now() - tKeepCloudStart;

    // Report exact measurements and enforce the 500 ms plan budget
    console.info(
      `[PR 6 10k-record benchmark] rows=${totalJournalRows + totalTxRows} detect=${detectMs.toFixed(1)}ms keepMine=${keepMineMs.toFixed(1)}ms keepCloud=${keepCloudMs.toFixed(1)}ms`,
    );
    expect(detectMs).toBeLessThan(500);
    expect(keepMineMs).toBeLessThan(500);
    expect(keepCloudMs).toBeLessThan(500);
  });
});
