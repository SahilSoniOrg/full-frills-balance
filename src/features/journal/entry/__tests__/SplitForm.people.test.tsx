import { act, fireEvent, render, screen, waitFor } from '@/src/testing/render';
import { SplitForm } from '../components/SplitForm';
import type { SplitJournalController } from '../modes/split/splitJournalState';
import { asAccountId, asPersonId, asWorkplaceId } from '@/src/types/ids';
import { AccountType } from '@/src/types/enums';
import { ensurePersonAccount } from '@/src/services/people';

jest.mock('../components/AccountPickerField', () => ({ AccountPickerField: () => null }));
jest.mock('../components/AllocationSection', () => ({
  AllocationActions: () => null,
  AllocationRows: () => null,
  AllocationSection: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  AllocationStatusText: () => null,
  useExclusivePicker: () => ({
    isExpanded: () => false,
    toggle: jest.fn(),
    close: jest.fn(),
    closeIf: jest.fn(),
  }),
}));
jest.mock('@/src/hooks/use-reduced-motion', () => ({
  useReducedMotion: () => true,
}));
jest.mock('@/src/services/people', () => ({ ensurePersonAccount: jest.fn() }));

const id = asAccountId('personal');
const personAccountId = asAccountId('person-account');
const ensurePersonAccountMock = jest.mocked(ensurePersonAccount);
type EnsuredAccount = Awaited<ReturnType<typeof ensurePersonAccount>>;

function createController(overrides: Partial<SplitJournalController> = {}) {
  return {
    totalAmount: '20',
    setTotalAmount: jest.fn(),
    transactionType: 'expense',
    setTransactionType: jest.fn(),
    splits: [
      { id: '1', accountId: personAccountId, amount: '5', exchangeRate: '' },
      { id: '2', accountId: id, amount: '5', exchangeRate: '' },
    ],
    splitFx: {},
    sourceFx: {},
    canEqualize: true,
    addSplitRow: jest.fn(),
    addSplitRowWithAccount: jest.fn(),
    removeSplitRow: jest.fn(),
    updateSplitRow: jest.fn(),
    updateSplitAmounts: jest.fn(),
    updateAmount: jest.fn(),
    updateConvertedAmount: jest.fn(),
    resetRate: jest.fn(),
    updateSourceConvertedAmount: jest.fn(),
    resetSourceRate: jest.fn(),
    totals: { total: 20, remaining: 15 },
    currencyContext: {},
    validationError: null,
    allAccounts: [],
    sourceAccounts: [],
    allocationAccounts: [],
    sourceAccount: undefined,
    setSourceAccountId: jest.fn(),
    displayCurrency: 'USD',
    precision: 2,
    ...overrides,
  } as unknown as SplitJournalController;
}

