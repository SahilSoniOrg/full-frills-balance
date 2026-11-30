import { act, renderHook, waitFor } from '@testing-library/react-native';
import { of as mockOf } from 'rxjs';
import { useBudgetEditViewModel } from '@/src/features/budget/hooks/useBudgetEditViewModel';
import { usePlannedPaymentForm } from '@/src/features/planned-payments/hooks/usePlannedPaymentForm';
import { useConfirmUnsavedChanges } from '../useConfirmUnsavedChanges';
import { budgetWriteService } from '@/src/services/budget/budgetWriteService';
import { createPlannedPayment } from '@/src/services/planned-payment/plannedPaymentCommands';
import { asAccountId } from '@/src/types/ids';
import { confirm } from '@/src/services/feedback/alerts';
import { isUpdateRestartBlocked } from '@/src/services/update/updateRestartGuard';
import type Budget from '@/src/data/models/Budget';
import type PlannedPayment from '@/src/data/models/PlannedPayment';

let mockPreventRemove = false;
let mockBeforeRemove: (event: { data: { action: { type: string } } }) => void;
let mockQueuedLeave: (() => void) | undefined;
const mockLeft = jest.fn();
const mockGuardAtNavigation = jest.fn();

jest.mock('expo-router', () => ({
  useNavigation: () => ({ dispatch: mockLeft }),
  useIsFocused: () => true,
  useLocalSearchParams: () => ({}),
  usePreventRemove: (enabled: boolean, callback: typeof mockBeforeRemove) => {
    const React = jest.requireActual<typeof import('react')>('react');
    React.useEffect(() => {
      mockPreventRemove = enabled;
      mockBeforeRemove = callback;
    }, [enabled, callback]);
  },
}));
jest.mock('@/src/navigation/AppNavigation', () => ({
  AppNavigation: {
    back: jest.fn(() => {
      mockGuardAtNavigation(mockPreventRemove);
      mockQueuedLeave = () => {
        if (mockPreventRemove) mockBeforeRemove({ data: { action: { type: 'GO_BACK' } } });
        else mockLeft();
      };
    }),
  },
}));
jest.mock('@/src/contexts/WorkplaceContext', () => ({
  useWorkplace: () => ({ workplaceId: 'wp', defaultCurrencyCode: 'USD' }),
  useOptionalWorkplace: () => ({ workplaceId: 'wp', defaultCurrencyCode: 'USD' }),
}));
jest.mock('@/src/services/accounts/accountQueries', () => ({
  accountQueries: { observeByType: () => mockOf([]) },
}));
jest.mock('@/src/services/currency-read-service', () => ({
  currencyReadService: { observeAll: () => mockOf([]) },
}));
jest.mock('@/src/services/budget/budgetReadService', () => ({
  budgetReadService: { observeSpendingHistory: () => mockOf([]) },
}));
jest.mock('@/src/services/budget/budgetWriteService', () => ({
  budgetWriteService: { createBudget: jest.fn() },
}));
jest.mock('@/src/components/account-selection', () => ({ useAccounts: () => ({ accounts: [] }) }));
jest.mock('@/src/features/planned-payments/hooks/usePlannedPaymentRecord', () => ({
  usePlannedPaymentRecord: () => ({ item: null, isLoading: false }),
}));
jest.mock('@/src/services/planned-payment/plannedPaymentCommands', () => ({
  createPlannedPayment: jest.fn(),
}));
jest.mock('@/src/hooks/use-currencies', () => ({ useCurrencies: () => ({ currencies: [] }) }));
jest.mock('@/src/services/analytics', () => ({ analytics: { trackFeatureUsage: jest.fn() } }));
jest.mock('@/src/services/feedback/alerts', () => ({
  confirm: { show: jest.fn() },
  toast: { error: jest.fn() },
}));
jest.mock('@/src/services/observability/logger', () => ({ logger: { error: jest.fn() } }));

function useBudgetHarness() {
  const vm = useBudgetEditViewModel({});
  const guard = useConfirmUnsavedChanges({
    fingerprint: JSON.stringify([vm.name, vm.amount, vm.selectedAccountIds]),
    baselineReady: !vm.loading,
    isPersisting: vm.isSaving,
    leaveAfterSave: vm.leaveAfterSave,
  });
  return {
    guard,
    save: vm.save,
    change: () => {
      vm.setName('Groceries');
      vm.setAmount('100');
      vm.setSelectedAccountIds([asAccountId('food')]);
    },
  };
}

