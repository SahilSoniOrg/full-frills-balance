import { fireEvent, render, waitFor } from '@/src/testing/render';
import { Icon } from '@/src/components/core';
import { AppearancePickerHost } from '@/src/components/overlays/AppearancePickerHost';
import { peopleReadService } from '@/src/services/people';
import { AccountSubtype, AccountType } from '@/src/types/enums';
import {
  asJournalId,
  type AccountId,
  type JournalId,
  type OpenItemId,
  type PersonId,
  type WorkplaceId,
} from '@/src/types/ids';
import { PeopleListScreen } from '../screens/PeopleListScreen';
import { PersonCreationScreen } from '../screens/PersonCreationScreen';
import { PersonDetailsScreen } from '../screens/PersonDetailsScreen';

jest.mock('@shopify/flash-list', () => {
  const { FlatList } = jest.requireActual<typeof import('react-native')>('react-native');
  return { FlashList: FlatList };
});

const mockWorkplaceId = 'wp-1' as WorkplaceId;
const mockRepaymentJournalId = asJournalId('j-repayment');
const mockBack = jest.fn();
const mockToPersonDetails = jest.fn();
const mockToPersonCreation = jest.fn();
const mockToPersonEdit = jest.fn();
const mockToSplitJournalEntry = jest.fn();
const mockToTransferRepayment = jest.fn();
const mockToSettleUp = jest.fn();
const mockCreatePerson = jest.fn(async () => ({ id: 'p-new', name: 'New Person' }));
const mockUpdatePerson = jest.fn(async () => ({ id: 'p-ari', name: 'Ari Updated' }));
const mockLinkExistingAccount = jest.fn(async () => undefined);
const mockSetClipboard = jest.fn(async () => true);

let mockParams: Record<string, string> = {};

const mockPersonAri = {
  id: 'p-ari' as PersonId,
  name: 'Ari',
  color: '#10B981',
  defaultCurrencyCode: 'USD',
  paymentHandle: 'ari@upi',
  phone: '+91 98765 43210',
  email: 'ari@example.com',
  notes: 'Flatmate split ledger',
  isPinned: true,
  archivedAt: undefined,
  updatedAt: new Date('2026-01-01'),
};
const mockRecvAccount = {
  id: 'acc-ari-recv' as AccountId,
  name: 'Ari (Receivable)',
  accountType: AccountType.ASSET,
  accountSubtype: AccountSubtype.RECEIVABLE,
  currencyCode: 'INR',
};
const mockBankAccount = {
  id: 'acc-bank' as AccountId,
  name: 'HDFC Bank',
  accountType: AccountType.ASSET,
  accountSubtype: AccountSubtype.CASH,
  currencyCode: 'INR',
};
const mockFoodAccount = {
  id: 'acc-food' as AccountId,
  name: 'Food',
  accountType: AccountType.EXPENSE,
  accountSubtype: AccountSubtype.OTHER,
  currencyCode: 'INR',
};
const mockOpenItem = {
  id: 'oi-1' as OpenItemId,
  personId: mockPersonAri.id,
  accountId: mockRecvAccount.id,
  originatingJournalId: 'j-origin' as JournalId,
  currencyCode: 'INR',
  originalAmount: 500,
  createdAt: 1_700_000_000_000,
};

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => mockParams,
  useFocusEffect: jest.fn(),
  useNavigation: () => ({ addListener: jest.fn(() => jest.fn()), dispatch: jest.fn() }),
  usePreventRemove: jest.fn(),
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn(), dismissAll: jest.fn() },
}));

jest.mock('expo-clipboard', () => ({
  setStringAsync: (...args: unknown[]) =>
    (mockSetClipboard as (...a: unknown[]) => unknown)(...args),
}));

jest.mock('@/src/hooks/use-currencies', () => ({
  useCurrencies: () => ({
    currencies: [
      { id: 'c-inr', code: 'INR', name: 'Indian Rupee', symbol: '₹', precision: 2 },
      { id: 'c-usd', code: 'USD', name: 'US Dollar', symbol: '$', precision: 2 },
    ],
    isLoading: false,
  }),
}));

const mockWorkplaceValue = {
  workplaceId: mockWorkplaceId,
  defaultCurrencyCode: 'INR',
  activeWorkplace: { id: mockWorkplaceId, name: 'Personal', defaultCurrencyCode: 'INR' },
};

jest.mock('@/src/contexts/WorkplaceContext', () => ({
  useWorkplace: () => mockWorkplaceValue,
  useOptionalWorkplace: () => mockWorkplaceValue,
}));

