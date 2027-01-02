# Startup, Resume, Sync & Maintenance Contention Follow-up

Scope: `src/features/app` audit and targeted, safe fixes preserving all prior workspace edits. No commits, no device runtime profiling.

## Findings & Changes Implemented

1. **Workplace switch remounted global maintenance & sync workers**
   - Evidence: `RootLayout.tsx` mounted `<WorkplaceBootstrap />` (calling `useAppForegroundMaintenance()`) inside `<LaunchCoordinatorContent>` children, which `LaunchCoordinator.tsx` renders inside `<WorkplaceProvider key={state.workplaceId}>`. Switching workplaces (`A -> B`) unmounted and remounted `useAppForegroundMaintenance()`:
     - `rebuildQueueService.stop()` aborted any in-flight durable rebuild, then `start()` + immediate `flush()` restarted legacy MMKV import and pending intent scans.
     - `workplaceSyncWorker.stop()` tore down listeners, retry/hint timers, and every Realtime channel across all workplaces, set `stopping = true`, and awaited in-flight catch-ups asynchronously — while the remount immediately called `workplaceSyncWorker.start()`, flipping `stopping = false` and firing a full `catchUpAll('startup')` across all workplaces.
   - Change: Added `sessionChildren?: React.ReactNode` to `LaunchCoordinatorContent` (matching existing `gateChildren`), rendered as a sibling of `<WorkplaceProvider key={state.workplaceId}>` inside the `state.kind === 'open' && !pendingDeletionId` branch. Moved `useAppForegroundMaintenance()` into `<AppSessionMaintenance />` passed via `sessionChildren` from `RootLayout.tsx`. Reset, restart-required, active-workplace deletion, picker, and setup gating are unchanged.

2. **`useAppBootstrap` re-ran app-open analytics on every workplace switch**
   - Evidence: `didTrackAppOpen` was a per-mount `useRef(false)` inside `useAppBootstrap`, which remounts inside `<WorkplaceProvider key={state.workplaceId}>`. Each workplace switch re-executed `analytics.delayedInitializePostHog()`, `analytics.identify()`, `analytics.track('app_opened')`, and `analytics.flush()`.
   - Change: Replaced `didTrackAppOpen` ref with a module-level `hasTrackedAppOpenThisLaunch` guard (plus `resetAppOpenTrackingForTests()`, matching `purgeLocalAiCachesOnce`).

3. **`useAppForegroundMaintenance` fired full resume maintenance on transient `inactive -> active`**
   - Evidence: `prev.match(/inactive|background/) && nextState === 'active'` treated transient iOS overlays (Control Center, Notification Center, Face ID prompt, permission alerts) as full background resumes, triggering `analytics.onAppForeground()` without a paired `onAppBackground()` plus the 500ms maintenance storm (`rebuildQueueService.flush`, `snapshotService.retryPendingCleanup`, `widgetProjectionService.recoverPendingCleanup`, Android `automaticSmsImportService.processPending`, `shortcutSmsIntakeService.process`).
   - Change: Track `wentToBackgroundRef` (initialized from `AppState.currentState === 'background'`, set `true` when entering `'background'`, cleared when returning `'active'`). Preserves both `background -> active` and iOS's `background -> inactive -> active` resume paths while skipping transient `active -> inactive -> active`.

4. **`UpdateGate` eagerly subscribed to all workplaces on every cold launch**
   - Evidence: `UpdateGate.tsx` ran `workplaceService.observeAllWorkplaces()` unconditionally on mount above `LaunchCoordinatorContent`, duplicating `LaunchCoordinator`'s discovery query and keeping a second live table observer open on all normal launches (`access === 'checking' | 'allowed'`). `workplaces` is only consumed inside the `access === 'required' && Boolean(state.policy)` backup export flow.
   - Change: Gated the observable on `needsWorkplaces = state.access === 'required' && Boolean(state.policy)`, returning `EMPTY` otherwise.

## Verification

- `bun run test -- --watchAll=false src/features/app`: **24/24 suites passed, 125/125 tests passed** (18.379 s).
- `eslint --max-warnings=0` on all 9 modified/added files: passed (0 errors, 0 warnings).
- `bun run typecheck`: 0 errors in our files after removing the unused `React` import in `launchCoordinatorSession.test.tsx`. Pre-existing unrelated errors in `src/features/journal/list/hooks/__tests__/useDebouncedJournalListSearchText.test.ts` (10) and `src/services/people/peopleReadService.ts` (1) left untouched.

## Residual Risks & Deferred Contention Opportunities

- **Cold-start concurrency (deferred, outside minimal fix):** Immediately after `LaunchCoordinator` resolves `'open'` (even before `isAppReady`), `useAppBootstrap` fires `accountQueries.findAll` + `exchangeRateService.refreshSpotBasesInBackground` and `useAppForegroundMaintenance` fires `rebuildQueueService.flush()` + `workplaceSyncWorker.start()` (`catchUpAll('startup')`), overlapping with `EarlyBootstrap` (`useInstallationChecks` -> possible `catchUpAll('manual')`, `useFonts`, cleanup retries) and `UpdateGate` network checks. Consider a shared startup coordinator or single-flight gating for startup `catchUpAll` after measuring on device.
- **`WorkplaceSyncWorker.stop()`/`start()` generation safety:** Although moving `useAppForegroundMaintenance()` out of keyed `<WorkplaceProvider>` eliminates workplace-switch churn, rapid open/picker/open transitions could still overlap an older `stop()`'s async `finally { this.stopping = false }` with a newer `start()`. Worth guarding with a lifecycle epoch in a follow-up touching `WorkplaceSyncWorker.ts`.
- **`useAppBootstrap` stabilization tasks on workplace switch:** Device/app-wide tasks inside the 3s delayed batch (`sharingService.init`, `notificationService.scheduleReminder`, `automaticSmsImportService.synchronizeOnAppStart`, `currencyInitService.initialize`, `currencyReadService.getAllPrecisions`, `cleanupGhostWorkplaces`, `smsPrivacyService.cleanupLegacyContent`) still re-run after workplace switches.
- **Transient `inactive -> active` in other hooks:** `WorkplaceSyncWorker.ts`, `UpdateGate.tsx`, and `useGmailCaptureLifecycle.ts` still react to `inactive -> active`; `useInstallationChecks.ts` is explicitly tested for direct `'active'` events. Evaluating background-only resume semantics there requires checking each service's freshness/cooldown contract.
- **No device timing measurements:** Runtime impact (cold-start TTI, JS thread contention, SQLite lock wait, network overlap) was not measured in this environment (no device work).
