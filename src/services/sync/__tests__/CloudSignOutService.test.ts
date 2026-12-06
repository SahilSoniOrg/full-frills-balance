import { AppConfig } from '@/src/constants/app-config';
import type { SupabaseClient } from '@supabase/supabase-js';
import { database } from '@/src/data/database/Database';
import Account from '@/src/data/models/Account';
import SyncConflict from '@/src/data/models/SyncConflict';
import SyncOutboxAction from '@/src/data/models/SyncOutboxAction';
import Workplace from '@/src/data/models/Workplace';
import WorkplaceSyncState from '@/src/data/models/WorkplaceSyncState';
import { syncOutboxRepository } from '@/src/data/repositories/SyncOutboxRepository';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { resetDatabase } from '@/src/services/integrity/integrityMaintenance';
import { AccountSubtype, AccountType } from '@/src/types/enums';
import { asAccountId, asWorkplaceId } from '@/src/types/ids';
import { CloudAuthService } from '../CloudAuthService';
import { CloudSignOutService } from '../CloudSignOutService';
import {
  SYNC_CONTRACT_VERSION,
  type CloudUserId,
  type DeviceEnrollment,
  type DeviceEnrollmentId,
} from '../contracts';
import {
  cacheDeviceEnrollment,
  clearCloudSyncIdentity,
  getCachedDeviceEnrollment,
  getInstallationKey,
} from '../deviceEnrollmentStore';
import { formatSyncAggregateKey, parseSyncActionId } from '../outboxContracts';
import {
  clearPlaintextUploadDisclosureAccepted,
  hasAcceptedPlaintextUploadDisclosure,
  recordPlaintextUploadDisclosureAccepted,
} from '../pendingPublishStore';
import { WorkplaceIncrementalSyncService } from '../WorkplaceIncrementalSyncService';
import { WorkplaceSyncWorker } from '../WorkplaceSyncWorker';

jest.mock('@/src/services/widgets/WidgetProjectionService', () => ({
  widgetProjectionService: {
    clearAll: jest.fn().mockResolvedValue(undefined),
    clearWorkplace: jest.fn().mockResolvedValue(undefined),
  },
}));

jest.mock('@/src/services/sms/ShortcutSmsIntakeService', () => ({
  shortcutSmsIntakeService: {
    resetWithDatabase: jest.fn(async (runReset: () => Promise<void>) => {
      await runReset();
      return null;
    }),
  },
}));

const WP_LOCAL = asWorkplaceId('11111111-1111-4111-8111-111111111111');
const WP_SYNCED_PUB = asWorkplaceId('22222222-2222-4222-8222-222222222222');
const WP_SYNCED_DL = asWorkplaceId('33333333-3333-4333-8333-333333333333');
const ACC_LOCAL = asAccountId('acc-local-1');
const ACC_SYNCED = asAccountId('acc-synced-1');
const USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' as CloudUserId;
const DEVICE_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' as DeviceEnrollmentId;
const ACTION_1 = parseSyncActionId('018f7c20-0001-7000-8000-000000000001');
const ACTION_2 = parseSyncActionId('018f7c20-0002-7000-8000-000000000002');
const NOW = 1796300000000;

const ENROLLMENT: DeviceEnrollment = {
  userId: USER_ID,
  deviceId: DEVICE_ID,
  installationKey: '12121212-1212-4121-8121-121212121212',
  platform: 'ios',
  enrolledAt: '2026-12-04T00:00:00Z',
  isNew: false,
};