jest.mock('@/src/navigation/AppNavigation', () => ({
  AppNavigation: {
    back: () => mockBack(),
    toPersonDetails: (id: string) => mockToPersonDetails(id),
    toPersonCreation: (...args: unknown[]) => mockToPersonCreation(...args),
    toPersonEdit: (id: string, workplaceId?: string) => mockToPersonEdit(id, workplaceId),
    toSplitJournalEntry: (params?: Record<string, string>) => mockToSplitJournalEntry(params),
    toTransferRepayment: (params?: Record<string, string>) => mockToTransferRepayment(params),
    toSettleUp: (params?: Record<string, string>) => mockToSettleUp(params),
    toJournalDetails: jest.fn(),
  },
}));

jest.mock('@/src/hooks/useShareable', () => ({
  useShareable: () => ({ share: jest.fn(), isBusy: false, isPreparing: false }),
}));

jest.mock('@/src/services/feedback/alerts', () => ({
  toast: { success: jest.fn(), error: jest.fn(), info: jest.fn() },
  showErrorAlert: jest.fn(),
  showConfirmationAlert: jest.fn(),
}));

jest.mock('@/src/features/journal', () => ({
  useJournalEntryList: () => ({
    items: [],
    journals: [],
    isLoading: false,
    isLoadingMore: false,
    error: null,
    retry: jest.fn(),
    onEndReached: jest.fn(),
  }),
}));

jest.mock('@/src/components/journal/JournalEntryListView', () => {
  const React = jest.requireActual('react') as typeof import('react');
  const { View } = jest.requireActual('react-native') as typeof import('react-native');
  return {
    JournalEntryListView: ({
      ListHeaderComponent,
    }: {
      ListHeaderComponent?: React.ReactElement | null;
    }) => React.createElement(View, { testID: 'person-history-list' }, ListHeaderComponent),
  };
});

jest.mock('@/src/services/people', () => {
  const { of: rxOf } = jest.requireActual('rxjs') as typeof import('rxjs');
  const { TransactionType: rxTxType } = jest.requireActual(
    '@/src/types/enums',
  ) as typeof import('@/src/types/enums');
  return {
    createPerson: (...args: unknown[]) =>
      (mockCreatePerson as (...a: unknown[]) => unknown)(...args),
    updatePerson: (...args: unknown[]) =>
      (mockUpdatePerson as (...a: unknown[]) => unknown)(...args),
    setPersonArchived: jest.fn(),
    linkExistingAccount: (...args: unknown[]) =>
      (mockLinkExistingAccount as (...a: unknown[]) => unknown)(...args),
    allocateUnassignedRepayment: jest.fn(),
    executeWeAreSettled: jest.fn(),
    peopleReadService: {
      observePeopleTick: () => rxOf(null),
      listPeopleWithBalances: async () => [
        {
          person: mockPersonAri,
          linkedAccounts: [
            {
              id: 'pa-1',
              personId: mockPersonAri.id,
              accountId: mockRecvAccount.id,
              account: mockRecvAccount,
              unassignedState: {
                accountId: mockRecvAccount.id,
                currencyCode: 'INR',
                ledgerBalanceInNormalDirection: 500,
                trackedOpenRemainderSum: 500,
                unassignedBalance: 0,
                hasNegativeUnassignedRemainder: false,
              },
            },
          ],
          balanceSummary: {
            personId: mockPersonAri.id,
            currencies: [{ currencyCode: 'INR', owedToYou: 500, youOwe: 0, net: 500 }],
          },
          currencies: [{ currencyCode: 'INR', owedToYou: 500, youOwe: 0, net: 500 }],
          openItems: [{ item: mockOpenItem, remainder: 500 }],
          hasNegativeUnassignedRemainder: false,
        },
      ],
      listLinkableAccountsForPeople: async () => [mockRecvAccount],
      listPersonPickerGroups: async () => [
        {
          personId: mockPersonAri.id,
          personName: mockPersonAri.name,
          color: mockPersonAri.color,
          defaultCurrencyCode: mockPersonAri.defaultCurrencyCode,
          isPinned: true,
          archived: false,
          accountIds: [mockRecvAccount.id],
        },
      ],
      getPersonProfile: async () => mockPersonAri,
      getPersonDetail: async () => ({
        person: mockPersonAri,
        linkedAccounts: [
          {
            id: 'pa-1',
            personId: mockPersonAri.id,
            accountId: mockRecvAccount.id,
            account: mockRecvAccount,
            unassignedState: {
              accountId: mockRecvAccount.id,
              currencyCode: 'INR',
              ledgerBalanceInNormalDirection: 500,
              trackedOpenRemainderSum: 500,
              unassignedBalance: 0,
              hasNegativeUnassignedRemainder: false,
            },
          },
        ],
        openItems: [{ item: mockOpenItem, remainder: 500 }],
        activeAllocations: [],
        balanceSummary: {
          personId: mockPersonAri.id,
          currencies: [{ currencyCode: 'INR', owedToYou: 500, youOwe: 0, net: 500 }],
        },
        unallocatedRepayments: [
          {
            accountId: mockRecvAccount.id,
            journalId: mockRepaymentJournalId,
            currencyCode: 'INR',
            amount: 80,
          },
        ],
      }),
      listSelectableAccounts: async () => [mockBankAccount, mockFoodAccount],
      getJournalForSplit: async () => null,
      listCompatibleRepaymentJournals: async () => [
        {
          journalId: 'j-bank' as JournalId,
          journalDate: 1_700_000_200_000,
          description: 'Captured UPI',
          currencyCode: 'INR',
          cashAccountId: mockBankAccount.id,
          cashAccountName: mockBankAccount.name,
          cashAmount: 500,
          cashTransactionType: rxTxType.DEBIT,
          touchesPersonAccount: false,
        },
      ],
    },
  };
});

