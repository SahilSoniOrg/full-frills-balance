import { explore } from '@/src/testing/behavior/explore';
import { AccountSubtype, AccountType } from '@/src/types/enums';
import { accountWrite, enqueueSyncWrite, workplaceWrite } from '@/src/testing/syncFixtures';
import type { SupabaseClient } from '@supabase/supabase-js';
import { AppState, type AppStateStatus } from 'react-native';
import { database } from '@/src/data/database/Database';
import WorkplaceSyncState from '@/src/data/models/WorkplaceSyncState';
import { syncOutboxRepository } from '@/src/data/repositories/SyncOutboxRepository';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { asAccountId, asWorkplaceId } from '@/src/types/ids';
import { type AuthUserId, type DeviceEnrollment, type DeviceEnrollmentId } from '../contracts';
import { formatRecordKey, parseSyncActionId } from '@/src/domain/sync/keys';
import {
  WorkplaceIncrementalSyncService,
  type IncrementalSyncRunResult,
} from '../WorkplaceIncrementalSyncService';
import { CloudAuthService } from '../CloudAuthService';
import { WorkplaceSyncWorker } from '../WorkplaceSyncWorker';

const WP_ID = asWorkplaceId('22222222-2222-4222-8222-222222222222');
const CLOUD_WP_ID = asWorkplaceId('33333333-3333-4333-8333-333333333333');
const ACC_ID = asAccountId('acc-1');
const USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' as AuthUserId;
const DEVICE_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' as DeviceEnrollmentId;
const ACTION_1 = parseSyncActionId('018f7c20-0001-7000-8000-000000000001');
const ENROLLMENT: DeviceEnrollment = {
  userId: USER_ID,
  deviceId: DEVICE_ID,
  installationKey: '12121212-1212-4121-8121-121212121212',
  platform: 'ios',
};

function makeRunResult(): IncrementalSyncRunResult {
  return {
    workplaceId: WP_ID,
    skippedReason: null,
    pushedConflictCount: 0,
    pushedValidationFailureCount: 0,
    pulledEntryCount: 0,
    pullConflictCount: 0,
    checkpoint: 1,
  };
}

