import { act, renderHook } from '@testing-library/react-native';
import { BehaviorSubject } from 'rxjs';
import { useWorkplaceSettingsViewModel } from '../useWorkplaceSettingsViewModel';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { workplaceConflictResolutionService } from '@/src/services/sync';
import { workplaceService } from '@/src/services/WorkplaceService';
import { confirm } from '@/src/services/feedback/alerts';
import { Icon } from '@/src/types/domainIcons';

const mockWorkplace = { id: 'home', name: 'Home', icon: 'briefcase', defaultCurrencyCode: 'USD' };
const mockDelete = jest.fn().mockResolvedValue({ status: 'committed', warnings: [] });
const mockSynced$ = new BehaviorSubject<boolean>(false);
const mockConflictCount$ = new BehaviorSubject<number>(0);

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
  workplaceConflictResolutionService: {
    observeIsWorkplaceSynced: jest.fn(() => mockSynced$.asObservable()),
    observeOpenConflictCount: jest.fn(() => mockConflictCount$.asObservable()),
  },
}));
jest.mock('@/src/services/analytics', () => ({ analytics: { trackFeatureUsage: jest.fn() } }));
jest.mock('@/src/services/WorkplaceService', () => ({
  workplaceService: { getAllWorkplaces: jest.fn(), updateWorkplace: jest.fn() },
}));
jest.mock('@/src/services/feedback/alerts', () => ({
  confirm: { show: jest.fn() },
  toast: { error: jest.fn(), success: jest.fn(), warning: jest.fn() },
}));

describe('workplace settings', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSynced$.next(false);
    mockConflictCount$.next(0);
  });

  it('opens the named confirmation and only deletes after confirmation', async () => {
    // The service returns model objects; the hook only reads id and name here.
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

  it('observes live open conflict count and navigates to sync conflicts', () => {
    const { result } = renderHook(useWorkplaceSettingsViewModel);
    expect(workplaceConflictResolutionService.observeOpenConflictCount).toHaveBeenCalledWith(
      'home',
    );
    expect(result.current.isWorkplaceSynced).toBe(false);
    expect(result.current.openConflictCount).toBe(0);

    act(() => {
      mockSynced$.next(true);
      mockConflictCount$.next(4);
    });

    expect(result.current.isWorkplaceSynced).toBe(true);
    expect(result.current.openConflictCount).toBe(4);

    act(() => {
      result.current.onReviewSyncConflicts();
    });
    expect(AppNavigation.toSyncConflicts).toHaveBeenCalledTimes(1);
  });
});
