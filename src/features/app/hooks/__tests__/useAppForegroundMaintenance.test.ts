import { useAppForegroundMaintenance } from '@/src/features/app/hooks/useAppForegroundMaintenance';
import { rebuildQueueService } from '@/src/services/RebuildQueueService';
import { workplaceSyncWorker } from '@/src/services/sync/WorkplaceSyncWorker';
import { snapshotService } from '@/src/data/cache/SnapshotService';
import { widgetProjectionService } from '@/src/services/widgets/WidgetProjectionService';
import { shortcutSmsIntakeService } from '@/src/services/sms/ShortcutSmsIntakeService';
import { analytics } from '@/src/services/analytics';
import { act, renderHook } from '@testing-library/react-native';
import { AppState } from 'react-native';

jest.mock('@/src/services/RebuildQueueService', () => ({
  rebuildQueueService: {
    start: jest.fn(() => jest.fn()),
    flush: jest.fn().mockResolvedValue(undefined),
  },
}));
jest.mock('@/src/services/sync/WorkplaceSyncWorker', () => ({
  workplaceSyncWorker: {
    start: jest.fn(() => jest.fn()),
  },
}));
jest.mock('@/src/data/cache/SnapshotService', () => ({
  snapshotService: { retryPendingCleanup: jest.fn(() => true) },
}));
jest.mock('@/src/services/widgets/WidgetProjectionService', () => ({
  widgetProjectionService: { recoverPendingCleanup: jest.fn().mockResolvedValue(undefined) },
}));
jest.mock('@/src/services/sms/AutomaticSmsImportService', () => ({
  automaticSmsImportService: { processPending: jest.fn().mockResolvedValue(undefined) },
}));
jest.mock('@/src/services/sms/ShortcutSmsIntakeService', () => ({
  shortcutSmsIntakeService: { process: jest.fn().mockResolvedValue(undefined) },
}));
jest.mock('@/src/services/analytics', () => ({
  analytics: { onAppBackground: jest.fn(), onAppForeground: jest.fn() },
}));

describe('useAppForegroundMaintenance', () => {
  let changeHandler: (state: string) => void;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    (AppState.addEventListener as jest.Mock) = jest.fn((_event, handler) => {
      changeHandler = handler;
      return { remove: jest.fn() };
    });
    AppState.currentState = 'active';
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('debounces rebuild flush when returning to foreground', async () => {
    AppState.currentState = 'background';
    renderHook(() => useAppForegroundMaintenance());
    await act(async () => {
      jest.advanceTimersByTime(0);
    });

    act(() => {
      changeHandler('active');
    });

    expect(rebuildQueueService.flush).toHaveBeenCalledTimes(1);

    await act(async () => {
      jest.advanceTimersByTime(500);
    });

    expect(rebuildQueueService.flush).toHaveBeenCalledTimes(2);
    expect(analytics.onAppForeground).toHaveBeenCalledTimes(1);
    expect(workplaceSyncWorker.start).toHaveBeenCalledTimes(1);
  });

  it('skips maintenance flush and foreground analytics for active -> inactive -> active', async () => {
    AppState.currentState = 'active';
    renderHook(() => useAppForegroundMaintenance());
    await act(async () => {
      jest.advanceTimersByTime(0);
    });
    expect(rebuildQueueService.flush).toHaveBeenCalledTimes(1);

    act(() => {
      changeHandler('inactive');
      changeHandler('active');
    });

    await act(async () => {
      jest.advanceTimersByTime(1000);
    });

    expect(rebuildQueueService.flush).toHaveBeenCalledTimes(1);
    expect(snapshotService.retryPendingCleanup).not.toHaveBeenCalled();
    expect(widgetProjectionService.recoverPendingCleanup).not.toHaveBeenCalled();
    expect(shortcutSmsIntakeService.process).not.toHaveBeenCalled();
    expect(analytics.onAppBackground).not.toHaveBeenCalled();
    expect(analytics.onAppForeground).not.toHaveBeenCalled();
  });

  it('flushes once across the iOS background -> inactive -> active resume path', async () => {
    AppState.currentState = 'active';
    renderHook(() => useAppForegroundMaintenance());
    await act(async () => {
      jest.advanceTimersByTime(0);
    });

    act(() => {
      changeHandler('inactive');
      changeHandler('background');
      changeHandler('inactive');
      changeHandler('active');
    });

    expect(analytics.onAppBackground).toHaveBeenCalledTimes(1);
    expect(analytics.onAppForeground).toHaveBeenCalledTimes(1);
    expect(rebuildQueueService.flush).toHaveBeenCalledTimes(1);

    await act(async () => {
      jest.advanceTimersByTime(500);
    });

    expect(rebuildQueueService.flush).toHaveBeenCalledTimes(2);
    expect(snapshotService.retryPendingCleanup).toHaveBeenCalledTimes(1);
    expect(widgetProjectionService.recoverPendingCleanup).toHaveBeenCalledTimes(1);
    expect(shortcutSmsIntakeService.process).toHaveBeenCalledTimes(1);
  });
});