describe('WorkplaceSyncWorker', () => {
  beforeEach(async () => {
    jest.useFakeTimers();
    Object.defineProperty(AppState, 'currentState', { configurable: true, value: 'active' });
    await database.write(async () => {
      await database.unsafeResetDatabase();
      await database.batch(
        database.get<WorkplaceSyncState>('workplace_sync_states').prepareCreate(row => {
          row._raw.id = WP_ID;
          row.workplaceId = WP_ID;
          row.cloudWorkplaceId = WP_ID;
          row.cloudAccountUserId = USER_ID;
          row.syncMode = 'automatic';
          row.lastAcceptedCheckpoint = 1;
        }),
      );
    });
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('clears only the approved account’s revocation pause and keeps manual sync off', async () => {
    await workplaceSyncStateRepository.upsertState(WP_ID, {
      syncMode: 'off',
    });
    await workplaceSyncStateRepository.pauseRemovedInstallation(USER_ID);
    expect((await workplaceSyncStateRepository.findState(WP_ID))?.syncPausedReason).toBe(
      'installation_revoked',
    );
    expect(await workplaceSyncStateRepository.resumeAllowedInstallation('other')).toBe(false);
    expect(await workplaceSyncStateRepository.resumeAllowedInstallation(USER_ID)).toBe(true);
    expect(await workplaceSyncStateRepository.findState(WP_ID)).toMatchObject({
      syncMode: 'off',
      syncPausedReason: null,
    });
    await workplaceSyncStateRepository.upsertState(WP_ID, { syncPausedReason: 'deletion_pending' });
    expect(await workplaceSyncStateRepository.resumeAllowedInstallation(USER_ID)).toBe(false);
  });

  it('returns the persisted revocation for manual sync even when signed out', async () => {
    await workplaceSyncStateRepository.upsertState(WP_ID, {
      syncPausedReason: 'installation_revoked',
    });
    const syncService = {
      checkOwner: jest.fn().mockResolvedValue('auth_required'),
      syncWorkplace: jest.fn(),
    } as unknown as WorkplaceIncrementalSyncService;
    const worker = new WorkplaceSyncWorker({} as SupabaseClient, syncService);
    expect((await worker.syncNow(WP_ID)).skippedReason).toBe('installation_revoked');
    expect((await worker.setSyncMode(WP_ID, 'off')).skippedReason).toBe('installation_revoked');
  });

  it('triggers catch-up on startup, foreground resume, out-of-order Realtime hints, and Sync now', async () => {
    await workplaceSyncStateRepository.upsertState(WP_ID, {
      cloudWorkplaceId: CLOUD_WP_ID,
    });
    let appStateHandler: ((state: AppStateStatus) => void) | undefined;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, handler) => {
      appStateHandler = handler as (state: AppStateStatus) => void;
      return { remove: jest.fn() };
    });

    let realtimeInsertCallback: (() => void) | undefined;
    let subscribeStatusCallback: ((status: string) => void) | undefined;
    interface MockRealtimeChannel {
      on: jest.Mock<MockRealtimeChannel, [string, Record<string, unknown>, () => void]>;
      subscribe: jest.Mock<MockRealtimeChannel, [(status: string) => void]>;
      unsubscribe: jest.Mock;
    }
    const mockChannel: MockRealtimeChannel = {
      on: jest.fn((_type, _filter, cb) => {
        realtimeInsertCallback = cb;
        return mockChannel;
      }),
      subscribe: jest.fn(cb => {
        subscribeStatusCallback = cb;
        cb('SUBSCRIBED');
        return mockChannel;
      }),
      unsubscribe: jest.fn(),
    };
    const mockClient = {
      channel: jest.fn(() => mockChannel),
      removeChannel: jest.fn(),
    } as unknown as SupabaseClient;

    const syncWorkplace = jest.fn(async () => makeRunResult());
    const mockSyncService = {
      syncWorkplace,
      checkOwner: jest.fn().mockResolvedValue(null),
    } as unknown as WorkplaceIncrementalSyncService;

    const worker = new WorkplaceSyncWorker(mockClient, mockSyncService);
    const stop = worker.start();

    await flushWorker();
    expect(syncWorkplace).toHaveBeenCalledTimes(1);
    expect(mockClient.channel).toHaveBeenCalledWith(`workplace-sync:${WP_ID}`);

    expect(mockChannel.on).toHaveBeenCalledWith(
      'postgres_changes',
      expect.objectContaining({
        table: 'workplace_sync_hints',
        filter: `workplace_id=eq.${CLOUD_WP_ID}`,
      }),
      expect.any(Function),
    );

    // Burst / out-of-order Realtime hints coalesce into ONE debounced cursor-based pull
    realtimeInsertCallback?.();
    realtimeInsertCallback?.();
    realtimeInsertCallback?.();
    jest.advanceTimersByTime(300);
    await flushWorker();
    expect(syncWorkplace).toHaveBeenCalledTimes(2);
    expect(syncWorkplace).toHaveBeenLastCalledWith(WP_ID, {});

    // Realtime channel reconnect triggers a cursor-based catch-up for missed events
    subscribeStatusCallback?.('SUBSCRIBED');
    jest.advanceTimersByTime(300);
    await flushWorker();
    expect(syncWorkplace).toHaveBeenCalledTimes(3);

    // App background -> active foreground triggers catch-up
    appStateHandler?.('background');
    appStateHandler?.('active');
    await flushWorker();
    expect(syncWorkplace).toHaveBeenCalledTimes(4);

    // Explicit Sync now triggers immediately with forceRetry: true
    await worker.syncNow(WP_ID);
    expect(syncWorkplace).toHaveBeenLastCalledWith(WP_ID, {
      forceRetry: true,
    });
    expect(syncWorkplace).toHaveBeenCalledTimes(5);

    await enqueueSyncWrite({
      workplaceId: WP_ID,
      writes: [workplaceWrite(WP_ID, 'Edited while active')],
    });
    await flushWorker();
    jest.advanceTimersByTime(300);
    await flushWorker();
    expect(syncWorkplace).toHaveBeenCalledTimes(6);

    stop();
    expect(mockClient.removeChannel).toHaveBeenCalledWith(mockChannel);
  });

  it('Off stops both uploads and downloads while preserving offline edits and checkpoint, and Automatic resumes catch-up', async () => {
    jest.useRealTimers();
    const NOW = 1796300000000;
    const mockChannel = {
      on: jest.fn().mockReturnThis(),
      subscribe: jest.fn().mockReturnThis(),
      unsubscribe: jest.fn(),
    };
    const rpc = jest.fn(async (name: string) => {
      if (name === 'push_workplace_actions') {
        return {
          data: {
            workplaceId: WP_ID,
            results: [
              {
                actionId: ACTION_1,
                status: 'applied',
                serverSeq: 2,
                newRevisions: { [formatRecordKey('account', ACC_ID)]: 1 },
                acceptedAuditIds: [],
                occurrenceResolutions: [],
              },
            ],
          },
          error: null,
        };
      }
      if (name === 'pull_workplace_changes') {
        return {
          data: {
            workplaceId: WP_ID,
            checkpoint: 2,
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

    const mockClient = {
      channel: jest.fn(() => mockChannel),
      removeChannel: jest.fn(),
      auth: {
        getUser: jest.fn().mockResolvedValue({ data: { user: { id: USER_ID } }, error: null }),
        getSession: jest.fn(async () => ({
          data: { session: { user: { id: USER_ID } } },
          error: null,
        })),
      },
      rpc,
    } as unknown as SupabaseClient;

    const auth = new CloudAuthService(mockClient);
    const syncService = new WorkplaceIncrementalSyncService(mockClient, auth);
    const worker = new WorkplaceSyncWorker(mockClient, syncService);

    // Subscribe while automatic
    worker.start();
    await worker.ensureRealtimeSubscription(WP_ID);
    expect(mockClient.channel).toHaveBeenCalledTimes(1);

    // Switch to Off -> unsubscribes Realtime channel and preserves checkpoint
    const offResult = await worker.setSyncMode(WP_ID, 'off');
    expect(offResult.skippedReason).toBe('sync_off');
    expect(offResult.checkpoint).toBe(1);
    expect(mockClient.removeChannel).toHaveBeenCalledWith(mockChannel);

    // Make an offline edit while Off
    await enqueueSyncWrite({
      workplaceId: WP_ID,
      actionId: ACTION_1,
      writes: [
        accountWrite({
          id: ACC_ID,
          workplaceId: WP_ID,
          name: 'Offline Cash',
          accountType: AccountType.ASSET,
          accountSubtype: AccountSubtype.CASH,
          currencyCode: 'INR',
          createdAt: NOW,
          updatedAt: NOW,
        }),
      ],
    });

    rpc.mockClear();
    // Neither catchUpAll nor syncNow transfers while Off
    await worker.catchUpAll('foreground', { enrollment: ENROLLMENT });
    const blockedSyncNow = await worker.syncNow(WP_ID, {
      enrollment: ENROLLMENT,
    });
    expect(blockedSyncNow.skippedReason).toBe('sync_off');
    expect(rpc).not.toHaveBeenCalled();

    // Checkpoint and pending outbox are preserved
    const pausedState = await workplaceSyncStateRepository.findState(WP_ID);
    expect(pausedState?.syncMode).toBe('off');
    expect(pausedState?.lastAcceptedCheckpoint).toBe(1);
    expect((await syncOutboxRepository.listActions(WP_ID, { statuses: ['pending'] })).length).toBe(
      1,
    );

    // Switching back to Automatic resumes catch-up in both directions
    const resumed = await worker.setSyncMode(WP_ID, 'automatic', {
      enrollment: ENROLLMENT,

      nowMs: NOW,
    });
    expect(resumed.skippedReason).toBeNull();
    expect(resumed.pushedConflictCount).toBe(0);
    expect(resumed.checkpoint).toBe(2);
    expect(rpc).toHaveBeenCalledWith('push_workplace_actions', expect.any(Object));
    expect(rpc).toHaveBeenCalledWith('pull_workplace_changes', expect.any(Object));

    const resumedState = await workplaceSyncStateRepository.findState(WP_ID);
    expect(resumedState?.syncMode).toBe('automatic');
    expect(resumedState?.lastAcceptedCheckpoint).toBe(2);
    expect((await syncOutboxRepository.listActions(WP_ID, { statuses: ['pending'] })).length).toBe(
      0,
    );
  });

  async function flushWorker(): Promise<void> {
    await jest.advanceTimersByTimeAsync(0);
  }

  function mockWorkerClient() {
    const mockChannel = {
      on: jest.fn().mockReturnThis(),
      subscribe: jest.fn().mockReturnThis(),
      unsubscribe: jest.fn(),
    };
    return {
      channel: jest.fn(() => mockChannel),
      removeChannel: jest.fn(),
    } as unknown as SupabaseClient;
  }

  it('retries transient enrollment and pull failures with bounded backoff even without an outbox retry date', async () => {
    const syncWorkplace = jest.fn(async () => {
      return { ...makeRunResult(), retryRequested: true };
    });
    const worker = new WorkplaceSyncWorker(mockWorkerClient(), {
      syncWorkplace,
      checkOwner: jest.fn().mockResolvedValue(null),
      waitForIdle: async () => undefined,
    } as unknown as WorkplaceIncrementalSyncService);
    const stop = worker.start();
    await flushWorker();
    expect(syncWorkplace).toHaveBeenCalledTimes(1);

    await flushWorker();
    jest.advanceTimersByTime(1_999);
    await flushWorker();
    expect(syncWorkplace).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(1);
    await flushWorker();
    expect(syncWorkplace).toHaveBeenCalledTimes(2);

    await flushWorker();
    jest.advanceTimersByTime(3_999);
    await flushWorker();
    expect(syncWorkplace).toHaveBeenCalledTimes(2);

    jest.advanceTimersByTime(1);
    await flushWorker();
    expect(syncWorkplace).toHaveBeenCalledTimes(3);

    stop();
    await worker.stop();
    jest.advanceTimersByTime(60_000);
    await flushWorker();
    expect(syncWorkplace).toHaveBeenCalledTimes(3);
  });

  it('schedules overdue outbox retries with backoff and does not loop immediately', async () => {
    const action = await enqueueSyncWrite({
      workplaceId: WP_ID,
      writes: [workplaceWrite(WP_ID, 'Overdue')],
    });
    await syncOutboxRepository.markBatchInFlight(WP_ID, [action.actionId]);
    await syncOutboxRepository.applyBatchTransitions(WP_ID, [
      {
        kind: 'retryable_failure',
        actionId: action.actionId,
        nextRetryAt: Date.now() - 1,
      },
    ]);

    const syncWorkplace = jest.fn(async () => makeRunResult());
    const worker = new WorkplaceSyncWorker(mockWorkerClient(), {
      syncWorkplace,
      checkOwner: jest.fn().mockResolvedValue(null),
      waitForIdle: async () => undefined,
    } as unknown as WorkplaceIncrementalSyncService);
    const stop = worker.start();
    await flushWorker();
    expect(syncWorkplace).toHaveBeenCalledTimes(1);

    await flushWorker();
    jest.advanceTimersByTime(0);
    await flushWorker();
    expect(syncWorkplace).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(2_000);
    await flushWorker();
    expect(syncWorkplace).toHaveBeenCalledTimes(2);

    stop();
    await worker.stop();
  });

  it('suspends scheduled retries across repeated background and resume cycles', async () => {
    let appStateHandler: ((state: AppStateStatus) => void) | undefined;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, handler) => {
      appStateHandler = handler as (state: AppStateStatus) => void;
      return { remove: jest.fn() };
    });
    const syncWorkplace = jest.fn(async () => {
      return { ...makeRunResult(), retryRequested: true };
    });
    const worker = new WorkplaceSyncWorker(mockWorkerClient(), {
      syncWorkplace,
      checkOwner: jest.fn().mockResolvedValue(null),
      waitForIdle: async () => undefined,
    } as unknown as WorkplaceIncrementalSyncService);
    worker.start();
    await flushWorker();
    await flushWorker();
    expect(syncWorkplace).toHaveBeenCalledTimes(1);

    try {
      await explore(
        pick => ({ kind: 'suspend', delay: pick([1, 1999, 2000, 60000]) }),
        async ({ delay }) => {
          appStateHandler?.('background');
          const paused = syncWorkplace.mock.calls.length;
          await jest.advanceTimersByTimeAsync(delay);
          expect(syncWorkplace).toHaveBeenCalledTimes(paused);
          appStateHandler?.('active');
          await flushWorker();
          await flushWorker();
          expect(syncWorkplace.mock.calls.length).toBeGreaterThan(paused);
        },
      );
    } finally {
      await worker.stop();
    }
    const stopped = syncWorkplace.mock.calls.length;
    await jest.advanceTimersByTimeAsync(60000);
    expect(syncWorkplace).toHaveBeenCalledTimes(stopped);
  }, 60000);

  it('does not fire scheduled retries after pause, background, or stop', async () => {
    let appStateHandler: ((state: AppStateStatus) => void) | undefined;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, handler) => {
      appStateHandler = handler as (state: AppStateStatus) => void;
      return { remove: jest.fn() };
    });
    const syncWorkplace = jest.fn(async () => {
      return { ...makeRunResult(), retryRequested: true };
    });
    const worker = new WorkplaceSyncWorker(mockWorkerClient(), {
      syncWorkplace,
      checkOwner: jest.fn().mockResolvedValue(null),
      waitForIdle: async () => undefined,
    } as unknown as WorkplaceIncrementalSyncService);
    worker.start();
    await flushWorker();
    await flushWorker();
    expect(syncWorkplace).toHaveBeenCalledTimes(1);

    appStateHandler?.('background');
    jest.advanceTimersByTime(2_000);
    await flushWorker();
    expect(syncWorkplace).toHaveBeenCalledTimes(1);

    appStateHandler?.('active');
    await flushWorker();
    expect(syncWorkplace.mock.calls.length).toBeGreaterThanOrEqual(2);

    await worker.setSyncMode(WP_ID, 'off');
    const callsAfterOff = syncWorkplace.mock.calls.length;
    jest.advanceTimersByTime(60_000);
    await flushWorker();
    expect(syncWorkplace).toHaveBeenCalledTimes(callsAfterOff);

    await worker.stop();
  });
});
