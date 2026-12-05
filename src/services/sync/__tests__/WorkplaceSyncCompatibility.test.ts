import type { SupabaseClient } from '@supabase/supabase-js';
import { database } from '@/src/data/database/Database';
import Account from '@/src/data/models/Account';
import Journal from '@/src/data/models/Journal';
import Workplace from '@/src/data/models/Workplace';
import WorkplaceSyncState from '@/src/data/models/WorkplaceSyncState';
import { syncOutboxRepository } from '@/src/data/repositories/SyncOutboxRepository';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import {
  AccountSubtype,
  AccountType,
  JournalDisplayType,
  JournalStatus,
  TransactionType,
} from '@/src/types/enums';
import { asAccountId, asJournalId, asWorkplaceId } from '@/src/types/ids';
import { CloudAuthService } from '../CloudAuthService';
import {
  evaluateSyncCompatibility,
  SERVER_COMPATIBILITY_METADATA,
  SYNC_COMPATIBILITY_MATRIX,
} from '../compatibilityMatrix';
import {
  CLOUD_WORKPLACE_DELETION_RETENTION_DAYS,
  CLOUD_WORKPLACE_PURGE_MAX_DELAY_MINUTES,
  SYNC_CLIENT_SCHEMA_VERSION,
  SYNC_CONTRACT_VERSION,
  SYNC_MIN_SUPPORTED_CLIENT_SCHEMA_VERSION,
  type CloudUserId,
  type DeviceEnrollment,
  type DeviceEnrollmentId,
} from '../contracts';
import { formatSyncAggregateKey, parseSyncActionId } from '../outboxContracts';
import { WorkplaceIncrementalSyncService } from '../WorkplaceIncrementalSyncService';
import { WorkplaceSyncWorker } from '../WorkplaceSyncWorker';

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
const ACC_BANK = asAccountId('acc-compat-bank');
const ACC_FOOD = asAccountId('acc-compat-food');
const JRN_LOCAL = asJournalId('jrn-compat-local');
const JRN_REMOTE = asJournalId('jrn-compat-remote');

const ENROLLMENT_A: DeviceEnrollment = {
  userId: USER_A,
  deviceId: DEVICE_A,
  installationKey: '34343434-3434-4343-8343-343434343434',
  platform: 'android',
  enrolledAt: '2026-12-01T00:00:00Z',
  isNew: false,
};

