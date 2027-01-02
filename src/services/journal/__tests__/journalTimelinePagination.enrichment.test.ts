import { journalEnrichmentQueries } from '@/src/data/repositories/journal/JournalEnrichmentQueries';
import { journalObserveQueries } from '@/src/data/repositories/journal/JournalObserveQueries';
import { accountObserveQueries } from '@/src/data/repositories/account';
import { observeEnrichedJournals } from '@/src/services/journal/journalTimelineReadModel';
import Journal from '@/src/data/models/Journal';
import Account from '@/src/data/models/Account';
import { JournalStatus, TransactionType } from '@/src/types/enums';
import { asAccountId, asJournalId, asWorkplaceId } from '@/src/types/ids';
import type { JournalEnrichmentRow } from '@/src/data/repositories/journal/JournalEnrichmentQueries';
import { act } from '@testing-library/react-native';
import { BehaviorSubject, of, Subject } from 'rxjs';

jest.mock('@/src/data/repositories/journal/JournalObserveQueries');
jest.mock('@/src/data/repositories/journal/JournalEnrichmentQueries');
jest.mock('@/src/data/repositories/account');

const workplaceId = asWorkplaceId('wp-page');

function journalModel(id: string, overrides: Partial<Journal> = {}): Journal {
  return {
    id: asJournalId(id),
    status: JournalStatus.POSTED,
    journalDate: 1,
    currencyCode: 'USD',
    totalAmount: 1,
    transactionCount: 2,
    updatedAt: new Date(1000),
    deletedAt: undefined,
    ...overrides,
  } as Journal;
}

