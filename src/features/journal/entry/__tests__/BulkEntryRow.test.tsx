import { render } from '@/src/testing/render';
import { AccountType } from '@/src/types/enums';
import { asAccountId, asWorkplaceId } from '@/src/types/ids';
import { NO_FX_OVERRIDE } from '@/src/domain/accounting/fxPair';
import type { BulkJournalRow, BulkJournalRowActions } from '../types/bulkJournal';
import { BulkEntryRow } from '../components/BulkEntryRow';
import { Spacing } from '@/src/constants/design-tokens';
import { StyleSheet } from 'react-native';
import type { PersonPickerGroup } from '@/src/components/account-selection/personAccountGrouping';

const mockSegmented = jest.fn((props: unknown) => {
  void props;
  return null;
});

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
  AppSegmentedControl: (props: unknown) => mockSegmented(props),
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

const row: BulkJournalRow = {
  id: 'row-1',
  description: 'Coffee',
  notes: '',
  transactionType: 'transfer',
  amount: '4.50',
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

describe('BulkEntryRow layout', () => {
  beforeEach(() => {
    mockEntryTransactionCard.mockClear();
  });

  it('keeps the compact type selector separated from the date metadata row', () => {
    render(
      <BulkEntryRow
        row={row}
        index={0}
        accounts={accounts}
        workplaceCurrency="USD"
        workplaceId={asWorkplaceId('workplace')}
        rowActions={rowActions}
        onRemove={jest.fn()}
        onDateTimePickerRequest={jest.fn()}
        accountExpansion={null}
        onToggleAccountExpansion={jest.fn()}
        onSwapAccounts={jest.fn()}
        onRefreshRate={jest.fn()}
      />,
    );

    const props = mockEntryTransactionCard.mock.calls[0]?.[0] as {
      metaContainerStyle: unknown;
    };
    expect(StyleSheet.flatten(props.metaContainerStyle)).toEqual(
      expect.objectContaining({ marginBottom: Spacing.sm }),
    );
  });

  it('gives each future-dated row its own planned choice', () => {
    const setPlannedMode = jest.fn();
    const renderRow = (r: BulkJournalRow, index: number) =>
      render(
        <BulkEntryRow
          row={r}
          index={index}
          accounts={accounts}
          workplaceCurrency="USD"
          workplaceId={asWorkplaceId('workplace')}
          rowActions={{ ...rowActions, setPlannedMode }}
          onRemove={jest.fn()}
          onDateTimePickerRequest={jest.fn()}
          accountExpansion={null}
          onToggleAccountExpansion={jest.fn()}
          onSwapAccounts={jest.fn()}
          onRefreshRate={jest.fn()}
        />,
      );
    mockSegmented.mockClear();
    renderRow(row, 0);
    expect(mockSegmented).not.toHaveBeenCalled();
    renderRow({ ...row, id: 'row-2', journalDate: 32_503_680_000_000, plannedMode: 'manual' }, 1);
    const props = mockSegmented.mock.calls[0][0] as {
      value: string;
      testID: string;
      onChange: (mode: string) => void;
    };
    expect(props).toMatchObject({ value: 'manual', testID: 'bulk-planned-mode-2' });
    props.onChange('post');
    expect(setPlannedMode).toHaveBeenCalledWith('row-2', 'post');
  });

  it('forwards peopleGroups and onCreatePersonRequest to EntryTransactionCard', () => {
    const peopleGroups: PersonPickerGroup[] = [
      { personId: 'person-1', personName: 'Maya', accountIds: [] },
    ];
    const onCreatePersonRequest = jest.fn();

    render(
      <BulkEntryRow
        row={row}
        index={0}
        accounts={accounts}
        workplaceCurrency="USD"
        workplaceId={asWorkplaceId('workplace')}
        rowActions={rowActions}
        onRemove={jest.fn()}
        onDateTimePickerRequest={jest.fn()}
        accountExpansion={null}
        onToggleAccountExpansion={jest.fn()}
        onSwapAccounts={jest.fn()}
        onRefreshRate={jest.fn()}
        peopleGroups={peopleGroups}
        onCreatePersonRequest={onCreatePersonRequest}
      />,
    );

    const props = mockEntryTransactionCard.mock.calls[0]?.[0] as {
      peopleGroups?: readonly PersonPickerGroup[];
      onCreatePersonRequest?: () => void;
    };
    expect(props.peopleGroups).toBe(peopleGroups);
    expect(props.onCreatePersonRequest).toBe(onCreatePersonRequest);
  });
});
