import { act, renderHook } from '@testing-library/react-native';
import { BehaviorSubject } from 'rxjs';
import { useWorkplaceSettingsViewModel } from '../useWorkplaceSettingsViewModel';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import {
  workplaceConflictResolutionService,
  workplaceSyncWorker,
  type WorkplaceSyncStateRecord,
} from '@/src/services/sync';
import { workplaceService } from '@/src/services/WorkplaceService';
import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import { confirm, toast } from '@/src/services/feedback/alerts';
import { Icon } from '@/src/types/domainIcons';
import { asWorkplaceId } from '@/src/types/ids';

const mockWorkplace = { id: 'home', name: 'Home', icon: 'briefcase', defaultCurrencyCode: 'USD' };
const mockDelete = jest.fn().mockResolvedValue({ status: 'committed', warnings: [] });
const mockSynced$ = new BehaviorSubject<boolean>(false);
const mockConflictCount$ = new BehaviorSubject<number>(0);
const mockSyncState$ = new BehaviorSubject<WorkplaceSyncStateRecord | null>(null);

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
jest.mock('@/src/navigation/AppNavigation', () => ({
  AppNavigation: { toSyncConflicts: jest.fn() },
}));
jest.mock('@/src/services/sync', () => ({
  workplaceCloudDeletionService: {
    inspectRemovalImpact: jest.fn(),
    removeFromThisDevice: jest.fn().mockResolvedValue({ status: 'committed', warnings: [] }),
    deleteFromCloudAndThisDevice: jest.fn().mockResolvedValue({
      cloudDeletion: {
        workplaceId: 'home',
        lifecycleStatus: 'deletion_pending',
        deletionRequestedAt: 1796300000000,
        deletionExpiresAt: 1798892000000,
        alreadyPending: false,
      },
      localDeletion: { status: 'committed', warnings: [] },
    }),
    restoreCloudWorkplace: jest.fn().mockResolvedValue({
      workplaceId: 'home',
      lifecycleStatus: 'active',
      restored: true,
      alreadyActive: false,
    }),
  },
  workplaceConflictResolutionService: {
    observeIsWorkplaceSynced: jest.fn(() => mockSynced$.asObservable()),
    observeOpenConflictCount: jest.fn(() => mockConflictCount$.asObservable()),
  },
  workplaceSyncWorker: {
    observeWorkplaceSyncState: jest.fn(() => mockSyncState$.asObservable()),
    setSyncMode: jest.fn().mockResolvedValue({
      workplaceId: 'home',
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
    }),
    syncNow: jest.fn().mockResolvedValue({
      workplaceId: 'home',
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
    }),
  },
}));
jest.mock('@/src/services/analytics', () => ({ analytics: { trackFeatureUsage: jest.fn() } }));
jest.mock('@/src/services/WorkplaceService', () => ({
  workplaceService: { getAllWorkplaces: jest.fn(), updateWorkplace: jest.fn() },
}));
jest.mock('@/src/services/feedback/alerts', () => ({
  confirm: { show: jest.fn() },
  toast: { error: jest.fn(), info: jest.fn(), success: jest.fn(), warning: jest.fn() },
}));

describe('workplace settings', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSynced$.next(false);
    mockConflictCount$.next(0);
    mockSyncState$.next(null);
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

  it('reports a failed rename so the editor can retain the entered changes', async () => {
    jest.mocked(workplaceService.updateWorkplace).mockRejectedValueOnce(new Error('write failed'));
    const { result } = renderHook(useWorkplaceSettingsViewModel);
    await expect(result.current.updateWorkplaceDetails('Renamed', Icon.Bank)).resolves.toBe(false);
  });

  it('observes live sync state, conflict count, and handles mode switch and retry', async () => {
    const { result } = renderHook(useWorkplaceSettingsViewModel);
    expect(workplaceSyncWorker.observeWorkplaceSyncState).toHaveBeenCalledWith('home');
    expect(workplaceConflictResolutionService.observeOpenConflictCount).toHaveBeenCalledWith(
      'home',
    );
    expect(result.current.isWorkplaceSynced).toBe(false);
    expect(result.current.openConflictCount).toBe(0);

    act(() => {
      mockSynced$.next(true);
      mockConflictCount$.next(4);
      mockSyncState$.next({
        workplaceId: asWorkplaceId('home'),
        cloudWorkplaceId: 'cloud-home',
        cloudDeviceEnrollmentId: 'dev-1',
        syncMode: 'automatic',
        lastAcceptedCheckpoint: 7,
        lastSyncedAt: 1796295000000,
        lastSyncError: 'Network error',
        syncPausedReason: null,
        cloudDeletionRequestedAt: null,
        cloudDeletionExpiresAt: null,
        createdAt: 1796290000000,
        updatedAt: 1796295000000,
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
      pushedAppliedCount: 0,
      pushedDuplicateCount: 0,
      pushedConvergedCount: 0,
      pushedConflictCount: 1,
      pushedHeldCount: 0,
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