describe('People screens', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockParams = {};
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('renders PeopleListScreen and navigates to PersonDetailsScreen on press', async () => {
    const { getByText } = render(<PeopleListScreen />);
    await waitFor(() => expect(getByText('Ari')).toBeTruthy());
    fireEvent.press(getByText('Ari'));
    expect(mockToPersonDetails).toHaveBeenCalledWith(mockPersonAri.id);
  });

  it('renders people as cards without directory create or link actions', async () => {
    const { getByTestId, queryByText } = render(<PeopleListScreen />);
    await waitFor(() => expect(getByTestId(`person-card-${mockPersonAri.id}`)).toBeTruthy());
    expect(queryByText('New person')).toBeNull();
    expect(queryByText('Link account')).toBeNull();
  });

  it('renders PersonDetailsScreen profile attributes and copies payment handle', async () => {
    mockParams = { personId: mockPersonAri.id };
    const { getByRole, getByTestId, getByText } = render(<PersonDetailsScreen />);
    await waitFor(() => expect(getByText(/Ari owes you/)).toBeTruthy());
    expect(getByText('Pinned')).toBeTruthy();
    expect(getByText('USD')).toBeTruthy();
    expect(getByText('ari@upi')).toBeTruthy();
    expect(getByText('Flatmate split ledger')).toBeTruthy();
    expect(getByRole('button', { name: 'Apply' })).toBeEnabled();

    fireEvent.press(getByTestId('person-copy-payment-handle-button'));
    await waitFor(() => expect(mockSetClipboard).toHaveBeenCalledWith('ari@upi'));

    fireEvent.press(getByTestId('person-split-expense-button'));
    expect(mockToSplitJournalEntry).toHaveBeenCalledWith({ personId: mockPersonAri.id });
    fireEvent.press(getByTestId('person-settle-up-button'));
    fireEvent.press(getByTestId('person-settle-money-received'));
    expect(mockToTransferRepayment).toHaveBeenCalledWith({
      personId: mockPersonAri.id,
      openItemId: mockOpenItem.id,
    });
  });

  it('flags a balance below zero and hides repayments with no open items', async () => {
    mockParams = { personId: mockPersonAri.id };
    const detail = await peopleReadService.getPersonDetail(
      mockWorkplaceId,
      mockPersonAri.id,
      'INR',
    );
    if (!detail) throw new Error('Expected a person detail fixture');
    const getPersonDetail = jest.spyOn(peopleReadService, 'getPersonDetail');
    getPersonDetail.mockResolvedValue({
      ...detail,
      linkedAccounts: detail.linkedAccounts.map(linked => ({
        ...linked,
        unassignedState: {
          ...linked.unassignedState,
          ledgerBalanceInNormalDirection: -80,
          trackedOpenRemainderSum: 0,
          unassignedBalance: -80,
          hasNegativeUnassignedRemainder: true,
        },
      })),
      openItems: [],
      balanceSummary: { ...detail.balanceSummary, currencies: [] },
    });

    const { findByText, getByText, queryByTestId, queryByText, queryByRole } = render(
      <PersonDetailsScreen />,
    );
    await findByText('Review balance');
    expect(getByText(/Ari · Owes you \(-₹80\.00\)/)).toBeTruthy();
    expect(queryByText('All settled')).toBeNull();
    expect(queryByTestId('person-settled-status-button')).toBeNull();
    expect(queryByText('Unallocated repayments')).toBeNull();
    expect(queryByRole('button', { name: 'Apply' })).toBeNull();
  });

  it('explains a settled balance without offering payment actions', async () => {
    mockParams = { personId: mockPersonAri.id };
    const detail = await peopleReadService.getPersonDetail(
      mockWorkplaceId,
      mockPersonAri.id,
      'INR',
    );
    if (!detail) throw new Error('Expected a person detail fixture');
    jest.spyOn(peopleReadService, 'getPersonDetail').mockResolvedValue({
      ...detail,
      linkedAccounts: [],
      openItems: [],
      balanceSummary: { ...detail.balanceSummary, currencies: [] },
    });

    const { findByRole, getByText, queryByTestId } = render(<PersonDetailsScreen />);
    fireEvent.press(await findByRole('button', { name: 'All settled' }));

    expect(getByText('Neither of you owes the other anything. No payment is needed.')).toBeTruthy();
    expect(queryByTestId('person-settle-money-received')).toBeNull();
  });

  it('validates duplicate person names and creates enriched profiles in PersonCreationScreen', async () => {
    const { getAllByText, getByLabelText, getByTestId, getByText } = render(
      <>
        <PersonCreationScreen />
        <AppearancePickerHost />
      </>,
    );
    await waitFor(() => expect(getByTestId('person-name-input')).toBeTruthy());

    fireEvent.changeText(getByTestId('person-name-input'), 'ari');
    await waitFor(() => expect(getByTestId('person-duplicate-warning')).toBeTruthy());

    fireEvent.changeText(getByTestId('person-name-input'), 'Priya');
    fireEvent.press(getByTestId('person-appearance-button'));
    fireEvent.press(getByText('Color'));
    fireEvent.press(getByLabelText('Color #10B981'));
    fireEvent.press(getByText('Done'));
    for (const [row, input, value] of [
      ['person-payment-handle-row', 'person-payment-handle-input', 'priya@okaxis'],
      ['person-phone-row', 'person-phone-input', '+91 91111 22222'],
      ['person-email-row', 'person-email-input', 'priya@example.com'],
      ['person-notes-row', 'person-notes-input', 'Goa trip'],
    ]) {
      fireEvent.press(getByTestId(row!));
      fireEvent.changeText(getByTestId(input!), value!);
      fireEvent.press(getByTestId('person-field-sheet-done'));
    }
    fireEvent.press(getByTestId('person-pinned-row'));

    const submitButtons = getAllByText('Add person');
    fireEvent.press(submitButtons[submitButtons.length - 1]!);
    await waitFor(() =>
      expect(mockCreatePerson).toHaveBeenCalledWith(mockWorkplaceId, {
        name: 'Priya',
        icon: Icon.User,
        color: '#10B981',
        defaultCurrencyCode: undefined,
        paymentHandle: 'priya@okaxis',
        phone: '+91 91111 22222',
        email: 'priya@example.com',
        notes: 'Goa trip',
        isPinned: true,
        initialAccountId: undefined,
      }),
    );
  });

  it('clears an optional value from its row', async () => {
    const { getByTestId, getByRole, queryByRole } = render(<PersonCreationScreen />);
    fireEvent.press(getByTestId('person-phone-row'));
    fireEvent.changeText(getByTestId('person-phone-input'), '12345');
    fireEvent.press(getByTestId('person-field-sheet-done'));
    fireEvent.press(getByRole('button', { name: 'Clear Phone' }));
    expect(queryByRole('button', { name: 'Clear Phone' })).toBeNull();
    fireEvent.press(getByTestId('person-phone-row'));
    expect(getByTestId('person-phone-input').props.value).toBe('');
  });

  it('edits the person profile without showing account management', async () => {
    mockParams = { personId: mockPersonAri.id };
    const { getByDisplayValue, getByTestId, getByText, queryByText } = render(
      <PersonCreationScreen />,
    );
    await waitFor(() => expect(getByDisplayValue('Ari')).toBeTruthy());
    expect(queryByText('LINKED ACCOUNTS')).toBeNull();
    expect(queryByText('Link account')).toBeNull();
    fireEvent.press(getByTestId('person-notes-row'));
    fireEvent.changeText(getByDisplayValue('Flatmate split ledger'), 'Updated note');
    fireEvent.press(getByTestId('person-field-sheet-done'));
    fireEvent.press(getByText('Save changes'));
    await waitFor(() =>
      expect(mockUpdatePerson).toHaveBeenCalledWith(
        mockWorkplaceId,
        mockPersonAri.id,
        expect.objectContaining({
          name: 'Ari',
          notes: 'Updated note',
          paymentHandle: 'ari@upi',
          defaultCurrencyCode: 'USD',
          isPinned: true,
        }),
      ),
    );
  });
});
