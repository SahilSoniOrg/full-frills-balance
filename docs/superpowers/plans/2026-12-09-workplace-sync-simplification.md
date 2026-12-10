# Workplace Sync Simplification Implementation Plan

**Date:** 2026-12-09  
**Branch:** `feat/sync-compatibility-rollout-readiness` (unreleased relative to `origin/main`)  
**Goal:** Strip overengineering, unused abstractions, dead exports/methods, v1→v2 migration scars, and unnecessary sync complexity before release while preserving multi-user foundations (`workplace_memberships`, `acting_user_id`, `origin_device_id`) and aligning with existing codebase conventions.

## Locked-In Design Decisions

1. **Remove `incarnation_id` and retired-generation conflicts:** Mint a fresh `cloud_workplace_id` UUID on publish (and on republish after cloud expiry) and pass `state.cloudWorkplaceId` to all cloud RPCs instead of reusing the local `workplaces.id`. This structurally eliminates the expired-and-republished-same-ID collision case without `incarnation_id` plumbing.
2. **Replace `pending_publish_json` with a lightweight publish guard:** Remove the multi-MB serialized workplace JSON blob from `workplace_sync_states`. Block local writes to the workplace during the 1–2s `publish_workplace` RPC (explicit Settings action with busy state), and store only a lightweight `pending_publish_id` for crash/retry reconciliation via server-side idempotency on `(cloud_workplace_id, published_by_device_id)`.
3. **Keep multi-user foundations, fix N+1 SQL:** Retain `public.workplace_memberships` plus `acting_user_id` and `origin_device_id` on `audit_logs`, `workplace_records`, and `workplace_audit_events`. Replace the N+1 `FOR v_audit` loop of 3 `NOT EXISTS` queries per audit event in `publish_workplace` with a single set-based SQL check.
4. **Delete `workplace_conflict_receipts` and `workplace_sync_events`:**
   - Drop `sync_internal.workplace_conflict_receipts` (conflicts stay client-local; retrying a conflicting `action_id` re-checks `workplace_records.revision` and returns fresh server state).
   - Drop `public.workplace_sync_events` and the `emit_workplace_sync_hint` trigger/function. Pull incremental changes directly from `public.workplace_records` and `public.workplace_audit_events` where `server_seq > p_after_seq`. Keep a minimal `sync_internal.applied_actions` table solely for push idempotency, and upsert `public.workplace_sync_hints` directly inside `push_workplace_actions`.
5. **Unify entity dispatch and simplify wire decoding:** Collapse the 7 parallel entity `switch` files into a single declarative `syncEntityRegistry.ts`. Drop runtime re-validation on `encode` (rely on TypeScript types for local models) and use compact, zero-dependency declarative decoders at the untrusted wire `decode` boundary. Reuse `src/services/import/validateImportedData.ts` for downloaded snapshot validation instead of maintaining `workplaceSnapshotIntegrity.ts`.
6. **Replace distributed dependency DAG with strict FIFO per workplace:** Drop `dependencies` arrays, server `rejected_dependency` / `MISSING_DEPENDENCY`, and client `held` state/revalidation loops. Push outbox actions in `sequence_num` order per workplace; when an action conflicts, pause subsequent actions for that workplace until resolved.
7. **Keep `TransactionInboxRecord` device-local:** Remove `inbox_record` from sync (including email-scrubbing special cases). Approved/posted inbox items become `Journal` records and sync normally.
8. **Clean migrations and codebase conventions:** Collapse unreleased sync schema changes into a single clean local v42 migration and a single clean Supabase migration, remove v1→v2 defensive scars, and delete all unused public methods, unused exports, and thin pass-through shims.

## Backend SQL Delete / Replace Summary