describe('SplitForm people', () => {
  beforeEach(() => jest.clearAllMocks());

  it('renders participants below source and adds the remainder to the personal row', () => {
    const updateSplitRow = jest.fn();
    const controller = createController({ updateSplitRow });
    render(
      <SplitForm
        {...controller}
        people={[{ id: 'p' as never, name: 'Alex' }]}
        peopleGroups={[{ personId: 'p', personName: 'Alex', accountIds: [personAccountId] }]}
        onCreateAccountRequestForRow={jest.fn()}
      />,
    );
    expect(screen.getByText('Participants')).toBeTruthy();
    fireEvent.press(screen.getByTestId('split-add-remaining'));
    expect(updateSplitRow).toHaveBeenCalledWith('2', { amount: '20.00' });
  });

  it('passes created account metadata to the new split row on quick add', async () => {
    const account = {
      id: asAccountId('new-person'),
      name: 'Sam (Receivable · USD)',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
    };
    const onQuickAddPerson = jest.fn(async () => account);
    const addSplitRowWithAccount = jest.fn();

    render(
      <SplitForm
        {...createController({ addSplitRowWithAccount })}
        onQuickAddPerson={onQuickAddPerson}
        onCreateAccountRequestForRow={jest.fn()}
      />,
    );

    fireEvent.press(screen.getByText('+ Quick add'));
    fireEvent.changeText(screen.getByPlaceholderText('Person name'), 'Sam');
    await act(async () => {
      fireEvent.press(screen.getByText('Add'));
    });

    expect(addSplitRowWithAccount).toHaveBeenCalledWith(account.id, {
      name: 'Sam (Receivable · USD)',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
    });
  });

  it('waits for peopleLoading before latching initialPersonId selection', async () => {
    ensurePersonAccountMock.mockResolvedValue({
      id: asAccountId('p1-receivable'),
      name: 'Alex (Receivable · USD)',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
    } as unknown as EnsuredAccount);
    const controller = createController();
    const onCreateAccountRequestForRow = jest.fn();
    const { rerender } = render(
      <SplitForm
        {...controller}
        initialPersonId={asPersonId('p1')}
        peopleGroups={[]}
        peopleLoading
        workplaceId={asWorkplaceId('workplace')}
        onCreateAccountRequestForRow={onCreateAccountRequestForRow}
      />,
    );

    expect(ensurePersonAccountMock).not.toHaveBeenCalled();

    rerender(
      <SplitForm
        {...controller}
        initialPersonId={asPersonId('p1')}
        peopleGroups={[{ personId: 'p1', personName: 'Alex', accountIds: [] }]}
        peopleLoading={false}
        workplaceId={asWorkplaceId('workplace')}
        onCreateAccountRequestForRow={onCreateAccountRequestForRow}
      />,
    );

    await waitFor(() => {
      expect(ensurePersonAccountMock).toHaveBeenCalledTimes(1);
    });
    expect(ensurePersonAccountMock).toHaveBeenCalledWith(
      asWorkplaceId('workplace'),
      asPersonId('p1'),
      'receivable',
      'USD',
    );
  });

  it('ignores duplicate participant taps while ensurePersonAccount is in flight', async () => {
    let resolveAccount: ((account: EnsuredAccount) => void) | undefined;
    const pendingAccount = new Promise<EnsuredAccount>(resolve => {
      resolveAccount = resolve;
    });
    ensurePersonAccountMock.mockReturnValue(pendingAccount);
    const addSplitRowWithAccount = jest.fn();
    const accountId = asAccountId('p1-receivable');
    const account = {
      id: accountId,
      name: 'Alex (Receivable · USD)',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
    };

    render(
      <SplitForm
        {...createController({ addSplitRowWithAccount })}
        people={[{ id: asPersonId('p1'), name: 'Alex' }]}
        peopleGroups={[{ personId: 'p1', personName: 'Alex', accountIds: [accountId] }]}
        workplaceId={asWorkplaceId('workplace')}
        onCreateAccountRequestForRow={jest.fn()}
      />,
    );

    fireEvent.press(screen.getByTestId('split-participant-p1'));
    fireEvent.press(screen.getByTestId('split-participant-p1'));
    expect(ensurePersonAccountMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveAccount?.(account as unknown as EnsuredAccount);
      await pendingAccount;
    });

    expect(addSplitRowWithAccount).toHaveBeenCalledTimes(1);
  });

  it('asks whether to pay back a person selected as Expense Paid from and switches between liability and income', async () => {
    const payableId = asAccountId('t-payable');
    const sharedIncomeId = asAccountId('t-income');
    const payableAccount = {
      id: payableId,
      name: 'T (Payable · USD)',
      accountType: AccountType.LIABILITY,
      currencyCode: 'USD',
    };
    const sharedIncomeAccount = {
      id: sharedIncomeId,
      name: 'T (Income · USD)',
      accountType: AccountType.INCOME,
      currencyCode: 'USD',
    };
    ensurePersonAccountMock.mockResolvedValue(sharedIncomeAccount as unknown as EnsuredAccount);
    const setSourceAccountId = jest.fn();
    const controller = createController({
      transactionType: 'expense',
      allAccounts: [payableAccount, sharedIncomeAccount] as never,
      sourceAccount: payableAccount as never,
      setSourceAccountId,
    });

    const view = render(
      <SplitForm
        {...controller}
        people={[{ id: asPersonId('t-id'), name: 'T' }]}
        peopleGroups={[
          { personId: 't-id', personName: 'T', accountIds: [payableId, sharedIncomeId] },
        ]}
        workplaceId={asWorkplaceId('workplace')}
        onCreateAccountRequestForRow={jest.fn()}
      />,
    );

    expect(screen.getByText('Will you pay T back?')).toBeTruthy();
    expect(screen.getByText('Tracks an IOU for what you owe T')).toBeTruthy();

    fireEvent(screen.getByTestId('person-repayable-toggle'), 'layout', {
      nativeEvent: { layout: { width: 320, height: 40 } },
    });

    await act(async () => {
      fireEvent.press(screen.getByLabelText('No'));
    });

    expect(ensurePersonAccountMock).toHaveBeenCalledWith(
      asWorkplaceId('workplace'),
      asPersonId('t-id'),
      'income',
      'USD',
    );
    expect(setSourceAccountId).toHaveBeenCalledWith(sharedIncomeId, sharedIncomeAccount);

    ensurePersonAccountMock.mockResolvedValue(payableAccount as unknown as EnsuredAccount);
    const nextController = createController({
      transactionType: 'expense',
      allAccounts: [payableAccount, sharedIncomeAccount] as never,
      sourceAccount: sharedIncomeAccount as never,
      setSourceAccountId,
    });
    view.rerender(
      <SplitForm
        {...nextController}
        people={[{ id: asPersonId('t-id'), name: 'T' }]}
        peopleGroups={[
          { personId: 't-id', personName: 'T', accountIds: [payableId, sharedIncomeId] },
        ]}
        workplaceId={asWorkplaceId('workplace')}
        onCreateAccountRequestForRow={jest.fn()}
      />,
    );

    expect(screen.getByText('Records money received from T without creating a debt')).toBeTruthy();

    fireEvent(screen.getByTestId('person-repayable-toggle'), 'layout', {
      nativeEvent: { layout: { width: 320, height: 40 } },
    });

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Yes'));
    });

    expect(ensurePersonAccountMock).toHaveBeenLastCalledWith(
      asWorkplaceId('workplace'),
      asPersonId('t-id'),
      'payable',
      'USD',
    );
    expect(setSourceAccountId).toHaveBeenLastCalledWith(payableId, payableAccount);
  });
});
