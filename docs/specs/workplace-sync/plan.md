# Phase 1 Workplace sync work plan

This plan turns the [Phase 1 spec](spec.md) into reviewable implementation units. It assumes plaintext cloud sync with explicit disclosure, one User owning each cloud Workplace, offline edits, automatic sync, per-Device pause, all synced entities using one conflict mechanism, and a full local Factory Reset on sign-out.

## Current implementation status

This status reflects repository evidence reviewed on 2026-12-04. Code present in the working tree counts as implemented locally, not as shipped or verified. The verification boxes below remain open unless someone records passing evidence. Supabase hosting and deployed migrations were not verified.

| PR | Status | Implemented evidence | Still needed |
| --- | --- | --- | --- |
| 1. Freeze the sync contract | **Mostly done** | `contract.md`, contract types, allowlisted serializers, and a runtime validator exist. Fixed `account_matchers.definitionJson` structured validation; 16 validator tests pass. | Live local/staging round-trip and performance checks remain unverified. |
| 2. Supabase identity and access | **Partial** | Local Supabase config and identity/access migration exist. The app can authenticate, enroll a Device, list Workplaces, and authorize Workplace access. The local RPC verification passed after applying the migration with Supabase CLI 3.5.0. | Deploy the migration to staging. Record hosted cross-User denial and latency evidence. |
| 3. Local outbox and checkpoints | **Partial** | Sync state/outbox/revision tables and atomic staging cover current incremental action writers. Focused outbox and `WorkplaceSettingsRepository` unit tests pass. | Verify restart, retry, and migration behavior live, and persist conflict proposals in PR 6. File restore does not replay outbox actions; PR 4 handles restored Workplaces as new publishes. |
| 4. Publish and download | **Local live checks passed; staging and performance pending** | Additive migration `20261204000000_workplace_snapshots.sql` (cloud book tables, RLS, staged publish RPCs, consistent download RPC), `WorkplaceSnapshotRepository`, `WorkplaceSnapshotSyncService`, `workplaceSnapshotIntegrity`, `pendingPublishStore`, and gated Cloud Account publish/download UI with plaintext disclosure and privacy policy link. Local config validation and `scripts/sync/verify-local.mjs` pass with Supabase CLI 3.5.0. Focused tests, `tsc --noEmit`, and ESLint pass. | Deploy migrations to hosted staging, run hosted publish/download checks and performance baselines, and lift the real-user upload gate after PR 9 updates `PRIVACY.MD`. |
| 5. Incremental sync and conflict detection | **Local live checks passed; staging and performance pending** | Additive migration `20261205000000_workplace_incremental_sync.sql` (`push_workplace_actions`, `pull_workplace_changes`, `workplace_sync_events` with Realtime publication, idempotency receipts, tombstones, Planned Payment active `POSTED` occurrence guard), WatermelonDB v43 `sync_conflicts`, `SyncConflictRepository`, `SyncPullApplyRepository`, `WorkplaceIncrementalSyncService`, `WorkplaceSyncWorker` (startup, foreground, reconnect, Realtime wake-up hints, **Sync now**), and gated upload. Focused Jest tests (45/45), `tsc --noEmit`, ESLint, and local `supabase db reset` + `scripts/sync/verify-local.mjs` pass with Supabase CLI 3.5.0. | Deploy migrations to hosted staging, run hosted multi-Device propagation and CPU performance checks, and keep real-user upload gated until PR 9 updates `PRIVACY.MD`. |
| 6. Conflict storage and resolution engine | **Local live, unit & 10k-record perf passed; staging pending** | PR 5 already provides durable `sync_conflicts` persistence and dependency holding. PR 6 adds typed entity conflict operations (`conflictEntityOperations.ts`), atomic `Keep cloud` / `Keep mine` / `Discard my conflicts` commands (`SyncConflictRepository.ts`, `WorkplaceConflictResolutionService.ts`), journal deletion reinstatement with reinstatement audit event and reversal-pair protection, targeted 10k-record queries (`SyncPullApplyRepository.ts`, `WorkplaceSyncStateRepository.ts`), and additive migration `20261206000000_workplace_conflict_reinstatement_revisions.sql`. Focused Jest tests (47/47 including 10k-record benchmark: detect 2.0 ms, Keep mine 1.0–2.0 ms, Keep cloud 1.0 ms), `tsc --noEmit`, ESLint, and local `supabase db reset` + `scripts/sync/verify-local.mjs` pass with Supabase CLI 3.5.0. | Deploy to hosted staging and verify multi-Device conflict resolution on hosted staging. |
| 7. Conflict review and entity operations | **UI & unit checks passed; live & product review pending** | Domain conflict ops exist in PR 6. PR 7 adds the Workplace-scoped conflict inbox (`app/sync-conflicts.tsx`, `SyncConflictsView.tsx`, `useSyncConflictsViewModel.ts`), allowlisted presentation adapter (`syncConflictPresentation.ts`, audit logs excluded, zero raw JSON), live open-conflict count row in `WorkplaceSettingsView.tsx` via `observeOpenConflictCount`, and `Keep cloud` / `Keep mine` (queued, applied, re-conflicted) / confirmed `Discard my conflicts` + `DEPENDENCY_MISSING_AFTER_RESOLUTION` notices. Focused Jest suites (7/7, 46/46 tests, 9/9 snapshots), `tsc --noEmit`, and ESLint (`--max-warnings=0`) pass. | Run live multi-Device resolution checks on hosted staging, verify projection rebuild performance on a live build, and complete simulator/product review (no simulator available in sandbox). |
| 8. Planned Payment convergence | **Local live, unit & 1k-occurrence perf passed; staging pending** | Additive migration `20261207000000_workplace_planned_payment_convergence.sql` (canonical `(workplace_id, planned_payment_id, occurrence_day_ms)` lookup, duplicate/late `PLANNED` convergence, competing `POSTED` multiset financial-entry comparison, non-conflicting evidence & audit merging, `planned_occurrence_diverged` conflicts with idempotent receipts, monotonic `nextOccurrence` advancement + `COMPLETED` transition past `endDate`, distinct-plan isolation), client `plannedOccurrenceConvergence.ts`, atomic push/pull convergence & dependent outbox ID rewriting in `SyncPullApplyRepository.ts` / `WorkplaceIncrementalSyncService.ts`, and `planned_occurrence_diverged` Keep cloud / Keep mine handling. Focused Jest suites (4/4, 24/24 tests), `tsc --noEmit`, ESLint, 1,000-occurrence benchmark (7 runs: median 6 ms, range 5–8 ms vs 11 ms local baseline; 1,000/1,000 exact), and local `supabase db reset` + `scripts/sync/verify-local.mjs` pass with Supabase CLI 3.5.0. | Deploy migrations to hosted staging, run two-Device hosted staging verification, and keep real-user upload gated until PR 9 updates `PRIVACY.MD`. |
| 9. Pause, sign-out, disclosure, and privacy | **PR 9a + PR 9b implemented locally; local Supabase live run (Docker), hosted checks & policy publish pending** | **PR 9a** (`feat/sync-privacy-lifecycle`): updated `PRIVACY.MD` (`2026-12-04`, unpublished), kept `cloudWorkplaceUploadEnabled = false`, added per-Device **Automatic**/**Off** pause controls and explicit Factory Reset cloud sign-out. **PR 9b** (`feat/sync-cloud-workplace-deletion`): finalized Contract §4.6 and added additive migration `20261208000000_workplace_cloud_deletion.sql` (`active`/`deletion_pending` lifecycle, server-clock 30-day retention, idempotent `request_workplace_deletion`, pending-deletion locks across RLS and all sync/publish/snapshot/access RPCs, Owner-only `list_pending_deletion_workplaces`/`get_workplace_lifecycle_status`/`restore_workplace` with strict server deadline rejection, and `pg_cron`-scheduled `purge_expired_workplaces`), WatermelonDB v44 cloud deletion timestamps, `WorkplaceCloudDeletionService` (lost-response recovery, local-only removal, Owner restore, offline post-purge local-only preservation), distinct **Remove from this Device** / **Delete from cloud and this Device** UI flows with deadline & pending-edit/conflict counts, and updated `PRIVACY.MD`. Focused Jest suites (10/10, 55/55 tests; all sync suites 11/11, 74/74 tests), `tsc --noEmit`, ESLint (`--max-warnings=0`), and `check-privacy-policy-version.mjs` pass. | Run local `supabase db reset` + `node scripts/sync/verify-local.mjs` with Docker running (blocked in sandbox without Docker daemon), publish `PRIVACY.MD`, complete simulator/product review, run hosted staging checks, and enable `cloudWorkplaceUploadEnabled` during PR 10 rollout. |
| 10. Compatibility and staged rollout | **Implemented locally; local Docker run, hosted staging & release gates pending** | Additive migration `20261209000000_workplace_sync_compatibility.sql` (`assert_sync_client_compatibility`, `get_sync_compatibility_matrix`, bounded `maxPurgeDelayMinutes: 60` on `get_workplace_purge_schedule_status`), `compatibilityMatrix.ts`, `CLIENT_SCHEMA_VERSION_UNSUPPORTED` pause handling across sync services, `WorkplaceSyncCompatibility.test.ts`, `scripts/sync/check-migrations.mjs` (migration ordering, additive checks, credential isolation, upload flag gate), CI `supabase-sync-verify` job in `.github/workflows/ci.yml`, `verify-local.mjs` Section 16, Contract §1.1 / §4.6 bounded purge reconciliation, `PRIVACY.MD` purge-window wording, and `docs/specs/workplace-sync/staging-rollout.md`. | Run `supabase db reset && node scripts/sync/verify-local.mjs` with Docker active (unavailable in sandbox), execute hosted staging promotion and acceptance checklist (including oldest supported build and 2x concurrency load test), publish `PRIVACY.MD`, complete simulator/product review, and keep production deploy/flag/store release gated. |

All Phase 1 code units (PRs 1–10) are implemented locally, with `cloudWorkplaceUploadEnabled = false` and `PRIVACY.MD` (`2026-12-04`) unpublished. Remaining release gates before production rollout are: (1) running local `supabase db reset && node scripts/sync/verify-local.mjs` with Docker active (or via the new CI `supabase-sync-verify` job), (2) applying migrations to hosted staging and completing the [Staging Acceptance Checklist](staging-rollout.md), (3) measuring staging p95 latency and load budgets, (4) completing iOS/Android simulator and product review, and (5) publishing `PRIVACY.MD` before enabling `cloudWorkplaceUploadEnabled` in a staged production cohort.

## Dependency graph

```mermaid
graph TD
  P1[PR 1. Freeze sync contract] --> P2[PR 2. Supabase identity and access]
  P1 --> P3[PR 3. Local outbox and checkpoints]
  P2 --> P4[PR 4. Publish and download]
  P3 --> P4
  P4 --> P5[PR 5. Incremental sync and conflict detection]
  P5 --> P6[PR 6. Conflict storage and resolution engine]
  P6 --> P7[PR 7. Conflict review and entity adapters]
  P7 --> P8[PR 8. Planned Payment convergence]
  P4 --> P9[PR 9. Pause, sign-out, disclosure, and privacy]
  P5 --> P10[PR 10. Compatibility and staged rollout]
  P6 --> P10
  P7 --> P10
  P8 --> P10
  P9 --> P10
```

PRs 2 and 3 can proceed in parallel after PR 1. PR 9 can start after PR 4 and proceed alongside PRs 5 to 8, but release remains gated on all of them. Land PRs in dependency order. Each PR owns its listed files; adjust exact file names after PR 1 inventories the current boundaries.

Every implementation PR needs a unit check, a live scenario against local Supabase or staging, and a performance check against a trunk baseline. The numerical performance limits below are proposed budgets. Confirm or replace them with measured device and staging baselines in PR 1. Capture each baseline before its code change. UI changes also need product review.

## PR 1. Freeze the sync contract

**Depends on:** None.

**Status:** The contract document, client payload serializers, runtime validator, and validator tests exist. `Person.email` is allowed; Gmail messages and raw email content are excluded. The tests have not been run. Live round-trip and performance checks remain unverified.

**Files:** `docs/specs/workplace-sync/spec.md`, `docs/specs/workplace-sync/contract.md` (`src/services/sync/` deferred to PRs 2–3 where the sync runtime boundary is introduced).

**Change:** Inventory every eligible WatermelonDB entity and field. Mark local-only fields, relationships, atomic write groups, deletion behavior, provenance, revision behavior, and conflict behavior. Define the versioned request and response shapes, idempotency key, checkpoint, and per-entity operation model. Specify dependency handling for foreign keys. Keep audit events append-only and out of user conflict choices. Preserve unknown historical provenance as unknown.

**Result:** Every synced row and operation has one explicit rule. No table enters the cloud by accident through the local export or purge registry.

**Verify:**
- [ ] Unit: a contract validation check rejects an unknown entity, field, API version, or malformed action.
- [ ] Live: round-trip representative records for every entity through a local contract fixture. Verify `Person.email` stays intact while Gmail messages, raw email, Device, and derived data stay out.
- [ ] Performance: validate a maximum-size representative Workplace payload; fail if serialization adds over 10 percent to the existing local export time.

## PR 2. Add Supabase identity and access

**Depends on:** PR 1.

**Status:** Local configuration, identity/access SQL, and client sign-in, Device enrollment, Workplace listing, and Workplace access authorization exist. `scripts/sync/verify-local.mjs` passed locally with Supabase CLI 3.5.0, including cross-User and revoked-Device checks. Hosted migration deployment and staging evidence remain.

**Files:** `supabase/config.toml`, `supabase/migrations/`, `supabase/seed.sql`, Supabase client/auth modules under `src/services/sync/` or the existing auth boundary, app build configuration, and targeted auth UI files.

**Change:** Add local Supabase configuration and migrations. Add User identity mapping, stable Device enrollment, cloud Workplace ownership, and server-side checks that bind every request to the authenticated User, enrolled Device, and owner relationship. Keep signup and Device enrollment separate from Workplace upload. Add staging configuration without production secrets in the app.

**Result:** A signed-in User can list only their cloud Workplaces. Another User cannot read or change them. Sign-in never uploads books.

**Verify:**
- [ ] Unit: retrying User mapping and Device enrollment returns the same identities.
- [ ] Live: sign in on two Devices, retry enrollment, and attempt access as a second User.
- [ ] Performance: measure authenticated empty Workplace-list latency; fail above 500 ms p95 in staging.

## PR 3. Record local sync work safely

**Depends on:** PR 1. Can proceed in parallel with PR 2.

**Status:** Local sync tables, outbox helpers, and atomic staging cover the current contract action writers. Durable conflict proposals and verification remain. File restore does not replay incremental outbox actions; PR 4 handles a restored Workplace as a new publish.

**Files:** `src/data/database/schema.ts`, `src/data/database/migrations.ts`, new sync models under `src/data/models/`, and the existing repository write boundaries for eligible entities.

**Change:** Complete local cloud identity, checkpoint, sync mode, pending action, and API version handling. Keep every eligible edit and its outbox action in one local database write. Keep action and audit IDs stable. Store conflict proposals when the conflict design lands in PR 6. Preserve local editing while signed out, paused, or offline. Keep local-only edits distinguishable from cloud actions.

**Result:** A crash cannot save an eligible edit without its pending sync action or advance a checkpoint past unapplied data.

**Verify:**
- [ ] Unit: commit, rollback, retry, and database migration cases preserve the edit/outbox atomicity.
- [ ] Live: edit while offline, kill and reopen the app, and confirm the edit and one pending action remain.
- [ ] Performance: compare journal save latency with trunk; fail above a 10 percent regression on a representative ledger.

## PR 4. Publish or download one Workplace

**Depends on:** PRs 2 and 3.

**Status:** Implemented on `feat/sync-publish-download-workplace`. Local config validation, migration reset, and `scripts/sync/verify-local.mjs` passed with Supabase CLI 3.5.0. Hosted staging and performance checks remain unverified. Real-user upload remains gated behind `AppConfig.features.cloudWorkplaceUploadEnabled` (default `false`) until PR 9 updates `PRIVACY.MD`.

**Files:** `supabase/migrations/20261204000000_workplace_snapshots.sql`, `scripts/sync/verify-local.mjs`, `src/services/sync/WorkplaceSnapshotSyncService.ts`, `src/services/sync/workplaceSnapshotIntegrity.ts`, `src/services/sync/pendingPublishStore.ts`, `src/services/sync/contracts.ts`, `src/services/sync/contractValidator.ts`, `src/data/repositories/WorkplaceSnapshotRepository.ts`, `src/features/settings/components/CloudAccountView.tsx`, `src/features/settings/hooks/useCloudAccountViewModel.ts`, `src/constants/copy/domains/cloudAccountStrings.ts`, `src/constants/app-config.ts`, `src/services/sync/__tests__/WorkplaceSnapshotSyncService.test.ts`, and `src/features/settings/components/__tests__/CloudAccountView.test.tsx`.

**Change:** Add explicit publish-as-new and select-existing flows. Publish a consistent allowlisted snapshot via staged chunks (`begin_workplace_publish`, `upload_workplace_publish_chunk`, `finalize_workplace_publish`) with existing IDs and timestamps, Owner relationship, publisher attribution, and matching checkpoint 1. Download and validate a consistent snapshot (`get_workplace_snapshot` with checkpoint-pinned audit pagination) before registering it locally. Rebuild derived balances locally via `rebuildAllAccountBalancesAfterImport`. Reuse persisted idempotency keys on retries. Keep edits made after snapshot capture pending in `sync_outbox_actions`. Include `Person.email`; exclude Gmail messages, email inbox records, raw email content, Device data, and derived balances. Show first-upload plaintext disclosure with Privacy Policy link and keep real-user upload gated until PR 9.

**Result:** The User can move a Workplace to another Device without merging independently created books.

**Verify:**
- [x] Unit: `WorkplaceSnapshotSyncService.test.ts`, `contractValidator.test.ts`, and `CloudAccountView.test.tsx` verify publish/download round-trip, lost-response retry, incomplete upload invisibility, duplicate publish rejection, malformed/excluded payload rejection, wrong-User/wrong-Device/contract-version denial, disclosure/policy gate, and post-snapshot outbox preservation (55/55 focused tests passing, `tsc --noEmit` passing, ESLint passing).
- [x] Local live: `supabase db reset` applied the identity and workplace snapshot migrations. `node scripts/sync/verify-local.mjs` passed identity, authorization, staged-publish visibility, idempotency, duplicate rejection, and snapshot download checks with Supabase CLI 3.5.0.
- [ ] Hosted live: deploy the migrations to staging and exercise cross-Device publish/download.
- [ ] Performance: measure publish and download duration for a representative large Workplace against the approved snapshot baseline in local/staging.

## PR 5. Sync incremental edits and detect conflicts

**Depends on:** PR 4.

**Status:** Implemented on `feat/sync-incremental-sync`. Local `supabase db reset` and `scripts/sync/verify-local.mjs` passed with Supabase CLI 3.5.0. Hosted staging and performance checks remain unverified. Real-user upload remains gated behind `AppConfig.features.cloudWorkplaceUploadEnabled` (`false`).

**Files:** `supabase/migrations/20261205000000_workplace_incremental_sync.sql`, `scripts/sync/verify-local.mjs`, `src/data/database/workplaceSyncSchema.ts`, `src/data/database/schema.ts`, `src/data/database/migrations.ts`, `src/data/database/Database.ts`, `src/data/models/SyncConflict.ts`, `src/data/repositories/SyncConflictRepository.ts`, `src/data/repositories/SyncPullApplyRepository.ts`, `src/data/repositories/WorkplaceSyncStateRepository.ts`, `src/services/sync/contracts.ts`, `src/services/sync/WorkplaceIncrementalSyncService.ts`, `src/services/sync/WorkplaceSyncWorker.ts`, `src/services/sync/index.ts`, `src/services/workplace/workplaceDataTables.ts`, `src/features/app/hooks/useAppForegroundMaintenance.ts`, `src/features/settings/components/CloudAccountView.tsx`, `src/features/settings/hooks/useCloudAccountViewModel.ts`, `src/constants/copy/domains/cloudAccountStrings.ts`, `src/services/sync/__tests__/WorkplaceIncrementalSyncService.test.ts`, `src/services/sync/__tests__/WorkplaceSyncWorker.test.ts`, and `src/features/settings/components/__tests__/CloudAccountView.test.tsx`.

**Change:** Add server-side `push_workplace_actions` and `pull_workplace_changes` RPCs for all incremental `SyncActionKind` values with contract version, allowlist, ownership, enrolled Device, dependency, and base-revision checks, per-action atomic subtransactions, `actionId` idempotency receipts, strictly monotonic `serverSeq`, Realtime wake-up events on `workplace_sync_events`, and a Planned Payment active `POSTED` occurrence conflict guard. Add local `sync_conflicts` persistence (schema v43), atomic single-transaction pull application (`SyncPullApplyRepository`) preserving newer unpushed local edits, `WorkplaceIncrementalSyncService` (independent action progress, unsupported contract pause), and `WorkplaceSyncWorker` (startup, foreground, reconnect, Realtime wake-up hints, and **Sync now**).

**Result:** Two offline Devices exchange distinct edits once, and competing edits become durable conflicts instead of overwrites.

**Verify:**
- [x] Unit: `WorkplaceIncrementalSyncService.test.ts`, `WorkplaceSyncWorker.test.ts`, `WorkplaceSnapshotSyncService.test.ts`, `contractValidator.test.ts`, `SyncOutboxRepository.test.ts`, `CloudAccountView.test.tsx`, and `useAppForegroundMaintenance.test.ts` pass (45/45 tests), plus `tsc --noEmit` and ESLint pass.
- [x] Local live: `supabase db reset` applied `20261205000000_workplace_incremental_sync.sql` and `node scripts/sync/verify-local.mjs` passed incremental push/pull, lost-response idempotent retry, conflict + independent action progress, old-checkpoint pull recovery, wrong-User/wrong-Device/invalid-payload/missing-dependency/unsupported-version rejection, and Planned Payment duplicate-posting guard checks with Supabase CLI 3.5.0.
- [ ] Hosted live: deploy migrations to staging and verify two online/offline Devices with dropped response and suppressed Realtime hint.
- [ ] Performance: measure local edit-to-visible-on-peer time and sync CPU on a representative Workplace; fail if p95 propagation exceeds 5 seconds while both Devices are online or CPU exceeds 10 percent while idle.

## PR 6. Build conflict storage and resolution engine

**Depends on:** PR 5.

**Status:** Implemented on `feat/sync-conflict-resolution`. PR 5 already provided durable `sync_conflicts` persistence (`SyncConflict` model, schema v43) and dependency holding. PR 6 extends those components with typed entity conflict operations and atomic UI-independent resolution commands (`Keep cloud`, `Keep mine`, `Discard my conflicts`). Focused Jest tests (47/47), 10,000-record performance benchmark (`< 500 ms`), `tsc --noEmit`, ESLint, and local Supabase CLI 3.5.0 live verification (`supabase db reset` + `scripts/sync/verify-local.mjs`) pass. Hosted staging deployment and verification remain pending.

**Files:** `src/services/sync/conflictEntityOperations.ts`, `src/services/sync/WorkplaceConflictResolutionService.ts`, `src/services/sync/WorkplaceIncrementalSyncService.ts`, `src/services/sync/index.ts`, `src/data/repositories/SyncConflictRepository.ts`, `src/data/repositories/SyncPullApplyRepository.ts`, `src/data/repositories/WorkplaceSyncStateRepository.ts`, `src/services/sync/__tests__/WorkplaceConflictResolutionService.test.ts`, `supabase/migrations/20261206000000_workplace_conflict_reinstatement_revisions.sql`, and `scripts/sync/verify-local.mjs`.

**Change:** Extend PR 5's `SyncConflictRepository` with atomic single-transaction resolution commands (`applyKeepCloud`, `applyKeepMine`, `applyDiscardAllConflicts`) and add `WorkplaceConflictResolutionService` + typed `SYNC_CONFLICT_ENTITY_OPERATIONS` covering all 10 synced aggregate families (`workplace`, `workplace_settings`, `account`, `account_matcher`, `budget`, `planned_payment`, `journal`, `person`, `person_account`, `inbox_record`). Exclude append-only `audit` events from Conflicts and deduplicate replayed audit events. Never overwrite a newer cloud revision with an older conflict `acceptedState`. Rebase `Keep mine` under a new `actionId` against `conflict.acceptedRevision` and reuse the normal push/pull path so advancing cloud revisions store a newer conflict with the preserved proposal. Reinstate cloud-deleted journals with valid related transactions/open items/settlement allocations, balance rebuild intents, preserved reversal-pair links (rejecting reversal creation/undo), and a required `journal.reinstated` audit event. Revalidate dependent held actions after each resolution and surface actions whose required records no longer exist. Add monotonic tombstone reinstatement revisions in `20261206000000_workplace_conflict_reinstatement_revisions.sql` and targeted ID queries for O(batch) performance on 10,000-record Workplaces.

**Result:** Conflict lifecycle and resolution are durable, atomic, revision-checked, and independent of screens or entity-specific branching.

**Verify:**
- [x] Unit: `WorkplaceConflictResolutionService.test.ts` plus existing sync suites pass (47/47 tests across 6 suites), covering update/update, delete/update, advancing cloud revision during resolution, Keep cloud, Keep mine, Discard my conflicts, dependent held actions, unrelated action progress, repeated resolution idempotency, replayed audit deduplication, journal deletion reinstatement with related rows/audit/reversal-pair guards, Planned Payment single-active-POSTED compatibility, and all 10 synced entity families with audit excluded; `tsc --noEmit` and ESLint pass.
- [ ] Live: local Supabase CLI 3.5.0 verification (`supabase db reset` + `scripts/sync/verify-local.mjs`) passed on `20261206000000_workplace_conflict_reinstatement_revisions.sql`; hosted staging deployment and live run remain pending.
- [x] Performance: 10,002-record Workplace benchmark (3,333 journals + 6,666 transactions + base rows in WatermelonDB/LokiJS) measured pull conflict detection at `2.0 ms`, `Keep mine` at `1.0–2.0 ms`, and `Keep cloud` at `1.0 ms` (all well under the `500 ms` budget).

## PR 7. Add conflict review and entity operations

**Depends on:** PR 6.

**Status:** Implemented on `feat/sync-conflict-review-ui` (domain conflict operations and atomic resolution commands landed in PR 6; PR 7 adds the Workplace-scoped conflict review UI, live Workplace Settings count row, and allowlisted presentation adapter). Focused Jest UI/hook/presentation/service tests (7 suites, 46/46 tests, 9/9 snapshots), `tsc --noEmit`, and ESLint (`--max-warnings=0`) pass. Live multi-Device staging verification and simulator/product review remain pending (no simulator available in sandbox).

**Files:** `app/sync-conflicts.tsx`, `src/navigation/AppNavigation.ts`, `src/constants/copy/domains/syncConflictsStrings.ts`, `src/services/sync/WorkplaceConflictResolutionService.ts`, `src/features/settings/index.ts`, `src/features/settings/utils/syncConflictPresentation.ts`, `src/features/settings/hooks/useSyncConflictsViewModel.ts`, `src/features/settings/components/SyncConflictsView.tsx`, `src/features/settings/hooks/useWorkplaceSettingsViewModel.ts`, `src/features/settings/components/WorkplaceSettingsView.tsx`, and focused tests under `src/features/settings/`.

**Change:** Add a Workplace-scoped conflict inbox route (`/sync-conflicts`) and a **Review sync conflicts** row in Workplace Settings with a live open-conflict count via `WorkplaceConflictResolutionService.observeOpenConflictCount`. Render readable Cloud vs local proposal comparisons through an allowlisted presentation adapter (`syncConflictPresentation.ts`) for all 10 synced aggregate families, clearly labeling cloud deletions, excluding append-only audit logs, and never dumping raw payload JSON. Wire **Keep cloud**, **Keep mine** (surfacing queued, applied, and re-conflicted states while keeping the user on updated proposals), and confirmed **Discard my conflicts** (explaining unrelated pending edits are preserved), plus explicit `DEPENDENCY_MISSING_AFTER_RESOLUTION` warnings without silently discarding blocked actions.

**Result:** The User can review and resolve conflicts for every synced entity in the active synced Workplace while unrelated changes continue syncing.

**Verify:**
- [x] Unit: `syncConflictPresentation.test.ts`, `SyncConflictsView.test.tsx`, `useSyncConflictsViewModel.test.ts`, `WorkplaceSettingsView.test.tsx`, `useWorkplaceSettingsViewModel.test.ts`, `settingsTargets.test.tsx`, and `WorkplaceConflictResolutionService.test.ts` pass (46/46 tests, 9/9 snapshots), plus `tsc --noEmit` and ESLint (`--max-warnings=0`) pass.
- [ ] Live: edit the same Account, Budget, Planned Payment, and Journal on two Devices; resolve each way while an unrelated journal continues syncing. Confirm balances and audit links.
- [ ] Performance: measure resolution and projection rebuild for a Workplace with 10,000 records; fail if rebuild adds over 10 percent to trunk (PR 6 unit benchmark measured 1–5 ms in WatermelonDB/LokiJS; live device/staging baseline pending).
- [ ] Product review: inspect conflict labels on a supported simulator/device and confirm the User can identify the local and accepted versions before resolving.

## PR 8. Reconcile Planned Payment occurrences

**Depends on:** PR 7.

**Status:** Implemented on `feat/sync-planned-payment-convergence`. Server-side and client-side automatic Planned Payment occurrence convergence, dependent outbox ID rewriting, evidence/audit merging, monotonic cursor progression, and `COMPLETED` transition are implemented and verified locally. Focused Jest tests (4 suites, 24/24 tests), `tsc --noEmit`, ESLint, 1,000-occurrence benchmark, and local Supabase CLI 3.5.0 verification (`supabase db reset` + `scripts/sync/verify-local.mjs`) pass. Hosted staging verification remains pending; `cloudWorkplaceUploadEnabled` remains disabled.

**Files:** `supabase/migrations/20261207000000_workplace_planned_payment_convergence.sql`, `src/services/planned-payment/plannedOccurrenceConvergence.ts`, `src/services/sync/contracts.ts`, `src/services/sync/WorkplaceIncrementalSyncService.ts`, `src/services/sync/conflictEntityOperations.ts`, `src/data/repositories/SyncConflictRepository.ts`, `src/data/repositories/SyncPullApplyRepository.ts`, `src/services/sync/__tests__/WorkplacePlannedPaymentConvergence.test.ts`, `src/services/sync/__tests__/WorkplaceSyncWorker.test.ts`, and `scripts/sync/verify-local.mjs`.

**Change:** Deduplicate automatic generation and posting by canonical `(workplaceId, plannedPaymentId, occurrenceDay)` identity (`originalPlannedDate` or normalized `journalDate`). Return `planned_occurrence_converged` with `canonicalJournalId` and accepted `nextOccurrence` for duplicate `PLANNED` generation and late `PLANNED` copies against accepted `POSTED`/`SKIPPED` occurrences, retiring duplicate local journals and rewriting queued dependent outbox actions to `canonicalJournalId`. Compare competing `POSTED` entries by `currencyCode` and the active transaction multiset `(accountId, transactionType, amount, currencyCode, exchangeRate)` ignoring line order and IDs; settle agreeing entries once while merging eligible audit events and non-conflicting evidence links without duplication, and route diverging entries to `planned_occurrence_diverged` conflicts while preserving single-active-`POSTED` enforcement and PR 6 `Keep cloud` / `Keep mine`. Advance `nextOccurrence` monotonically only for accepted occurrence progress (never regressing or skipping ungenerated occurrences) and transition to `COMPLETED` past `endDate`. Keep distinct `plannedPaymentId`s separate without fuzzy matching.

**Result:** Two Devices cannot double-count one scheduled occurrence, agreeing offline posts converge with merged evidence/audits, and differing posts remain reviewable.

**Verify:**
- [x] Unit: `WorkplacePlannedPaymentConvergence.test.ts` plus `WorkplaceIncrementalSyncService.test.ts`, `WorkplaceConflictResolutionService.test.ts`, and `WorkplaceSyncWorker.test.ts` pass (4 suites, 24/24 tests), covering duplicate generation, late `PLANNED` copies, matching/diverging `POSTED` entries, lost-response idempotency, stale/skipping cursors, dependent action ID rewrites, distinct plans, and `COMPLETED` transition; `tsc --noEmit` and ESLint pass.
- [ ] Live: local Supabase CLI 3.5.0 verification (`supabase db reset` + `scripts/sync/verify-local.mjs`) passed all PR 8 server convergence checks; two-Device hosted staging verification remains pending.
- [x] Performance: 1,000-occurrence reconciliation benchmark (7 runs after warmup; 250 duplicate `PLANNED`, 150 late `PLANNED`, 250 matching `POSTED` with reversed lines + audit/evidence merge, 100 diverging `POSTED`, 250 distinct plans) measured reconciliation median `6 ms` (range `5–8 ms`) vs local settlement baseline median `11 ms` (range `10–12 ms`), with `1,000/1,000` exact decisions (`700` active `POSTED`, `250` merged audits, `250` merged evidence, `250` updated cursors) and measured limiter in JSON metadata parsing/serialization (`mergeNonConflictingJournalMetadata`) and multiset signature string normalization (`arePostedFinancialEntriesEqual`)—well within the `500 ms` limit.

## PR 9. Add pause, sign-out, disclosure, and privacy policy (PR 9a + PR 9b implemented locally)

**Depends on:** PR 4. Can proceed alongside PRs 5 to 8.

**Status:** **Implemented locally (PR 9a + PR 9b); local Supabase live run (Docker), hosted staging checks, simulator review, and policy publish pending.**
- **PR 9a (`feat/sync-privacy-lifecycle`):** Privacy policy update (`2026-12-04`, unpublished), concise first-upload plaintext disclosure (`cloudWorkplaceUploadEnabled` remains `false`), per-Device/per-Workplace **Automatic**/**Off** controls, and explicit cloud sign-out routed through full local Factory Reset (`resetDatabase()`).
- **PR 9b (`feat/sync-cloud-workplace-deletion`):** Finalized Contract §4.6 and implemented server-side `active`/`deletion_pending` cloud Workplace lifecycle, 30-day server-clock retention lock across RLS and all sync/publish/snapshot/access RPCs, idempotent deletion request, Owner-only inspection and pre-deadline restore, `pg_cron`-scheduled permanent purge, WatermelonDB v44 deletion timestamp columns, distinct **Remove from this Device** and **Delete from cloud and this Device** UI flows with deadline and pending-edit/conflict counts, lost-response recovery, other-Device pending-deletion pause/refresh, post-purge local-only preservation, and updated `PRIVACY.MD` wording.