| Backend piece (`supabase/migrations/20261212000000_workplace_sync.sql`) | Action | Replacement / rationale |
| :--- | :--- | :--- |
| `incarnation_id` columns, RPC params & checks | **Delete** | Mint a fresh `cloud_workplace_id` UUID on publish/republish. |
| `sync_internal.workplace_conflict_receipts` | **Delete** | Re-check `workplace_records.revision` on retry; conflicts stay local. |
| `public.workplace_sync_events` & `emit_workplace_sync_hint` trigger | **Delete** | Pull directly from `workplace_records` + `workplace_audit_events` where `server_seq > p_after_seq`; upsert `workplace_sync_hints` inside `push_workplace_actions`. |
| `dependencies` / `rejected_dependency` in `push_workplace_actions` | **Delete** | Client pushes strictly FIFO by `sequence_num` per workplace. |
| `inbox_record` entity handling | **Delete** | Keep `TransactionInboxRecord` device-local until posted as a `Journal`. |
| N+1 `FOR` loop on audit events in `publish_workplace` | **Replace** | Single set-based SQL validation query. |
| `sync_internal.applied_actions` | **Add (minimal)** | `(workplace_id, action_id, server_seq, server_accepted_at_ms, acting_user_id, new_revisions_json, accepted_audit_ids_json)` for push idempotency only. |
| `workplace_memberships`, `acting_user_id`, `origin_device_id` | **Keep** | Needed for upcoming multi-user workplace access. |

## Phase 1: Backend SQL Simplification

**File:** `supabase/migrations/20261212000000_workplace_sync.sql`

- [ ] Remove `incarnation_id` from `public.workplaces`.
- [ ] Remove `p_incarnation_id` / `p_expected_incarnation_id` parameters, `WORKPLACE_INCARNATION_MISMATCH` checks, and `incarnationId` response fields from:
  - `list_cloud_workplaces`
  - `request_workplace_deletion`
  - `get_workplace_lifecycle_status`
  - `restore_workplace`
  - `publish_workplace`
  - `get_workplace_snapshot`
  - `get_workplace_audit_page`
  - `push_workplace_actions`
  - `pull_workplace_changes`
- [ ] Drop `sync_internal.workplace_conflict_receipts`, `public.workplace_sync_events`, and `sync_internal.emit_workplace_sync_hint` (function + trigger).
- [ ] Create `sync_internal.applied_actions`:
  - Columns: `workplace_id`, `action_id`, `server_seq`, `server_accepted_at_ms`, `acting_user_id`, `new_revisions_json`, `accepted_audit_ids_json`, `created_at`.
  - Primary key: `(workplace_id, action_id)`.
- [ ] Update `push_workplace_actions`:
  - Check `sync_internal.applied_actions` for `duplicate_idempotent` retries.
  - Remove `dependencies` validation, `INVALID_DEPENDENCY_KEY`, `v_missing_dependency`, and `rejected_dependency` / `MISSING_DEPENDENCY`.
  - Remove conflict receipt lookup/insert.
  - Insert into `sync_internal.applied_actions` for each applied action.
  - Upsert `public.workplace_sync_hints (workplace_id, server_seq)` directly when `v_current_checkpoint` advances.
- [ ] Rewrite `pull_workplace_changes` to query `public.workplace_records` (`server_seq > v_after_seq`) and `public.workplace_audit_events` (`server_seq > v_after_seq`) directly, returning `{ workplaceId, checkpoint, hasMore, records, auditEvents, nextAfterSeq }`.
- [ ] Replace the per-row `FOR v_audit` validation loop in `publish_workplace` with a single set-based SQL check.
- [ ] Update `revoke` / `grant execute` function signatures to match the simplified RPC parameter lists.
- [ ] Clean up `workplace-sync.v2` header/comment scars.

**Gate:** `bun run check:sync-migrations`

## Phase 2: Local Schema (v42) & WatermelonDB Models

**Files:**
- `src/data/database/workplaceSyncSchema.ts`
- `src/data/database/migrations.ts`
- `src/data/models/WorkplaceSyncState.ts`
- `src/data/models/SyncOutboxAction.ts`
- `src/data/models/SyncConflict.ts`
- `src/data/database/__tests__/workplaceSyncSchema.test.ts`
- `src/data/database/__tests__/migrations.test.ts`

- [ ] In `workplaceSyncSchema.ts`, update `workplace_sync_states`:
  - Remove `cloud_incarnation_id` and `pending_publish_json`.
  - Add `{ name: 'pending_publish_id', type: 'string', isOptional: true }`.
- [ ] Verify `migrations.ts` v42 remains a single clean migration using `SYNC_TABLES` + `audit_logs` (`acting_user_id`, `origin_device_id`).
- [ ] Update `WorkplaceSyncState.ts` `@field` definitions to drop `cloudIncarnationId` / `pendingPublishJson` and add `pendingPublishId`.
- [ ] Update `workplaceSyncSchema.test.ts` and `migrations.test.ts`.

## Phase 3: Sync Domain Consolidation

