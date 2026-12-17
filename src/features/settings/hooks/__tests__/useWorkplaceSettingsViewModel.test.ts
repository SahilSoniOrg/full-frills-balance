import { act, renderHook, waitFor } from '@testing-library/react-native';
import { BehaviorSubject } from 'rxjs';
import { useWorkplaceSettingsViewModel } from '../useWorkplaceSettingsViewModel';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import type { WorkplaceSyncStatusSummary } from '@/src/hooks/useSyncStatus';
import {
  cloudAuthService,
  isSupabaseConfigured,
  workplaceCloudDeletionService,
  workplaceSyncWorker,
} from '@/src/services/sync';
import { workplaceService } from '@/src/services/WorkplaceService';
import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import { confirm, toast } from '@/src/services/feedback/alerts';
import { Icon } from '@/src/types/domainIcons';
import { asWorkplaceId } from '@/src/types/ids';

const mockWorkplace = { id: 'home', name: 'Home', icon: 'briefcase', defaultCurrencyCode: 'USD' };
const mockDelete = jest.fn().mockResolvedValue({ status: 'committed', warnings: [] });
const mockSyncStatus$ = new BehaviorSubject<WorkplaceSyncStatusSummary | null>(null);

jest.mock('expo-router', () => ({
  useFocusEffect: (callback: () => void | (() => void)) => {
    const React = jest.requireActual<typeof import('react')>('react');
    React.useEffect(callback, [callback]);
  },
}));
jest.mock('@/src/contexts/WorkplaceContext', () => ({
  useWorkplace: () => ({
    workplaceId: 'home',
    defaultCurrencyCode: 'USD',
    activeWorkplace: mockWorkplace,
    deleteWorkplace: mockDelete,
  }),
}));
jest.mock('@/src/hooks/use-currencies', () => ({ useCurrencies: () => ({ currencies: [] }) }));
jest.mock('@/src/hooks/useStsPreferences', () => ({
  useStsPreferences: () => ({ safeToSpendDays: 30, setSafeToSpendDays: jest.fn() }),
}));
jest.mock('@/src/hooks/useSyncStatus', () => ({
  useWorkplaceSyncStatus: () => {
    const React = jest.requireActual('react');
    const [status, setStatus] = React.useState(mockSyncStatus$.getValue());
    React.useEffect(() => {
      const sub = mockSyncStatus$.subscribe(setStatus);
      return () => sub.unsubscribe();
    }, []);
    return status;
  },
}));
jest.mock('@/src/navigation/AppNavigation', () => ({
  AppNavigation: { toSyncConflicts: jest.fn(), toCloudAccount: jest.fn() },
}));
jest.mock('@/src/services/sync', () => ({
  isSupabaseConfigured: jest.fn(() => false),
  cloudAuthService: {
    getSession: jest.fn().mockResolvedValue(null),
  },
  workplaceCloudDeletionService: {
    inspectRemovalImpact: jest.fn(),
    removeFromThisDevice: jest.fn().mockResolvedValue({ status: 'committed', warnings: [] }),
    deleteFromCloudAndThisDevice: jest.fn().mockResolvedValue({
      cloudDeletion: {
        workplaceId: 'home',
        lifecycleStatus: 'deletion_pending',
        deletionExpiresAt: 1798892000000,
      },
      localDeletion: { status: 'committed', warnings: [] },
    }),
    restoreCloudWorkplace: jest.fn().mockResolvedValue({
      workplaceId: 'home',
      lifecycleStatus: 'active',
    }),
  },
  workplaceSnapshotSyncService: {
    publishLocalWorkplace: jest.fn(),
  },
  workplaceSyncWorker: {
    setSyncMode: jest.fn().mockResolvedValue({
      workplaceId: 'home',
      skippedReason: null,
      pushedConflictCount: 0,
      pushedValidationFailureCount: 0,
      pulledEntryCount: 0,
      pullConflictCount: 0,
      checkpoint: 1,
    }),
    syncNow: jest.fn().mockResolvedValue({
      workplaceId: 'home',
      skippedReason: null,
      pushedConflictCount: 0,
      pushedValidationFailureCount: 0,
      pulledEntryCount: 0,
      pullConflictCount: 0,
      checkpoint: 1,
    }),
  },
}));
jest.mock('@/src/services/analytics', () => ({ analytics: { trackFeatureUsage: jest.fn() } }));
jest.mock('@/src/services/WorkplaceService', () => ({
  workplaceService: {
    getAllWorkplaces: jest.fn(),
    updateWorkplace: jest.fn(),
    patchSettings: jest.fn().mockResolvedValue({}),
  },
}));
jest.mock('@/src/services/feedback/alerts', () => ({
  confirm: { show: jest.fn() },
  toast: { error: jest.fn(), info: jest.fn(), success: jest.fn(), warning: jest.fn() },
}));

