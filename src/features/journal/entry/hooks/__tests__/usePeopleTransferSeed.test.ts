import { useJournalEditorLineState } from '@/src/features/journal/entry/hooks/useJournalEditorLineState';
import { usePeopleTransferSeed } from '@/src/features/journal/entry/hooks/usePeopleTransferSeed';
import { useSimpleJournalEditor } from '@/src/features/journal/entry/hooks/useSimpleJournalEditor';
import { AccountType, TransactionType } from '@/src/types/enums';
import {
  asAccountId,
  asOpenItemId,
  asPersonId,
  asWorkplaceId,
  EMPTY_ACCOUNT_ID,
} from '@/src/types/ids';
import { act, renderHook } from '@testing-library/react-native';
import type { AccountFields } from '@/src/types/plainDtos';

const mockGetPersonDetail = jest.fn();
const mockFetchRate = jest.fn();
const mockFetchHistoricalRate = jest.fn();
jest.mock('@/src/services/people', () => ({
  peopleReadService: { getPersonDetail: (...args: unknown[]) => mockGetPersonDetail(...args) },
}));
jest.mock('@/src/hooks/useExchangeRate', () => ({
  useExchangeRate: () => ({
    fetchRate: mockFetchRate,
    fetchRequiredRate: mockFetchRate,
    fetchHistoricalRate: mockFetchHistoricalRate,
  }),
}));
jest.mock('@/src/features/journal/hooks/useAccountSelection', () => ({
  useAccountSelection: jest.fn(({ accounts }) => ({
    transactionAccounts: accounts,
    expenseAccounts: accounts,
    incomeAccounts: accounts,
    leafAccounts: accounts,
  })),
}));
jest.mock('@/src/services/preferences', () => ({
  preferences: {
    defaultCurrencyCode: 'USD',
    journalNav: {
      lastUsedSourceAccountId: undefined,
      lastUsedDestinationAccountId: undefined,
      setLastUsedSourceAccountId: jest.fn().mockResolvedValue(undefined),
      setLastUsedDestinationAccountId: jest.fn().mockResolvedValue(undefined),
    },
  },
  preferencesMigration: {
    legacyCurrencyCode: undefined,
    clearLegacyCurrencyCode: jest.fn(),
  },
}));
jest.mock('@/src/contexts/WorkplaceContext', () => ({
  useWorkplace: () => ({ defaultCurrencyCode: 'USD' }),
}));

const personId = asPersonId('person');
const openItemId = asOpenItemId('open-item');
const accounts = [
  {
    id: asAccountId('receivable'),
    name: 'Receivable',
    accountType: AccountType.ASSET,
    currencyCode: 'EUR',
  },
];
const detail = {
  linkedAccounts: [],
  openItems: [{ item: { id: openItemId, accountId: accounts[0].id }, remainder: 42 }],
};

function renderPendingSeed() {
  let resolveDetail!: (value: typeof detail) => void;
  const pending = new Promise<typeof detail>(resolve => {
    resolveDetail = resolve;
  });
  mockGetPersonDetail.mockReturnValue(pending);
  const hook = renderHook(
    ({ enabled }: { enabled: boolean }) => {
      const editor = useJournalEditorLineState({});
      usePeopleTransferSeed({
        workplaceId: asWorkplaceId('workplace'),
        workplaceCurrency: 'USD',
        personId: enabled ? personId : undefined,
        openItemId,
        accounts,
        setLines: editor.setLines,
      });
      return {
        ...editor,
        source: editor.lines.find(line => line.transactionType === TransactionType.CREDIT)!,
        destination: editor.lines.find(line => line.transactionType === TransactionType.DEBIT)!,
      };
    },
    { initialProps: { enabled: true } },
  );

  return { ...hook, finishLookup: () => act(async () => resolveDetail(detail)) };
}

