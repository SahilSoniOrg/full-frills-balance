import { AppConfig } from '@/src/constants';
import { AccountType, TransactionType } from '@/src/types/enums';
import { EMPTY_ACCOUNT_ID } from '@/src/types/ids';
import { render, screen } from '@/src/testing/render';
import { AdvancedForm } from '../components/AdvancedForm';
import { resolveFxPair } from '@/src/domain/accounting/fxPair';
import type { AdvancedJournalFormController } from '../hooks/useAdvancedJournalForm';
import type { PersonPickerGroup } from '@/src/components/account-selection/personAccountGrouping';
import { Text as MockText } from 'react-native';

const mockSplitAllocationRow = jest.fn();

jest.mock('../components/SplitAllocationRow', () => ({
  SplitAllocationRow: (props: { label: string; row: { id: string } }) => {
    mockSplitAllocationRow(props);
    return <MockText>{`${props.label}:${props.row.id}`}</MockText>;
  },
}));

function controller(
  overrides: Partial<AdvancedJournalFormController> = {},
): AdvancedJournalFormController {
  const line = {
    id: '1' as AdvancedJournalFormController['fromLines'][number]['id'],
    accountId: EMPTY_ACCOUNT_ID,
    accountName: '',
    accountType: AccountType.ASSET,
    amount: '',
    transactionType: TransactionType.CREDIT,
    notes: '',
    exchangeRate: '',
  };
  const fx = {
    pair: resolveFxPair({ sourceCurrency: 'USD', destCurrency: 'USD', baseCurrency: 'USD' }),
    inputAmount: '',
    inputCurrency: 'USD',
    inputPrecision: 2,
    rowPrecision: 2,
  };
  return {
    fromLines: [line],
    toLines: [{ ...line, id: '2' as typeof line.id, transactionType: TransactionType.DEBIT }],
    rowFx: { '1': fx, '2': fx },
    accounts: [],
    fromTotal: 0,
    toTotal: 0,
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
    ...overrides,
  };
}

describe('AdvancedForm', () => {
  beforeEach(() => {
    mockSplitAllocationRow.mockClear();
  });

  it('renders From and To sides', () => {
    render(<AdvancedForm {...controller()} onCreateAccountRequestForRow={jest.fn()} />);
    const tree = JSON.stringify(screen.toJSON());
    expect(tree).toContain(AppConfig.strings.advancedEntry.intro);
    expect(tree).toContain(AppConfig.strings.advancedEntry.fromTitle);
    expect(tree).toContain(AppConfig.strings.advancedEntry.toTitle);
  });

  it('forwards peopleGroups and onCreatePersonRequest to From and To rows', () => {
    const peopleGroups: PersonPickerGroup[] = [
      { personId: 'person-1', personName: 'Maya', accountIds: [] },
    ];
    const onCreatePersonRequest = jest.fn();

    render(
      <AdvancedForm
        {...controller()}
        peopleGroups={peopleGroups}
        onCreatePersonRequest={onCreatePersonRequest}
        onCreateAccountRequestForRow={jest.fn()}
      />,
    );

    const rowProps = mockSplitAllocationRow.mock.calls.map(
      ([props]) =>
        props as {
          label: string;
          peopleGroups?: readonly PersonPickerGroup[];
          onCreatePersonRequest?: () => void;
        },
    );
    expect(rowProps.map(props => props.label)).toEqual([
      AppConfig.strings.advancedEntry.fromTitle,
      AppConfig.strings.advancedEntry.toTitle,
    ]);
    expect(rowProps).toHaveLength(2);
    for (const props of rowProps) {
      expect(props.peopleGroups).toBe(peopleGroups);
      expect(props.onCreatePersonRequest).toBe(onCreatePersonRequest);
    }
  });
});
