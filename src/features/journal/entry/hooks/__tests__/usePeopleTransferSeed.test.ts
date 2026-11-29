import { useJournalEditorLineState } from '@/src/features/journal/entry/hooks/useJournalEditorLineState';
import { usePeopleTransferSeed } from '@/src/features/journal/entry/hooks/usePeopleTransferSeed';
import { AccountType, TransactionType } from '@/src/types/enums';
import {
  asAccountId,
  asOpenItemId,
  asPersonId,
  asWorkplaceId,
  EMPTY_ACCOUNT_ID,
} from '@/src/types/ids';
import { act, renderHook } from '@testing-library/react-native';

const mockGetPersonDetail = jest.fn();
jest.mock('@/src/services/people', () => ({
  peopleReadService: { getPersonDetail: (...args: unknown[]) => mockGetPersonDetail(...args) },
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
  beforeEach(() => mockGetPersonDetail.mockReset());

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
});
