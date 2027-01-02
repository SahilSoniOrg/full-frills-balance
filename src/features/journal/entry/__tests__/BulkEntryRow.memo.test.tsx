import { render } from '@/src/testing/render';
import { AccountType } from '@/src/types/enums';
import { asAccountId, asWorkplaceId } from '@/src/types/ids';
import { NO_FX_OVERRIDE } from '@/src/domain/accounting/fxPair';
import type { BulkJournalRow, BulkJournalRowActions } from '../types/bulkJournal';
import { BulkEntryRow } from '../components/BulkEntryRow';

const mockEntryTransactionCard = jest.fn((props: unknown) => {
  void props;
  return null;
});

jest.mock('../components/EntryTransactionCard', () => ({
  EntryTransactionCard: (props: unknown) => {
    mockEntryTransactionCard(props);
    return null;
  },
}));

jest.mock('@/src/components/core', () => ({
  AppIcon: () => null,
  AppText: ({ children }: { children?: React.ReactNode }) => children,
  AppSegmentedControl: () => null,
  Icon: { Delete: 'delete', Error: 'error' },
}));

jest.mock('@/src/hooks/use-theme', () => ({
  useTheme: () => ({
    theme: {
      border: '#000000',
      error: '#ff0000',
      textSecondary: '#666666',
    },
  }),
}));

jest.mock('@/src/features/journal/hooks/useJournalSuggestions', () => ({
  useJournalSuggestions: () => ({
    suggestions: [],
    suggestionState: 'idle',
    loadSuggestions: jest.fn(),
  }),
}));

const accounts = [
  {
    id: asAccountId('source'),
    name: 'Source',
    accountType: AccountType.ASSET,
    currencyCode: 'USD',
  },
  {
    id: asAccountId('destination'),
    name: 'Destination',
    accountType: AccountType.ASSET,
    currencyCode: 'USD',
  },
];

const rowActions = {} as BulkJournalRowActions;

function makeRow(id: string, amount: string): BulkJournalRow {
  return {
    id,
    description: 'Coffee',
    notes: '',
    transactionType: 'transfer',
    amount,
    sourceId: asAccountId('source'),
    destinationId: asAccountId('destination'),
    journalDate: 1_700_000_000_000,
    exchangeRate: '',
    isCrossCurrency: false,
    convertedAmount: 0,
    isLoadingRate: false,
    pair: {
      baseCurrency: 'USD',
      isCrossCurrency: false,
      needsBaseRate: false,
      sourceBaseRate: null,
      destBaseRate: null,
      pairRate: null,
      sourceAmount: 0,
      convertedAmount: null,
      status: 'idle',
      isLoading: false,
      rateError: null,
      needsManualRates: false,
      manualSourceBaseRate: '',
      manualDestBaseRate: '',
      override: NO_FX_OVERRIDE,
    },
  };
}

const sharedProps = {
  accounts,
  workplaceCurrency: 'USD',
  workplaceId: asWorkplaceId('workplace'),
  rowActions,
  onRemove: jest.fn(),
  onDateTimePickerRequest: jest.fn(),
  accountExpansion: null,
  onToggleAccountExpansion: jest.fn(),
  onSwapAccounts: jest.fn(),
  onRefreshRate: jest.fn(),
};

describe('BulkEntryRow memoization', () => {
  beforeEach(() => {
    mockEntryTransactionCard.mockClear();
  });

  it('skips rerendering an unchanged sibling row', () => {
    const first = makeRow('row-1', '4.50');
    const second = makeRow('row-2', '8.00');
    const view = render(
      <>
        <BulkEntryRow row={first} index={0} {...sharedProps} />
        <BulkEntryRow row={second} index={1} {...sharedProps} />
      </>,
    );

    expect(mockEntryTransactionCard).toHaveBeenCalledTimes(2);

    view.rerender(
      <>
        <BulkEntryRow row={makeRow('row-1', '5.00')} index={0} {...sharedProps} />
        <BulkEntryRow row={second} index={1} {...sharedProps} />
      </>,
    );

    expect(mockEntryTransactionCard).toHaveBeenCalledTimes(3);
    const lastAmount = (mockEntryTransactionCard.mock.calls.at(-1)?.[0] as { amount: string })
      .amount;
    expect(lastAmount).toBe('5.00');
  });
});
