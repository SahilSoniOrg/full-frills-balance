import { throwIfShareAborted } from '@/src/services/sharing/sharingCancellation';
import { journalObserveQueries } from '@/src/data/repositories/journal/JournalObserveQueries';
import { accountObserveQueries } from '@/src/data/repositories/account';
import type {
  JournalTimelineDateRange,
  JournalTimelineQuery,
  JournalTimelineCursor,
} from '@/src/data/repositories/journal/JournalObserveQueries';
import { journalEnrichmentQueries } from '@/src/data/repositories/journal/JournalEnrichmentQueries';
import { enrichJournals, enrichedJournalsAreEqual } from '@/src/services/journal/enrichJournals';
import { EnrichedJournal } from '@/src/types/domainReadModels';
import { JournalStatus } from '@/src/types/enums';
import { WorkplaceId } from '@/src/types/ids';
import {
  JournalTimelineEnrichmentSession,
  timelineEnrichmentQueryKey,
} from '@/src/services/journal/journalTimelineEnrichmentSession';
import { defer, distinctUntilChanged, from, map, Observable, of, switchMap } from 'rxjs';
import {
  journalsToTimelineRows,
  JournalTimelineRow,
  JournalTimelineRowsOptions,
} from '@/src/services/journal/journalTimelineRows';

/** Read and enrich one bounded page at a time, independently of the list's loaded pages. */
export async function* iterateEnrichedJournalTimeline(
  query: Omit<JournalTimelineQuery, 'limit'>,
  signal: AbortSignal,
): AsyncGenerator<EnrichedJournal[]> {
  const createdBefore = Date.now();
  let cursor: JournalTimelineCursor | undefined;
  do {
    throwIfShareAborted(signal);
    // Keep both journal reads and enrichment below older SQLite bind-parameter limits.
    const page = await journalObserveQueries.fetchTimelinePage(query, {
      limit: 500,
      createdBefore,
      cursor,
    });
    throwIfShareAborted(signal);
    if (page.journals.length === 0) return;
    const rows = await journalEnrichmentQueries.getEnrichmentDataRaw(
      query.workplaceId,
      page.journals.map(journal => journal.id),
    );
    throwIfShareAborted(signal);
    yield enrichJournals(page.journals, rows);
    cursor = page.nextCursor;
  } while (cursor);
}

export function observeEnrichedJournals(
  workplaceId: WorkplaceId,
  limit: number,
  dateRange?: JournalTimelineDateRange,
  searchQuery?: string,
  status?: JournalStatus[],
  options?: {
    session?: JournalTimelineEnrichmentSession;
    minAmount?: number;
    maxAmount?: number;
    displayType?: string;
  },
): Observable<EnrichedJournal[]> {
  const sessionKey = timelineEnrichmentQueryKey({
    workplaceId,
    dateRange,
    searchQuery,
    status,
    minAmount: options?.minAmount,
    maxAmount: options?.maxAmount,
    displayType: options?.displayType,
  });

  const journalsObservable = journalObserveQueries.observeTimeline({
    workplaceId,
    limit,
    dateRange,
    searchQuery,
    status,
    minAmount: options?.minAmount,
    maxAmount: options?.maxAmount,
    displayType: options?.displayType,
  });

  return defer(() => {
    const session = options?.session ?? new JournalTimelineEnrichmentSession();
    return journalsObservable.pipe(
      switchMap(journals =>
        from(session.prepareEnrichment(sessionKey, workplaceId, journals)).pipe(
          switchMap(({ journals: resolved, enrichmentRows }) => {
            if (resolved.length === 0) return of([] as EnrichedJournal[]);
            const accountIds = [...new Set(enrichmentRows.map(row => row.account_id))];
            return accountObserveQueries.observeByIds(workplaceId, accountIds).pipe(
              map(accounts => {
                const accountColors = new Map(accounts.map(account => [account.id, account.color]));
                return enrichJournals(
                  resolved,
                  enrichmentRows.map(row => ({
                    ...row,
                    account_color: accountColors.has(row.account_id)
                      ? accountColors.get(row.account_id)
                      : row.account_color,
                  })),
                );
              }),
            );
          }),
        ),
      ),
      distinctUntilChanged(enrichedJournalsAreEqual),
    );
  });
}

export function observeJournalTimelineRows(
  workplaceId: WorkplaceId,
  limit: number,
  dateRange?: JournalTimelineDateRange,
  searchQuery?: string,
  status?: JournalStatus[],
  options?: {
    session?: JournalTimelineEnrichmentSession;
    minAmount?: number;
    maxAmount?: number;
    displayType?: string;
  },
  rowOptions?: JournalTimelineRowsOptions,
): Observable<JournalTimelineRow[]> {
  return observeEnrichedJournals(workplaceId, limit, dateRange, searchQuery, status, options).pipe(
    map(journals => journalsToTimelineRows(journals, rowOptions)),
  );
}
