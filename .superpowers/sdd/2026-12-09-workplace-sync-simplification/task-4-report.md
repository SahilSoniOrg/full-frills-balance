# Task 4 — Sync Repositories & Snapshot Validation Reuse

## Delivered

- Added `syncEntityRegistry.ts` as the source of truth for the 11 supported sync entities, including payload decoding, aggregate reads/writes, child rows, and request keys. No inbox record is registered.
- Replaced outbox dependency/held scheduling with strict per-workplace FIFO. A conflicted or retry-delayed first pending action blocks later sequence numbers until resolved or eligible.
- Reworked sync state around `cloudWorkplaceId` and `pendingPublishId`; removed snapshot JSON/incarnation state and the retired repository methods.
- Changed pull apply to consume `{ records, auditEvents }`, apply incoming entities and audits, persist entity revisions/checkpoint, and detect conflicts with the earliest local writer.
- Added the sync snapshot adapter: shared `validateImportedData` checks run with import-only People constraints relaxed, plus explicit posted-journal balance and reversal-pair checks.
- Added a lightweight per-workplace publish-in-flight guard and used it in `AccountingWriteSession` to reject local writes during publish.
- Removed inbox serialization paths and updated affected repository tests and fixtures.

## Verification

See `task-4-tests.log`: 8 focused suites passed (30 tests). `git diff --check` passed. Full `bunx tsc --noEmit` reports 103 Phase 5 service/settings diagnostics from consumers of retired contracts; repository implementation files and sync fixtures had no diagnostics.

## Architecture decisions

The registry owns entity-specific behavior so dispatch does not grow another switch per repository. State stores identifiers and checkpoints only; published data is reconstructed from local aggregates. Conflict ordering follows sequence number, so state cannot silently skip over a blocked action. Validation reuses shared import checks while avoiding People-only import policy that is stricter than cloud-book validity.

## Phase 5 handoff

Migrate service and UI callers to the new repository APIs: `pendingPublishId` and publish guard lifecycle; `{ records, auditEvents }` pull pages; FIFO outbox without dependencies/held transitions; and the new snapshot validator. Remove old incarnation and pending-publish JSON expectations from their tests.

## Fix Round 1

### Changes

1. Pull pages now apply each accepted cloud record even when an outbox writer conflicts. Keep Cloud closes the conflict after local books already match the accepted payload.
2. Conflict state updates are deduplicated by outbox row ID, so one multi-write action gets one `prepareUpdate` per batch.
3. Snapshot validation checks duplicate People IDs and all People foreign keys while keeping import-only People policy relaxed. Journal and account currency precision keys are normalized, and precision includes journal currencies.
4. `AccountingWriteSession` checks publish locks against all candidate workplace targets before linked-workplace filtering. The test covers a settings write to an unlinked workplace.
5. Accepted replacement actions now update `replacementAcceptedSeq`, preserving Keep Mine outcome detection.
6. `recordPendingPublishError` is restored. It records the error without clearing `pendingPublishId`, and ignores stale expected IDs.
7. Publishing a fresh generation destroys old conflict rows and retires conflicted proposals with `LOCAL_ONLY_DIVERGENCE`. Those retired proposals no longer block the FIFO queue; other failed-validation actions still do.
8. Pull aggregate reads use the loaded root and child maps directly. Write construction indexes loaded rows and overlay children once per batch instead of scanning tables for each record.
9. A matching in-flight write echo at its next revision is applied without creating a false conflict. This also handles first revisions when `baseRevision` is null.
10. Added regression coverage for conflict application and Keep Cloud, multi-write conflicts, pull-after-push recovery, applied-row pruning, replacement acceptance, generation cleanup, publish locking, pending-publish errors, People integrity, reversals, and FX journals.

### Verification

- Command: `bunx jest src/data/repositories/__tests__/SyncPullApplyRepository.test.ts src/data/repositories/__tests__/SyncOutboxRepository.test.ts src/data/repositories/__tests__/AccountingWriteSession.test.ts src/data/repositories/__tests__/WorkplaceSyncStateRepository.test.ts src/services/import/__tests__/validateSyncSnapshot.test.ts --runInBand`
- Output: 5 suites passed, 17 tests passed, 0 snapshots.
- Full output: `task-4-fix1-tests.log`.
- `git diff --check` passed.
- `bun run typecheck` still reports 103 Phase 5 service/UI contract errors from the earlier repository refactor. It reports no errors in the files changed for this fix round.
