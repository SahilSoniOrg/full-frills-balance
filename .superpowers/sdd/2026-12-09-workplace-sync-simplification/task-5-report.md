# Task 5 report: Sync Services and Settings UI Cleanup

## Goal and result

Move sync services and Settings to the Phase 1–4 contracts. The typecheck is clean, and focused sync and Settings tests pass.

## Changes by brief item

1. **RPC contracts and IDs.** Removed incarnation fields and error classification from sync response types and parsers. Publish now uses the pending publish UUID as the cloud workplace ID. Push, pull, snapshot, audit, lifecycle, deletion, and restore RPCs use the cloud ID. Cloud account rows now match local state by `cloudWorkplaceId`.
2. **Publish retry and lock.** Publish uses `beginWorkplacePublish` for the in-memory write guard, persists only `pendingPublishId`, keeps it after transient errors, and reconciles retries through the same cloud ID and device identity. An idempotent retry does not compare the server's original counts with a newer local snapshot. Download passes the cloud ID explicitly into `commitDownloadedWorkplaceSnapshot` and uses the returned local ID for local effects, rebuilds, activation, and its result.
3. **Pull and push.** Pull applies `records` and `auditEvents` through `SyncPullApplyRepository` and advances with `nextAfterSeq`. Push envelopes contain no dependencies. Removed held-action and dependency revalidation loops. The outbox continues to select an ordered FIFO prefix.
4. **Lifecycle and auth.** Removed incarnation pause handling, retired-generation actions, and the unused `CloudAuthService.onAuthStateChange` method. Sign-out counts `pendingPublishId` state.
5. **Settings and copy.** Removed incarnation mismatch banners, recovery actions, subtitles, outcome notices, and copy. Added a distinct `publish` busy reason and a disabled “Publishing…” button label.
6. **Tests.** Updated service fixtures and contract assertions to use cloud IDs and record-based pulls. Added assertions for cloud ID minting, retry ID reuse, shared publish lock lifetime, download local ID, and the Settings publishing label. Inbox records remain device local.

## TDD evidence

- **RED sensitivity checks:** With the behavior temporarily disabled, the publish ID test failed with `Server returned mismatched publish response`; the lock test failed with `Expected: true / Received: false`; and the busy label test could not find the “Publishing…” button. Each production file was restored after its check. Excerpts are appended to `task-5-tests.log`.
- **GREEN:** The final focused run passed 12 suites and 65 tests. The focused command and full output are in `task-5-tests.log`.
- **Ruling:** Strict test-first chronology was not met. Production edits began before the new behavior tests were in place. The RED checks establish that the new tests detect those regressions, but they do not replace a test-first sequence.

## Typecheck

- Before: `bun run typecheck` reported 103 TypeScript errors in sync and Settings callers of retired contracts.
- After: `bun run typecheck` passed with 0 errors.

## Focused tests

Command:

```sh
bun run test --runInBand \
  src/services/sync/__tests__/CloudAuthService.test.ts \
  src/services/sync/__tests__/contracts.test.ts \
  src/services/sync/__tests__/WorkplaceSnapshotSyncService.test.ts \
  src/services/sync/__tests__/WorkplaceIncrementalSyncService.test.ts \
  src/services/sync/__tests__/WorkplaceConflictResolutionService.test.ts \
  src/services/sync/__tests__/WorkplaceCloudDeletionService.test.ts \
  src/services/sync/__tests__/CloudSignOutService.test.ts \
  src/services/sync/__tests__/WorkplaceSyncWorker.test.ts \
  src/features/settings/components/__tests__/CloudAccountView.test.tsx \
  src/features/settings/components/__tests__/WorkplaceSettingsView.test.tsx \
  src/features/settings/hooks/__tests__/useWorkplaceSettingsViewModel.test.ts \
  src/features/settings/utils/__tests__/syncOutcomeNotice.test.ts
```

Result: 12 suites passed, 65 tests passed, 0 snapshots. The full output is at `.superpowers/sdd/2026-12-09-workplace-sync-simplification/task-5-tests.log`.

## Files changed

