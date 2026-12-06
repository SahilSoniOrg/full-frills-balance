import { useCloudAccountViewModel } from '@/src/features/settings/hooks/useCloudAccountViewModel';
import { workplaceSnapshotSyncService } from '@/src/services/sync';
import { workplaceService } from '@/src/services/WorkplaceService';
import { asWorkplaceId } from '@/src/types/ids';
import { act, renderHook, waitFor } from '@testing-library/react-native';

jest.mock('@/src/contexts/app-shell/AppRestartProvider', () => {
  const React = jest.requireActual('react');
  return { AppRestartContext: React.createContext(null) };
});
jest.mock('@/src/navigation/AppNavigation', () => ({
  AppNavigation: { toDataManagementSettings: jest.fn() },
}));
jest.mock('@/src/services/analytics', () => ({ analytics: { track: jest.fn() } }));
jest.mock('@/src/services/feedback/alerts', () => ({
  toast: { warning: jest.fn(), error: jest.fn(), success: jest.fn(), info: jest.fn() },
}));
jest.mock('@/src/services/WorkplaceService', () => ({
  workplaceService: { publishActiveWorkplace: jest.fn() },
}));

jest.mock('@/src/services/sync', () => {
  class SyncError extends Error {}
  return {
    isSupabaseConfigured: () => true,
    isCloudWorkplaceUploadEnabled: () => false,
    cloudAuthService: {
      getSession: jest.fn().mockResolvedValue(null),
      enrollCurrentDevice: jest.fn(),
      listOwnedCloudWorkplaces: jest.fn(),
      signInWithEmail: jest.fn(),
      signUpWithEmail: jest.fn(),
    },
    cloudSignOutService: {
      inspectPreSignOutState: jest.fn(),
      syncBeforeSignOut: jest.fn(),
      confirmSignOutAndReset: jest.fn(),
    },
    workplaceSnapshotSyncService: {
      downloadCloudWorkplace: jest.fn(),
      listLocalWorkplaces: jest.fn().mockResolvedValue([]),
      publishLocalWorkplace: jest.fn(),
    },
    workplaceCloudDeletionService: {
      listPendingDeletionWorkplaces: jest.fn().mockResolvedValue({ workplaces: [] }),
      restoreCloudWorkplace: jest.fn(),
    },
    workplaceSyncWorker: { syncNow: jest.fn() },
    SyncNotConfiguredError: SyncError,
    SyncAuthRequiredError: SyncError,
    SyncDeviceNotEnrolledError: SyncError,
    SyncAccessDeniedError: SyncError,
    SyncUploadGatedError: SyncError,
    SyncDisclosureRequiredError: SyncError,
    SyncWorkplaceAlreadyPublishedError: SyncError,
    SyncWorkplaceAlreadyLocalError: SyncError,
    SyncWorkplaceDeletionPendingError: SyncError,
    SyncWorkplaceDeletionExpiredError: SyncError,
  };
});

const WORKPLACE_ID = asWorkplaceId('44444444-4444-4444-8444-444444444444');

describe('useCloudAccountViewModel download', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('finishes the download on the current workplace before activating the new one', async () => {
    let releaseDownload: () => void = () => {};
    jest.mocked(workplaceSnapshotSyncService.downloadCloudWorkplace).mockImplementation(
      () =>
        new Promise(resolve => {
          releaseDownload = () => resolve({} as never);
        }),
    );

    const { result } = renderHook(() => useCloudAccountViewModel());
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => {
      result.current.downloadCloudWorkplace(WORKPLACE_ID);
    });

    expect(workplaceSnapshotSyncService.downloadCloudWorkplace).toHaveBeenCalledWith(WORKPLACE_ID, {
      enrollment: undefined,
      activate: false,
    });
    expect(workplaceService.publishActiveWorkplace).not.toHaveBeenCalled();
    expect(result.current.refreshing).toBe(true);

    await act(async () => {
      releaseDownload();
      await Promise.resolve();
    });
    expect(workplaceService.publishActiveWorkplace).not.toHaveBeenCalled();
    await waitFor(() => expect(result.current.refreshing).toBe(false));

    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(workplaceService.publishActiveWorkplace).toHaveBeenCalledTimes(1);
    expect(workplaceService.publishActiveWorkplace).toHaveBeenCalledWith(WORKPLACE_ID);
  });

  it('does not activate a workplace when the download fails', async () => {
    jest
      .mocked(workplaceSnapshotSyncService.downloadCloudWorkplace)
      .mockRejectedValueOnce(new Error('offline'));

    const { result } = renderHook(() => useCloudAccountViewModel());
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => {
      result.current.downloadCloudWorkplace(WORKPLACE_ID);
    });

    await waitFor(() => expect(result.current.error).toBe('offline'));
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(workplaceService.publishActiveWorkplace).not.toHaveBeenCalled();
    expect(result.current.refreshing).toBe(false);
  });
});
