import { accountWrite, enqueueSyncWrite } from '@/src/testing/syncFixtures';
import type { SupabaseClient } from '@supabase/supabase-js';
import { database } from '@/src/data/database/Database';
import { preferences } from '@/src/services/preferences';
import { workplaceService } from '@/src/services/WorkplaceService';
import * as reactiveCaches from '@/src/services/reactive/evictWorkplaceReactiveCaches';
import Account from '@/src/data/models/Account';
import SyncConflict from '@/src/data/models/SyncConflict';
import SyncOutboxAction from '@/src/data/models/SyncOutboxAction';
import Workplace from '@/src/data/models/Workplace';
import WorkplaceSyncState from '@/src/data/models/WorkplaceSyncState';
import { syncOutboxRepository } from '@/src/data/repositories/SyncOutboxRepository';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { AccountSubtype, AccountType } from '@/src/types/enums';
import { asAccountId, asWorkplaceId } from '@/src/types/ids';
import { CloudAuthService } from '../CloudAuthService';
import { CloudSignOutService } from '../CloudSignOutService';
import { type AuthUserId, type DeviceEnrollment, type DeviceEnrollmentId } from '../contracts';
import { formatRecordKey, parseSyncActionId } from '@/src/domain/sync/keys';
import {
  cacheDeviceEnrollment,
  clearCloudSyncIdentity,
  clearPlaintextUploadDisclosureAccepted,
  getCachedDeviceEnrollment,
  getInstallationKey,
  hasAcceptedPlaintextUploadDisclosure,
  recordPlaintextUploadDisclosureAccepted,
} from '../deviceEnrollmentStore';
import { WorkplaceIncrementalSyncService } from '../WorkplaceIncrementalSyncService';
import { WorkplaceSyncWorker } from '../WorkplaceSyncWorker';
import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';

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
const USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' as AuthUserId;
const DEVICE_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' as DeviceEnrollmentId;
const ACTION_1 = parseSyncActionId('018f7c20-0001-7000-8000-000000000001');
const ACTION_2 = parseSyncActionId('018f7c20-0002-7000-8000-000000000002');
const NOW = 1796300000000;