**Directory:** `src/domain/sync/`

- [ ] Delete `src/domain/sync/pendingPublish.ts` and its unit tests.
- [ ] Delete `src/domain/sync/workplaceSnapshotIntegrity.ts` and its unit tests (replaced by `validateImportedData.ts` in Phase 4).
- [ ] Remove `inbox_record` from `keys.ts`, `records.ts`, `actions.ts`, and any inbox/email-scrubbing helpers.
- [ ] Simplify `outboxState.ts` and `actions.ts`:
  - Remove `held` status, `dependencies`, and `MISSING_DEPENDENCY`.
- [ ] Simplify `wire.ts` and `conflictTypes.ts`:
  - Remove `incarnationId`, `rejected_dependency`, `duplicate_conflict`, and `RETIRED_GENERATION_CONFLICT_MESSAGE` / retired-generation conflict reason.
  - Update pull wire types to `{ workplaceId, checkpoint, hasMore, records, auditEvents, nextAfterSeq }`.
- [ ] Slim `recordCodec.ts` and `records.ts`:
  - Remove runtime re-validation on `encode` (rely on TypeScript types for local WatermelonDB models).
  - Keep compact, declarative decode-only boundary validation for untrusted wire payloads.
- [ ] Remove unused domain exports (`parseSyncRecordWrite`, `SyncRecordWriteFor`, `SyncAppliedActionResult`, `SyncConflictActionResult`, `SyncDuplicateAppliedActionResult`, `SyncDuplicateConflictActionResult`, `SyncRejectedDependencyActionResult`, `SyncPushActionsResponse`, `SyncAcceptedWrite`, `SyncValueCodec`, `SyncFieldTable`, `SyncRecordFor`, `SyncOccurrenceCursorInput`, `SyncOccurrenceConvergence`, `arePostedOccurrenceEntriesEquivalent`, `isOccurrenceDiverged`, `mergeOccurrenceEvidence`, `PendingPublishRecordEntry`, `PendingPublishAuditEntry`, etc.).

## Phase 4: Sync Repositories & Snapshot Validation Reuse

**Directory:** `src/data/repositories/`

- [ ] Create `src/data/repositories/syncEntityRegistry.ts` as the single declarative registry for all synced entity types (excluding `inbox_record`), defining table/child tables, `readAggregate`, `writeAggregate`, and `decodePayload`.
- [ ] Refactor and consolidate the 7 parallel entity-switch files to dispatch through `syncEntityRegistry.ts`:
  - `syncAggregateRecords.ts`
  - `syncWriteSetBuilder.ts`
  - `syncEntityStore.ts`
  - `syncRecordWriters.ts`
  - `applySyncEntityBundle.ts`
  - `SyncPullApplyRepository.ts`
  - `SyncConflictRepository.ts`
  - Merge thin redundant wrappers where appropriate.
- [ ] Update `SyncPullApplyRepository.ts` to apply `{ records, auditEvents }` directly and advance `sync_entity_revisions` + `last_accepted_checkpoint`.
- [ ] Simplify `SyncOutboxRepository.ts` to strict FIFO per workplace:
  - Remove `dependencies`, `held` state transitions, and unused methods (`countPendingActions`, `discardActions`, `releaseHeld`).
  - Ensure a conflicted action blocks subsequent `sequence_num` actions for that workplace until resolved.
- [ ] Simplify `WorkplaceSyncStateRepository.ts`:
  - Replace `cloudIncarnationId` / `pendingPublishJson` with `cloudWorkplaceId` + `pendingPublishId`.
  - Delete unused methods: `findCloudLinkedWorkplaceIds`, `findPendingPublishState`, `listPendingPublishStates`, `prepareAcceptedStateForExisting`, `preparePublishedState`, `upsertExistingState`.
- [ ] Simplify `WorkplaceSnapshotRepository.ts`:
  - Delete unused `readLocalWorkplaceSnapshot`.
  - Replace `workplaceSnapshotIntegrity.ts` usage with `src/services/import/validateImportedData.ts`.
- [ ] Update `AccountingWriteSession.ts`:
  - Remove `pending_publish_json` outbox capture check and replace with a lightweight in-flight publish write guard.

## Phase 5: Sync Services & Settings UI Cleanup

**Directories:** `src/services/sync/`, `src/features/settings/`, `src/constants/copy/`

