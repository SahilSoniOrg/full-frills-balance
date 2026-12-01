import { act, fireEvent, render, screen } from '@/src/testing/render';
import { ensurePersonAccount } from '@/src/services/people';
import { AccountType } from '@/src/types/enums';
import { asAccountId, asPersonId, asWorkplaceId } from '@/src/types/ids';
import type { AccountFields } from '@/src/types/plainDtos';
import type { useSimpleJournalEditor } from '../hooks/useSimpleJournalEditor';
import { SimpleForm } from '../components/SimpleForm';

jest.mock('@/src/hooks/use-reduced-motion', () => ({
  useReducedMotion: () => true,
}));

jest.mock('@/src/components/account-selection/SimpleFormAccountSections', () => ({
  SimpleFormAccountSections: () => null,
}));

jest.mock('@/src/services/people', () => ({
  ...jest.requireActual('@/src/services/people'),
  ensurePersonAccount: jest.fn(),
}));

const ensurePersonAccountMock = jest.mocked(ensurePersonAccount);
type EnsuredAccount = Awaited<ReturnType<typeof ensurePersonAccount>>;

function makeAccount(
  id: string,
  name: string,
  accountType: AccountType,
  currencyCode = 'USD',
): AccountFields {
  return {
    id: asAccountId(id),
    name,
    accountType,
    currencyCode,
    isArchived: false,
  } as AccountFields;
}

function makeEditor(
  overrides: Partial<ReturnType<typeof useSimpleJournalEditor>>,
): ReturnType<typeof useSimpleJournalEditor> {
  return {
    type: 'expense',
    amount: '25',
    displayCurrency: 'USD',
    sourceId: asAccountId('cash'),
    destinationId: asAccountId('food'),
    allAccounts: [],
    accountSections: [],
    fxPair: { isCrossCurrency: false },
    setType: jest.fn(),
    setAmount: jest.fn(),
    setSourceId: jest.fn(),
    setDestinationId: jest.fn(),
    setManualBaseRate: jest.fn(),
    setConvertedAmount: jest.fn(),
    resetToApiRate: jest.fn(),
    swapAccounts: jest.fn(),
    ...overrides,
  } as unknown as ReturnType<typeof useSimpleJournalEditor>;
}

const baseMeta = {
  description: '',
  setDescription: jest.fn(),
  date: '2026-12-01',
  setDate: jest.fn(),
  time: '12:00',
  setTime: jest.fn(),
  notes: '',
  setNotes: jest.fn(),
};

describe('SimpleForm PersonRepayableChoice', () => {
  beforeEach(() => jest.clearAllMocks());

  it('prompts Will you pay back when an Expense source is a person and toggles between liability and income', async () => {
    const tPayable = makeAccount('t-payable', 'T (Payable · USD)', AccountType.LIABILITY);
    const tIncome = makeAccount('t-income', 'T (Income · USD)', AccountType.INCOME);
    const food = makeAccount('food', 'Food', AccountType.EXPENSE);
    const setSourceId = jest.fn();
    ensurePersonAccountMock.mockResolvedValue(tIncome as unknown as EnsuredAccount);

    const view = render(
      <SimpleForm
        editor={makeEditor({
          type: 'expense',
          sourceId: tPayable.id,
          destinationId: food.id,
          allAccounts: [tPayable, tIncome, food],
          setSourceId,
        })}
        accentColor="#000"
        meta={baseMeta}
        peopleGroups={[
          { personId: 't-id', personName: 'T', accountIds: [tPayable.id, tIncome.id] },
        ]}
        workplaceId={asWorkplaceId('wp-1')}
        workplaceCurrency="USD"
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
      asWorkplaceId('wp-1'),
      asPersonId('t-id'),
      'income',
      'USD',
    );
    expect(setSourceId).toHaveBeenCalledWith(tIncome.id, tIncome);

    ensurePersonAccountMock.mockResolvedValue(tPayable as unknown as EnsuredAccount);
    view.rerender(
      <SimpleForm
        editor={makeEditor({
          type: 'expense',
          sourceId: tIncome.id,
          destinationId: food.id,
          allAccounts: [tPayable, tIncome, food],
          setSourceId,
        })}
        accentColor="#000"
        meta={baseMeta}
        peopleGroups={[
          { personId: 't-id', personName: 'T', accountIds: [tPayable.id, tIncome.id] },
        ]}
        workplaceId={asWorkplaceId('wp-1')}
        workplaceCurrency="USD"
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
      asWorkplaceId('wp-1'),
      asPersonId('t-id'),
      'payable',
      'USD',
    );
    expect(setSourceId).toHaveBeenLastCalledWith(tPayable.id, tPayable);
  });

  it('renders independent prompts when both Expense Paid with and Spend on are people', () => {
    const tPayable = makeAccount('t-payable', 'T (Payable · USD)', AccountType.LIABILITY);
    const alexReceivable = makeAccount('alex-rec', 'Alex (Receivable · USD)', AccountType.ASSET);

    render(
      <SimpleForm
        editor={makeEditor({
          type: 'expense',
          sourceId: tPayable.id,
          destinationId: alexReceivable.id,
          allAccounts: [tPayable, alexReceivable],
        })}
        accentColor="#000"
        meta={baseMeta}
        peopleGroups={[
          { personId: 't-id', personName: 'T', accountIds: [tPayable.id] },
          { personId: 'alex-id', personName: 'Alex', accountIds: [alexReceivable.id] },
        ]}
        workplaceId={asWorkplaceId('wp-1')}
        workplaceCurrency="USD"
      />,
    );

    expect(screen.getByText('Will you pay T back?')).toBeTruthy();
    expect(screen.getByText('Should Alex pay you back?')).toBeTruthy();
  });

  it('does not show PersonRepayableChoice on Transfer', () => {
    const tPayable = makeAccount('t-payable', 'T (Payable · USD)', AccountType.LIABILITY);
    const cash = makeAccount('cash', 'Cash', AccountType.ASSET);

    render(
      <SimpleForm
        editor={makeEditor({
          type: 'transfer',
          sourceId: tPayable.id,
          destinationId: cash.id,
          allAccounts: [tPayable, cash],
        })}
        accentColor="#000"
        meta={baseMeta}
        peopleGroups={[{ personId: 't-id', personName: 'T', accountIds: [tPayable.id] }]}
        workplaceId={asWorkplaceId('wp-1')}
        workplaceCurrency="USD"
      />,
    );

    expect(screen.queryByTestId('person-repayable-choice')).toBeNull();
  });
});