Production: `src/services/sync/contracts.ts`, `syncClient.ts`, `CloudAuthService.ts`, `CloudSignOutService.ts`, `WorkplaceSnapshotSyncService.ts`, `WorkplaceIncrementalSyncService.ts`, `WorkplaceConflictResolutionService.ts`, `WorkplaceCloudDeletionService.ts`, `WorkplaceSyncWorker.ts`, `workplaceLifecycleStatus.ts`, and deletion of `incarnationPause.ts`.

Repository contract fix: `src/data/repositories/WorkplaceSnapshotRepository.ts` now accepts the explicit cloud ID when committing a downloaded snapshot.

Settings and copy: `src/features/settings/components/CloudAccountView.tsx`, `WorkplaceSettingsView.tsx`, `WorkplaceSyncStatusBanners.tsx`, `src/features/settings/hooks/useCloudAccountViewModel.ts`, `useWorkplaceSettingsViewModel.ts`, `src/features/settings/utils/formatSyncPausedSubtitle.ts`, `syncOutcomeNotice.ts`, `src/constants/copy/classic/domains/cloudAccountStrings.ts`, and `src/constants/copy/tones/friendlyCloudAccount.ts`.

Tests: `src/services/sync/__tests__/CloudAuthService.test.ts`, `CloudSignOutService.test.ts`, `WorkplaceCloudDeletionService.test.ts`, `WorkplaceConflictResolutionService.test.ts`, `WorkplaceIncrementalSyncService.test.ts`, `WorkplaceSnapshotSyncService.test.ts`, `WorkplaceSyncWorker.test.ts`, `contracts.test.ts`, `src/features/settings/components/__tests__/CloudAccountView.test.tsx`, `WorkplaceSettingsView.test.tsx`, and `src/features/settings/hooks/__tests__/useWorkplaceSettingsViewModel.test.ts`.

## Deviations and rulings

- Ruling: `commitDownloadedWorkplaceSnapshot` still derived `cloudWorkplaceId` from the local workplace payload. Task 5 requires the RPC cloud ID to be stored separately, so the repository accepts and persists an explicit cloud ID. This closes the deferred Task 4 mismatch.
- Ruling: Updated existing test fixtures beyond the initial Task 5 map because the project typecheck includes those tests and they still encoded removed response shapes and repository APIs.
- Ruling: Kept `SyncPullApplyRepository` and the domain/repository contracts unchanged except for the explicit downloaded cloud ID parameter. The landed Task 4 pull and pending-publish APIs already provide the required record and retry shapes.

## Remaining concerns

The requested behavior is implemented and the focused gate is green. The strict test-first chronology deviation above is the remaining process concern. The full Jest suite and Phase 7 verification commands were not run, as requested.

## Fix Round 1

Fixed C1 by filtering `workplace_sync_hints` with `cloudWorkplaceId`, while keeping channels and wake-up sync keyed by the local `workplaceId`. Fixed C2 by activating the local ID returned from `downloadCloudWorkplace`. Fixed I3 by resolving restore state by local ID first, then by `cloudWorkplaceId`; restore now clears the local pause and resumes sync with the local ID.

**TDD RED:** Before the production changes, the focused command failed all three new regressions. The Realtime filter used the local ID, download activation received the cloud ID, and restore left the local pause set. The failing output is in `task-5-fix1-tests.log`.

**GREEN:** The final focused run passed 4 suites and 22 tests. `bun run typecheck` passed. The log includes the full output and commands, including intermediate reruns while correcting the restore lookup and TypeScript nullability.

Focused command:

```sh
bun run test --runInBand \
  src/services/sync/__tests__/WorkplaceSyncWorker.test.ts \
  src/services/sync/__tests__/WorkplaceCloudDeletionService.test.ts \
  src/features/settings/components/__tests__/CloudAccountView.test.tsx \
  src/features/settings/hooks/__tests__/useCloudAccountViewModel.test.ts
```

Typecheck command: `bun run typecheck`.

Full output: `.superpowers/sdd/2026-12-09-workplace-sync-simplification/task-5-fix1-tests.log`.
