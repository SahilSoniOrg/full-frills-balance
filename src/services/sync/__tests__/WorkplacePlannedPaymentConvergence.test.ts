import { AppConfig } from '@/src/constants/app-config';
import type { SupabaseClient } from '@supabase/supabase-js';
import { database } from '@/src/data/database/Database';
import Account from '@/src/data/models/Account';
import BalanceRebuildIntent from '@/src/data/models/BalanceRebuildIntent';
import Journal from '@/src/data/models/Journal';
import PlannedPayment from '@/src/data/models/PlannedPayment';
import Transaction from '@/src/data/models/Transaction';
import TransactionInboxRecord from '@/src/data/models/TransactionInboxRecord';
import Workplace from '@/src/data/models/Workplace';
import WorkplaceSyncState from '@/src/data/models/WorkplaceSyncState';
import { syncConflictRepository } from '@/src/data/repositories/SyncConflictRepository';
import { syncOutboxRepository } from '@/src/data/repositories/SyncOutboxRepository';
import { syncPullApplyRepository } from '@/src/data/repositories/SyncPullApplyRepository';
import {
  arePostedFinancialEntriesEqual,
  buildOccurrenceIdentityKey,
  extractOccurrenceDay,
  rewriteOutboxActionJournalId,
} from '@/src/services/planned-payment/plannedOccurrenceConvergence';
import { normalizeToStartOfDay } from '@/src/services/planned-payment/plannedPaymentRecurrence';
import {
  AccountSubtype,
  AccountType,
  AuditAction,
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
  asJournalId,
  asPlannedPaymentId,
  asTransactionId,
  asWorkplaceId,
  type JournalId,
  type PlannedPaymentId,
} from '@/src/types/ids';
import { CloudAuthService } from '../CloudAuthService';
import {
  SYNC_CONTRACT_VERSION,
  type CloudUserId,
  type DeviceEnrollment,
  type DeviceEnrollmentId,
  type SyncPullChangeEntry,
} from '../contracts';
import type {
  SyncJournalMetadataPayload,
  SyncJournalPayload,
  SyncTransactionPayload,
} from '../journalSyncPayload';
import { formatSyncAggregateKey, parseSyncActionId } from '../outboxContracts';
import { WorkplaceConflictResolutionService } from '../WorkplaceConflictResolutionService';
import { WorkplaceIncrementalSyncService } from '../WorkplaceIncrementalSyncService';

jest.mock('@/src/services/RebuildQueueService', () => ({
  rebuildQueueService: {
    start: jest.fn(() => () => {}),
    flush: jest.fn().mockResolvedValue(undefined),
  },
}));

const WP_ID = asWorkplaceId('11111111-1111-4111-8111-111111111111');
const USER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' as CloudUserId;
const DEVICE_A = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' as DeviceEnrollmentId;
const DEVICE_B = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' as DeviceEnrollmentId;
const ACC_BANK = asAccountId('acc-bank-1');
const ACC_RENT = asAccountId('acc-rent-1');
const ACC_UTILITIES = asAccountId('acc-util-1');
const PLAN_A = asPlannedPaymentId('plan-rent-a');
const PLAN_B = asPlannedPaymentId('plan-rent-b');

const DAY_1 = normalizeToStartOfDay(new Date(2026, 11, 1, 9, 0, 0).getTime());
const DAY_2 = normalizeToStartOfDay(new Date(2027, 0, 1, 9, 0, 0).getTime());
const NOW = DAY_1 + 3_600_000;

const ENROLLMENT_A: DeviceEnrollment = {
  userId: USER_A,
  deviceId: DEVICE_A,
  installationKey: '12121212-1212-4121-8121-121212121212',
  platform: 'ios',
  enrolledAt: '2026-12-01T00:00:00Z',
  isNew: false,
};

