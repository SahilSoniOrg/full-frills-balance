import { ArchiveVisibilityScopeProvider } from '@/src/contexts/ArchiveVisibilityScope';
import { resolveFxPair } from '@/src/domain/accounting/fxPair';
import { asAccountId } from '@/src/types/ids';
import { AccountType, TransactionType } from '@/src/types/enums';
import type { AccountFields } from '@/src/types/plainDtos';
import { fireEvent, render, screen, waitFor } from '@/src/testing/render';
import { AdvancedForm } from '../components/AdvancedForm';
import type { AdvancedJournalFormController } from '../hooks/useAdvancedJournalForm';

jest.mock('@shopify/flash-list', () => ({ FlashList: () => null }));
jest.mock('@/src/hooks/use-reduced-motion', () => ({ useReducedMotion: () => true }));

const mockEnsurePersonAccount = jest.fn(async () => ({ id: personPayableId }));
jest.mock('@/src/services/people', () => ({
  ...jest.requireActual('@/src/services/people'),
  ensurePersonAccount: (...args: unknown[]) =>
    (mockEnsurePersonAccount as (...a: unknown[]) => unknown)(...args),
}));
jest.mock('@/src/contexts/WorkplaceContext', () => ({
  ...jest.requireActual('@/src/contexts/WorkplaceContext'),
  useOptionalWorkplace: () => ({ workplaceId: 'workplace-1', defaultCurrencyCode: 'USD' }),
}));

const cashId = asAccountId('cash');
const foodId = asAccountId('food');
const personId = asAccountId('person-receivable');
const personPayableId = asAccountId('person-payable');
const archivedId = asAccountId('archived-cash');

const accounts: AccountFields[] = [
  {
    id: cashId,
    name: 'Cash',
    accountType: AccountType.ASSET,
    currencyCode: 'USD',
  } as AccountFields,
  {
    id: foodId,
    name: 'Food',
    accountType: AccountType.EXPENSE,
    currencyCode: 'USD',
  } as AccountFields,
  {
    id: personId,
    name: 'Alex receivable',
    accountType: AccountType.ASSET,
    currencyCode: 'USD',
  } as AccountFields,
  {
    id: personPayableId,
    name: 'Alex payable',
    accountType: AccountType.LIABILITY,
    currencyCode: 'USD',
  } as AccountFields,
];

const allAccounts: AccountFields[] = [
  ...accounts,
  {
    id: archivedId,
    name: 'Old cash',
    accountType: AccountType.ASSET,
    currencyCode: 'USD',
    archivedAt: new Date('2020-01-01'),
  } as AccountFields,
];

const peopleGroups = [
  { personId: 'p1', personName: 'Alex', accountIds: [personId, personPayableId] },
];

const fx = {
  pair: resolveFxPair({ sourceCurrency: 'USD', destCurrency: 'USD', baseCurrency: 'USD' }),
  inputAmount: '',
  inputCurrency: 'USD',
  inputPrecision: 2,
  rowPrecision: 2,
};

const line = {
  id: 'line-1' as AdvancedJournalFormController['fromLines'][number]['id'],
  accountId: cashId,
  accountName: 'Cash',
  accountType: AccountType.ASSET,
  amount: '10.00',
  transactionType: TransactionType.CREDIT,
  notes: '',
  exchangeRate: '',
};

function controller(): AdvancedJournalFormController {
  return {
    fromLines: [line],
    toLines: [
      {
        ...line,
        id: 'line-2' as typeof line.id,
        accountId: foodId,
        transactionType: TransactionType.DEBIT,
      },
    ],
    rowFx: { 'line-1': fx, 'line-2': fx },
    accounts,
    allAccounts,
    fromTotal: 10,
    toTotal: 10,
    remaining: 0,
    isBalanced: true,
    canEqualize: false,
    canDistribute: false,
    workplaceCurrency: 'USD',
    addFromLine: jest.fn(),
    addToLine: jest.fn(),
    removeLine: jest.fn(),
    canRemoveFrom: false,
    canRemoveTo: false,
    selectAccount: jest.fn(),
    updateAmount: jest.fn(),
    updateNotes: jest.fn(),
    updateConvertedAmount: jest.fn(),
    resetRate: jest.fn(),
    equalizeToLines: jest.fn(),
    distributeToLines: jest.fn(),
    moveLine: jest.fn(),
  };
}

function renderForm(
  overrides: {
    peopleGroups?: typeof peopleGroups;
    transactionType?: 'expense' | 'income' | 'transfer';
  } = {},
) {
  return render(
    <ArchiveVisibilityScopeProvider>
      <AdvancedForm
        {...controller()}
        peopleGroups={overrides.peopleGroups}
        transactionType={overrides.transactionType}
        onCreateAccountRequestForRow={jest.fn()}
      />
    </ArchiveVisibilityScopeProvider>,
  );
}

describe('AdvancedForm people groups', () => {
  it('keeps the account picker populated without people groups', () => {
    renderForm();
    fireEvent.press(screen.getByTestId('advanced-from-category-picker-line-1-source-node'));

    expect(screen.getByTestId('advanced-from-category-picker-line-1-source-dropdown')).toBeTruthy();
    expect(screen.queryByTestId('account-picker-option-cash')).toBeTruthy();
    expect(screen.queryByTestId('account-picker-option-food')).toBeTruthy();
  });

  it('shows the people group in the picker once people groups are provided', () => {
    renderForm({ peopleGroups });
    fireEvent.press(screen.getByTestId('advanced-from-category-picker-line-1-source-node'));

    expect(screen.getByTestId('advanced-from-category-picker-line-1-source-dropdown')).toBeTruthy();
    expect(screen.queryByTestId('account-picker-option-cash')).toBeTruthy();
    expect(screen.getByTestId('account-picker-option-person-receivable')).toHaveProp(
      'accessibilityLabel',
      'Alex',
    );
  });

  it('lets a person choose which linked account to use', () => {
    renderForm({ peopleGroups });
    fireEvent.press(screen.getByTestId('advanced-from-category-picker-line-1-source-node'));
    fireEvent.press(screen.getByTestId('account-picker-option-person-receivable'));

    expect(screen.getByTestId('person-account-chooser-modal')).toBeTruthy();
    expect(screen.getByTestId('person-account-chooser-person-payable')).toBeTruthy();
  });

  it('filters person subaccounts by the row role', () => {
    renderForm({ peopleGroups, transactionType: 'expense' });
    fireEvent.press(screen.getByTestId('advanced-from-category-picker-line-1-source-node'));

    expect(screen.queryByTestId('account-picker-option-person-receivable')).toBeNull();
    expect(screen.getByTestId('account-picker-option-person-payable')).toBeTruthy();
  });

  it('creates a role-appropriate person account from an advanced From row', async () => {
    renderForm({
      peopleGroups: [{ personId: 'p2', personName: 'Blair', accountIds: [] }],
      transactionType: 'expense',
    });
    fireEvent.press(screen.getByTestId('advanced-from-category-picker-line-1-source-node'));
    fireEvent.press(screen.getByTestId('account-picker-person-p2'));

    await waitFor(() =>
      expect(mockEnsurePersonAccount).toHaveBeenCalledWith('workplace-1', 'p2', 'payable', 'USD'),
    );
  });

  it('shows the archive toggle when archived accounts exist', () => {
    renderForm();
    fireEvent.press(screen.getByTestId('advanced-from-category-picker-line-1-source-node'));

    expect(screen.getByTestId('show-archived-button')).toBeTruthy();
  });
});
