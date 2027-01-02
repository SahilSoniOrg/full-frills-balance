# Performance round 2 — concurrent dashboard, budget fan-out, journal pagination, boot contention

Scope: four near-term items from [journeys.md](./journeys.md) and [startup-followup.md](./startup-followup.md). All prior uncommitted workspace edits preserved. No commits, releases, or device runs.

## Astra review fixes (P1)

| Finding | Fix |
| --- | --- |
| Timeline `scan` never committed merged enrichment rows | `JournalTimelineEnrichmentSession` persists completed `getEnrichmentDataRaw` results per structural query key; prefix growth only fetches new IDs; fingerprint invalidation refetches edited journals; overlapping work gated by generation |
| `usePaginatedObservable` resubscribed on every `currentLimit` change | Each mounted useJournals hook owns one session across limit changes. New filters reset its data. switchMap replaces long-lived account observers on journal updates. |
| Loki `rawSqlExecutor.query` → `null` left ledger stamp empty | `fetchActiveJournalLedgerStamp` falls back to `deriveActiveJournalLedgerStampFromMeta`; observer drops stale async emissions |
| STS double-subscribed budgets | `observeActiveBudgetUsages(workplaceId, asOf, mapped.budgets)` reuses the ledger bundle instead of `observeAllActive` again |

## 1. Simultaneous Safe to Spend + Accounts first data

**Evidence (before):** `observeWorkplaceJournalMeta` hydrated every journal row for STS reuse keys while `observeAggregatedAccountBalances` already listens to `observeLedgerRevision` and runs heavy account-list SQL. At 5,000 journals the journey harness reported `dashboardAndAccounts` medians around 259 ms (runs 1–3 in [journey-runs.csv](./journey-runs.csv)).

**Change:** STS input acquisition now uses `observeWorkplaceActiveJournalLedgerStamp` (SQL `MAX`/`COUNT` over active journals, with status-meta derivation when raw SQL is unavailable) instead of full journal meta hydration. The freshness fallback reuses the same status metadata on Loki. Bootstrap early FX `accountQueries.findAll` moved behind `runAfterInteractions` to reduce initial contention.

[Raw timings](./round2-runs.csv) from the working tree immediately before this round and after final corrections. The figures below are local Loki medians in milliseconds from three runs after a warm-up. The original 259 ms result and the intermediate 246 ms result illustrate run-to-run variability.

| Journals | Before | Final |
| ---: | ---: | ---: |
| 100 | 48 | 46 |
| 1,000 | 98 | 94 |
| 5,000 | 283 | 255 |

**Limitations:** Loki adapter only; no SQLite JSI or native frame timing. Stamp observer still subscribes to journal collection changes (cheap invalidation, one aggregate query per emission). Account-list SQL and STS balance/history reads remain parallel by design. `runAfterInteractions` schedules work after the interaction queue — it does **not** guarantee first paint; cancel handlers on workplace teardown prevent orphaned FX reads (see `useAppBootstrap` test).

## 2. Budget usage observer fan-out (Safe to Spend)

**Evidence (before):** `safeToSpendInputAcquisition` built `combineLatest(budgets.map(b => observeBudgetUsage(...)))` — per-budget scope resolution and transaction observers (N budgets → up to N duplicate observers for overlapping scopes).

**Change:** `budgetReadService.observeActiveBudgetUsages` dedupes transaction observers by `(leafIds, period)` (same pattern as [budgetListReadModel](../src/services/budget/budgetListReadModel.ts)) and batches valuation via `calculateBudgetListUsage`. STS passes the already-mapped `mapped.budgets` array so budget rows are not observed twice.

**Verification:** `observeActiveBudgetUsages.test.ts` — shared scope → `observeBudgetTransactionsByJournalDateRange` called **1** time; caller-provided budgets skip `observeAllActive`; batch indices align with budget order for overlapping scopes.

**Tradeoff:** `observeBudgetUsage` remains for budget detail / journal impact; list and STS share the batched path only.

## 3. Deep journal pagination — repeated enrichment

**Evidence (before):** Growing `LIMIT` in `observeEnrichedJournals` refetched enrichment SQL for every journal id on each page (`getEnrichmentDataRaw(workplaceId, allIds)`).

**Change:** `JournalTimelineEnrichmentSession` tracks prefix-stable timeline growth; only **new** or **fingerprint-invalidated** journal ids hit enrichment SQL; merged rows stay in the session across hook resubscribes for the same filter.

**Verification:** `journalTimelinePagination.enrichment.test.ts` — incremental IDs; retained account lines and colors after append; edit + overlapping append refetch; `useJournals.pagination.test.ts` — `loadMore()` advances limit while earlier row enrichment remains.