function makeJournal(
  id: JournalId,
  status: JournalStatus,
  plannedPaymentId: PlannedPaymentId,
  amount: number,
  journalDate = DAY_1,
  currencyCode = 'INR',
): SyncJournalPayload {
  return {
    id,
    workplaceId: WP_ID,
    journalDate,
    description: `Rent (${id})`,
    notes: null,
    currencyCode,
    status,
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

function makeTxPair(
  journalId: JournalId,
  amount: number,
  prefix: string,
  options?: {
    reverseOrder?: boolean;
    currencyCode?: string;
    expenseAccountId?: typeof ACC_RENT;
    exchangeRate?: number | null;
    transactionDate?: number;
  },
): SyncTransactionPayload[] {
  const currencyCode = options?.currencyCode ?? 'INR';
  const expenseAccountId = options?.expenseAccountId ?? ACC_RENT;
  const exchangeRate = options?.exchangeRate ?? null;
  const transactionDate = options?.transactionDate ?? DAY_1;
  const debit: SyncTransactionPayload = {
    id: asTransactionId(`${prefix}-dr`),
    workplaceId: WP_ID,
    journalId,
    accountId: expenseAccountId,
    amount,
    transactionType: TransactionType.DEBIT,
    currencyCode,
    transactionDate,
    notes: null,
    exchangeRate,
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
  };
  const credit: SyncTransactionPayload = {
    id: asTransactionId(`${prefix}-cr`),
    workplaceId: WP_ID,
    journalId,
    accountId: ACC_BANK,
    amount,
    transactionType: TransactionType.CREDIT,
    currencyCode,
    transactionDate,
    notes: null,
    exchangeRate,
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
  };
  return options?.reverseOrder ? [credit, debit] : [debit, credit];
}

function makeMeta(
  id: string,
  journalId: JournalId,
  originalPlannedDate: number,
  extra?: Partial<SyncJournalMetadataPayload> & { sources?: unknown[] },
): SyncJournalMetadataPayload {
  const json: Record<string, unknown> = { originalPlannedDate };
  if (extra?.sources) {
    json.transactionCapture = { sources: extra.sources };
  }
  return {
    id,
    workplaceId: WP_ID,
    journalId,
    importSource: extra?.importSource ?? null,
    originalSmsId: extra?.originalSmsId ?? null,
    metadataJson: JSON.stringify(json),
    referenceNumber: extra?.referenceNumber ?? null,
    captureReviewState: extra?.captureReviewState ?? null,
    hasHistoricalSmsEvidence: extra?.hasHistoricalSmsEvidence ?? null,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function makeAudit(id: string, entityId: string, eventType = 'journal.posted') {
  return {
    id,
    workplaceId: WP_ID,
    entityType: 'journal',
    entityId,
    action: AuditAction.CREATE,
    changes: JSON.stringify({ schemaVersion: 2 }),
    timestamp: NOW,
    createdAt: NOW,
    source: 'app',
    eventType,
    correlationId: null,
  };
}

async function seedWorkplaceWithPlan(options?: {
  planId?: PlannedPaymentId;
  nextOccurrence?: number;
  endDate?: number;
  status?: PlannedPaymentStatus;
}) {
  const planId = options?.planId ?? PLAN_A;
  const nextOccurrence = options?.nextOccurrence ?? DAY_1;
  const status = options?.status ?? PlannedPaymentStatus.ACTIVE;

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
        row._raw.id = ACC_RENT;
        row.workplaceId = WP_ID;
        row.name = 'Rent';
        row.accountType = AccountType.EXPENSE;
        row.accountSubtype = AccountSubtype.OTHER;
        row.currencyCode = 'INR';
      }),
      database.get<Account>('accounts').prepareCreate(row => {
        row._raw.id = ACC_UTILITIES;
        row.workplaceId = WP_ID;
        row.name = 'Utilities';
        row.accountType = AccountType.EXPENSE;
        row.accountSubtype = AccountSubtype.OTHER;
        row.currencyCode = 'INR';
      }),
      database.get<PlannedPayment>('planned_payments').prepareCreate(row => {
        row._raw.id = planId;
        row.workplaceId = WP_ID;
        row.name = 'Monthly Rent';
        row.amount = 15000;
        row.currencyCode = 'INR';
        row.fromAccountId = ACC_BANK;
        row.toAccountId = ACC_RENT;
        row.intervalN = 1;
        row.intervalType = PlannedPaymentInterval.MONTHLY;
        row.startDate = DAY_1;
        if (options?.endDate !== undefined) row.endDate = options.endDate;
        row.nextOccurrence = nextOccurrence;
        row.status = status;
        row.isAutoPost = false;
        row.recurrenceDay = 1;
      }),
      database.get<WorkplaceSyncState>('workplace_sync_states').prepareCreate(row => {
        row._raw.id = WP_ID;
        row.workplaceId = WP_ID;
        row.cloudWorkplaceId = WP_ID;
        row.cloudDeviceEnrollmentId = DEVICE_A;
        row.syncMode = 'automatic';
        row.lastAcceptedCheckpoint = 1;
      }),
    );
  });
}

