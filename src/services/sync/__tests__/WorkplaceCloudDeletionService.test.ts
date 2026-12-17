import { enqueueSyncWrite, workplaceWrite } from '@/src/testing/syncFixtures';
import { database } from '@/src/data/database/Database';
import Account from '@/src/data/models/Account';
import SyncConflict from '@/src/data/models/SyncConflict';
import SyncOutboxAction from '@/src/data/models/SyncOutboxAction';
import Workplace from '@/src/data/models/Workplace';
import WorkplaceSyncState from '@/src/data/models/WorkplaceSyncState';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { asWorkplaceId, type WorkplaceId } from '@/src/types/ids';
import { AccountType } from '@/src/types/enums';
import type { SupabaseClient } from '@supabase/supabase-js';
import { CloudAuthService } from '../CloudAuthService';
import { CloudSignOutService } from '../CloudSignOutService';
import {
  SyncError,
  type AuthUserId,
  type DeviceEnrollment,
  type DeviceEnrollmentId,
} from '../contracts';
import { formatRecordKey, parseSyncActionId } from '@/src/domain/sync/keys';
import { WorkplaceCloudDeletionService } from '../WorkplaceCloudDeletionService';
import { WorkplaceIncrementalSyncService } from '../WorkplaceIncrementalSyncService';
import { WorkplaceSyncWorker } from '../WorkplaceSyncWorker';

const TEST_WP_ID = asWorkplaceId('55555555-5555-4555-8555-555555555555');
const TEST_CLOUD_WP_ID = asWorkplaceId('66666666-6666-4666-8666-666666666666');
const TEST_ENROLLMENT: DeviceEnrollment = {
  userId: '11111111-1111-4111-8111-111111111111' as AuthUserId,
  deviceId: '22222222-2222-4222-8222-222222222222' as DeviceEnrollmentId,
  installationKey: '33333333-3333-4333-8333-333333333333',
  platform: 'ios',
};

async function clearDb() {
  await database.write(async () => {
    await database.unsafeResetDatabase();
  });
}

async function seedSyncedWorkplace(
  workplaceId: WorkplaceId,
  options: {
    checkpoint?: number;
    syncMode?: 'automatic' | 'off';
    syncPausedReason?: 'deletion_pending' | 'cloud_expired' | null;
    cloudDeletionExpiresAt?: number | null;
    cloudWorkplaceId?: WorkplaceId;
    withOutboxAction?: boolean;
    withConflict?: boolean;
  } = {},
) {
  await database.write(async () => {
    await database.get<Workplace>('workplaces').create(row => {
      row._raw.id = workplaceId;
      row.name = 'Cloud Books';
      row.icon = 'briefcase';
      row.defaultCurrencyCode = 'INR';
    });
    await database.get<Account>('accounts').create(row => {
      row._raw.id = 'acc-checking';
      row.workplaceId = workplaceId;
      row.name = 'Checking';
      row.accountType = AccountType.ASSET;
      row.currencyCode = 'INR';
    });
    await database.get<WorkplaceSyncState>('workplace_sync_states').create(row => {
      row._raw.id = workplaceId;
      row.workplaceId = workplaceId;
      row.cloudWorkplaceId = options.cloudWorkplaceId ?? workplaceId;
      row.cloudAccountUserId = TEST_ENROLLMENT.userId;
      row.syncMode = options.syncMode ?? 'automatic';
      row.lastAcceptedCheckpoint = options.checkpoint ?? 5;
      row.lastSyncedAt = 1796295000000;
      row.syncPausedReason = options.syncPausedReason ?? undefined;
      row.cloudDeletionExpiresAt = options.cloudDeletionExpiresAt ?? undefined;
    });

    if (options.withConflict) {
      await database.get<SyncConflict>('sync_conflicts').create(row => {
        row._raw.id = 'cnf-1';
        row.workplaceId = workplaceId;
        row.actionId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
        row.recordKey = formatRecordKey('account', 'acc-checking');
        row.status = 'open';
        row.conflictReason = 'revision_mismatch';
        row.acceptedRevision = 2;
        row.acceptedDeleted = false;
        row.acceptedPayloadJson = '{}';
        row.proposedDeleted = false;
        row.proposedPayloadJson = '{}';
      });
    }
  });

  if (options.withOutboxAction) {
    await enqueueSyncWrite({
      workplaceId,
      actionId: parseSyncActionId('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'),
      writes: [workplaceWrite(workplaceId, 'Cloud Books Edited Offline', 1)],
    });
  }
}

