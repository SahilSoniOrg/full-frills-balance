import dayjs from 'dayjs';
import {
  booksGapDays,
  latestActiveJournalAt,
  spendableAccountFreshness,
} from '@/src/services/simulation/booksFreshness';
import { JournalStatus } from '@/src/types/enums';

const now = dayjs('2026-11-03T15:00:00').valueOf();

function daysBefore(days: number): number {
  return dayjs('2026-11-03T15:00:00').subtract(days, 'day').valueOf();
}

describe('latest active journal tag', () => {
  it('has no tag when the books have no real transactions', () => {
    expect(latestActiveJournalAt([])).toBeNull();
    expect(booksGapDays(null, now)).toBeNull();
    expect(latestActiveJournalAt([{ status: JournalStatus.PLANNED, journalDate: now }])).toBeNull();
  });

  it('tags the newest posted journal and measures the gap from the check date', () => {
    const tagged = latestActiveJournalAt([
      { status: JournalStatus.POSTED, journalDate: daysBefore(2) },
    ]);
    expect(tagged).toBe(daysBefore(2));
    expect(booksGapDays(tagged, now)).toBe(2);
    expect(booksGapDays(tagged, dayjs(now).add(2, 'day').valueOf())).toBe(4);
  });

  it('ignores planned and draft entries when tagging the newest real transaction', () => {
    const tagged = latestActiveJournalAt([
      { status: JournalStatus.POSTED, journalDate: daysBefore(3) },
      { status: JournalStatus.PLANNED, journalDate: now },
      { status: JournalStatus.DRAFT, journalDate: now },
    ]);
    expect(booksGapDays(tagged, now)).toBe(3);
  });

  it('treats a reversal as fresh book data', () => {
    const tagged = latestActiveJournalAt([
      { status: JournalStatus.POSTED, journalDate: daysBefore(10) },
      { status: JournalStatus.REVERSED, journalDate: daysBefore(1) },
    ]);
    expect(booksGapDays(tagged, now)).toBe(1);
  });
});

describe('spendable account evidence', () => {
  it('keeps account evidence separate and ignores future and planned activity', () => {
    const result = spendableAccountFreshness(
      [
        { id: 'a', name: 'A', reconciledAt: new Date(daysBefore(1)) },
        { id: 'b', name: 'B' },
        { id: 'c', name: 'C' },
      ],
      [
        { accountId: 'a', journalId: 'posted', transactionDate: daysBefore(8) },
        { accountId: 'b', journalId: 'old', transactionDate: daysBefore(9) },
        { accountId: 'b', journalId: 'planned', transactionDate: now },
        { accountId: 'b', journalId: 'future', transactionDate: now },
      ],
      [
        { id: 'posted', status: JournalStatus.POSTED, journalDate: daysBefore(8) },
        { id: 'old', status: JournalStatus.POSTED, journalDate: daysBefore(9) },
        { id: 'planned', status: JournalStatus.PLANNED, journalDate: now },
        { id: 'future', status: JournalStatus.POSTED, journalDate: now + 1000 },
      ],
      now,
    );
    expect(result.map(account => account.latestEvidenceAt)).toEqual([
      daysBefore(1),
      daysBefore(9),
      null,
    ]);
  });
});

it('does not count a future reconciliation as evidence', () => {
  expect(
    spendableAccountFreshness(
      [{ id: 'a', name: 'A', reconciledAt: new Date(now + 1000) }],
      [],
      [],
      now,
    )[0].latestEvidenceAt,
  ).toBeNull();
});
