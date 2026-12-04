import type { SupabaseClient } from '@supabase/supabase-js';
import { AppState, type AppStateStatus } from 'react-native';
import { database } from '@/src/data/database/Database';
import WorkplaceSyncState from '@/src/data/models/WorkplaceSyncState';
import { asWorkplaceId } from '@/src/types/ids';
import { SYNC_CONTRACT_VERSION } from '../contracts';
import type {
  IncrementalSyncRunResult,
  WorkplaceIncrementalSyncService,
} from '../WorkplaceIncrementalSyncService';
import { WorkplaceSyncWorker } from '../WorkplaceSyncWorker';

const WP_ID = asWorkplaceId('22222222-2222-4222-8222-222222222222');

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
    pausedForUnsupportedContract: false,
  };
}

describe('WorkplaceSyncWorker', () => {
  beforeEach(async () => {
    jest.useFakeTimers();
    await database.write(async () => {
      await database.unsafeResetDatabase();
      await database.batch(
        database.get<WorkplaceSyncState>('workplace_sync_states').prepareCreate(row => {
          row._raw.id = WP_ID;
          row.workplaceId = WP_ID;
          row.cloudWorkplaceId = WP_ID;
          row.syncMode = 'automatic';
          row.contractVersion = SYNC_CONTRACT_VERSION;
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

    // Burst / out-of-order Realtime hints coalesce into ONE debounced cursor-based pull
    realtimeInsertCallback?.();
    realtimeInsertCallback?.();
    realtimeInsertCallback?.();
    jest.advanceTimersByTime(300);
    await Promise.resolve();
    expect(syncWorkplace).toHaveBeenCalledTimes(2);

    // Realtime channel reconnect triggers a cursor-based catch-up for missed events
    subscribeStatusCallback?.('SUBSCRIBED');
    jest.advanceTimersByTime(300);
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
    expect(syncWorkplace).toHaveBeenLastCalledWith(WP_ID, { forceRetry: true });
    expect(syncWorkplace).toHaveBeenCalledTimes(5);

    stop();
    expect(mockClient.removeChannel).toHaveBeenCalledWith(mockChannel);
  });
});