function usePaymentHarness() {
  const vm = usePlannedPaymentForm();
  const guard = useConfirmUnsavedChanges({
    fingerprint: JSON.stringify(vm.form),
    baselineReady: vm.isHydrated,
    isPersisting: vm.isSubmitting,
    leaveAfterSave: vm.leaveAfterSave,
  });
  return {
    guard,
    save: vm.handleSave,
    change: () => {
      vm.setField('name', 'Rent');
      vm.setField('amount', '100');
      vm.setField('fromAccountId', asAccountId('bank'));
      vm.setField('toAccountId', asAccountId('rent'));
    },
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockPreventRemove = false;
  mockQueuedLeave = undefined;
  jest.mocked(budgetWriteService.createBudget).mockResolvedValue({} as Budget);
  jest.mocked(createPlannedPayment).mockResolvedValue({ id: 'rent' } as PlannedPayment);
});

describe.each([
  [
    'budget',
    useBudgetHarness,
    () => jest.mocked(budgetWriteService.createBudget),
    (write: Promise<void>) =>
      jest
        .mocked(budgetWriteService.createBudget)
        .mockReturnValueOnce(write.then(() => ({}) as Budget)),
  ],
  [
    'planned payment',
    usePaymentHarness,
    () => jest.mocked(createPlannedPayment),
    (write: Promise<void>) =>
      jest
        .mocked(createPlannedPayment)
        .mockReturnValueOnce(write.then(() => ({ id: 'rent' }) as PlannedPayment)),
  ],
] as const)('%s save navigation', (_name, useHarness, command, holdWrite) => {
  async function dirtyForm() {
    const hook = renderHook(useHarness);
    await waitFor(() => expect(hook.result.current.guard.hasBaseline).toBe(true));
    act(() => hook.result.current.change());
    expect(mockPreventRemove).toBe(true);
    return hook;
  }

  it('leaves after persistence without offering to discard the saved draft', async () => {
    const { result } = await dirtyForm();
    await act(async () => {
      await result.current.save();
    });
    expect(command()).toHaveBeenCalledTimes(1);
    expect(mockQueuedLeave).toBeDefined();
    act(() => mockQueuedLeave?.());
    expect(confirm.show).not.toHaveBeenCalled();
    expect(mockLeft).toHaveBeenCalledTimes(1);
    expect(mockGuardAtNavigation).toHaveBeenCalledWith(false);
    expect(isUpdateRestartBlocked()).toBe(false);
  });

  it('blocks update restarts while persistence is pending, then releases after success', async () => {
    let finishWrite = () => {};
    holdWrite(
      new Promise<void>(resolve => {
        finishWrite = resolve;
      }),
    );
    const { result } = await dirtyForm();
    let saving: Promise<void>;
    act(() => {
      saving = result.current.save();
    });
    expect(mockPreventRemove).toBe(false);
    expect(isUpdateRestartBlocked()).toBe(true);
    await act(async () => {
      finishWrite();
      await saving;
    });
    expect(isUpdateRestartBlocked()).toBe(false);
  });

  it('keeps failed saves guarded and retryable', async () => {
    command().mockRejectedValueOnce(new Error('write failed'));
    const { result } = await dirtyForm();
    await act(async () => {
      await result.current.save().catch(() => undefined);
    });
    expect(mockQueuedLeave).toBeUndefined();
    expect(isUpdateRestartBlocked()).toBe(true);
    act(() => result.current.guard.onBack());
    expect(confirm.show).toHaveBeenCalledTimes(1);
    await act(async () => {
      await result.current.save();
    });
    expect(command()).toHaveBeenCalledTimes(2);
  });

  it('blocks repeated saves while navigation is queued', async () => {
    const { result } = await dirtyForm();
    await act(async () => {
      await Promise.all([result.current.save(), result.current.save()]);
    });
    await act(async () => {
      await result.current.save();
    });
    expect(command()).toHaveBeenCalledTimes(1);
  });
});