async function seedMixedWorkplaces() {
  await database.write(async () => {
    await database.unsafeResetDatabase();
    await database.batch(
      database.get<Workplace>('workplaces').prepareCreate(row => {
        row._raw.id = WP_LOCAL;
        row.name = 'Local Only Books';
        row.icon = 'briefcase';
        row.defaultCurrencyCode = 'INR';
      }),
      database.get<Workplace>('workplaces').prepareCreate(row => {
        row._raw.id = WP_SYNCED_PUB;
        row.name = 'Published Books';
        row.icon = 'briefcase';
        row.defaultCurrencyCode = 'INR';
      }),
      database.get<Workplace>('workplaces').prepareCreate(row => {
        row._raw.id = WP_SYNCED_DL;
        row.name = 'Downloaded Books';
        row.icon = 'briefcase';
        row.defaultCurrencyCode = 'USD';
      }),
      database.get<Account>('accounts').prepareCreate(row => {
        row._raw.id = ACC_LOCAL;
        row.workplaceId = WP_LOCAL;
        row.name = 'Local Cash';
        row.accountType = AccountType.ASSET;
        row.accountSubtype = AccountSubtype.CASH;
        row.currencyCode = 'INR';
      }),
      database.get<Account>('accounts').prepareCreate(row => {
        row._raw.id = ACC_SYNCED;
        row.workplaceId = WP_SYNCED_PUB;
        row.name = 'Synced Bank';
        row.accountType = AccountType.ASSET;
        row.accountSubtype = AccountSubtype.BANK_CHECKING;
        row.currencyCode = 'INR';
      }),
      database.get<WorkplaceSyncState>('workplace_sync_states').prepareCreate(row => {
        row._raw.id = WP_SYNCED_PUB;
        row.workplaceId = WP_SYNCED_PUB;
        row.cloudWorkplaceId = WP_SYNCED_PUB;
        row.cloudDeviceEnrollmentId = DEVICE_ID;
        row.syncMode = 'automatic';
        row.lastAcceptedCheckpoint = 5;
        row.lastSyncedAt = NOW - 10_000;
      }),
      database.get<WorkplaceSyncState>('workplace_sync_states').prepareCreate(row => {
        row._raw.id = WP_SYNCED_DL;
        row.workplaceId = WP_SYNCED_DL;
        row.cloudWorkplaceId = WP_SYNCED_DL;
        row.cloudDeviceEnrollmentId = DEVICE_ID;
        row.syncMode = 'automatic';
        row.lastAcceptedCheckpoint = 2;
        row.lastSyncedAt = NOW - 5_000;
      }),
    );
  });
}

function makeAccountUpsertPayload(workplaceId: typeof WP_SYNCED_PUB) {
  return {
    account: {
      id: ACC_SYNCED,
      workplaceId,
      name: 'Synced Bank Updated',
      accountType: 'ASSET',
      accountSubtype: 'BANK_CHECKING',
      currencyCode: 'INR',
      parentAccountId: null,
      description: null,
      icon: null,
      color: null,
      orderNum: null,
      reconciledAt: null,
      archivedAt: null,
      createdAt: NOW - 10_000,
      updatedAt: NOW,
      deletedAt: null,
    },
    metadata: null,
  };
}