**Files (PR 9b):** `supabase/migrations/20261208000000_workplace_cloud_deletion.sql`, `scripts/sync/verify-local.mjs`, `docs/specs/workplace-sync/contract.md`, `docs/specs/workplace-sync/plan.md`, `PRIVACY.MD`, `src/data/database/workplaceSyncSchema.ts`, `src/data/database/schema.ts`, `src/data/database/migrations.ts`, `src/data/models/WorkplaceSyncState.ts`, `src/data/repositories/WorkplaceSyncStateRepository.ts`, `src/data/repositories/WorkplaceSnapshotRepository.ts`, `src/services/sync/contracts.ts`, `src/services/sync/outboxContracts.ts`, `src/services/sync/CloudAuthService.ts`, `src/services/sync/WorkplaceSnapshotSyncService.ts`, `src/services/sync/WorkplaceIncrementalSyncService.ts`, `src/services/sync/WorkplaceSyncWorker.ts`, `src/services/sync/WorkplaceCloudDeletionService.ts`, `src/services/sync/index.ts`, `src/constants/copy/domains/cloudAccountStrings.ts`, `src/features/settings/hooks/useWorkplaceSettingsViewModel.ts`, `src/features/settings/components/WorkplaceSettingsView.tsx`, `src/features/settings/hooks/useCloudAccountViewModel.ts`, `src/features/settings/components/CloudAccountView.tsx`, and focused tests under `src/services/sync/__tests__/` and `src/features/settings/`.