describe('usePeopleTransferSeed', () => {
  beforeEach(() => {
    mockGetPersonDetail.mockReset();
    mockFetchRate.mockReset().mockResolvedValue(1);
    mockFetchHistoricalRate.mockReset().mockImplementation(async (...args: unknown[]) => ({
      rate: await mockFetchRate(...args),
    }));
  });

  function renderLiabilitySeed(initialSourceId?: ReturnType<typeof asAccountId>) {
    const sourceAccountId = asAccountId('usd-cash');
    const payableAccountId = asAccountId('payable-cad');
    const liabilityAccounts = [
      {
        id: sourceAccountId,
        name: 'Cash',
        accountType: AccountType.ASSET,
        currencyCode: 'USD',
      },
      {
        id: payableAccountId,
        name: 'Payable',
        accountType: AccountType.LIABILITY,
        currencyCode: 'CAD',
      },
    ] as AccountFields[];
    const liabilityDetail = {
      linkedAccounts: [],
      openItems: [{ item: { id: openItemId, accountId: payableAccountId }, remainder: 42 }],
    };
    let resolveDetail!: (value: typeof liabilityDetail) => void;
    mockGetPersonDetail.mockReturnValue(
      new Promise<typeof liabilityDetail>(resolve => {
        resolveDetail = resolve;
      }),
    );

    const hook = renderHook(() => {
      const lineState = useJournalEditorLineState({ initialSourceId });
      const editor = {
        isEdit: false,
        savedStatus: undefined,
        isGuidedMode: true,
        transactionType: 'transfer',
        valuationCurrency: 'USD',
        lines: lineState.lines,
        updateLines: lineState.updateLines,
        updateLine: lineState.updateLine,
        setTransactionType: jest.fn(),
        setLines: lineState.setLines,
        journalDate: '2026-12-01',
        journalTime: '12:00',
        description: '',
        isSubmitting: false,
      } as Parameters<typeof useSimpleJournalEditor>[0]['editor'];
      const simpleEditor = useSimpleJournalEditor({
        accounts: liabilityAccounts,
        editor,
        skipLastUsedTransferAccounts: true,
        onSelectAccountRequest: jest.fn(),
      });
      usePeopleTransferSeed({
        workplaceId: asWorkplaceId('workplace'),
        workplaceCurrency: 'USD',
        personId,
        openItemId,
        accounts: liabilityAccounts,
        setLines: lineState.setLines,
      });
      return {
        ...lineState,
        simpleEditor,
        source: lineState.lines.find(line => line.transactionType === TransactionType.CREDIT)!,
        destination: lineState.lines.find(line => line.transactionType === TransactionType.DEBIT)!,
      };
    });

    return {
      ...hook,
      finishLookup: () => act(async () => resolveDetail(liabilityDetail)),
    };
  }

  it('prefills the untouched person leg from the selected open item', async () => {
    const { result, finishLookup } = renderPendingSeed();
    await finishLookup();
    expect(result.current.source).toMatchObject({
      accountId: accounts[0].id,
      accountCurrency: 'EUR',
      amount: '42',
    });
    expect(result.current.destination.accountId).toBe(EMPTY_ACCOUNT_ID);
  });

  it.each([
    ['account', { accountId: asAccountId('user-choice') }],
    ['amount', { amount: '18' }],
  ])('preserves an edited %s when the lookup finishes', async (_field, edit) => {
    const { result, finishLookup } = renderPendingSeed();
    act(() => result.current.updateLine(result.current.source.id, edit));
    const userDraft = result.current.source;

    await finishLookup();
    expect(result.current.source).toEqual(userDraft);
    expect(mockGetPersonDetail).toHaveBeenCalledTimes(1);
  });

  it('discards a lookup when the transfer is no longer active', async () => {
    const { result, rerender, finishLookup } = renderPendingSeed();
    rerender({ enabled: false });

    await finishLookup();
    expect(result.current.source).toMatchObject({ accountId: EMPTY_ACCOUNT_ID, amount: '' });
  });

  it('prefills both DEBIT and untouched CREDIT legs for a LIABILITY open item and keeps hero amount', async () => {
    const { result, finishLookup } = renderLiabilitySeed();

    await finishLookup();

    expect(result.current.destination).toMatchObject({
      accountId: asAccountId('payable-cad'),
      accountCurrency: 'CAD',
      amount: '42',
    });
    expect(result.current.source.amount).toBe('42');
    expect(result.current.simpleEditor.amount).toBe('42');
  });

  it('does not copy LIABILITY CAD amount onto a pre-selected USD source account', async () => {
    const { result, finishLookup } = renderLiabilitySeed(asAccountId('usd-cash'));

    await finishLookup();

    expect(result.current.destination).toMatchObject({
      accountId: asAccountId('payable-cad'),
      accountCurrency: 'CAD',
      amount: '42',
    });
    expect(result.current.source).toMatchObject({
      accountId: asAccountId('usd-cash'),
      accountCurrency: 'USD',
      amount: '',
    });
    expect(result.current.simpleEditor.amount).toBe('');

    act(() => result.current.simpleEditor.setAmount(''));
    expect(result.current.destination.amount).toBe('');
  });
});