describe('CloudSignOutService (PR 9a)', () => {
  beforeEach(async () => {
    AppConfig.features.cloudWorkplaceUploadEnabled = true;
    jest.clearAllMocks();
    clearCloudSyncIdentity();
    clearPlaintextUploadDisclosureAccepted();
    await seedMixedWorkplaces();
    cacheDeviceEnrollment(ENROLLMENT);
    recordPlaintextUploadDisclosureAccepted();
  });

  it('reports accurate counts for local-only Workplaces, pending edits, conflicts, and failed uploads, and cancellation preserves all local data', async () => {
    await syncOutboxRepository.enqueue({
      workplaceId: WP_SYNCED_PUB,
      actionId: ACTION_1,
      kind: 'account.upsert',
      primaryAggregateKey: formatSyncAggregateKey('account', ACC_SYNCED),
      baseRevisions: { [formatSyncAggregateKey('account', ACC_SYNCED)]: 1 },
      payload: makeAccountUpsertPayload(WP_SYNCED_PUB),
      clientEditedAt: NOW,
    });
    await syncOutboxRepository.enqueue({
      workplaceId: WP_SYNCED_PUB,
      actionId: ACTION_2,
      kind: 'account.upsert',
      primaryAggregateKey: formatSyncAggregateKey('account', ACC_SYNCED),
      baseRevisions: { [formatSyncAggregateKey('account', ACC_SYNCED)]: 1 },
      payload: makeAccountUpsertPayload(WP_SYNCED_PUB),
      clientEditedAt: NOW + 1,
    });
    await syncOutboxRepository.applyBatchTransitions(WP_SYNCED_PUB, [
      {
        kind: 'validation_failure',
        actionId: ACTION_2,
        code: 'INVALID_ACTION_PAYLOAD',
        message: 'Malformed payload',
      },
    ]);

    await database.write(async () => {
      await database.batch(
        database.get<SyncConflict>('sync_conflicts').prepareCreate(row => {
          row._raw.id = `${WP_SYNCED_PUB}:cnf-1`;
          row.workplaceId = WP_SYNCED_PUB;
          row.conflictId = 'cnf-1';
          row.actionId = ACTION_2;
          row.aggregateKey = formatSyncAggregateKey('account', ACC_SYNCED);
          row.entityType = 'account';
          row.entityId = ACC_SYNCED;
          row.status = 'open';
          row.conflictReason = 'revision_mismatch';
          row.acceptedRevision = 2;
          row.acceptedSeq = 6;
          row.acceptedAt = NOW;
          row.acceptedStateJson = '{}';
          row.proposedActionKind = 'account.upsert';
          row.proposedActionJson = '{}';
        }),
      );
    });

    const service = new CloudSignOutService();
    const summary = await service.inspectPreSignOutState();

    expect(summary.localOnlyWorkplaceCount).toBe(1);
    expect(summary.localOnlyWorkplaceNames).toEqual(['Local Only Books']);
    expect(summary.syncedWorkplaceCount).toBe(2);
    expect(summary.pendingEditCount).toBe(1);
    expect(summary.conflictCount).toBe(1);
    expect(summary.failedUploadCount).toBe(1);

    // Simulating user cancellation: do not call confirmSignOutAndReset; verify all local data remains intact.
    expect(await database.get<Workplace>('workplaces').query().fetch()).toHaveLength(3);
    expect(await database.get<Account>('accounts').query().fetch()).toHaveLength(2);
    expect(
      await database.get<SyncOutboxAction>('sync_outbox_actions').query().fetch(),
    ).toHaveLength(2);
    expect(getCachedDeviceEnrollment()).toEqual(ENROLLMENT);
  });

  it('updates counts accurately across sync-before-sign-out success, failure, and unresolved-conflict paths', async () => {
    await syncOutboxRepository.enqueue({
      workplaceId: WP_SYNCED_PUB,
      actionId: ACTION_1,
      kind: 'account.upsert',
      primaryAggregateKey: formatSyncAggregateKey('account', ACC_SYNCED),
      baseRevisions: { [formatSyncAggregateKey('account', ACC_SYNCED)]: 1 },
      payload: makeAccountUpsertPayload(WP_SYNCED_PUB),
      clientEditedAt: NOW,
    });

    let pushMode: 'fail' | 'conflict' | 'success' = 'fail';
    const rpc = jest.fn(async (name: string, args: Record<string, unknown> = {}) => {
      if (name === 'push_workplace_actions') {
        if (pushMode === 'fail') {
          return { data: null, error: { message: 'Network timeout' } };
        }
        if (pushMode === 'conflict') {
          return {
            data: {
              contractVersion: SYNC_CONTRACT_VERSION,
              workplaceId: args.p_workplace_id,
              results: [
                {
                  actionId: ACTION_1,
                  status: 'conflict',
                  conflict: {
                    conflictId: 'cnf-push-1',
                    actionId: ACTION_1,
                    workplaceId: args.p_workplace_id,
                    aggregateKey: formatSyncAggregateKey('account', ACC_SYNCED),
                    entityType: 'account',
                    entityId: ACC_SYNCED,
                    conflictReason: 'revision_mismatch',
                    acceptedRevision: 2,
                    acceptedSeq: 6,
                    acceptedAt: NOW,
                    acceptedByDeviceId: DEVICE_ID,
                    acceptedState: {},
                    proposedBaseRevision: 1,
                    proposedActionKind: 'account.upsert',
                  },
                },
              ],
            },
            error: null,
          };
        }
        return {
          data: {
            contractVersion: SYNC_CONTRACT_VERSION,
            workplaceId: args.p_workplace_id,
            results: [
              {
                actionId: ACTION_1,
                status: 'applied',
                serverSeq: 6,
                serverAcceptedAt: NOW,
                actingUserId: USER_ID,
                newRevisions: { [formatSyncAggregateKey('account', ACC_SYNCED)]: 2 },
                acceptedAuditIds: [],
              },
            ],
          },
          error: null,
        };
      }
      if (name === 'pull_workplace_changes') {
        const afterSeq = Number(args.p_after_seq ?? 0);
        const nextSeq =
          pushMode === 'success' && args.p_workplace_id === WP_SYNCED_PUB ? 6 : afterSeq;
        return {
          data: {
            contractVersion: SYNC_CONTRACT_VERSION,
            workplaceId: args.p_workplace_id,
            fromSeq: afterSeq,
            nextSeq,
            hasMore: false,
            latestServerSeq: nextSeq,
            entries: [],
          },
          error: null,
        };
      }
      return { data: null, error: null };
    });

    const client = {
      auth: {
        getSession: jest.fn(async () => ({
          data: { session: { user: { id: USER_ID } } },
          error: null,
        })),
        signOut: jest.fn(async () => ({ error: null })),
      },
      rpc,
      channel: jest.fn(() => ({
        on: jest.fn().mockReturnThis(),
        subscribe: jest.fn().mockReturnThis(),
        unsubscribe: jest.fn(),
      })),
      removeChannel: jest.fn(),
    } as unknown as SupabaseClient;

    const auth = new CloudAuthService(client);
    const syncService = new WorkplaceIncrementalSyncService(client, auth);
    const worker = new WorkplaceSyncWorker(client, syncService);
    const signOutService = new CloudSignOutService({ auth, worker });

    // 1. Failure path: pending edit remains + failed upload count is 1
    pushMode = 'fail';
    const failResult = await signOutService.syncBeforeSignOut({
      enrollment: ENROLLMENT,

      nowMs: NOW,
    });
    expect(failResult.failedWorkplaceCount).toBe(1);
    expect(failResult.errors[0]).toContain('Network timeout');
    expect(failResult.summary.pendingEditCount).toBe(1);
    expect(failResult.summary.failedUploadCount).toBe(1);
    expect(failResult.summary.conflictCount).toBe(0);

    // 2. Unresolved-conflict path: pending edits drop to 0, conflicts increase to 1
    pushMode = 'conflict';
    const conflictResult = await signOutService.syncBeforeSignOut({
      enrollment: ENROLLMENT,

      nowMs: NOW + 10_000,
    });
    expect(conflictResult.summary.pendingEditCount).toBe(0);
    expect(conflictResult.summary.conflictCount).toBe(1);
    expect(conflictResult.summary.failedUploadCount).toBe(0);

    // 3. Clean success path: reset conflict/outbox with fresh pending action and verify all clear
    await seedMixedWorkplaces();
    await syncOutboxRepository.enqueue({
      workplaceId: WP_SYNCED_PUB,
      actionId: ACTION_1,
      kind: 'account.upsert',
      primaryAggregateKey: formatSyncAggregateKey('account', ACC_SYNCED),
      baseRevisions: { [formatSyncAggregateKey('account', ACC_SYNCED)]: 1 },
      payload: makeAccountUpsertPayload(WP_SYNCED_PUB),
      clientEditedAt: NOW,
    });
    pushMode = 'success';
    const successResult = await signOutService.syncBeforeSignOut({
      enrollment: ENROLLMENT,

      nowMs: NOW + 20_000,
    });
    expect(successResult.failedWorkplaceCount).toBe(0);
    expect(successResult.summary.pendingEditCount).toBe(0);
    expect(successResult.summary.conflictCount).toBe(0);
    expect(successResult.summary.failedUploadCount).toBe(0);
    expect(successResult.summary.localOnlyWorkplaceCount).toBe(1);
  });

  it('confirmed sign-out runs full Factory Reset and clears local books, sync state, and cached identity without deleting cloud data — even when remote Supabase sign-out fails', async () => {
    const rpc = jest.fn();
    const signOut = jest.fn(async (options?: { scope?: string }) => {
      if (options?.scope === 'local') return { error: null };
      return { error: { message: 'Remote Supabase unreachable' } };
    });
    const client = {
      auth: {
        getSession: jest.fn(async () => ({
          data: { session: { user: { id: USER_ID } } },
          error: null,
        })),
        signOut,
      },
      rpc,
    } as unknown as SupabaseClient;

    const auth = new CloudAuthService(client);
    const worker = new WorkplaceSyncWorker(client);
    const stopSpy = jest.spyOn(worker, 'stop');
    const signOutService = new CloudSignOutService({
      auth,
      worker,
      runFactoryReset: resetDatabase,
    });

    const installKeyBefore = getInstallationKey();
    expect(getCachedDeviceEnrollment()).toEqual(ENROLLMENT);
    expect(hasAcceptedPlaintextUploadDisclosure()).toBe(true);

    const result = await signOutService.confirmSignOutAndReset();

    expect(stopSpy).toHaveBeenCalledTimes(1);
    expect(result.remoteSignOutSucceeded).toBe(false);
    expect(result.remoteSignOutError).toContain('Remote Supabase unreachable');
    expect(result.resetStatus).toBe('committed');

    // Local sign-out fallback was invoked, and NO cloud delete RPC was ever called
    expect(signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(rpc).not.toHaveBeenCalled();

    // All downloaded cloud Workplaces, local books, sync states, and cached identity are cleared
    expect(await database.get<Workplace>('workplaces').query().fetch()).toHaveLength(0);
    expect(await database.get<Account>('accounts').query().fetch()).toHaveLength(0);
    expect(await workplaceSyncStateRepository.listSyncedStates()).toHaveLength(0);
    expect(getCachedDeviceEnrollment()).toBeNull();
    expect(hasAcceptedPlaintextUploadDisclosure()).toBe(false);
    expect(getInstallationKey()).not.toBe(installKeyBefore);
  });
});
