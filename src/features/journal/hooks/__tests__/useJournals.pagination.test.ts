import { useJournals } from '@/src/features/journal/hooks/useJournals';
import {
  journalEnrichmentQueries,
  type JournalEnrichmentRow,
} from '@/src/data/repositories/journal/JournalEnrichmentQueries';
import { journalObserveQueries } from '@/src/data/repositories/journal/JournalObserveQueries';
import { accountObserveQueries } from '@/src/data/repositories/account';
import type Journal from '@/src/data/models/Journal';
import { JournalStatus, TransactionType } from '@/src/types/enums';
import { asWorkplaceId } from '@/src/types/ids';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { of } from 'rxjs';

jest.mock('@/src/data/repositories/journal/JournalObserveQueries');
jest.mock('@/src/data/repositories/journal/JournalEnrichmentQueries');
jest.mock('@/src/data/repositories/account');

it('loadMore reads only the new lines and retains earlier amounts', async () => {
  jest.mocked(accountObserveQueries.observeByIds).mockReturnValue(of([]));
  const journals = ['first', 'second', 'third'].map(
    id =>
      ({
        id,
        status: JournalStatus.POSTED,
        journalDate: 1,
        currencyCode: 'USD',
        totalAmount: 10,
        transactionCount: 1,
        updatedAt: new Date(1000),
      }) as Journal,
  );
  jest
    .mocked(journalObserveQueries.observeTimeline)
    .mockImplementation(({ limit }) => of(journals.slice(0, limit)));
  const reads = jest
    .mocked(journalEnrichmentQueries.getEnrichmentDataRaw)
    .mockImplementation(async (_, ids) =>
      ids.map(
        id =>
          ({
            journal_id: id,
            account_id: 'cash',
            account_name: 'Cash',
            account_type: 'asset',
            account_currency_code: 'USD',
            transaction_currency_code: 'USD',
            transaction_type: TransactionType.DEBIT,
            amount: 10,
            transaction_date: 1,
          }) as unknown as JournalEnrichmentRow,
      ),
    );
  const { result } = renderHook(() => useJournals(asWorkplaceId('wp-hooks'), 2));
  await waitFor(() => expect(result.current.journals).toHaveLength(2));
  act(() => result.current.loadMore());
  await waitFor(() => expect(result.current.journals).toHaveLength(3));
  expect(reads.mock.calls.map(([, ids]) => ids)).toEqual([['first', 'second'], ['third']]);
  expect(result.current.journals.map(journal => journal.accounts[0]?.amount)).toEqual([10, 10, 10]);
});