describe('Workplace Planned Payment Occurrence Convergence (PR 8)', () => {
  beforeEach(async () => {
    AppConfig.features.cloudWorkplaceUploadEnabled = true;
    jest.clearAllMocks();
    await database.write(async () => {
      await database.unsafeResetDatabase();
    });
  });

  describe('Pure occurrence identity, entry comparison, cursor & rewrite rules', () => {
    it('uses originalPlannedDate over journalDate for canonical occurrenceDay and keeps distinct plannedPaymentIds separate', () => {
      const shiftedDate = DAY_1 + 3 * 86_400_000;
      const metaWithOrig = JSON.stringify({ originalPlannedDate: DAY_1 });
      expect(extractOccurrenceDay(shiftedDate, metaWithOrig)).toBe(DAY_1);
      expect(extractOccurrenceDay(shiftedDate, null)).toBe(normalizeToStartOfDay(shiftedDate));

      const keyA = buildOccurrenceIdentityKey(WP_ID, PLAN_A, DAY_1);
      const keyB = buildOccurrenceIdentityKey(WP_ID, PLAN_B, DAY_1);
      expect(keyA).not.toBe(keyB);
    });

    it('compares competing POSTED entries by currencyCode and active line multiset ignoring order and transaction IDs', () => {
      const jrnA = asJournalId('jrn-a');
      const jrnB = asJournalId('jrn-b');
      const txA = makeTxPair(jrnA, 15000, 'a', { reverseOrder: false });
      const txB = makeTxPair(jrnB, 15000, 'b', { reverseOrder: true });

      expect(arePostedFinancialEntriesEqual('INR', txA, 'INR', txB)).toBe(true);

      // Different amount -> false
      expect(
        arePostedFinancialEntriesEqual('INR', txA, 'INR', makeTxPair(jrnB, 15500, 'b-amt')),
      ).toBe(false);

      // Different account -> false
      expect(
        arePostedFinancialEntriesEqual(
          'INR',
          txA,
          'INR',
          makeTxPair(jrnB, 15000, 'b-acc', { expenseAccountId: ACC_UTILITIES }),
        ),
      ).toBe(false);

      // Different currency -> false
      expect(
        arePostedFinancialEntriesEqual(
          'INR',
          txA,
          'USD',
          makeTxPair(jrnB, 15000, 'b-cur', { currencyCode: 'USD' }),
        ),
      ).toBe(false);

      // Different exchangeRate -> false
      expect(
        arePostedFinancialEntriesEqual(
          'INR',
          txA,
          'INR',
          makeTxPair(jrnB, 15000, 'b-fx', { exchangeRate: 83.5 }),
        ),
      ).toBe(false);

      // Soft-deleted lines are ignored
      const txBWithDeleted = [
        ...txB,
        {
          ...txB[0],
          id: 'b-deleted-extra',
          amount: 99999,
          deletedAt: NOW,
        },
      ];
      expect(arePostedFinancialEntriesEqual('INR', txA, 'INR', txBWithDeleted)).toBe(true);
    });

    it('rewrites queued dependent outbox actions from retired duplicate journal ID to canonicalJournalId', () => {
      const dupId = asJournalId('jrn-local-dup');
      const canonId = asJournalId('jrn-cloud-canon');
      const convergedActionId = parseSyncActionId('018f7c30-0001-7000-8000-000000000001');
      const depActionId = parseSyncActionId('018f7c30-0002-7000-8000-000000000002');

      const rewritten = rewriteOutboxActionJournalId(
        {
          actionId: depActionId,
          kind: 'journal.upsert',
          primaryAggregateKey: formatSyncAggregateKey('journal', dupId),
          aggregateKeys: [formatSyncAggregateKey('journal', dupId)],
          dependencies: [formatSyncAggregateKey('account', ACC_BANK)],
          baseRevisions: { [formatSyncAggregateKey('journal', dupId)]: null },
          prerequisiteActionIds: [convergedActionId],
          payload: {
            journal: makeJournal(dupId, JournalStatus.POSTED, PLAN_A, 15000),
            transactions: makeTxPair(dupId, 15000, 'dep-tx'),
            journalMetadata: makeMeta('meta-1', dupId, DAY_1),
            inboxRecords: [
              {
                id: 'inb-1',
                linkedJournalId: dupId,
                duplicateJournalId: null,
              },
            ],
          },
          auditEvents: [makeAudit('aud-dep-1', dupId)],
        },
        dupId,
        canonId,
        { canonicalRevision: 2, convergedActionId },
      );

      expect(rewritten).not.toBeNull();
      expect(rewritten!.primaryAggregateKey).toBe(formatSyncAggregateKey('journal', canonId));
      expect(rewritten!.aggregateKeys).toEqual([formatSyncAggregateKey('journal', canonId)]);
      expect(rewritten!.baseRevisions[formatSyncAggregateKey('journal', canonId)]).toBe(2);
      expect(rewritten!.prerequisiteActionIds).toEqual([]);
      expect((rewritten!.payload.journal as SyncJournalPayload).id).toBe(canonId);
      expect(
        (rewritten!.payload.transactions as SyncTransactionPayload[]).every(
          t => t.journalId === canonId,
        ),
      ).toBe(true);
      expect((rewritten!.payload.journalMetadata as SyncJournalMetadataPayload).journalId).toBe(
        canonId,
      );
      expect(rewritten!.auditEvents[0].entityId).toBe(canonId);
    });
  });

  describe('Client-side atomic convergence on push & pull', () => {
    it('handles planned_occurrence_converged on push: retires local duplicate, retargets inbox, rewrites dependent action, and advances cursor monotonically', async () => {
      await seedWorkplaceWithPlan({ nextOccurrence: DAY_1, endDate: DAY_1 });
      const dupId = asJournalId('jrn-local-dup-1');
      const canonId = asJournalId('jrn-cloud-canon-1');

      // Seed local duplicate PLANNED journal + tx + inbox link
      await database.write(async () => {
        await database.batch(
          database.get<Journal>('journals').prepareCreate(row => {
            row._raw.id = dupId;
            row.workplaceId = WP_ID;
            row.journalDate = DAY_1;
            row.description = 'Local Duplicate Planned';
            row.currencyCode = 'INR';
            row.status = JournalStatus.PLANNED;
            row.plannedPaymentId = PLAN_A;
            row.totalAmount = 15000;
            row.transactionCount = 2;
            row.displayType = JournalDisplayType.EXPENSE;
          }),
          database.get<Transaction>('transactions').prepareCreate(row => {
            row._raw.id = 'tx-dup-1';
            row.workplaceId = WP_ID;
            row.journalId = dupId;
            row.accountId = ACC_RENT;
            row.amount = 15000;
            row.transactionType = TransactionType.DEBIT;
            row.currencyCode = 'INR';
            row.transactionDate = DAY_1;
          }),
          database.get<TransactionInboxRecord>('transaction_inbox_records').prepareCreate(row => {
            row._raw.id = 'inb-dup-1';
            row.workplaceId = WP_ID;
            row.channel = 'sms';
            row.deviceSourceId = 'sms-100';
            row.inputDate = DAY_1;
            row.inputFingerprint = 'fp-100';
            row.parseStatus = InboxParseStatus.PARSED;
            row.direction = TransactionDirection.DEBIT;
            row.processingStatus = InboxProcessingStatus.IMPORTED;
            row.linkedJournalId = dupId;
            row.firstSeenAt = NOW;
            row.lastScannedAt = NOW;
          }),
        );
      });

      const genActionId = parseSyncActionId('018f7c30-0101-7000-8000-000000000001');
      const editActionId = parseSyncActionId('018f7c30-0102-7000-8000-000000000002');
      await syncOutboxRepository.enqueueBatch([
        {
          workplaceId: WP_ID,
          actionId: genActionId,
          kind: 'planned_payment.occurrence_settle',
          primaryAggregateKey: formatSyncAggregateKey('journal', dupId),
          aggregateKeys: [
            formatSyncAggregateKey('journal', dupId),
            formatSyncAggregateKey('planned_payment', PLAN_A),
          ],
          baseRevisions: { [formatSyncAggregateKey('journal', dupId)]: null },
          payload: {
            plannedPaymentId: PLAN_A,
            occurrenceDay: DAY_1,
            journal: makeJournal(dupId, JournalStatus.PLANNED, PLAN_A, 15000),
            retiredPlannedJournal: null,
            transactions: makeTxPair(dupId, 15000, 'tx-dup'),
            journalMetadata: null,
            openItems: [],
            settlementAllocations: [],
            inboxRecords: [],
            plannedPayment: null,
          },
        },
        {
          workplaceId: WP_ID,
          actionId: editActionId,
          kind: 'journal.upsert',
          primaryAggregateKey: formatSyncAggregateKey('journal', dupId),
          baseRevisions: { [formatSyncAggregateKey('journal', dupId)]: null },
          prerequisiteActionIds: [genActionId],
          payload: {
            journal: makeJournal(dupId, JournalStatus.POSTED, PLAN_A, 15000),
            transactions: makeTxPair(dupId, 15000, 'tx-dep'),
            journalMetadata: null,
            openItems: [],
            settlementAllocations: [],
            inboxRecords: [],
          },
        },
      ]);

      // Mock server returns planned_occurrence_converged for genActionId, then applied for rewritten editActionId!
      const pushedPayloads: Record<string, unknown>[] = [];
      const mockClient = {
        auth: {
          getSession: jest.fn(async () => ({
            data: { session: { user: { id: USER_A } } },
            error: null,
          })),
        },
        rpc: jest.fn(async (name: string, args: Record<string, unknown>) => {
          if (name === 'push_workplace_actions') {
            const actions = args.p_actions as {
              actionId: string;
              payload: Record<string, unknown>;
            }[];
            const results = actions.map(a => {
              pushedPayloads.push(a);
              if (a.actionId === genActionId) {
                return {
                  actionId: genActionId,
                  status: 'planned_occurrence_converged',
                  canonicalJournalId: canonId,
                  nextOccurrence: DAY_2,
                  plannedPaymentStatus: PlannedPaymentStatus.COMPLETED,
                  serverSeq: 2,
                  serverAcceptedAt: NOW + 1,
                  newRevisions: {
                    [`journal:${canonId}`]: 1,
                    [`planned_payment:${PLAN_A}`]: 2,
                  },
                };
              }
              return {
                actionId: a.actionId,
                status: 'applied',
                serverSeq: 3,
                serverAcceptedAt: NOW + 2,
                newRevisions: { [`journal:${canonId}`]: 2 },
              };
            });
            return {
              data: { contractVersion: SYNC_CONTRACT_VERSION, workplaceId: WP_ID, results },
              error: null,
            };
          }
          if (name === 'pull_workplace_changes') {
            return {
              data: {
                contractVersion: SYNC_CONTRACT_VERSION,
                workplaceId: WP_ID,
                fromSeq: 1,
                nextSeq: 3,
                hasMore: false,
                latestServerSeq: 3,
                entries: [],
              },
              error: null,
            };
          }
          return { data: null, error: { message: `Unexpected RPC ${name}` } };
        }),
      } as unknown as SupabaseClient;

      const service = new WorkplaceIncrementalSyncService(
        mockClient,
        new CloudAuthService(mockClient),
      );
      const res = await service.syncWorkplace(WP_ID, {
        enrollment: ENROLLMENT_A,

        nowMs: NOW,
      });

      expect(res.pushedConvergedCount).toBe(1);
      expect(res.pushedAppliedCount).toBe(1);

      // Duplicate journal retired locally
      const [dupJrn] = await database.get<Journal>('journals').query().fetch();
      expect((dupJrn._raw as { deleted_at?: number | null }).deleted_at).not.toBeNull();

      // Local inbox record retargeted to canonicalJournalId
      const [inb] = await database
        .get<TransactionInboxRecord>('transaction_inbox_records')
        .query()
        .fetch();
      expect(inb.linkedJournalId).toBe(canonId);

      // Planned payment cursor advanced monotonically and transitioned to COMPLETED past endDate
      const [plan] = await database.get<PlannedPayment>('planned_payments').query().fetch();
      expect(plan.nextOccurrence).toBe(DAY_2);
      expect(plan.status).toBe(PlannedPaymentStatus.COMPLETED);

      // Dependent edit action was rewritten to canonicalJournalId before push!
      const pushedEdit = pushedPayloads.find(p => p.actionId === editActionId) as
        | { payload: { journal: SyncJournalPayload }; baseRevisions: Record<string, number | null> }
        | undefined;
      expect(pushedEdit).toBeDefined();
      expect(pushedEdit!.payload.journal.id).toBe(canonId);
      expect(pushedEdit!.baseRevisions[`journal:${canonId}`]).toBe(1);
    });

    it('converges matching POSTED and flags planned_occurrence_diverged on pull without leaving two active POSTED journals', async () => {
      await seedWorkplaceWithPlan({ nextOccurrence: DAY_1 });
      const localDupId = asJournalId('jrn-local-posted');
      const cloudCanonId = asJournalId('jrn-cloud-posted');

      // Seed local unpushed POSTED journal with diverging amount (15500 vs cloud 15000)
      await database.write(async () => {
        await database.batch(
          database.get<Journal>('journals').prepareCreate(row => {
            row._raw.id = localDupId;
            row.workplaceId = WP_ID;
            row.journalDate = DAY_1;
            row.description = 'Local Diverging Rent';
            row.currencyCode = 'INR';
            row.status = JournalStatus.POSTED;
            row.plannedPaymentId = PLAN_A;
            row.totalAmount = 15500;
            row.transactionCount = 2;
            row.displayType = JournalDisplayType.EXPENSE;
          }),
          database.get<Transaction>('transactions').prepareCreate(row => {
            row._raw.id = 'tx-local-div-1';
            row.workplaceId = WP_ID;
            row.journalId = localDupId;
            row.accountId = ACC_RENT;
            row.amount = 15500;
            row.transactionType = TransactionType.DEBIT;
            row.currencyCode = 'INR';
            row.transactionDate = DAY_1;
          }),
          database.get<Transaction>('transactions').prepareCreate(row => {
            row._raw.id = 'tx-local-div-2';
            row.workplaceId = WP_ID;
            row.journalId = localDupId;
            row.accountId = ACC_BANK;
            row.amount = 15500;
            row.transactionType = TransactionType.CREDIT;
            row.currencyCode = 'INR';
            row.transactionDate = DAY_1;
          }),
        );
      });

      const localActionId = parseSyncActionId('018f7c30-0201-7000-8000-000000000001');
      await syncOutboxRepository.enqueue({
        workplaceId: WP_ID,
        actionId: localActionId,
        kind: 'planned_payment.occurrence_settle',
        primaryAggregateKey: formatSyncAggregateKey('journal', localDupId),
        aggregateKeys: [
          formatSyncAggregateKey('journal', localDupId),
          formatSyncAggregateKey('planned_payment', PLAN_A),
        ],
        baseRevisions: {
          [formatSyncAggregateKey('journal', localDupId)]: null,
          [formatSyncAggregateKey('planned_payment', PLAN_A)]: 1,
        },
        payload: {
          plannedPaymentId: PLAN_A,
          occurrenceDay: DAY_1,
          journal: makeJournal(localDupId, JournalStatus.POSTED, PLAN_A, 15500),
          transactions: makeTxPair(localDupId, 15500, 'tx-local-div'),
          journalMetadata: makeMeta('meta-local', localDupId, DAY_1),
        },
      });

      // Pull Device B's accepted POSTED journal for the same occurrence (amount 15000)
      const pulledEntry: SyncPullChangeEntry = {
        serverSeq: 2,
        actionId: '018f7c30-0200-7000-8000-000000000000',
        kind: 'planned_payment.occurrence_settle',
        actingUserId: USER_A,
        originDeviceId: DEVICE_B,
        clientEditedAt: NOW,
        serverAcceptedAt: NOW + 5,
        revisions: {
          [`journal:${cloudCanonId}`]: 1,
          [`planned_payment:${PLAN_A}`]: 2,
        },
        entities: {
          journals: [makeJournal(cloudCanonId, JournalStatus.POSTED, PLAN_A, 15000)],
          transactions: makeTxPair(cloudCanonId, 15000, 'tx-cloud'),
          journalMetadata: [makeMeta('meta-cloud', cloudCanonId, DAY_1)],
        },
        tombstones: [],
        auditLogs: [],
      };

      const pullRes = await syncPullApplyRepository.applyPulledPage({
        workplaceId: WP_ID,
        entries: [pulledEntry],
        nextSeq: 2,
        syncedAt: NOW + 10,
      });

      expect(pullRes.createdConflictCount).toBe(1);

      // Only ONE active POSTED journal exists (the accepted cloud canonical one)
      const allJournals = await database.get<Journal>('journals').query().fetch();
      const activePosted = allJournals.filter(
        j =>
          j.status === JournalStatus.POSTED &&
          (j._raw as { deleted_at?: number | null }).deleted_at == null,
      );
      expect(activePosted).toHaveLength(1);
      expect(activePosted[0].id).toBe(cloudCanonId);

      // Balance rebuild intents staged for both affected accounts
      const intents = await database
        .get<BalanceRebuildIntent>('balance_rebuild_intents')
        .query()
        .fetch();
      expect(intents.map(i => i.accountId)).toEqual(expect.arrayContaining([ACC_RENT, ACC_BANK]));

      // Conflict is planned_occurrence_diverged targeting canonical cloud journal
      const conflicts = await syncConflictRepository.listOpenConflicts(WP_ID);
      expect(conflicts).toHaveLength(1);
      expect(conflicts[0].conflictReason).toBe('planned_occurrence_diverged');
      expect(conflicts[0].entityId).toBe(cloudCanonId);

      // PR 6 Keep mine retargets proposal to canonicalJournalId cleanly
      const resolutionService = new WorkplaceConflictResolutionService();
      const keepMineRes = await resolutionService.keepMine(WP_ID, conflicts[0].conflictId);
      expect(keepMineRes.outcome).toBe('queued');
      const updatedJournals = await database.get<Journal>('journals').query().fetch();
      const activeAfterKeepMine = updatedJournals.filter(
        j =>
          j.status === JournalStatus.POSTED &&
          (j._raw as { deleted_at?: number | null }).deleted_at == null,
      );
      expect(activeAfterKeepMine).toHaveLength(1);
      expect(activeAfterKeepMine[0].id).toBe(cloudCanonId);
      expect(activeAfterKeepMine[0].totalAmount).toBe(15500);
    });
  });
});
