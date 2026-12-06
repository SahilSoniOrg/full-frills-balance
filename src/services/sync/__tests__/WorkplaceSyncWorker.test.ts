import { AccountSubtype, AccountType } from '@/src/types/enums';
import { enqueueSyncWrite } from '@/src/testing/syncFixtures';
import { AppConfig } from '@/src/constants/app-config';
import type { SupabaseClient } from '@supabase/supabase-js';
import { AppState, type AppStateStatus } from 'react-native';
import { database } from '@/src/data/database/Database';
import WorkplaceSyncState from '@/src/data/models/WorkplaceSyncState';
import { syncOutboxRepository } from '@/src/data/repositories/SyncOutboxRepository';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { asAccountId, asWorkplaceId } from '@/src/types/ids';
import { type CloudUserId, type DeviceEnrollment, type DeviceEnrollmentId } from '../contracts';
import { formatSyncAggregateKey, parseSyncActionId } from '@/src/domain/sync/keys';
import {
  WorkplaceIncrementalSyncService,
  type IncrementalSyncRunResult,
} from '../WorkplaceIncrementalSyncService';
import { CloudAuthService } from '../CloudAuthService';
import { WorkplaceSyncWorker } from '../WorkplaceSyncWorker';

const WP_ID = asWorkplaceId('22222222-2222-4222-8222-222222222222');
const ACC_ID = asAccountId('acc-1');
const USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' as CloudUserId;
const DEVICE_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' as DeviceEnrollmentId;
const ACTION_1 = parseSyncActionId('018f7c20-0001-7000-8000-000000000001');
const ENROLLMENT: DeviceEnrollment = {
  userId: USER_ID,
  deviceId: DEVICE_ID,
  installationKey: '12121212-1212-4121-8121-121212121212',
  platform: 'ios',
  enrolledAt: '2026-12-04T00:00:00Z',
  isNew: false,
};

function makeRunResult(): IncrementalSyncRunResult {
  return {
    workplaceId: WP_ID,
    skippedReason: null,
    pushedAppliedCount: 0,
    pushedDuplicateCount: 0,
    pushedConvergedCount: 0,
    pushedConflictCount: 0,
    pushedHeldCount: 0,
    pushedValidationFailureCount: 0,
    pulledEntryCount: 0,
    pullConflictCount: 0,
    checkpoint: 1,
  };
}

describe('WorkplaceSyncWorker', () => {
  beforeEach(async () => {
    AppConfig.features.cloudWorkplaceUploadEnabled = true;
    jest.useFakeTimers();
    await database.write(async () => {
      await database.unsafeResetDatabase();
      await database.batch(
        database.get<WorkplaceSyncState>('workplace_sync_states').prepareCreate(row => {
          row._raw.id = WP_ID;
          row.workplaceId = WP_ID;
          row.cloudWorkplaceId = WP_ID;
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

  it('triggers catch-up on startup, foreground resume, out-of-order Realtime hints, and Sync now', async () => {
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
    const mockSyncService = { syncWorkplace } as unknown as WorkplaceIncrementalSyncService;

    const worker = new WorkplaceSyncWorker(mockClient, mockSyncService);
    const stop = worker.start();

    // Flush startup catchUpAll promise
    await Promise.resolve();
    await Promise.resolve();
    expect(syncWorkplace).toHaveBeenCalledTimes(1);
    expect(mockClient.channel).toHaveBeenCalledWith(`workplace-sync:${WP_ID}`);

    expect(mockChannel.on).toHaveBeenCalledWith(
      'postgres_changes',
      expect.objectContaining({
        table: 'workplace_sync_hints',
        filter: `workplace_id=eq.${WP_ID}`,
      }),
      expect.any(Function),
    );

    // Burst / out-of-order Realtime hints coalesce into ONE debounced cursor-based pull
    realtimeInsertCallback?.();
    realtimeInsertCallback?.();
    realtimeInsertCallback?.();
    jest.advanceTimersByTime(300);
    // handleRealtimeHint loads sync state before runAutomatic
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(syncWorkplace).toHaveBeenCalledTimes(2);

    // Realtime channel reconnect triggers a cursor-based catch-up for missed events
    subscribeStatusCallback?.('SUBSCRIBED');
    jest.advanceTimersByTime(300);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(syncWorkplace).toHaveBeenCalledTimes(3);

    // App background -> active foreground triggers catch-up
    appStateHandler?.('background');
    appStateHandler?.('active');
    await Promise.resolve();
    await Promise.resolve();
    expect(syncWorkplace).toHaveBeenCalledTimes(4);

    // Explicit Sync now triggers immediately with forceRetry: true
    await worker.syncNow(WP_ID);
    expect(syncWorkplace).toHaveBeenLastCalledWith(WP_ID, {
      forceRetry: true,
    });
    expect(syncWorkplace).toHaveBeenCalledTimes(5);

    await enqueueSyncWrite({
      workplaceId: WP_ID,
      primaryAggregateKey: formatSyncAggregateKey('workplace', WP_ID),
      bundle: {
        entities: {
          workplace: {
            id: WP_ID,
            name: 'Edited while active',
            icon: 'briefcase',
            defaultCurrencyCode: 'INR',
            createdAt: 100,
            updatedAt: 110,
          },
        },
        tombstones: [],
      },
    });
    jest.advanceTimersByTime(300);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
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
                serverAcceptedAt: NOW,
                actingUserId: USER_ID,
                newRevisions: { [formatSyncAggregateKey('account', ACC_ID)]: 1 },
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
            fromSeq: 1,
            nextSeq: 2,
            hasMore: false,
            latestServerSeq: 2,
            entries: [],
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
    worker.ensureRealtimeSubscription(WP_ID);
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
      primaryAggregateKey: formatSyncAggregateKey('account', ACC_ID),
      baseRevisions: { [formatSyncAggregateKey('account', ACC_ID)]: null },
      bundle: {
        tombstones: [],
        entities: {
          accounts: [
            {
              id: ACC_ID,
              workplaceId: WP_ID,
              name: 'Offline Cash',
              accountType: AccountType.ASSET,
              accountSubtype: AccountSubtype.CASH,
              currencyCode: 'INR',
              parentAccountId: null,
              description: null,
              icon: null,
              color: null,
              orderNum: null,
              reconciledAt: null,
              archivedAt: null,
              createdAt: NOW,
              updatedAt: NOW,
              deletedAt: null,
            },
          ],
        },
      },
      clientEditedAt: NOW,
    });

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
    expect(await syncOutboxRepository.countPendingActions(WP_ID)).toBe(1);

    // Switching back to Automatic resumes catch-up in both directions
    const resumed = await worker.setSyncMode(WP_ID, 'automatic', {
      enrollment: ENROLLMENT,

      nowMs: NOW,
    });
    expect(resumed.skippedReason).toBeNull();
    expect(resumed.pushedAppliedCount).toBe(1);
    expect(resumed.checkpoint).toBe(2);
    expect(rpc).toHaveBeenCalledWith('push_workplace_actions', expect.any(Object));
    expect(rpc).toHaveBeenCalledWith('pull_workplace_changes', expect.any(Object));

    const resumedState = await workplaceSyncStateRepository.findState(WP_ID);
    expect(resumedState?.syncMode).toBe('automatic');
    expect(resumedState?.lastAcceptedCheckpoint).toBe(2);
    expect(await syncOutboxRepository.countPendingActions(WP_ID)).toBe(0);
  });
});