const ENROLLMENT: DeviceEnrollment = {
  userId: USER_ID,
  deviceId: DEVICE_ID,
  installationKey: '12121212-1212-4121-8121-121212121212',
  platform: 'ios',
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
        row.cloudAccountUserId = USER_ID;
        row.syncMode = 'automatic';
        row.lastAcceptedCheckpoint = 5;
        row.lastSyncedAt = NOW - 10_000;
      }),
      database.get<WorkplaceSyncState>('workplace_sync_states').prepareCreate(row => {
        row._raw.id = WP_SYNCED_DL;
        row.workplaceId = WP_SYNCED_DL;
        row.cloudWorkplaceId = WP_SYNCED_DL;
        row.cloudAccountUserId = USER_ID;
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
      accountType: AccountType.ASSET,
      accountSubtype: AccountSubtype.BANK_CHECKING,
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

async function deleteLocalWorkplace(id: string) {
  await database.write(async () => {
    const wp = await database.get<Workplace>('workplaces').find(id);
    const states = await database.get<WorkplaceSyncState>('workplace_sync_states').query().fetch();
    const accounts = await database.get<Account>('accounts').query().fetch();
    await database.batch(
      wp.prepareDestroyPermanently(),
      ...states.filter(s => s.workplaceId === id).map(s => s.prepareDestroyPermanently()),
      ...accounts.filter(a => a.workplaceId === id).map(a => a.prepareDestroyPermanently()),
    );
  });
  return { status: 'committed' as const, warnings: [] };
}

function createSignOutFixture() {
  const signOut = jest.fn(async () => ({ error: null }));
  const client = {
    auth: {
      getSession: jest.fn(async () => ({
        data: { session: { user: { id: USER_ID } } },
        error: null,
      })),
      getUser: jest.fn().mockResolvedValue({ data: { user: { id: USER_ID } }, error: null }),
      signOut,
    },
    rpc: jest.fn(),
  } as unknown as SupabaseClient;

  const worker = new WorkplaceSyncWorker(client);
  return { signOut, worker, client };
}

describe('CloudSignOutService', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    clearCloudSyncIdentity();
    clearPlaintextUploadDisclosureAccepted();
    await seedMixedWorkplaces();
    cacheDeviceEnrollment(ENROLLMENT);
    recordPlaintextUploadDisclosureAccepted();
  });

  it('explains a persisted revoked installation when syncing before sign-out', async () => {
    await workplaceSyncStateRepository.upsertState(WP_SYNCED_PUB, {
      syncPausedReason: 'installation_revoked',
    });
    await workplaceSyncStateRepository.upsertState(WP_SYNCED_DL, { syncMode: 'off' });
    const { client, worker } = createSignOutFixture();
    const result = await new CloudSignOutService({
      auth: new CloudAuthService(client),
      worker,
    }).syncBeforeSignOut();
    expect(result.errors).toContain(
      `Published Books: ${CLOUD_ACCOUNT_STRINGS.installationRevokedError}`,
    );
    expect(result.errors).toContain('Downloaded Books: sync is off or paused');
    expect(result.attemptedWorkplaceCount).toBe(0);
  });

  it('reports accurate counts for local-only Workplaces, pending edits, conflicts, and failed uploads, and cancellation preserves all local data', async () => {
    await enqueueSyncWrite({
      workplaceId: WP_SYNCED_PUB,
      actionId: ACTION_1,
      writes: [accountWrite(makeAccountUpsertPayload(WP_SYNCED_PUB).account, 1)],
    });
    await enqueueSyncWrite({
      workplaceId: WP_SYNCED_PUB,
      actionId: ACTION_2,
      writes: [accountWrite(makeAccountUpsertPayload(WP_SYNCED_PUB).account, 1)],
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
          row.actionId = ACTION_2;
          row.recordKey = formatRecordKey('account', ACC_SYNCED);
          row.status = 'open';
          row.conflictReason = 'revision_mismatch';
          row.acceptedRevision = 2;
          row.acceptedDeleted = false;
          row.acceptedPayloadJson = '{}';
          row.proposedDeleted = false;
          row.proposedPayloadJson = '{}';
        }),
      );
    });

    const { client } = createSignOutFixture();
    const service = new CloudSignOutService({ auth: new CloudAuthService(client) });
    const summary = await service.inspectPreSignOutState();

    expect(summary.localOnlyWorkplaceCount).toBe(1);
    expect(summary.localOnlyWorkplaceNames).toEqual(['Local Only Books']);
    expect(summary.pendingPublishCount).toBeGreaterThanOrEqual(0);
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
    await enqueueSyncWrite({
      workplaceId: WP_SYNCED_PUB,
      actionId: ACTION_1,
      writes: [accountWrite(makeAccountUpsertPayload(WP_SYNCED_PUB).account, 1)],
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
              workplaceId: args.p_workplace_id,
              results: [
                {
                  actionId: ACTION_1,
                  status: 'conflict',
                  conflicts: [
                    {
                      recordKey: formatRecordKey('account', ACC_SYNCED),
                      conflictReason: 'revision_mismatch',
                      proposedBaseRevision: 1,
                      acceptedRevision: 2,
                      acceptedDeleted: false,
                      acceptedPayload: accountWrite(makeAccountUpsertPayload(WP_SYNCED_PUB).account)
                        .payload,
                    },
                  ],
                },
              ],
            },
            error: null,
          };
        }
        return {
          data: {
            workplaceId: args.p_workplace_id,
            results: [
              {
                actionId: ACTION_1,
                status: 'applied',
                serverSeq: 6,
                newRevisions: { [formatRecordKey('account', ACC_SYNCED)]: 2 },
                acceptedAuditIds: [],
                occurrenceResolutions: [],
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
            workplaceId: args.p_workplace_id,
            checkpoint: Math.max(nextSeq, 1),
            hasMore: false,
            records: [],
            auditEvents: [],
            nextAfterSeq: null,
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
        getUser: jest.fn().mockResolvedValue({ data: { user: { id: USER_ID } }, error: null }),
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
    await enqueueSyncWrite({
      workplaceId: WP_SYNCED_PUB,
      actionId: ACTION_1,
      writes: [accountWrite(makeAccountUpsertPayload(WP_SYNCED_PUB).account, 1)],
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

  it.each([true, false])(
    'only completes offline sign-out if the local session is gone, session remains = %s',
    async sessionRemains => {
      const rpc = jest.fn();
      let sessionPresent = true;
      const signOut = jest.fn(async (options?: { scope?: string }) => {
        if (options?.scope === 'local') {
          sessionPresent = sessionRemains;
          return { error: { message: 'Remote revocation failed offline' } };
        }
        return { error: { message: 'Global sign-out should not run on device sign-out' } };
      });
      const client = {
        auth: {
          getSession: jest.fn(async () => ({
            data: { session: sessionPresent ? { user: { id: USER_ID } } : null },
            error: null,
          })),
          getUser: jest.fn().mockResolvedValue({ data: { user: { id: USER_ID } }, error: null }),
          signOut,
        },
        rpc,
      } as unknown as SupabaseClient;

      const auth = new CloudAuthService(client);
      const worker = new WorkplaceSyncWorker(client);
      const stopSpy = jest.spyOn(worker, 'stop');
      const startSpy = jest.spyOn(worker, 'start').mockReturnValue(() => {});
      const signOutService = new CloudSignOutService({
        auth,
        worker,
        deleteLocalWorkplace,
      });

      const installKeyBefore = getInstallationKey();
      expect(getCachedDeviceEnrollment()).toEqual(ENROLLMENT);
      expect(hasAcceptedPlaintextUploadDisclosure()).toBe(true);

      if (sessionRemains) {
        await expect(
          signOutService.confirmSignOutAndReset(await signOutService.inspectPreSignOutState()),
        ).rejects.toThrow('Remote revocation failed offline');
        expect(startSpy).toHaveBeenCalledTimes(1);
        return;
      }
      const result = await signOutService.confirmSignOutAndReset(
        await signOutService.inspectPreSignOutState(),
      );

      expect(stopSpy).toHaveBeenCalledTimes(1);
      expect(startSpy).toHaveBeenCalledTimes(1);
      expect(result.remoteSignOutSucceeded).toBe(false);
      expect(result.remoteSignOutError).toContain('Remote revocation failed offline');
      expect(result.removedSyncedWorkplaceCount).toBe(2);
      expect(result.remainingLocalWorkplaceCount).toBe(1);
      expect(result.resetStatus).toBe('committed');

      expect(signOut).toHaveBeenCalledTimes(1);
      expect(signOut).toHaveBeenCalledWith({ scope: 'local' });
      expect(rpc).not.toHaveBeenCalled();

      const remainingWorkplaces = await database.get<Workplace>('workplaces').query().fetch();
      expect(remainingWorkplaces.map(w => w.id)).toEqual([WP_LOCAL]);
      const remainingAccounts = await database.get<Account>('accounts').query().fetch();
      expect(remainingAccounts.map(a => a.id)).toEqual([ACC_LOCAL]);
      expect(await workplaceSyncStateRepository.listSyncedStates()).toHaveLength(0);
      expect(getCachedDeviceEnrollment()).toBeNull();
      expect(hasAcceptedPlaintextUploadDisclosure()).toBe(false);
      expect(getInstallationKey()).toBe(installKeyBefore);
    },
  );

  it('clears pendingPublishId on local-only workplaces during confirmed sign-out', async () => {
    await workplaceSyncStateRepository.upsertState(WP_LOCAL, {
      cloudAccountUserId: USER_ID,
      pendingPublishId: 'pending-local-publish',
      pendingPublishSnapshotJson: JSON.stringify({ phase: 'staging' }),
      lastSyncError: 'publish interrupted',
      syncPausedReason: null,
    });

    const { signOut, worker, client } = createSignOutFixture();
    jest.spyOn(worker, 'start').mockReturnValue(() => {});
    const signOutService = new CloudSignOutService({
      auth: new CloudAuthService(client),
      worker,
      deleteLocalWorkplace,
    });

    const summary = await signOutService.inspectPreSignOutState();
    expect(summary.pendingPublishCount).toBe(1);
    expect(summary.localOnlyWorkplaceCount).toBe(1);

    const result = await signOutService.confirmSignOutAndReset(
      await signOutService.inspectPreSignOutState(),
    );
    expect(result.resetStatus).toBe('committed');
    expect(result.remainingLocalWorkplaceCount).toBe(1);
    expect(signOut).toHaveBeenCalledWith({ scope: 'local' });

    const localState = await workplaceSyncStateRepository.findState(WP_LOCAL);
    expect(localState?.hasPendingPublish).toBe(false);
    const row = await database.get<WorkplaceSyncState>('workplace_sync_states').find(WP_LOCAL);
    expect(row.pendingPublishSnapshotJson).toBeFalsy();
    expect(localState?.lastSyncError).toBeNull();
    const remainingWorkplaces = await database.get<Workplace>('workplaces').query().fetch();
    expect(remainingWorkplaces.map(w => w.id)).toEqual([WP_LOCAL]);
  });

  it('keeps the current session and restarts the worker when a synced workplace is not actually removed', async () => {
    const { signOut, worker, client } = createSignOutFixture();
    const stopSpy = jest.spyOn(worker, 'stop');
    const startSpy = jest.spyOn(worker, 'start').mockReturnValue(() => {});
    const signOutService = new CloudSignOutService({
      auth: new CloudAuthService(client),
      worker,
      deleteLocalWorkplace: jest.fn(async () => {
        throw new Error('database write failed');
      }),
    });

    await expect(
      signOutService.confirmSignOutAndReset(await signOutService.inspectPreSignOutState()),
    ).rejects.toThrow('Could not remove synced workplaces from this device');

    expect(stopSpy).toHaveBeenCalledTimes(1);
    expect(startSpy).toHaveBeenCalledTimes(1);
    expect(signOut).not.toHaveBeenCalled();
    expect(getCachedDeviceEnrollment()).toEqual(ENROLLMENT);
    expect(hasAcceptedPlaintextUploadDisclosure()).toBe(true);

    const remainingWorkplaces = await database.get<Workplace>('workplaces').query().fetch();
    expect(remainingWorkplaces.map(w => w.id).sort()).toEqual(
      [WP_LOCAL, WP_SYNCED_PUB, WP_SYNCED_DL].sort(),
    );
    expect(await workplaceSyncStateRepository.listSyncedStates()).toHaveLength(2);
  });

  it('treats post-commit deletion warnings as a successful reset and reports committed_with_warnings', async () => {
    const { signOut, worker, client } = createSignOutFixture();
    jest.spyOn(worker, 'start').mockReturnValue(() => {});
    const signOutService = new CloudSignOutService({
      auth: new CloudAuthService(client),
      worker,
      deleteLocalWorkplace: async id => {
        await deleteLocalWorkplace(id);
        return { status: 'committed_with_warnings', warnings: ['Widget cleanup failed'] };
      },
    });

    const result = await signOutService.confirmSignOutAndReset(
      await signOutService.inspectPreSignOutState(),
    );

    expect(result.resetStatus).toBe('committed_with_warnings');
    expect(result.resetWarnings).toEqual(['Widget cleanup failed', 'Widget cleanup failed']);
    expect(result.removedSyncedWorkplaceCount).toBe(2);
    expect(result.remainingLocalWorkplaceCount).toBe(1);
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(signOut).toHaveBeenCalledWith({ scope: 'local' });

    const remainingWorkplaces = await database.get<Workplace>('workplaces').query().fetch();
    expect(remainingWorkplaces.map(w => w.id)).toEqual([WP_LOCAL]);
  });

  it('does not complete sign-out or report inflated removal counts when a deleted workplace row remains', async () => {
    const { signOut, worker, client } = createSignOutFixture();
    jest.spyOn(worker, 'start').mockReturnValue(() => {});
    const signOutService = new CloudSignOutService({
      auth: new CloudAuthService(client),
      worker,
      deleteLocalWorkplace: jest
        .fn()
        .mockResolvedValue({ status: 'committed' as const, warnings: [] }),
    });

    await expect(
      signOutService.confirmSignOutAndReset(await signOutService.inspectPreSignOutState()),
    ).rejects.toThrow('Review sign-out again');
    expect(signOut).not.toHaveBeenCalled();
    expect(getCachedDeviceEnrollment()).toEqual(ENROLLMENT);
    expect(await database.get<Workplace>('workplaces').query().fetch()).toHaveLength(3);
  });
  it('keeps local workplaces and activates one when the active synced workplace is removed', async () => {
    const { client, worker } = createSignOutFixture();
    jest.spyOn(worker, 'stop').mockResolvedValue(undefined);
    jest.spyOn(worker, 'start').mockImplementation(() => () => undefined);
    const publish = jest.spyOn(workplaceService, 'publishActiveWorkplace');
    const evict = jest.spyOn(reactiveCaches, 'evictWorkplaceReactiveCaches');
    preferences.device.setActiveWorkplaceId(WP_SYNCED_PUB);
    const service = new CloudSignOutService({
      auth: new CloudAuthService(client),
      worker,
      deleteLocalWorkplace,
    });
    try {
      const result = await service.confirmSignOutAndReset(await service.inspectPreSignOutState());
      expect(result.remainingLocalWorkplaceCount).toBe(1);
      expect(publish).toHaveBeenCalledWith(WP_LOCAL);
      expect(evict).toHaveBeenCalledWith({ from: WP_SYNCED_PUB, to: WP_LOCAL });
      expect(evict).toHaveBeenCalledWith({ from: WP_SYNCED_DL, to: WP_LOCAL });
      expect(
        (await database.get<Workplace>('workplaces').query().fetch()).map(wp => wp.id),
      ).toEqual([WP_LOCAL]);
    } finally {
      publish.mockRestore();
      evict.mockRestore();
      preferences.device.setActiveWorkplaceId(undefined);
    }
  });
});
