import { act, renderHook } from '@testing-library/react-native';
import { useWorkplaceSettingsViewModel } from '../useWorkplaceSettingsViewModel';
import { workplaceService } from '@/src/services/WorkplaceService';
import { confirm, toast } from '@/src/services/feedback/alerts';
import { Icon } from '@/src/types/domainIcons';

const mockWorkplace = { id: 'home', name: 'Home', icon: 'briefcase', defaultCurrencyCode: 'USD' };
const mockDelete = jest.fn().mockResolvedValue({ status: 'committed', warnings: [] });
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
  toast: { error: jest.fn(), success: jest.fn(), warning: jest.fn() },
}));

describe('workplace settings', () => {
  beforeEach(() => jest.clearAllMocks());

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

  it.each([
    {
      outcome: { status: 'committed' as const, warnings: [] },
      severity: 'success' as const,
      message: 'Space deleted.',
    },
    {
      outcome: { status: 'committed_with_warnings' as const, warnings: ['cleanup failed'] },
      severity: 'warning' as const,
      message: 'Space deleted, but some follow-up steps had problems.',
    },
    {
      outcome: new Error('database deletion failed'),
      severity: 'error' as const,
      message: 'Could not confirm whether the space was deleted. Check your spaces.',
    },
  ])('shows the $severity deletion outcome after settings unmounts', async testCase => {
    jest
      .mocked(workplaceService.getAllWorkplaces)
      .mockResolvedValueOnce(
        [mockWorkplace] as Awaited<ReturnType<typeof workplaceService.getAllWorkplaces>>,
      );
    let finish!: (value: typeof testCase.outcome) => void;
    mockDelete.mockImplementationOnce(
      () =>
        new Promise((resolve, reject) => {
          finish = value => (value instanceof Error ? reject(value) : resolve(value));
        }),
    );

    const { result, unmount } = renderHook(useWorkplaceSettingsViewModel);
    await act(async () => {
      await result.current.deleteWorkplace();
    });
    const options = jest.mocked(confirm.show).mock.calls[0][0];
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
});