describe('observeEnrichedJournals pagination enrichment', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest
      .mocked(accountObserveQueries.observeByIds)
      .mockReturnValue(of([{ id: asAccountId('a1'), color: '#abc' }] as unknown as Account[]));
  });

  it('keeps processing journal updates while the account stream is live', async () => {
    const timeline = new Subject<Journal[]>();
    jest.mocked(journalObserveQueries.observeTimeline).mockReturnValue(timeline);
    jest
      .mocked(accountObserveQueries.observeByIds)
      .mockReturnValue(new BehaviorSubject<Account[]>([]));
    jest.mocked(journalEnrichmentQueries.getEnrichmentDataRaw).mockResolvedValue([]);
    const lengths: number[] = [];
    const sub = observeEnrichedJournals(workplaceId, 30).subscribe(rows =>
      lengths.push(rows.length),
    );
    await act(async () => {
      timeline.next([journalModel('j-1')]);
    });
    await act(async () => {
      timeline.next([journalModel('j-2')]);
    });
    sub.unsubscribe();
    expect(lengths).toEqual([1, 1]);
  });

  it('fetches enrichment only for newly visible journals when the prefix is stable', async () => {
    const timeline$ = new Subject<Journal[]>();
    jest.mocked(journalObserveQueries.observeTimeline).mockReturnValue(timeline$);
    const enrichmentSpy = jest
      .mocked(journalEnrichmentQueries.getEnrichmentDataRaw)
      .mockImplementation(async (_wp, ids) =>
        ids.map(
          id =>
            ({
              journal_id: asJournalId(id),
              account_id: asAccountId('a1'),
              account_name: 'Cash',
              account_type: 'asset' as const,
              account_subtype: 'cash',
              amount: 1,
              transaction_type: TransactionType.DEBIT,
              account_currency_code: 'USD',
              transaction_currency_code: 'USD',
              transaction_date: 1,
            }) as unknown as JournalEnrichmentRow,
        ),
      );

    const emissions: string[][] = [];
    const subscription = observeEnrichedJournals(workplaceId, 30).subscribe(rows => {
      emissions.push(rows.map(row => row.id));
    });

    await act(async () => {
      timeline$.next([journalModel('j-1'), journalModel('j-2')]);
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(async () => {
      timeline$.next([journalModel('j-1'), journalModel('j-2'), journalModel('j-3')]);
      await Promise.resolve();
      await Promise.resolve();
    });
    subscription.unsubscribe();

    expect(emissions).toEqual([
      ['j-1', 'j-2'],
      ['j-1', 'j-2', 'j-3'],
    ]);
    expect(enrichmentSpy).toHaveBeenCalledTimes(2);
    expect(enrichmentSpy.mock.calls[0][1]).toEqual(['j-1', 'j-2']);
    expect(enrichmentSpy.mock.calls[1][1]).toEqual(['j-3']);
  });

  it('retains enrichment lines for earlier journals after append and applies account colors', async () => {
    const timeline$ = new Subject<Journal[]>();
    jest.mocked(journalObserveQueries.observeTimeline).mockReturnValue(timeline$);
    jest.mocked(journalEnrichmentQueries.getEnrichmentDataRaw).mockImplementation(
      async (_wp, ids) =>
        ids.flatMap(id => [
          {
            journal_id: asJournalId(id),
            account_id: asAccountId('a1'),
            account_name: 'Cash',
            account_type: 'asset' as const,
            account_subtype: 'cash',
            amount: 10,
            transaction_type: TransactionType.DEBIT,
            account_currency_code: 'USD',
            transaction_currency_code: 'USD',
            transaction_date: 1,
          },
          {
            journal_id: asJournalId(id),
            account_id: asAccountId('a2'),
            account_name: 'Bank',
            account_type: 'asset' as const,
            account_subtype: 'cash',
            amount: 5,
            transaction_type: TransactionType.CREDIT,
            account_currency_code: 'USD',
            transaction_currency_code: 'USD',
            transaction_date: 1,
          } as unknown as JournalEnrichmentRow,
        ]) as JournalEnrichmentRow[],
    );

    let latest: import('@/src/types/domainReadModels').EnrichedJournal[] = [];
    const subscription = observeEnrichedJournals(workplaceId, 30).subscribe(rows => {
      latest = rows;
    });

    await act(async () => {
      timeline$.next([journalModel('j-1')]);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(latest[0]?.accounts).toHaveLength(2);
    expect(latest[0]?.accounts[0]?.color).toBe('#abc');

    await act(async () => {
      timeline$.next([journalModel('j-1'), journalModel('j-2')]);
      await Promise.resolve();
      await Promise.resolve();
    });
    subscription.unsubscribe();

    expect(latest).toHaveLength(2);
    expect(latest[0]?.accounts).toHaveLength(2);
    expect(latest[0]?.accounts[0]?.amount).toBe(10);
    expect(latest[1]?.accounts).toHaveLength(2);
  });

  it('refetches edited journals and overlapping append resolves with full lines', async () => {
    const timeline$ = new Subject<Journal[]>();
    jest.mocked(journalObserveQueries.observeTimeline).mockReturnValue(timeline$);
    let j1Amount = 1;
    const enrichmentSpy = jest
      .mocked(journalEnrichmentQueries.getEnrichmentDataRaw)
      .mockImplementation(async (_wp, ids) =>
        ids.map(
          id =>
            ({
              journal_id: asJournalId(id),
              account_id: asAccountId('a1'),
              account_name: 'Cash',
              account_type: 'asset' as const,
              account_subtype: 'cash',
              amount: id === 'j-1' ? j1Amount : 50,
              transaction_type: TransactionType.DEBIT,
              account_currency_code: 'USD',
              transaction_currency_code: 'USD',
              transaction_date: 1,
            }) as unknown as JournalEnrichmentRow,
        ),
      );

    let latest: import('@/src/types/domainReadModels').EnrichedJournal[] = [];
    const subscription = observeEnrichedJournals(workplaceId, 30).subscribe(rows => {
      latest = rows;
    });

    await act(async () => {
      timeline$.next([journalModel('j-1')]);
      timeline$.next([journalModel('j-1'), journalModel('j-2')]);
      await Promise.resolve();
      await Promise.resolve();
    });
    j1Amount = 99;
    await act(async () => {
      timeline$.next([
        journalModel('j-1', { totalAmount: 99, updatedAt: new Date(5000) }),
        journalModel('j-2'),
      ]);
      await Promise.resolve();
      await Promise.resolve();
    });
    subscription.unsubscribe();

    expect(latest[0]?.accounts[0]?.amount).toBe(99);
    expect(enrichmentSpy.mock.calls.some(([, ids]) => ids.includes('j-1'))).toBe(true);
    expect(latest).toHaveLength(2);
    expect(latest.every(row => row.accounts.length === 1)).toBe(true);
  });
});
