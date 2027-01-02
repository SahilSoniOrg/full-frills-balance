# Launch audit · 2027-01-02

The highest priority is a recovery bug. A workplace discovery failure can leave Retry behind the splash forever. On successful launches the most useful next measurement is the gap between the first screen and the first usable result. The current timers miss parts of that gap.

Reviewed the working tree based on `e26f1691`, including React Native 0.88.1 and Expo 58. No runtime changes. No Android device or iOS simulator was available. All times below are local measurements with synthetic data. None establishes phone launch time or a speedup on a device.

## What blocks launch

1. Android registers 14 fonts in [MainApplication](../android/app/src/main/java/in/sahilsoni/fullfrillsbalance/MainApplication.kt#L34) before loading React Native. ReactFontManager calls ResourcesCompat.getFont synchronously. The TTF resources total 2,479,676 bytes. The [native JS font loader](../src/services/fonts/fontAssets.native.ts) simply resolves, so a short JS font timer cannot rule out this cost. Trace the native calls before changing font registration. The app already uses [Expo font embedding](https://docs.expo.dev/develop/user-interface/fonts/).
2. [Entry](../index.js) holds the splash, registers headless work, installs Quick Crypto, starts Sentry and runs the router. I inspected the Android production Metro export with bytecode disabled for readability. Despite native release inline requires, the [PostHog import](../src/services/analytics/analyticsService.ts#L13) runs during analytics module evaluation before the router. Its entry enumerates 11 direct modules, including hooks, surveys and the provider. These 12 factories total 71,643 minified bytes, excluding transitive dependencies. Client construction happens [when the app becomes ready](../src/features/app/hooks/useAppBootstrap.ts#L91), before a dashboard frame is guaranteed. Test moving the runtime require inside the enabled branch while preserving early Sentry, event ordering and headless behavior. Bundle bytes alone do not measure CPU time. See [React Native’s loading guide](https://reactnative.dev/docs/optimizing-javascript-loading).
3. [AppReadyProvider](../src/contexts/app-shell/AppReadyProvider.tsx#L32) waits for device preferences and then all workplace settings. Only then can [discovery](../src/features/app/LaunchCoordinator.tsx#L146) start another all-workplace read and check legacy currency. A missing active row can require a further lookup. A valid local workplace can open while cloud auth is still pending. [UpdateGate](../src/features/app/UpdateGate.tsx#L181) also passes children through while checking.
4. [Bootstrap](../src/features/app/hooks/useAppBootstrap.ts#L60) sets data hydrated immediately. This describes the workplace shell. It gives no assurance of balances, journals or Safe to Spend. The three-second maintenance batch runs later. Rebuild, sync and FX use idle callbacks, which can still compete with first-screen work.
5. [RootIndexScreen](../src/features/app/RootIndexScreen.tsx#L28) waits for its own initial URL before redirecting. Recovery, widget tracking and widget routing each read it too. The focused root can hold the splash indefinitely if that promise never settles. Expo Router's installed Android helper races its own read against 150 ms. That guard does not cover the app's independent read. Test a shared launch-scoped read with a bounded fallback and explicit handling for late recovery and workplace links. Never log URL contents.

## Splash and telemetry findings

**Error screen can stay covered.** [LaunchCoordinator](../src/features/app/LaunchCoordinator.tsx#L668) renders an error and Retry, but [SplashOrchestrator](../src/features/app/RootLayout.tsx#L212) maps error to loading. [The predicate](../src/features/app/splashHandoff.ts#L85) always refuses loading. An isolated Jest probe used the current orchestrator function with ready UI, measured insets, no root hold, no books hydration and a mocked hide call. Advancing fake timers 10 seconds gave zero calls for loading and error and one each for picker and setup. This is a code-path reproduction. The native overlay itself was not observed. Treat a rendered error as a gate, keep the loading guard and verify that Retry works after a failed query.

**The hold can arrive late.** In six of seven measured web reloads, the first hide resolved before the focused index acquired its hold. The hold then released and triggered a second hide. The first hide preceded digits in Safe to Spend by a median **413 ms** across all seven runs. This establishes an ordering risk in the shared code. Web has asynchronous route chunks and a no-op splash. A native trace is needed to tell whether a blank frame is visible there. Test destination layout readiness for the normal root redirect, with separate paths for gates, lock and direct links. An unconditional wait for the dashboard would strand other entry points.

**Cold-start metrics are misleading.**

- [Splash time](../src/features/app/RootLayout.tsx#L250) is raw performance.now(). [React Native's clock](https://reactnative.dev/docs/global-performance) uses a system boot origin. Subtract a validated rnStartupTiming.startTime for a runtime-relative interval, or an early JS entry mark as a separately named fallback. Expo hideAsync calls hide and resolves without waiting for the screen to draw.
- [First paint](../src/features/dashboard/screens/DashboardScreen.tsx#L30) starts after the router require and ends in a focus effect. The first dashboard visit can happen well after setup or a deep link. [Dashboard.FullyReady](../src/features/dashboard/hooks/useDashboardViewModel.ts#L227) can accept a cached snapshot and never fires for a valid empty journal. Record shell layout, first usable cached or empty state and first live result separately.
- [Production log sanitization](../src/services/observability/privacy/diagnostics.ts#L104) drops numbers from the current Boot, Startup, Fonts and Splash messages. Keep sanitization intact. Use fixed, numeric-only performance messages that already pass the filter. [Analytics](../src/services/analytics/analyticsService.ts#L221) also drops events before PostHog exists, including setup or picker launches without an open workplace. Headless SMS launches can start the runtime before a user opens the app.

## Measurements

[Raw runs](boot-runs.jsonl) include warm-up iteration zero, excluded from all medians. Linux ARM64, Node 22.23.4. Read times are milliseconds.

### Dashboard data

[Benchmark](boot.bench.js) with 30 USD cash accounts, two transactions per posted journal and cleared reactive caches. Two processes, six paired runs per size per process, alternating order. The concurrent case starts the Accounts observable immediately. This models the [pager activating Accounts](../src/features/navigation/PrimaryPagerNavigator.shared.tsx#L278) as a prepared neighbor even before the neighbor screen mounts. The last column is the median within-pair difference.

| Journals | First ready forecast alone | Existing projection trace alone | Forecast with Accounts | Paired increase |
|---:|---:|---:|---:|---:|
| 100 | 24.0 | 5.5 | 26.4 | 2.5 |
| 1,000 | 66.3 | 10.5 | 71.5 | 4.7 |
| 5,000 | 217.1 | 10.0 | 230.7 | 14.6 |

The [projection trace](../src/services/simulation/safeToSpendDashboardProjection.ts#L292) begins after [input acquisition](../src/services/simulation/safeToSpendInputAcquisition.ts#L341). The difference includes reads, scheduling and publication. Loki falls back to processing transaction and journal models when SQL is unavailable. Measure from subscription to first correct result before tuning simulation. Test delaying the Accounts subscription until dashboard content appears and check first-swipe latency as a countermeasure.

### Local settings

Every repeated hydration wrote all populated settings back through [WorkplacePreferencesStore](../src/services/preferences/WorkplacePreferencesStore.ts#L42), including unchanged values after legacy backfill. One small workplace took 0.34 ms, ten took 0.41 ms. Ten with 500 description defaults each took **13.11 ms** and wrote 118,940 ASCII bytes in ten calls each pass. This stress case includes parsing and normalization. Jest uses an in-memory MMKV substitute. Consider skipping identical writes while preserving device-only fields, change notifications and repair of stale storage.

### SQLite cross-check

[Benchmark](boot-sql.bench.js) runs the repository queries against the current WatermelonDB schema and indexes in Node SQLite 3.53.4. Twelve measured iterations per size, warm in-memory data, 30 active accounts, ten journals per day. Includes SQL preparation and repository result handling. Excludes file I/O, native JSI, general history reads, rendering and competing writers.

| Journals | Ledger stamp | Latest evidence | Accounts month and balances |
|---:|---:|---:|---:|
| 100 | 0.17 | 0.88 | 1.03 |
| 1,000 | 0.31 | 1.02 | 1.77 |
| 5,000 | 0.97 | 1.03 | 1.78 |
| 25,000 | 4.31 | 1.13 | 1.97 |

Only the ledger stamp showed substantial growth here. The fixture favors the recent-history lookup because all accounts have recent activity. These results do not support assigning the full Loki delay to native SQL.

### Web ordering check

[Raw timings](boot-web.csv) are from a minified Expo web E2E export. Playwright seeded the onboarded profile once, then navigated to the bare root in the same Chromium context with local assets and external traffic blocked. Temporary marks in the exported JS recorded preferences, hold and hide events. A MutationObserver recorded the dashboard element and the first numeric amount. Those digits may be cached. Seven reloads after one warm-up gave medians of 425 ms at router return, 746 ms at preferences ready, 815 ms at the first hide resolution and 1,209 ms at dashboard insertion. The 413 ms gap is the median of per-run differences. Browser loading and test harness overhead are included.

## Verification and next device run

Run the two benchmarks separately from the repository root with Node 22.13+ and no simultaneous builds.

```sh
node_modules/.bin/jest --runInBand --testMatch '**/performance-audit/boot.bench.js'
node_modules/.bin/jest --runInBand --testMatch '**/performance-audit/boot-sql.bench.js'
```

The six existing launch, splash, routing, update and bootstrap suites passed all 46 tests. Both benchmark suites passed all 10 cases. No app build was published.

For the next release-device profile, capture process start, runtime start, bundle entry, router return, preferences, discovery, destination layout, splash release and a usable screen. Separate clean install, returning user, locked, offline, deep link and background-prestarted processes. Compare repeated cold starts on the same phone and fixture, including first swipe. Use [Android initial and full display](https://developer.android.com/topic/performance/issues/launch-time) and [Shopify's interactive render criterion](https://shopify.github.io/react-native-performance/docs/fundamentals/measuring-render-times/) to keep the first visible frame distinct from a screen that responds to input. [Shopify's app performance study](https://shopify.engineering/improving-shopify-app-s-performance) also supports profiling native startup work and checking cache hits.