describe('workplace settings', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(isSupabaseConfigured).mockReturnValue(false);
    mockSyncStatus$.next(null);
  });

  it('restores a cloud Space using the account loaded after the first render', async () => {
    jest.mocked(isSupabaseConfigured).mockReturnValue(true);
    jest.mocked(cloudAuthService.getSession).mockResolvedValueOnce({
      user: { id: 'account', email: 'account@example.com' },
    } as Awaited<ReturnType<typeof cloudAuthService.getSession>>);
    const { result } = renderHook(useWorkplaceSettingsViewModel);
    await waitFor(() => expect(result.current.isCloudSignedIn).toBe(true));
    await act(async () => {
      await result.current.onRestoreCloudWorkplace();
    });
    expect(workplaceCloudDeletionService.restoreCloudWorkplace).toHaveBeenCalledWith('home', {
      expectedAccountId: 'account',
    });
  });

  it('opens the named confirmation and only deletes after confirmation', async () => {
    jest
      .mocked(workplaceService.getAllWorkplaces)
      .mockImplementation(
        async () =>
          [{ ...mockWorkplace }] as Awaited<ReturnType<typeof workplaceService.getAllWorkplaces>>,
      );
    const { result } = renderHook(useWorkplaceSettingsViewModel);
    await act(async () => {
      await result.current.deleteWorkplace();
    });
    expect(confirm.show).toHaveBeenCalledWith(
      expect.objectContaining({
        requiredConfirmationValue: 'Home',
        destructive: true,
      }),
    );
    expect(mockDelete).not.toHaveBeenCalled();
    const options = jest.mocked(confirm.show).mock.calls[0][0];
    await act(async () => {
      await options.onConfirm?.();
    });
    expect(mockDelete).toHaveBeenCalledWith('home');
  });

  it.each([
    {
      outcome: { status: 'committed' as const, warnings: [] },
      severity: 'success' as const,
      message: CLOUD_ACCOUNT_STRINGS.removeFromDeviceSuccess,
    },
    {
      outcome: { status: 'committed_with_warnings' as const, warnings: ['cleanup failed'] },
      severity: 'warning' as const,
      message: CLOUD_ACCOUNT_STRINGS.removeFromDeviceWarning,
    },
    {
      outcome: new Error('database deletion failed'),
      severity: 'error' as const,
      message: CLOUD_ACCOUNT_STRINGS.removeFromDeviceError('space'),
    },
  ])('shows the $severity removal outcome after settings unmounts', async testCase => {
    jest
      .mocked(workplaceService.getAllWorkplaces)
      .mockResolvedValueOnce([mockWorkplace] as Awaited<
        ReturnType<typeof workplaceService.getAllWorkplaces>
      >);
    jest.mocked(workplaceCloudDeletionService.inspectRemovalImpact).mockResolvedValue({
      workplaceId: asWorkplaceId('home'),
      isSynced: true,
      syncPausedReason: null,
      pendingEditCount: 2,
      conflictCount: 0,
      estimatedDeletionExpiresAt: 0,
      cloudDeletionExpiresAt: null,
      accountId: 'account',
      reviewKey: 'review',
      removalFingerprint: 'fingerprint',
    });
    jest
      .mocked(workplaceCloudDeletionService.removeFromThisDevice)
      .mockImplementationOnce((id, options) => options!.deleteLocalWorkplace!(id));
    let finish!: (value: typeof testCase.outcome) => void;
    mockDelete.mockImplementationOnce(
      () =>
        new Promise((resolve, reject) => {
          finish = value => (value instanceof Error ? reject(value) : resolve(value));
        }),
    );

    const { result, unmount } = renderHook(useWorkplaceSettingsViewModel);
    await act(async () => {
      await result.current.removeFromThisDevice();
    });
    const options = jest.mocked(confirm.show).mock.calls[0][0];
    expect(options.message).toContain(CLOUD_ACCOUNT_STRINGS.removeFromDeviceUnsyncedWarning(2, 0));
    let confirmation!: Promise<void>;
    await act(async () => {
      confirmation = Promise.resolve(options.onConfirm?.());
    });
    expect(mockDelete).toHaveBeenCalledWith('home');
    unmount();
    await act(async () => {
      finish(testCase.outcome);
      await confirmation;
    });
    expect(toast[testCase.severity]).toHaveBeenCalledWith(testCase.message, {
      retainOnRemount: true,
    });
  });

  it('reports a failed rename so the editor can retain the entered changes', async () => {
    jest.mocked(workplaceService.updateWorkplace).mockRejectedValueOnce(new Error('write failed'));
    const { result } = renderHook(useWorkplaceSettingsViewModel);
    await expect(result.current.updateWorkplaceDetails('Renamed', Icon.Bank)).resolves.toBe(false);
  });

  it('persists auto-settle toggle changes through workplaceService.patchSettings', async () => {
    const { result } = renderHook(useWorkplaceSettingsViewModel);
    await act(async () => {
      result.current.setAutoSettlePeopleBalances(true);
    });
    expect(workplaceService.patchSettings).toHaveBeenCalledWith('home', {
      autoSettlePeopleBalances: true,
    });
  });

  it('observes live sync state, conflict count, and handles mode switch and retry', async () => {
    const { result } = renderHook(useWorkplaceSettingsViewModel);
    expect(result.current.isWorkplaceSynced).toBe(false);
    expect(result.current.openConflictCount).toBe(0);

    act(() => {
      mockSyncStatus$.next({
        workplaceId: asWorkplaceId('home'),
        isSynced: true,
        cloudWorkplaceId: 'cloud-home',
        syncMode: 'automatic',
        lastSyncedAt: 1796295000000,
        lastSyncError: 'Network error',
        syncPausedReason: null,
        cloudDeletionExpiresAt: null,
        pendingEditCount: 0,
        openConflictCount: 4,
        failedValidationCount: 0,
        blockedByConflictCount: 0,
        totalIssueCount: 4,
        isSyncing: false,
        health: 'error',
      });
    });

    expect(result.current.isWorkplaceSynced).toBe(true);
    expect(result.current.syncMode).toBe('automatic');
    expect(result.current.lastSyncedAt).toBe(1796295000000);
    expect(result.current.lastSyncError).toBe('Network error');
    expect(result.current.openConflictCount).toBe(4);

    await act(async () => {
      await result.current.onChangeSyncMode('off');
    });
    expect(workplaceSyncWorker.setSyncMode).toHaveBeenCalledWith('home', 'off');

    await act(async () => {
      await result.current.onRetrySync();
    });
    expect(workplaceSyncWorker.syncNow).toHaveBeenCalledWith('home');

    act(() => {
      result.current.onReviewSyncConflicts();
    });
    expect(AppNavigation.toSyncConflicts).toHaveBeenCalledTimes(1);
  });

  it('warns when a sync run finishes with conflicts', async () => {
    jest.mocked(workplaceSyncWorker.syncNow).mockResolvedValueOnce({
      workplaceId: 'home' as never,
      skippedReason: null,
      pushedConflictCount: 1,
      pushedValidationFailureCount: 0,
      pulledEntryCount: 0,
      pullConflictCount: 1,
      checkpoint: 1,
    });
    const { result } = renderHook(useWorkplaceSettingsViewModel);
    await act(async () => {
      await result.current.onRetrySync();
    });
    expect(toast.warning).toHaveBeenCalledWith(CLOUD_ACCOUNT_STRINGS.syncConflictsNotice(2));
    expect(toast.success).not.toHaveBeenCalled();
  });
});
