# Performance audit of interactive flows · 2027-01-01

**Performance readiness estimate 72/100.** This is a review judgment. The two largest issues are repeated reads from independently mounted views and recomputing entire collections for small changes. Primary flows have regression coverage, but native startup, frame timing and peak memory remain unmeasured. No critical correctness failure surfaced in this pass.

## How we looked for delays

1. [Scan source](scan-journeys.py) for observers, scheduling, lists, collection traversals and async calls. [Coverage](journey-coverage.csv) spans 1,731 files in 80 groups, including all 60 route files, app features, services, shared UI, data access and native modules. Counts include lexical matches in comments. This is triage, not proof of cost or a manual review of every file.
2. Trace the first useful result from route mount or input through subscriptions, database reads, projections and UI state. Check what restarts on navigation, edits, backgrounding and currency updates. Include multiple concurrent subscribers.
3. Use synthetic ledgers of increasing size. Count duplicate reads and changed row identities, time the first correct result, then exercise writes, workplace changes and missing data. Keep raw runs, including warm-up and noisy results.
4. Keep lifecycle and correctness guards. A proposed 400 ms scroll cooldown was removed because the existing in-flight guard already prevents overlapping loads and the timer can drop the next valid request.

## Local measurements

Milliseconds, median of three runs after one warm-up per size. Lower is better. The paired numbers show the working tree at audit entry and the final repeat. [Raw results](journey-runs.csv) also include an intermediate pass.

| Journey | 100 journals | 1,000 | 5,000 |
| --- | ---: | ---: | ---: |
| People, mount to 30 rows | 33 → 8 | 56 → 10 | 279 → 28 |
| Account parent eligibility, accounts already available | 13 → 7 | 35 → 8 | 155 → 38 |
| Safe to Spend and Accounts, both first results | 48 → 49 | 100 → 100 | 297 → 259 |
| Account dashboard after list | 14 → 9 | 13 → 12 | 36 → 29 |
| 30-day report overview | 43 → 26 | 68 → 67 | 121 → 105 |

The first two paths have direct evidence of removed work. People started 2, 2 and 3 reads respectively before the change and one at each size afterward. The last three are controls for contention and variability. The intermediate 1,000-journal report median reached 165 ms. Avoid attributing changes in these controls to a specific fix.

[Benchmark](journeys.bench.js) uses Jest, WatermelonDB's Loki adapter, a mocked workplace context, USD, 30 linked people and accounts, two legs per journal and fixed running balances. Hook readiness is sampled every 5 ms. Report and dashboard measurements stop at data readiness. The fixture bypasses posting and balance reconstruction. Native SQLite, rendering, networking and release startup can behave differently. No iOS simulator or Android emulator was available. The starting tree at c3aed637 already included uncommitted performance work, so a clean checkout of that commit is a different baseline.

Run from the project root with dependencies installed.

```sh
python3 performance-audit/scan-journeys.py > performance-audit/journey-coverage.csv
node_modules/.bin/jest --runInBand --testMatch '**/performance-audit/journeys.bench.js'
node_modules/.bin/jest --maxWorkers=2 --silent
node_modules/.bin/tsc --noEmit
```

The original harness used useAccountBalances(wp, accounts, 'USD') for eligibility and recorded peopleReads without asserting it. The current harness asserts one read and uses useAccountPostingCounts. No absolute time threshold runs in CI.

## Findings and changes

| Priority | User action and source | Evidence, change and tradeoff |
| --- | --- | --- |
| High | [People](../src/services/people/peopleReadService.ts) | Initial subscriptions repeated the view's own load. Listen for scoped writes, coalesce same-turn changes and read direct running balances. Global FX revisions still revalue the view. |
| High | [Create, edit or move accounts](../src/services/accounts/accountDerivedReads.ts) | Parent choices required a full balance tree and FX work. Read only active posting counts. Large histories can still require a scan on adapters without SQL. Unknown counts remain ineligible. |
| High | [Startup, resume and workplace switching](startup-followup.md) | Remove normal-launch update-gate workplace observation. Retain global workers across open workplace switches, track app open once and skip foreground maintenance after transient overlays. Startup sync and rebuilds still compete with initial reads. |
| High | [Bulk transaction editing](editor-followup.md) | At 100 rows, 25 edits replaced 2,475 unchanged sibling objects. Reuse projections for unchanged drafts with the same accounts and currency. Tests verified zero sibling replacements and a memoized card skipped rendering. |
| Medium | [Journal search](search-followup.md) | Commit text after 200 ms idle. Three quick changes produced one committed value. Existing results may stay visible briefly. Date, account and amount filters remain immediate. |
| Medium | [Forecast valuation](../src/services/simulation/safeToSpendInputAcquisition.ts) | Start balance and journal reads alongside FX requests, skip empty journal queries, wait for all before conversion. A controlled pending-rate test verifies ordering. |
| Medium | [Restore and sync validation](../src/services/import/assertAcyclicAccounts.ts) | Reuse the account index and stop at previously checked ancestors. Linear traversal uses a set of checked IDs. A 3,000-link chain and a separate cycle exercise both paths. |

## Remaining work, in order

1. **Immediate device validation.** Capture release cold start to usable dashboard, Accounts tab to rows, workplace switch and save to visible balance. Compare clean launch, pending rebuild and offline sync with the same ledger. Record median and p95 across repeated launches, SQLite spans, dropped frames and peak memory. Preserve update, lock and recovery gating.
2. **Near term.** The largest measured wait is concurrent forecast and Accounts. [Forecast inputs](../src/services/simulation/safeToSpendInputAcquisition.ts) observe full journal metadata and per-budget usage. Measure [budget fan-out](../src/services/budget/budgetReadService.ts) and retained [pager views](../src/features/navigation/PrimaryPagerNavigator.shared.tsx) before changing freshness, date rollover, planned payments or currency invalidation. Measure deep [journal pagination](../src/hooks/usePaginatedObservable.ts) as its expanding window repeats enrichment.
3. **Deferred until profiled.** Trace report drill-downs, [backup serialization](../src/services/export/nativeBackupExporter.ts), capture inbox, settings, onboarding, audit history and native widgets on device. These received static coverage or automated tests only. Backup tables currently run in sequence. Check peak memory before adding parallel reads. Preserve save feedback and integrity checks.
