import { rawSqlExecutor } from '@/src/data/repositories/raw/RawSqlExecutor';
import { journalObserveQueries } from '@/src/data/repositories/journal/JournalObserveQueries';
import Journal from '@/src/data/models/Journal';
import { JournalStatus } from '@/src/types/enums';
import { asJournalId, asWorkplaceId } from '@/src/types/ids';
import { firstValueFrom } from 'rxjs';

jest.mock('@/src/data/repositories/raw/RawSqlExecutor');

const workplaceId = asWorkplaceId('wp-stamp');

function metaJournal(partial: { id: string } & Partial<Omit<Journal, 'id'>>): Journal {
  const { id, ...rest } = partial;
  return {
    workplaceId,
    journalDate: 1,
    updatedAt: new Date(1000),
    totalAmount: 1,
    transactionCount: 1,
    status: JournalStatus.POSTED,
    id: asJournalId(id),
    ...rest,
  } as Journal;
}

describe('journalObserveQueries.fetchActiveJournalLedgerStamp', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('derives latest active journal date and revision from SQL aggregates', async () => {
    jest
      .spyOn(rawSqlExecutor, 'query')
      .mockResolvedValue([{ latest: 4000, max_updated: 9000, active_count: 12 }]);

    const stamp = await journalObserveQueries.fetchActiveJournalLedgerStamp(workplaceId);

    expect(stamp).toEqual({
      latestActiveJournalAt: 4000,
      metaRevision: '12:9000',
    });
    expect(rawSqlExecutor.query).toHaveBeenCalledWith(
      expect.stringContaining('MAX(journal_date)'),
      expect.arrayContaining([workplaceId, JournalStatus.POSTED, JournalStatus.REVERSED]),
    );
  });

  it('falls back to status meta when raw SQL is unavailable (Loki)', async () => {
    jest.spyOn(rawSqlExecutor, 'query').mockResolvedValue(null);
    jest.spyOn(journalObserveQueries, 'fetchStatusMeta').mockResolvedValue([
      metaJournal({
        id: 'active',
        journalDate: 5000,
        updatedAt: new Date(8000),
        status: JournalStatus.POSTED,
      }),
      metaJournal({
        id: 'reversed',
        journalDate: 6000,
        updatedAt: new Date(7000),
        status: JournalStatus.REVERSED,
      }),
      metaJournal({ id: 'draft', status: JournalStatus.DRAFT }),
      metaJournal({ id: 'deleted', deletedAt: new Date(1) }),
    ]);

    const stamp = await journalObserveQueries.fetchActiveJournalLedgerStamp(workplaceId);

    expect(stamp).toEqual({
      fallbackJournals: expect.any(Array),
      latestActiveJournalAt: 6000,
      metaRevision: '2:8000',
    });
  });

  it('observeActiveJournalLedgerStamp emits the latest ledger stamp', async () => {
    jest
      .spyOn(rawSqlExecutor, 'query')
      .mockResolvedValue([{ latest: 42, max_updated: 84, active_count: 3 }]);

    const stamp = await firstValueFrom(
      journalObserveQueries.observeActiveJournalLedgerStamp(workplaceId),
    );

    expect(stamp).toEqual({
      latestActiveJournalAt: 42,
      metaRevision: '3:84',
    });
  });

  it('restarts revision after same-day journal edit via metadata fallback', async () => {
    jest.spyOn(rawSqlExecutor, 'query').mockResolvedValue(null);
    const fetchMeta = jest
      .spyOn(journalObserveQueries, 'fetchStatusMeta')
      .mockResolvedValueOnce([
        metaJournal({ id: 'j1', journalDate: 100, updatedAt: new Date(1000) }),
      ])
      .mockResolvedValueOnce([
        metaJournal({ id: 'j1', journalDate: 100, updatedAt: new Date(2000), totalAmount: 9 }),
      ]);

    const first = await journalObserveQueries.fetchActiveJournalLedgerStamp(workplaceId);
    const second = await journalObserveQueries.fetchActiveJournalLedgerStamp(workplaceId);

    expect(first.metaRevision).toBe('1:1000');
    expect(second.metaRevision).toBe('1:2000');
    expect(fetchMeta).toHaveBeenCalledTimes(2);
  });

  it('exposes derive helper for tests', () => {
    const derived = journalObserveQueries.deriveActiveJournalLedgerStampFromMeta([
      metaJournal({ id: 'a', journalDate: 10, updatedAt: new Date(20) }),
    ]);
    expect(derived).toEqual({
      latestActiveJournalAt: 10,
      metaRevision: '1:20',
    });
  });
});