**Limitations:** Filter/search structural changes still reset the session (new query key). Account color observes still cover all account ids present in merged rows (unchanged semantics).

## 4. Boot database contention

**Evidence (before):** On cold launch, `useAppForegroundMaintenance` called `rebuildQueueService.flush()` immediately; `WorkplaceSyncWorker.start()` fired `catchUpAll('startup')` immediately; `useAppBootstrap` ran `accountQueries.findAll` for early FX on workplace mount — all overlapping first-screen reads ([startup-followup.md](./startup-followup.md)).

**Change:**

- Startup rebuild flush → `runAfterInteractions`
- Startup sync catch-up → `runAfterInteractions` (listeners register immediately; cancel on `stop()`)
- Early FX account scan → `runAfterInteractions` (abort + cancel on workplace unmount)

**Verification:** `useAppForegroundMaintenance.test.ts`, `WorkplaceSyncWorker.test.ts` (startup catch-up after timer flush), `useAppBootstrap.test.ts` (idle scheduling + cancel).

**Tradeoff:** Rebuild drain and cloud catch-up begin slightly later on cold launch; foreground resume debouncing unchanged. No device measurement of initial readiness was available.

## Tests run

```sh
npx tsc --noEmit

npx eslint --max-warnings=0 \
  src/services/journal/journalTimelineReadModel.ts \
  src/services/journal/journalTimelineEnrichmentSession.ts \
  src/data/repositories/journal/JournalObserveQueries.ts \
  src/features/journal/hooks/useJournals.ts \
  src/services/budget/budgetReadService.ts \
  src/services/simulation/safeToSpendInputAcquisition.ts

node_modules/.bin/jest --runInBand \
  src/services/budget/__tests__/observeActiveBudgetUsages.test.ts \
  src/services/journal/__tests__/journalTimelinePagination.enrichment.test.ts \
  src/data/repositories/journal/__tests__/journalLedgerStamp.test.ts \
  src/features/app/hooks/__tests__/useAppForegroundMaintenance.test.ts \
  src/services/simulation/__tests__/SafeToSpendReadModel.test.ts \
  src/services/sync/__tests__/WorkplaceSyncWorker.test.ts \
  src/features/app/hooks/__tests__/useAppBootstrap.test.ts \
  src/hooks/__tests__/usePaginatedObservable.test.ts \
  src/features/journal/hooks/__tests__/useJournals.pagination.test.ts

node_modules/.bin/jest --runInBand --testMatch '**/performance-audit/journeys.bench.js'
```

**Results** — TypeScript and ESLint passed. The broader run passed 1,279 tests across 166 suites. A separate budget integration run also confirmed parity between batch and detail calculations for a child category with a refund and an out-of-period payment. The hook pagination test uses the actual read service and checks database request IDs and returned amounts. Both previously failing live account update tests passed after removing the shared global cache and switching away from queued subscriptions.

## Files touched (product)

- [journalTimelineEnrichmentSession.ts](../src/services/journal/journalTimelineEnrichmentSession.ts) — session cache + invalidation
- [safeToSpendInputAcquisition.ts](../src/services/simulation/safeToSpendInputAcquisition.ts) — ledger stamp + batched budget usages with passed budgets
- [budgetReadService.ts](../src/services/budget/budgetReadService.ts) — `observeActiveBudgetUsages` optional `activeBudgets`
- [journalTimelineReadModel.ts](../src/services/journal/journalTimelineReadModel.ts) — session-backed incremental enrichment
- [JournalObserveQueries.ts](../src/data/repositories/journal/JournalObserveQueries.ts) — stamp fetch/observe + SQL fallback derivation
- [reactiveWorkplaceObserves.ts](../src/services/reactive/reactiveWorkplaceObserves.ts) — shared stamp cache
- [ReactiveCacheCoordinator.ts](../src/services/reactive/ReactiveCacheCoordinator.ts) — namespace
- [useJournals.ts](../src/features/journal/hooks/useJournals.ts) — per-list session across page advances
- [useAppForegroundMaintenance.ts](../src/features/app/hooks/useAppForegroundMaintenance.ts)
- [useAppBootstrap.ts](../src/features/app/hooks/useAppBootstrap.ts)
- [WorkplaceSyncWorker.ts](../src/services/sync/WorkplaceSyncWorker.ts)

## Files touched (tests)

- New: `journalTimelineEnrichmentSession.ts` (covered via pagination tests), `useJournals.pagination.test.ts`
- New/updated: `observeActiveBudgetUsages.test.ts`, `journalTimelinePagination.enrichment.test.ts`, `journalLedgerStamp.test.ts`
- Updated: `SafeToSpendReadModel.test.ts`, `stsReadModelFixtures.ts`, `useAppForegroundMaintenance.test.ts`, `useAppBootstrap.test.ts`