function makeJournalPayload(id: string, description: string, amount: number) {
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

async function seedSyncedLocalWorkplace(checkpoint = 7) {
  await database.write(async () => {
    await database.batch(
      database.get<Workplace>('workplaces').prepareCreate(row => {
        row._raw.id = WP_ID;
        row.name = 'Compat Books';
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
        row._raw.id = JRN_LOCAL;
        row.workplaceId = WP_ID;
        row.journalDate = NOW;
        row.description = 'Local Pending Edit';
        row.currencyCode = 'INR';
        row.status = JournalStatus.POSTED;
        row.totalAmount = 250;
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
    );
  });
}

describe('PR 10: Sync compatibility matrix and rollout safety', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    await database.write(async () => {
      await database.unsafeResetDatabase();
    });
  });

  it('defines the compatibility matrix across supported additive schemas and unsupported versions, plus bounded purge delay', () => {
    expect(SYNC_MIN_SUPPORTED_CLIENT_SCHEMA_VERSION).toBe(42);
    expect(SYNC_CLIENT_SCHEMA_VERSION).toBe(45);
    expect(CLOUD_WORKPLACE_DELETION_RETENTION_DAYS).toBe(30);
    expect(CLOUD_WORKPLACE_PURGE_MAX_DELAY_MINUTES).toBe(60);
    expect(SERVER_COMPATIBILITY_METADATA).toEqual({
      currentContractVersion: 'workplace-sync.v1',
      supportedContractVersions: ['workplace-sync.v1'],
      minSupportedClientSchemaVersion: 42,
      currentClientSchemaVersion: 45,
      retentionDays: 30,
      maxPurgeDelayMinutes: 60,
    });
    expect(SYNC_COMPATIBILITY_MATRIX.length).toBeGreaterThanOrEqual(5);

    // Supported current (v45) and additive older clients (v42-v44)
    expect(evaluateSyncCompatibility('workplace-sync.v1', 45)).toMatchObject({
      compatible: true,
      status: 'supported_current',
      reason: null,
    });
    expect(evaluateSyncCompatibility('workplace-sync.v1', 44)).toMatchObject({
      compatible: true,
      status: 'supported_additive',
      reason: null,
    });
    expect(evaluateSyncCompatibility('workplace-sync.v1', 43)).toMatchObject({
      compatible: true,
      status: 'supported_additive',
      reason: null,
    });
    expect(evaluateSyncCompatibility('workplace-sync.v1', 42)).toMatchObject({
      compatible: true,
      status: 'supported_additive',
      reason: null,
    });

    // Unsupported older schema (<= 41)
    expect(evaluateSyncCompatibility('workplace-sync.v1', 41)).toMatchObject({
      compatible: false,
      status: 'unsupported_schema',
      reason: 'CLIENT_SCHEMA_VERSION_UNSUPPORTED',
    });

    // Unsupported protocol versions
    expect(evaluateSyncCompatibility('workplace-sync.v0', 45)).toMatchObject({
      compatible: false,
      status: 'unsupported_protocol',
      reason: 'CONTRACT_VERSION_UNSUPPORTED',
    });
    expect(evaluateSyncCompatibility('workplace-sync.v2', 45)).toMatchObject({
      compatible: false,
      status: 'unsupported_protocol',
      reason: 'CONTRACT_VERSION_UNSUPPORTED',
    });
  });

  it('allows supported older clients (schema v42 and v43) to push and pull cleanly after additive migrations', async () => {
    await seedSyncedLocalWorkplace(7);

    const actionId = parseSyncActionId('018f7c40-0001-7000-8000-000000000001');
    await syncOutboxRepository.enqueue({
      workplaceId: WP_ID,
      actionId,
      kind: 'journal.upsert',
      primaryAggregateKey: formatSyncAggregateKey('journal', JRN_LOCAL),
      baseRevisions: { [formatSyncAggregateKey('journal', JRN_LOCAL)]: null },
      dependencies: [
        formatSyncAggregateKey('account', ACC_BANK),
        formatSyncAggregateKey('account', ACC_FOOD),
      ],
      payload: {
        journal: makeJournalPayload(JRN_LOCAL, 'Older v42 Client Journal', 250),
        transactions: makeTxPair(JRN_LOCAL, 250, 'tx-v42'),
        journalMetadata: null,
        openItems: [],
        settlementAllocations: [],
        inboxRecords: [],
      },
    });

    const observedSchemaVersions: number[] = [];
    const rpc = jest.fn(async (name: string, args: Record<string, unknown> = {}) => {
      if (name === 'push_workplace_actions') {
        const schemaVer = Number(args.p_client_schema_version);
        observedSchemaVersions.push(schemaVer);
        const evalRes = evaluateSyncCompatibility(String(args.p_contract_version), schemaVer);
        if (!evalRes.compatible) {
          return {
            data: null,
            error: { message: evalRes.reason ?? 'CONTRACT_VERSION_UNSUPPORTED' },
          };
        }
        return {
          data: {
            contractVersion: SYNC_CONTRACT_VERSION,
            workplaceId: WP_ID,
            results: [
              {
                actionId,
                status: 'applied',
                serverSeq: 8,
                serverAcceptedAt: NOW + 10,
                actingUserId: USER_A,
                newRevisions: { [`journal:${JRN_LOCAL}`]: 1 },
                acceptedAuditIds: [],
              },
            ],
          },
          error: null,
        };
      }
      if (name === 'pull_workplace_changes') {
        return {
          data: {
            contractVersion: SYNC_CONTRACT_VERSION,
            workplaceId: WP_ID,
            fromSeq: 7,
            nextSeq: 9,
            hasMore: false,
            latestServerSeq: 9,
            entries: [
              {
                serverSeq: 9,
                actionId: '018f7c40-0002-7000-8000-000000000002',
                kind: 'journal.upsert',
                actingUserId: USER_A,
                originDeviceId: DEVICE_B,
                clientEditedAt: NOW + 20,
                serverAcceptedAt: NOW + 25,
                revisions: { [`journal:${JRN_REMOTE}`]: 1 },
                entities: {
                  journals: [makeJournalPayload(JRN_REMOTE, 'Newer Client Journal', 500)],
                  transactions: makeTxPair(JRN_REMOTE, 500, 'tx-rem'),
                },
                tombstones: [],
                auditLogs: [],
              },
            ],
          },
          error: null,
        };
      }
      return { data: null, error: { message: `Unexpected RPC ${name}` } };
    });

    const client = {
      auth: {
        getSession: jest.fn(async () => ({
          data: { session: { user: { id: USER_A } } },
          error: null,
        })),
      },
      rpc,
    } as unknown as SupabaseClient;

    const service = new WorkplaceIncrementalSyncService(client, new CloudAuthService(client));

    // Simulate oldest supported build (schema v42) syncing against latest additive server
    const res = await service.syncWorkplace(WP_ID, {
      enrollment: ENROLLMENT_A,
      allowGatedUpload: true,
      clientSchemaVersionOverride: 42,
    });

    expect(observedSchemaVersions).toEqual([42]);
    expect(res.skippedReason).toBeNull();
    expect(res.pausedForUnsupportedContract).toBe(false);
    expect(res.pushedAppliedCount).toBe(1);
    expect(res.pulledEntryCount).toBe(1);
    expect(res.checkpoint).toBe(9);

    const state = await workplaceSyncStateRepository.findState(WP_ID);
    expect(state?.lastAcceptedCheckpoint).toBe(9);
    expect(state?.syncPausedReason).toBeNull();
    expect(await syncOutboxRepository.listActions(WP_ID)).toHaveLength(0);
    const journals = await database.get<Journal>('journals').query().fetch();
    expect(journals.map(j => j.id)).toEqual(expect.arrayContaining([JRN_LOCAL, JRN_REMOTE]));
  });

  it('pauses sync on CLIENT_SCHEMA_VERSION_UNSUPPORTED, retains checkpoint, outbox actions, and local data, and resumes cleanly after upgrade', async () => {
    await seedSyncedLocalWorkplace(12);

    const pendingActionId = parseSyncActionId('018f7c40-0003-7000-8000-000000000003');
    await syncOutboxRepository.enqueue({
      workplaceId: WP_ID,
      actionId: pendingActionId,
      kind: 'journal.upsert',
      primaryAggregateKey: formatSyncAggregateKey('journal', JRN_LOCAL),
      baseRevisions: { [formatSyncAggregateKey('journal', JRN_LOCAL)]: null },
      dependencies: [formatSyncAggregateKey('account', ACC_BANK)],
      payload: {
        journal: makeJournalPayload(JRN_LOCAL, 'Must Survive Upgrade', 250),
        transactions: makeTxPair(JRN_LOCAL, 250, 'tx-survive'),
        journalMetadata: null,
        openItems: [],
        settlementAllocations: [],
        inboxRecords: [],
      },
    });

    const rpc = jest.fn(async (name: string, args: Record<string, unknown> = {}) => {
      if (name === 'push_workplace_actions') {
        const schemaVer = Number(args.p_client_schema_version);
        if (schemaVer < 42) {
          return {
            data: null,
            error: { message: 'CLIENT_SCHEMA_VERSION_UNSUPPORTED:min=42' },
          };
        }
        return {
          data: {
            contractVersion: SYNC_CONTRACT_VERSION,
            workplaceId: WP_ID,
            results: [
              {
                actionId: pendingActionId,
                status: 'applied',
                serverSeq: 13,
                serverAcceptedAt: NOW + 100,
                actingUserId: USER_A,
                newRevisions: { [`journal:${JRN_LOCAL}`]: 1 },
                acceptedAuditIds: [],
              },
            ],
          },
          error: null,
        };
      }
      if (name === 'pull_workplace_changes') {
        return {
          data: {
            contractVersion: SYNC_CONTRACT_VERSION,
            workplaceId: WP_ID,
            fromSeq: 12,
            nextSeq: 13,
            hasMore: false,
            latestServerSeq: 13,
            entries: [],
          },
          error: null,
        };
      }
      return { data: null, error: { message: `Unexpected RPC ${name}` } };
    });

    const client = {
      auth: {
        getSession: jest.fn(async () => ({
          data: { session: { user: { id: USER_A } } },
          error: null,
        })),
      },
      rpc,
    } as unknown as SupabaseClient;

    const service = new WorkplaceIncrementalSyncService(client, new CloudAuthService(client));
    const worker = new WorkplaceSyncWorker(client, service);

    // 1. Unsupported older schema (v41) attempts sync -> pauses safely
    const pausedRes = await service.syncWorkplace(WP_ID, {
      enrollment: ENROLLMENT_A,
      allowGatedUpload: true,
      clientSchemaVersionOverride: 41,
    });

    expect(pausedRes.pausedForUnsupportedContract).toBe(true);
    expect(pausedRes.skippedReason).toBe('update_required');

    // Checkpoint, pending outbox action, and local books are completely preserved
    const pausedState = await workplaceSyncStateRepository.findState(WP_ID);
    expect(pausedState?.syncPausedReason).toBe('update_required');
    expect(pausedState?.lastAcceptedCheckpoint).toBe(12);
    const preservedOutbox = await syncOutboxRepository.listActions(WP_ID);
    expect(preservedOutbox).toHaveLength(1);
    expect(preservedOutbox[0].actionId).toBe(pendingActionId);
    expect(preservedOutbox[0].status).toBe('pending');
    const localJournals = await database.get<Journal>('journals').query().fetch();
    expect(localJournals.map(j => j.id)).toEqual([JRN_LOCAL]);

    // 2. Worker automatic catch-up does not hit the network while update_required is set
    rpc.mockClear();
    await worker.catchUpAll('reconnect', { enrollment: ENROLLMENT_A, allowGatedUpload: true });
    expect(rpc).not.toHaveBeenCalled();

    // 3. After upgrading to a compatible build (schema v45) and clearing the update_required pause,
    //    sync resumes from checkpoint 12 and drains the preserved outbox action!
    await workplaceSyncStateRepository.upsertState(WP_ID, {
      syncPausedReason: null,
      lastSyncError: null,
    });
    const resumedRes = await service.syncWorkplace(WP_ID, {
      enrollment: ENROLLMENT_A,
      allowGatedUpload: true,
      clientSchemaVersionOverride: SYNC_CLIENT_SCHEMA_VERSION,
    });

    expect(resumedRes.skippedReason).toBeNull();
    expect(resumedRes.pausedForUnsupportedContract).toBe(false);
    expect(resumedRes.pushedAppliedCount).toBe(1);
    expect(resumedRes.checkpoint).toBe(13);
    expect(await syncOutboxRepository.listActions(WP_ID)).toHaveLength(0);
  });

  it('pauses sync and preserves state when server returns unsupported contractVersion during pull', async () => {
    await seedSyncedLocalWorkplace(15);

    const pendingActionId = parseSyncActionId('018f7c40-0004-7000-8000-000000000004');
    await syncOutboxRepository.enqueue({
      workplaceId: WP_ID,
      actionId: pendingActionId,
      kind: 'journal.upsert',
      primaryAggregateKey: formatSyncAggregateKey('journal', JRN_LOCAL),
      baseRevisions: { [formatSyncAggregateKey('journal', JRN_LOCAL)]: null },
      payload: {
        journal: makeJournalPayload(JRN_LOCAL, 'Preserved On Pull Version Mismatch', 250),
        transactions: makeTxPair(JRN_LOCAL, 250, 'tx-pull-ver'),
        journalMetadata: null,
        openItems: [],
        settlementAllocations: [],
        inboxRecords: [],
      },
    });

    const client = {
      auth: {
        getSession: jest.fn(async () => ({
          data: { session: { user: { id: USER_A } } },
          error: null,
        })),
      },
      rpc: jest.fn(async () => ({
        data: {
          contractVersion: 'workplace-sync.v2',
          workplaceId: WP_ID,
          fromSeq: 15,
          nextSeq: 16,
          hasMore: false,
          latestServerSeq: 16,
          entries: [],
        },
        error: null,
      })),
    } as unknown as SupabaseClient;

    const service = new WorkplaceIncrementalSyncService(client, new CloudAuthService(client));

    // Upload gate off -> goes directly to pull, receives v2 response -> pauses safely
    const res = await service.syncWorkplace(WP_ID, {
      enrollment: ENROLLMENT_A,
      allowGatedUpload: false,
    });

    expect(res.pausedForUnsupportedContract).toBe(true);
    expect(res.skippedReason).toBe('update_required');

    const state = await workplaceSyncStateRepository.findState(WP_ID);
    expect(state?.syncPausedReason).toBe('update_required');
    expect(state?.lastAcceptedCheckpoint).toBe(15);

    const outbox = await syncOutboxRepository.listActions(WP_ID);
    expect(outbox).toHaveLength(1);
    expect(outbox[0].actionId).toBe(pendingActionId);
    expect(outbox[0].status).toBe('pending');
  });
});
