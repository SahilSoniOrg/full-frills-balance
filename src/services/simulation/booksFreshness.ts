import { isActiveJournalStatus } from '@/src/domain/journal/journalStatus';
import dayjs from 'dayjs';

/**
 * Newest posted or reversed journal date. Planned and draft entries are not
 * evidence that the books are current. Null when there is no real transaction yet.
 */
export function latestActiveJournalAt(
  journals: readonly { status: string; journalDate: number }[],
): number | null {
  let latest = Number.NEGATIVE_INFINITY;
  for (const journal of journals) {
    if (!isActiveJournalStatus(journal.status)) continue;
    if (!Number.isFinite(journal.journalDate)) continue;
    if (journal.journalDate > latest) latest = journal.journalDate;
  }
  return Number.isFinite(latest) ? latest : null;
}

/** Calendar days from `now` back to the journal date tagged on a calculation. */
export function booksGapDays(
  latestActiveJournalAt: number | null | undefined,
  now: number,
): number | null {
  if (latestActiveJournalAt == null || !Number.isFinite(latestActiveJournalAt)) return null;
  return dayjs(now).startOf('day').diff(dayjs(latestActiveJournalAt).startOf('day'), 'day');
}

export interface SpendableAccountFreshness {
  accountId: string;
  accountName: string;
  latestEvidenceAt: number | null;
  recordedBalance?: number;
  currencyCode?: string;
}

/** Evidence belongs to a single account and must exist as of the calculation. */
export function spendableAccountFreshness(
  accounts: readonly { id: string; name: string; reconciledAt?: Date | null }[],
  transactions: readonly { accountId: string; journalId: string; transactionDate: number }[],
  journals: readonly { id: string; status: string; journalDate: number }[],
  now: number,
): SpendableAccountFreshness[] {
  const dates = new Map<string, number>();
  const journalById = new Map(journals.map(journal => [journal.id, journal]));
  for (const transaction of transactions) {
    const journal = journalById.get(transaction.journalId);
    if (!journal || !isActiveJournalStatus(journal.status)) continue;
    const date = journal.journalDate;
    if (!Number.isFinite(date) || date > now || transaction.transactionDate > now) continue;
    dates.set(transaction.accountId, Math.max(dates.get(transaction.accountId) ?? -Infinity, date));
  }
  return accountFreshnessFromEvidence(accounts, dates, now);
}

export function accountFreshnessFromEvidence(
  accounts: readonly { id: string; name: string; reconciledAt?: Date | null }[],
  dates: ReadonlyMap<string, number>,
  now: number,
): SpendableAccountFreshness[] {
  return accounts.map(account => {
    const checked = account.reconciledAt?.getTime();
    const validCheck =
      checked != null && Number.isFinite(checked) && checked <= now ? checked : null;
    const transaction = dates.get(account.id) ?? null;
    return {
      accountId: account.id,
      accountName: account.name,
      latestEvidenceAt:
        validCheck === null ? transaction : Math.max(validCheck, transaction ?? -Infinity),
    };
  });
}