- [ ] Delete `src/services/sync/incarnationPause.ts`.
- [ ] Update `contracts.ts` and `syncClient.ts`:
  - Align all RPC signatures and payloads with Phase 1 (no `incarnationId`, no `dependencies`, no `rejected_dependency`, record-based `pull_workplace_changes`).
  - Pass `state.cloudWorkplaceId` (not local `workplaceId`) to all cloud RPCs.
- [ ] Remove unused `CloudAuthService.onAuthStateChange()`.
- [ ] Simplify `WorkplaceSnapshotSyncService.ts`:
  - Mint a fresh `cloudWorkplaceId` UUID on publish/republish.
  - Hold an in-memory publish lock for the workplace during the RPC, persist `pendingPublishId`, and reconcile on retry using `cloudWorkplaceId`.
- [ ] Simplify `WorkplaceIncrementalSyncService.ts`, `WorkplaceConflictResolutionService.ts`, `WorkplaceCloudDeletionService.ts`, `WorkplaceSyncWorker.ts`, and `workplaceLifecycleStatus.ts`:
  - Remove all `incarnation_id` mismatch / pause handling and retired-generation conflict paths.
  - Remove `MISSING_DEPENDENCY` / `held` revalidation loops.
  - Consume record-based pull responses directly.
- [ ] Clean up Settings UI & copy:
  - Remove retired-generation conflict copy and `incarnation_mismatch` banners from `syncConflictPresentation.ts`, `formatSyncPausedSubtitle.ts`, `WorkplaceSyncStatusBanners.tsx`, `useSyncConflictsViewModel.ts`, `SyncConflictsView.tsx`, `classic/domains/syncConflictsStrings.ts`, and `tones/friendlySyncConflicts.ts`.
  - Ensure `useCloudAccountViewModel.ts` / `CloudAccountView.tsx` shows a clear publishing busy state while `publish_workplace` runs.

## Phase 6: Dead Code, Unused Exports & Convention Sweep

- [ ] Remove all remaining unused production exports across `src/domain/sync`, `src/data/repositories`, `src/services/sync`, and `src/features/settings` (including `SyncLoadRequest`, `fetchByIds`, `fetchByField`, `SupabaseConfig`, `PublishWorkplaceResponse`, `GetWorkplaceAuditPageResponse`, `SyncConflictStatus`, `StoredConflictReason`, `KeepMinePersistenceResult`, `SyncOutboxWorkplaceContext`, `BeginLocalPublishResult`, `WorkplaceSyncStatePatch`, `PendingPublishStateEntry`, `ApplySyncRecordsResult`, `presentFailedSyncAction`, `AppliedWorkplaceLifecycle`).
- [ ] Trim redundant pass-through re-exports in `src/services/sync/index.ts`.
- [ ] Confirm repository/service boundaries, naming, and error handling match existing codebase conventions (`bun run check:architecture`).

## Phase 7: Verification Scripts, Tests & Full CI Gate

- [ ] Update `scripts/sync/checks/`:
  - `05-opaque-records.mjs`: Delete the 39-entry v1 `forbiddenSqlSymbols` blacklist; keep meaningful opaque-record invariants.
  - `07-protocol-realtime.mjs`: Update RPC parameter assertions and verify `workplace_sync_hints` realtime emission from `push_workplace_actions`.
  - `01-identity-access.mjs`, `02-snapshots.mjs`, `03-incremental-sync.mjs`, `04-conflicts.mjs`, `06-cloud-deletion.mjs`, `context.mjs`: Update for fresh `cloud_workplace_id` on republish, direct record-based pull, FIFO conflict behavior, and removal of `incarnation_id`, `workplace_conflict_receipts`, and `rejected_dependency`.
- [ ] Update `src/testing/syncFixtures.ts` (drop `inbox_record`, `incarnationId`, `dependencies`, `pendingPublish`).
- [ ] Update unit tests across `src/domain/sync/__tests__/`, `src/data/repositories/__tests__/`, `src/services/sync/__tests__/`, and `src/features/settings/**/__tests__/`.
- [ ] Update `e2e/web/specs/workplace-sync.spec.ts`.
- [ ] Run full verification gates:
  - `bun run verify` (`check:architecture`, `check:privacy-policy`, `check:sync-migrations`, `typecheck`, `test:ci`, `lint`)
  - `bun run verify:sync-local`
  - `bun run typecheck:e2e:web`