**Change:**
- **PR 9a:** Updated `PRIVACY.MD` (`2026-12-04`), added per-Device **Automatic**/**Off** pause controls with last-sync status/errors/retry, and routed explicit cloud sign-out through `CloudSignOutService` + `resetDatabase()` with pre-reset counts, export, and **Sync before signing out**.
- **PR 9b:** Added explicit `active`/`deletion_pending` cloud lifecycle with server-clock `deletion_requested_at` / `deletion_expires_at` (`+ 30 days`), transactional advisory locking across push/publish/delete/restore/purge, RLS + RPC pending-deletion locks (`WORKPLACE_DELETION_PENDING` / `WORKPLACE_DELETION_EXPIRED`), idempotent `request_workplace_deletion`, Owner-only `list_pending_deletion_workplaces`, `get_workplace_lifecycle_status`, and `restore_workplace`, and hourly `pg_cron`-scheduled `purge_expired_workplaces`. Added client `WorkplaceCloudDeletionService`, WatermelonDB v44 deletion metadata columns, distinct **Remove from this Device** and **Delete from cloud and this Device** flows with deadline and pending-edit/conflict disclosure, lost-response recovery before local deletion, other-Device pause & reconnect status refresh, Owner restore flow, and post-expiry local-only preservation.

**Result:** The User controls per-Device sync, understands Factory Reset sign-out vs local removal vs 30-day cloud deletion, can restore before the server-side deadline, and retains local-only books safely if an offline Device reconnects after permanent purge.

**Verify:**
- [x] Unit (PR 9a + PR 9b): `WorkplaceCloudDeletionService.test.ts`, `CloudSignOutService.test.ts`, `WorkplaceSyncWorker.test.ts`, `WorkplaceIncrementalSyncService.test.ts`, `WorkplaceSnapshotSyncService.test.ts`, `CloudAuthService.test.ts`, `privacyPolicyAcceptance.test.ts`, `CloudAccountView.test.tsx`, `WorkplaceSettingsView.test.tsx`, and `useWorkplaceSettingsViewModel.test.ts` pass (10 suites, 55/55 tests; all `src/services/sync/__tests__/` 11 suites, 74/74 tests), plus `tsc --noEmit`, ESLint (`--max-warnings=0`), and `check-privacy-policy-version.mjs` pass.
- [ ] Live (PR 9a + PR 9b): local `supabase db reset` + `node scripts/sync/verify-local.mjs` could not execute inside the sandbox because the Docker daemon socket (`/var/run/docker.sock`) is unavailable; run locally with Docker active and on hosted staging before release.
- [ ] Performance: compare reset duration and settings-screen load with trunk; fail above a 10 percent regression.
- [ ] Product review: review plaintext disclosure, export path, warning counts, reset wording, and publish `PRIVACY.MD` before enabling `cloudWorkplaceUploadEnabled`.

## PR 10. Keep old builds safe and stage release

**Depends on:** PRs 5 to 9.

**Status:** Implemented locally on `feat/sync-compatibility-rollout-readiness`. Compatibility matrix, older-client additive sync tests, unsupported-client pause/resume preservation tests, bounded hourly purge delay reconciliation (`<= 60` minutes after exact 30-day expiry lock), migration-order/credential-isolation check script, CI `supabase-sync-verify` job, and staging promotion/acceptance runbook (`staging-rollout.md`) are in place. Local Docker `supabase db reset && node scripts/sync/verify-local.mjs` (blocked in sandbox without `/var/run/docker.sock`), hosted staging execution, load measurement, and production release remain gated.

**Files:** `supabase/migrations/20261209000000_workplace_sync_compatibility.sql`, `src/services/sync/compatibilityMatrix.ts`, `src/services/sync/contracts.ts`, `src/services/sync/CloudAuthService.ts`, `src/services/sync/WorkplaceSnapshotSyncService.ts`, `src/services/sync/WorkplaceIncrementalSyncService.ts`, `src/services/sync/WorkplaceCloudDeletionService.ts`, `src/services/sync/index.ts`, `src/services/sync/__tests__/WorkplaceSyncCompatibility.test.ts`, `scripts/sync/check-migrations.mjs`, `scripts/sync/verify-local.mjs`, `.github/workflows/ci.yml`, `package.json`, `PRIVACY.MD`, `docs/specs/workplace-sync/contract.md`, `docs/specs/workplace-sync/staging-rollout.md`, and `docs/specs/workplace-sync/plan.md`.

**Change:** Added an authoritative client/server compatibility matrix (`workplace-sync.v1` supporting additive client schema versions `>= 42`, rejecting `<= 41` with `CLIENT_SCHEMA_VERSION_UNSUPPORTED:min=42` and unknown protocols with `CONTRACT_VERSION_UNSUPPORTED`), reconciled the hourly `pg_cron` purge job (`15 * * * *`) with the 30-day deletion promise (immediate server-clock lock at exact expiry, bounded `<= 60`-minute physical purge delay), added `scripts/sync/check-migrations.mjs` (migration timestamp ordering, additive-only check, service-role credential isolation, upload flag gate) and CI `supabase-sync-verify` (clean `supabase start`, `supabase db reset`, `verify-local.mjs`), and documented the migrations-first staging promotion process and acceptance checklist in [`staging-rollout.md`](staging-rollout.md). Production deployment, `cloudWorkplaceUploadEnabled` enablement, and store release remain out of scope.

**Result:** Backend changes do not strand supported old builds (`v42`/`v43`/`v44`). Incompatible builds pause cloud sync (`update_required`) while local editing, checkpoints, and pending outbox work remain intact and resume cleanly after upgrade.

**Verify:**
- [x] Unit: `WorkplaceSyncCompatibility.test.ts` plus all `src/services/sync/__tests__/` suites pass, covering the compatibility matrix, older supported builds (`v42`/`v43`) syncing after additive migrations, unsupported schema (`v41`) / protocol (`v2`) pausing while retaining checkpoints/outbox/local books and resuming after upgrade, and bounded 60-minute purge delay metadata; `check-migrations.mjs`, `check-privacy-policy-version.mjs`, `tsc --noEmit`, and ESLint (`--max-warnings=0`) pass.
- [ ] Live: local `supabase db reset && node scripts/sync/verify-local.mjs` (covering PR 9b Section 15 + PR 10 Section 16) could not run in this sandbox because `/var/run/docker.sock` is unavailable; run locally with Docker active or via CI `supabase-sync-verify`, then run hosted staging promotion and the [Staging Acceptance Checklist](staging-rollout.md).
- [ ] Performance: measure sync API p95 and staging database load at twice the expected pilot concurrency; fail if p95 exceeds 500 ms or error rate exceeds 1 percent.
- [ ] Release gate: run every [Phase 1 acceptance case](spec.md#acceptance-cases) on the supported platforms with synthetic data via staging first, publish `PRIVACY.MD`, and keep production flag/store release gated until all staging gates pass.

## Not in Phase 1

- Shared editing by multiple Users or invitations.
- Client-side encryption or encrypted recovery.
- Historical cloud snapshots and restore points.
- Automatic similarity matching of manually created journals. Distinct IDs remain distinct.
- User-facing creation or undo of reversal journals through conflict resolution.
