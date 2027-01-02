# Journal search / list scroll follow-up (W-005)

## Audit summary

| Area | Mechanism | User impact (static) |
| --- | --- | --- |
| Text search | `filters.searchQuery` was wired straight into `useJournals` → `usePaginatedObservable` on every keystroke (`useJournalSearchViewModel.tsx`, `useJournals.ts` `suppressResetOnSearch: true`) | Each character retriggers Watermelon timeline observe + enrichment while prior rows stay visible until the next emission settles |
| Stale UI | `suppressResetOnSearch` avoids clearing list rows on query change; sequence guard in `usePaginatedObservable` drops late emissions | Correctness guarded; brief mismatch between typed query and visible rows |
| Pagination | `loadMore` grows SQL `LIMIT` prefix (`usePaginatedObservable`); search uses `paginationPolicy: 'always'` | Scroll loads multiply enrichment cost with depth; `onEndReached` can fire repeatedly during fling (`onEndReachedThreshold` 0.5) |
| Filters | Account/date/amount filters are immediate (not debounced); workplace id scopes all queries | Report drill-down scope unchanged |

## Change shipped (this task)

1. **Debounced text search (200 ms)** — `useDebouncedJournalListSearchText` + `journalListQueryTiming.ts` (`Animation.observeDebounce`). Search field still binds to live `searchQuery`; observers receive `committed` text only after idle. `isLoading` includes pending debounce so empty states show skeleton instead of stale hits.

Non-text filters remain immediate. Workplace scoping, `suppressResetOnSearch`, and observable sequence guards are untouched.

## Measurement (Jest, local)

- `useDebouncedJournalListSearchText.test.ts`: Three rapid draft updates within 200 ms → **one** committed value (`coffee`).

No on-device frame/memory trace in this pass.

## Remaining risks

- Growing-prefix pagination still re-enriches the full loaded prefix on each page (structural; needs pagination-layer work outside journal list scope).
- With rows on screen, `suppressResetOnSearch` can still show prior results until the debounced query finishes (mitigated by debounce + loading flag when list empty).
- `LIKE '%query%'` on description/notes remains uncapped at SQL level for very large ledgers.

## Regression checks

- `node_modules/.bin/jest --runInBand src/services/journal/__tests__/journalListQueryTiming.test.ts`
- `node_modules/.bin/jest --runInBand src/features/journal/list/hooks/__tests__/useDebouncedJournalListSearchText.test.ts`
- `node_modules/.bin/jest --runInBand src/features/journal/list/hooks/__tests__/useJournalSearchFilters.reportScope.test.tsx`
- `node_modules/.bin/jest --runInBand src/services/journal/__tests__/JournalTimeline.integration.test.ts` (search SQL semantics)

Manual: type quickly on journal search — list should settle once after pause; scroll to end — single “loading more” pulse per approach, not a burst.

Pagination retains the existing in-flight guard in usePaginatedObservable. A fixed delay could suppress the next valid request after a fast page load.