function createMockClient(
  rpcHandler: (
    name: string,
    params?: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { message: string } | null }>,
): SupabaseClient {
  return {
    auth: {
      getSession: jest.fn().mockResolvedValue({
        data: {
          session: {
            access_token: 'tok',
            user: { id: TEST_ENROLLMENT.userId, email: 'owner@example.com' },
          },
        },
        error: null,
      }),
      getUser: jest
        .fn()
        .mockResolvedValue({ data: { user: { id: TEST_ENROLLMENT.userId } }, error: null }),
      signOut: jest.fn().mockResolvedValue({ error: null }),
    },
    rpc: jest.fn((name: string, params?: Record<string, unknown>) => rpcHandler(name, params)),
    channel: jest.fn(() => ({
      on: jest.fn().mockReturnThis(),
      subscribe: jest.fn().mockReturnThis(),
      unsubscribe: jest.fn(),
    })),
    removeChannel: jest.fn(),
  } as unknown as SupabaseClient;
}

describe('PR 9b: Cloud Workplace deletion, recovery, restore, and expiry', () => {
  beforeEach(async () => {
    await clearDb();
  });

  it('inspects pending edits, conflicts, and 30-day deadline before cloud deletion', async () => {
    await seedSyncedWorkplace(TEST_WP_ID, { withOutboxAction: true, withConflict: true });
    const nowMs = 1796300000000;
    const client = createMockClient(async () => ({ data: null, error: null }));
    const service = new WorkplaceCloudDeletionService(client, new CloudAuthService(client));

    const impact = await service.inspectRemovalImpact(TEST_WP_ID, nowMs);
    expect(impact.isSynced).toBe(true);
    expect(impact.pendingEditCount).toBe(1);
    expect(impact.conflictCount).toBe(1);
    expect(impact.estimatedDeletionExpiresAt).toBe(nowMs + 30 * 24 * 60 * 60 * 1000);
  });

  it('local-only removal deletes local copy without requesting cloud deletion', async () => {
    await seedSyncedWorkplace(TEST_WP_ID, { withOutboxAction: true });
    const rpcCalls: string[] = [];
    const client = createMockClient(async name => {
      rpcCalls.push(name);
      return { data: null, error: null };
    });
    const worker = new WorkplaceSyncWorker(client);
    const stopSpy = jest.spyOn(worker, 'stop');
    const deleteLocalWorkplace = jest.fn().mockResolvedValue({ status: 'committed', warnings: [] });
    const service = new WorkplaceCloudDeletionService(client, new CloudAuthService(client), worker);

    const res = await service.removeFromThisDevice(TEST_WP_ID, {
      deleteLocalWorkplace,
      reviewedImpact: await service.inspectRemovalImpact(TEST_WP_ID),
    });
    expect(res.status).toBe('committed');
    expect(stopSpy).toHaveBeenCalled();
    expect(deleteLocalWorkplace).toHaveBeenCalledWith(TEST_WP_ID, expect.any(String));
    expect(rpcCalls).toEqual([]);
  });

  it('recovers from a lost delete-request response before deleting local copy, and never deletes locally if unconfirmed', async () => {
    await seedSyncedWorkplace(TEST_WP_ID);
    const requestedAt = 1796300000000;
    const expiresAt = requestedAt + 30 * 24 * 60 * 60 * 1000;

    // Case 1: Server unreachable on the request and the retry -> local copy MUST NOT be deleted
    const offlineClient = createMockClient(async () => ({
      data: null,
      error: { message: 'Network request failed' },
    }));
    const deleteLocalNever = jest.fn().mockResolvedValue({ status: 'committed', warnings: [] });
    const offlineService = new WorkplaceCloudDeletionService(
      offlineClient,
      new CloudAuthService(offlineClient),
    );
    await expect(
      offlineService.deleteFromCloudAndThisDevice(TEST_WP_ID, {
        reviewedImpact: await offlineService.inspectRemovalImpact(TEST_WP_ID),
        enrollment: TEST_ENROLLMENT,
        deleteLocalWorkplace: deleteLocalNever,
      }),
    ).rejects.toThrow('Network request failed');
    expect(deleteLocalNever).not.toHaveBeenCalled();

    // Case 2: First delete response is lost after the server committed; the retry returns pending.
    let deletionAttempts = 0;
    const lostResponseClient = createMockClient(async name => {
      if (name === 'request_workplace_deletion') {
        deletionAttempts += 1;
        if (deletionAttempts === 1) {
          return { data: null, error: { message: 'Connection reset by peer' } };
        }
        return {
          data: {
            workplaceId: TEST_WP_ID,
            lifecycleStatus: 'deletion_pending',
            deletionExpiresAt: expiresAt,
          },
          error: null,
        };
      }
      return { data: null, error: null };
    });
    const deleteLocalAfterConfirm = jest
      .fn()
      .mockResolvedValue({ status: 'committed', warnings: [] });
    const recoveryService = new WorkplaceCloudDeletionService(
      lostResponseClient,
      new CloudAuthService(lostResponseClient),
    );

    const outcome = await recoveryService.deleteFromCloudAndThisDevice(TEST_WP_ID, {
      reviewedImpact: await recoveryService.inspectRemovalImpact(TEST_WP_ID),
      enrollment: TEST_ENROLLMENT,
      deleteLocalWorkplace: deleteLocalAfterConfirm,
    });
    expect(outcome.cloudDeletion.lifecycleStatus).toBe('deletion_pending');
    expect(outcome.cloudDeletion.deletionExpiresAt).toBe(expiresAt);
    expect(deleteLocalAfterConfirm).toHaveBeenCalledWith(TEST_WP_ID, expect.any(String));
  });

  it('pauses sync on another Device on typed WORKPLACE_DELETION_PENDING without advancing checkpoint or dropping outbox actions', async () => {
    await seedSyncedWorkplace(TEST_WP_ID, { checkpoint: 7, withOutboxAction: true });
    const expiresAt = 1798892000000;
    const rpcCalls: string[] = [];

    const client = createMockClient(async name => {
      rpcCalls.push(name);
      if (name === 'push_workplace_actions') {
        return {
          data: null,
          error: { message: `WORKPLACE_DELETION_PENDING:${expiresAt}` },
        };
      }
      return { data: null, error: { message: 'Should not pull after deletion_pending' } };
    });

    const incSync = new WorkplaceIncrementalSyncService(client, new CloudAuthService(client));
    const res = await incSync.syncWorkplace(TEST_WP_ID, {
      enrollment: TEST_ENROLLMENT,
    });

    expect(res.skippedReason).toBe('deletion_pending');
    expect(res.deletionExpiresAt).toBe(expiresAt);
    expect(res.checkpoint).toBe(7);
    expect(rpcCalls).toEqual(['push_workplace_actions']); // Stopped pull immediately!

    // Local state: paused for deletion_pending, checkpoint unchanged, outbox action preserved as pending, local books intact
    const state = await workplaceSyncStateRepository.findState(TEST_WP_ID);
    expect(state?.syncPausedReason).toBe('deletion_pending');
    expect(state?.cloudDeletionExpiresAt).toBe(expiresAt);
    expect(state?.lastAcceptedCheckpoint).toBe(7);

    const outbox = await database.get<SyncOutboxAction>('sync_outbox_actions').query().fetch();
    expect(outbox).toHaveLength(1);
    expect(outbox[0].status).toBe('pending');

    const accounts = await database.get<Account>('accounts').query().fetch();
    expect(accounts).toHaveLength(1);
  });

  it('refreshes deletion status on reconnect and resumes catch-up after Owner restores', async () => {
    const expiresAt = 1798892000000;
    await seedSyncedWorkplace(TEST_WP_ID, {
      checkpoint: 7,
      syncPausedReason: 'deletion_pending',
      cloudDeletionExpiresAt: expiresAt,
    });

    let serverStatus: 'deletion_pending' | 'active' = 'deletion_pending';
    const rpcCalls: string[] = [];

    const client = createMockClient(async name => {
      rpcCalls.push(name);
      if (name === 'pull_workplace_changes') {
        if (serverStatus === 'deletion_pending') {
          return {
            data: null,
            error: { message: `WORKPLACE_DELETION_PENDING:${expiresAt}` },
          };
        }
        return {
          data: {
            workplaceId: TEST_WP_ID,
            checkpoint: 7,
            hasMore: false,
            records: [],
            auditEvents: [],
            nextAfterSeq: null,
          },
          error: null,
        };
      }
      if (name === 'restore_workplace') {
        serverStatus = 'active';
        return {
          data: {
            workplaceId: TEST_WP_ID,
            lifecycleStatus: 'active',
          },
          error: null,
        };
      }
      return { data: null, error: null };
    });

    const auth = new CloudAuthService(client);
    const incSync = new WorkplaceIncrementalSyncService(client, auth);
    const worker = new WorkplaceSyncWorker(client, incSync);

    // 1. Reconnect while still pending -> pull returns WORKPLACE_DELETION_PENDING
    const stillPending = await worker.catchUpAll('reconnect', { enrollment: TEST_ENROLLMENT });
    expect(stillPending[0].skippedReason).toBe('deletion_pending');
    expect(rpcCalls).toEqual(['pull_workplace_changes']);

    // 2. Owner restores -> clears deletion_pending and resumes catch-up pull
    rpcCalls.length = 0;
    const deletionService = new WorkplaceCloudDeletionService(client, auth, worker);
    const restoreRes = await deletionService.restoreCloudWorkplace(TEST_WP_ID, {
      enrollment: TEST_ENROLLMENT,
    });
    expect(restoreRes.lifecycleStatus).toBe('active');
    expect(rpcCalls).toEqual(['restore_workplace', 'pull_workplace_changes']);

    const stateAfter = await workplaceSyncStateRepository.findState(TEST_WP_ID);
    expect(stateAfter?.syncPausedReason).toBeNull();
    expect(stateAfter?.cloudDeletionExpiresAt).toBeNull();
  });

  it('restores by cloud ID, clears local deletion state, and resumes sync by local ID', async () => {
    const expiresAt = 1798892000000;
    await seedSyncedWorkplace(TEST_WP_ID, {
      syncPausedReason: 'deletion_pending',
      cloudDeletionExpiresAt: expiresAt,
      cloudWorkplaceId: TEST_CLOUD_WP_ID,
    });
    const client = createMockClient(async name => {
      if (name === 'restore_workplace') {
        return {
          data: {
            workplaceId: TEST_CLOUD_WP_ID,
            lifecycleStatus: 'active',
          },
          error: null,
        };
      }
      return { data: null, error: null };
    });
    const worker = { syncNow: jest.fn().mockResolvedValue({}) };
    const service = new WorkplaceCloudDeletionService(
      client,
      new CloudAuthService(client),
      worker as unknown as WorkplaceSyncWorker,
    );

    const result = await service.restoreCloudWorkplace(TEST_CLOUD_WP_ID, {
      enrollment: TEST_ENROLLMENT,
    });

    expect(result.lifecycleStatus).toBe('active');
    const state = await workplaceSyncStateRepository.findState(TEST_WP_ID);
    expect(state?.syncPausedReason).toBeNull();
    expect(state?.cloudDeletionExpiresAt).toBeNull();
    expect(worker.syncNow).toHaveBeenCalledWith(TEST_WP_ID, { enrollment: TEST_ENROLLMENT });
  });

  it('does not apply local restore effects when the account changes during the RPC', async () => {
    await seedSyncedWorkplace(TEST_WP_ID, { syncPausedReason: 'deletion_pending' });
    let account: string = TEST_ENROLLMENT.userId;
    const client = createMockClient(async name => {
      if (name === 'restore_workplace') {
        account = 'other-account';
        return { data: { workplaceId: TEST_WP_ID, lifecycleStatus: 'active' }, error: null };
      }
      return { data: null, error: null };
    });
    jest.mocked(client.auth.getSession).mockImplementation(
      async () =>
        ({
          data: { session: { user: { id: account } } },
          error: null,
        }) as never,
    );
    const worker = { syncNow: jest.fn() };
    const service = new WorkplaceCloudDeletionService(
      client,
      new CloudAuthService(client),
      worker as unknown as WorkplaceSyncWorker,
    );
    await expect(
      service.restoreCloudWorkplace(TEST_WP_ID, {
        expectedAccountId: TEST_ENROLLMENT.userId,
        enrollment: TEST_ENROLLMENT,
      }),
    ).rejects.toThrow('Cloud Space was restored');
    expect((await workplaceSyncStateRepository.findState(TEST_WP_ID))?.syncPausedReason).toBe(
      'deletion_pending',
    );
    expect(worker.syncNow).not.toHaveBeenCalled();
  });

  it('rejects restore after server-side deadline with deletion_expired SyncError', async () => {
    await seedSyncedWorkplace(TEST_WP_ID, { syncPausedReason: 'deletion_pending' });
    const expiredAt = 1796200000000;
    const client = createMockClient(async name => {
      if (name === 'restore_workplace') {
        return { data: null, error: { message: `WORKPLACE_DELETION_EXPIRED:${expiredAt}` } };
      }
      return { data: null, error: null };
    });
    const service = new WorkplaceCloudDeletionService(client, new CloudAuthService(client));

    await expect(
      service.restoreCloudWorkplace(TEST_WP_ID, { enrollment: TEST_ENROLLMENT }),
    ).rejects.toMatchObject({ name: 'SyncError', code: 'deletion_expired' });
    await expect(
      service.restoreCloudWorkplace(TEST_WP_ID, { enrollment: TEST_ENROLLMENT }),
    ).rejects.toBeInstanceOf(SyncError);
  });

  it('preserves an offline Device local Workplace as local-only when reconnecting after permanent purge without auto-republishing or erasing', async () => {
    await seedSyncedWorkplace(TEST_WP_ID, { checkpoint: 7, withOutboxAction: true });
    const rpcCalls: string[] = [];

    const client = createMockClient(async name => {
      rpcCalls.push(name);
      if (name === 'push_workplace_actions' || name === 'pull_workplace_changes') {
        return { data: null, error: { message: 'WORKPLACE_ACCESS_DENIED' } };
      }
      return { data: null, error: null };
    });

    const incSync = new WorkplaceIncrementalSyncService(client, new CloudAuthService(client));
    const res = await incSync.syncWorkplace(TEST_WP_ID, {
      enrollment: TEST_ENROLLMENT,
    });

    expect(res.skippedReason).toBe('cloud_expired');
    // Must NEVER auto-publish
    expect(rpcCalls).not.toContain('publish_workplace');

    // Local Workplace and all books remain intact, converted to local-only with cloud_expired status
    const wpRows = await database.get<Workplace>('workplaces').query().fetch();
    expect(wpRows).toHaveLength(1);
    const accRows = await database.get<Account>('accounts').query().fetch();
    expect(accRows).toHaveLength(1);

    const state = await workplaceSyncStateRepository.findState(TEST_WP_ID);
    expect(state?.cloudWorkplaceId).toBeNull();
    expect(state?.syncMode).toBe('off');
    expect(state?.syncPausedReason).toBe('cloud_expired');
  });

  it('sign-out removes synced workplaces locally and never requests cloud deletion', async () => {
    await seedSyncedWorkplace(TEST_WP_ID);
    const rpcCalls: string[] = [];
    const client = createMockClient(async name => {
      rpcCalls.push(name);
      return { data: null, error: null };
    });
    const worker = new WorkplaceSyncWorker(client);
    jest.spyOn(worker, 'start').mockReturnValue(() => {});
    const deleteLocalWorkplace = jest.fn(async (id: typeof TEST_WP_ID) => {
      await database.write(async () => {
        const wp = await database.get<Workplace>('workplaces').find(id);
        const states = await database
          .get<WorkplaceSyncState>('workplace_sync_states')
          .query()
          .fetch();
        await database.batch(
          wp.prepareDestroyPermanently(),
          ...states.filter(s => s.workplaceId === id).map(s => s.prepareDestroyPermanently()),
        );
      });
      return { status: 'committed' as const, warnings: [] };
    });
    const signOutService = new CloudSignOutService({
      auth: new CloudAuthService(client),
      worker,
      deleteLocalWorkplace,
    });

    await signOutService.confirmSignOutAndReset(await signOutService.inspectPreSignOutState());
    expect(deleteLocalWorkplace).toHaveBeenCalledWith(TEST_WP_ID, expect.any(String));
    expect(rpcCalls).not.toContain('request_workplace_deletion');
  });
});
