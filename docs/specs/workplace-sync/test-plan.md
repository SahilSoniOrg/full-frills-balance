# Workplace sync test plan

## Purpose

Use this plan to decide whether Phase 1 Workplace sync is safe to release. A release passes only when a local edit survives retries and device restarts, reaches the right cloud Workplace, and appears on another enrolled device without losing data, duplicating actions, applying stale generations, or uploading excluded data.

The plan covers one owner syncing one Workplace across devices. Invitations, shared editing by multiple users, historical cloud backups, and client side encryption are outside Phase 1, as defined in the [Workplace sync specification](spec.md).

Status: active implementation & audit. Web, iOS, and Android are in release scope. The two-client web test is a required CI gate. Status markers below (`Covered`, `Partial`, `Missing`) reflect the current test suites, scripts, migrations, and CI workflow after the 2026-12-08 coverage expansion pass.

## Scope and test layers

Run tests at four layers.

| Layer | Environment | Purpose |
| --- | --- | --- |
| Unit and repository | Jest with the WatermelonDB test database | Validate codecs, invariants, local atomic writes, outbox transitions, conflicts, and view models. |
| Backend contract | Local Supabase started from the repository migration | Validate SQL RPCs, RLS, sequence behavior, ownership, deletion, and Realtime hints. |
| App integration in CI | Two isolated Playwright browser contexts running the web app against local Supabase | Validate separate installation identities and the user-visible behavior across sign-in, publish, download, offline edits, conflicts, pause, and recovery. |
| Native release smoke | Staging Supabase with release builds on iOS and Android | Validate native auth storage, app lifecycle triggers, Realtime publication, scheduled purge, and a cross-device round trip. |

Use synthetic financial and contact data. Never use a personal Workplace or a production Supabase project for destructive cases.

## Existing coverage and current gaps

| Area | Existing evidence | Current status and gap |
| --- | --- | --- |
| Domain codecs, keys, snapshot integrity, and occurrence convergence | [Sync domain tests](../../../src/domain/sync/__tests__) | `Covered` for all 12 record codecs (`records.test.ts`), full 12-type golden snapshot cross-reference integrity (`workplaceSnapshotIntegrity.test.ts`), and occurrence convergence (`occurrenceConvergence.test.ts`, including `PLAN-01`–`PLAN-06` & DST boundaries). |
| Local sync schema and repository writes | [Sync schema test](../../../src/data/database/__tests__/workplaceSyncSchema.test.ts), [migrations test](../../../src/data/database/__tests__/migrations.test.ts), [repository tests](../../../src/data/repositories/__tests__) | `Partial`. Outbox staging is covered for `person`/`person_account`, `account_matcher`, `workplace`, `workplace_settings`, `inbox_record`, `account` (`DATA-01`), `budget` (`DATA-03`), failed SQLite batch rollback (`DATA-09`, `SyncProducerOutbox.test.ts`), and retry/deadlock handling. Journal/planned-payment/open-item/settlement outbox producer assertions (`DATA-04`) and restored-backup publish (`DATA-08`) still need dedicated tests. |
| Auth, snapshot, incremental sync, worker, conflicts, deletion, and sign out | [Sync service tests](../../../src/services/sync/__tests__) | `Partial`. Multi-batch push (`> 25`), `rejected_dependency` hold-and-release, mid-session `incarnation_mismatch`, and no-op-then-change catch-up are now covered in `WorkplaceIncrementalSyncService.test.ts`. Multi-page snapshot downloads (`> 500`), mid-download checkpoint/incarnation shifts, invalid snapshot rejection, RPC-driven `reconflicted` / reinstatement / dependent-release, and DB-backed Planned Payment pull-apply integration remain. |
| Settings and conflict presentation | [Settings component tests](../../../src/features/settings/components/__tests__), [settings view model tests](../../../src/features/settings/hooks/__tests__), and [sync utility tests](../../../src/features/settings/utils/__tests__) | `Partial`. `failedValidationActions` (`LOCAL_ONLY_DIVERGENCE` & validation errors) card rendering and discard callbacks are now covered in `SyncConflictsView.test.tsx`. Accessibility/keyboard/narrow-screen checks (`UI-06`) and end-to-end confirm-dialog flows (`UI-04`) remain. |
| Supabase RPC and RLS behavior | [Local verification runner](../../../scripts/sync/verify-local.mjs) and [verification checks](../../../scripts/sync/checks) | `Covered`. Fixed `owner.userId === owner.authUser.id` and foreign-owner `WORKPLACE_ACCESS_DENIED` in `01-identity-access.mjs`; expanded `01`–`07` for negative inputs, mixed-batch atomicity, expiry boundaries, `p_batch_limit`, 5 public-table purge cascades, deletion-pending hint suppression, and live Realtime WebSocket isolation. |
| E2E navigation and two-client web sync | [Settings navigation E2E](../../../e2e/specs/settings/settings-navigation.e2e.ts), [web E2E setup](../../../e2e/web/README.md), and [web Playwright specs](../../../e2e/web/specs/workplace-sync.spec.ts) | `Covered` (harness & CI wired). `e2e/web/specs/workplace-sync.spec.ts` exercises two isolated browser contexts against local Supabase (`WEB-01`–`WEB-05`), and `.github/workflows/ci.yml` runs it inside `supabase-sync-verify`. |

### CI workflow requirements

The CI workflow ([ci.yml](../../../.github/workflows/ci.yml)) runs `bun run verify` and `supabase-sync-verify`:

1. **PR path filter (`Covered`):** Matches `supabase/`, `scripts/sync/`, `src/services/sync/`, `src/domain/sync/`, `src/data/database/`, `src/data/repositories/[Ss]ync*`, `WorkplaceSyncStateRepository.ts`, `WorkplaceSnapshotRepository.ts`, `AccountingWriteSession.ts`, `applySyncEntityBundle.ts`, producer repository directories (`account`, `budget`, `journal`, `person`, `planned`, `import`), `src/data/models/Sync*`, `src/features/settings/`, and `e2e/web/`.
2. **Two-client web E2E job (`Covered`):** Runs `e2e:setup:web`, `e2e:build:web`, and `e2e:test:web` against the disposable local Supabase instance after a fresh `supabase db reset`, keeping `SERVICE_ROLE_KEY` scoped strictly to the Playwright runner process and never in the web bundle.

## Test data and controls

Create this fixture in an isolated database for each run.

- Owner A has two enrolled installations, Device A and Device B.
- User B has a separate account and Device C.
- Workplace W is owned by User A. User B has no membership.
- Workplace W contains one record of every supported type, with valid cross references.
- Add posted and unposted journals, split transactions, account metadata, a budget with multiple scopes, two planned payment schedules, People and account links, open items, settlement allocations, and SMS and voice inbox records.
- Add audit events with known User and Device attribution, unknown attribution, and private sentinel values.
- Add email inbox records, raw SMS content, device inbox data, device preferences, Setup drafts, and user appearance preferences as exclusion sentinels.
- Fix the test clock. Keep all generated IDs deterministic within one run.
- Record the initial local database state, cloud checkpoint, record revisions, open conflicts, and outbox count before each destructive scenario.

Use the test helpers and `goldenWorkplaceSnapshotFixture()` in [syncFixtures.ts](../../../src/testing/syncFixtures.ts) (which now provides builders for all 12 record types) where they match the scenario. Keep the expected result independent from values returned by the code under test.

## Required two-client CI test

Run this test in the sync CI job against the same disposable local Supabase instance used by the backend verification job. Use two Playwright browser contexts. Each context must have isolated browser storage and its own app database.

1. Create one confirmed test user through local Supabase test setup. Do not use production credentials or expose a service-role key to the web bundle.
2. Open the web app in Context A and Context B. Sign both contexts in as the same User through the real Supabase Auth flow (without `e2eAuth` URL bypass).
3. Enroll each context. Verify that each gets a distinct Device ID and that reload preserves that context's installation identity.
4. In Context A, create a local Workplace and verify that signup, sign in, and enrollment did not publish it.
5. Accept the disclosure and publish from Context A. In Context B, select and download the cloud Workplace.
6. Create a different record in each context while offline. Reconnect in reverse order and verify that both contexts converge.
7. Edit the same record from the same base revision in both contexts. Verify one accepted edit and one visible conflict. Resolve the conflict and verify the accepted result in both contexts.
8. Reload both contexts and verify the final records, checkpoint, and conflict state remain correct.
9. Reset the local Supabase project and browser contexts after the run. Keep all users and data disposable.

The CI job builds the web E2E bundle with local `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` (note `e2e:build:web` already sets `EXPO_PUBLIC_E2E=1`). It runs on pull requests that change sync contracts, repositories, launch behavior, cloud settings, privacy payloads, or the E2E harness itself, and on pushes to the default branch.

~~~sh
bun run e2e:setup:web
bun run e2e:build:web
bun run e2e:test:web
~~~

The local service-role key may create the confirmed test user from the runner, but it must never enter the web build or browser context.

This test covers two independent web installations. It does not replace native lifecycle checks on iOS and Android.

## Release invariants

Every case must preserve these requirements.

1. Signup, sign in, and Device enrollment do not upload a Workplace.
2. A local edit and its sync action either commit together or do not commit.
3. A retry does not duplicate an accepted action or audit event.
4. A multi-record action applies all writes or none.
5. A checkpoint never moves past changes that are not durable locally.
6. A download from another cloud incarnation never changes the local books.
7. Conflicted and held actions remain recoverable.
8. Sync-disabled and local-only Workplaces remain usable without network access.
9. Private and device-local data never enters a sync payload.
10. A cloud deletion does not silently erase a disconnected device's local copy.

## Backend RPC and access matrix

Run the positive and negative cases against local Supabase. For every rejected write, verify that neither records, audit events, checkpoints, nor sequence numbers changed.

| ID | RPC or boundary | Procedure | Expected result | Status and gap |
| --- | --- | --- | --- | --- |
| API-01 | enroll_device | Call without a session, with a valid session, and then retry the same installation key. | Unauthenticated enrollment fails (`UNAUTHENTICATED`). A retry returns the same Device enrollment with `userId === auth.uid()` and does not create another Device. | `Covered` in `01-identity-access.mjs`. |
| API-02 | enroll_device | Enroll a second installation for User A and an installation for User B. | Each installation gets its own Device. User B's Device belongs only to User B. | `Covered` in `01-identity-access.mjs`. |
| API-03 | enroll_device | Send an empty or oversized (>255) installation key and each unsupported platform value. | The RPC rejects invalid input without creating a Device. | `Covered` in `01-identity-access.mjs`. |
| API-04 | publish_workplace | Publish a Workplace with records and audit events, then repeat the same request. | The first request creates one active Workplace at checkpoint 1. The retry returns the existing publication (`alreadyPublished: true`) and does not duplicate rows. | `Covered` in `02-snapshots.mjs` & `07-protocol-realtime.mjs`. |
| API-05 | publish_workplace | Retry an existing Workplace ID from a different User or second Device with a different incarnation; also attempt publish while `deletion_pending` vs after `deletion_expired` (before purge). | Foreign User receives `WORKPLACE_ACCESS_DENIED`; owner retry returns the existing incarnation unchanged; `deletion_pending` raises `WORKPLACE_DELETION_PENDING`; `deletion_expired` replaces the expired row under the new incarnation. | `Covered` in `06-cloud-deletion.mjs` & `07-protocol-realtime.mjs`. |
| API-06 | publish_workplace | Include invalid record keys, duplicate keys, malformed payloads, invalid audit IDs, and mismatched historical User and Device attribution. | The request fails atomically. No partial Workplace is published. | `Covered` in `02-snapshots.mjs`. |
| API-07 | list_cloud_workplaces | List as User A, User B, and an unenrolled Device. Include active, deletion-pending, and expired Workplaces. | User A sees only owned Workplaces; unenrolled Device gets `DEVICE_NOT_ENROLLED`. Lifecycle grouping, fallback display fields, and sort order match the spec. | `Covered` in `01-identity-access.mjs`, `06-cloud-deletion.mjs`, & `07-protocol-realtime.mjs`. |
| API-08 | get_workplace_snapshot | Read a Workplace with more than one page, tombstones, and an expected incarnation. | Pages are ordered by record key. Each page reports the same checkpoint and incarnation. A stale incarnation or foreign Device is rejected. | `Covered` in `02-snapshots.mjs`. |
| API-09 | get_workplace_audit_page | Read multiple pages where events share a sequence, including unknown historical attribution. | Pages use stable sequence and ID ordering. Attribution remains null when unknown. A changed checkpoint or incarnation is rejected. | `Covered` in `02-snapshots.mjs`. |
| API-10 | push_workplace_actions | Submit a valid new action, retry it, then submit the same action ID with a different envelope. | The first action is applied once. An identical retry is idempotent (`duplicate_idempotent`). Reusing an ID for different content cannot change accepted data. | `Covered` in `03-incremental-sync.mjs`. |
| API-11 | push_workplace_actions | Submit a stale base revision, a write based on an accepted deletion, a multi-write action with one conflict, and a mixed-outcome batch (conflicted action + independent valid action). | Conflicts include the accepted record and revision. The multi-write action applies no writes and does not advance checkpoint; an independent action in the same batch still applies. | `Covered` in `04-conflicts.mjs`. |
| API-12 | push_workplace_actions | Submit an action with a missing or deleted dependency, then retry after the dependency exists. | Missing and deleted dependencies return `rejected_dependency`. The retry applies only after the dependency is valid. | `Covered` in `04-conflicts.mjs`. |
| API-13 | push_workplace_actions | Submit malformed envelopes, duplicate record keys, invalid base revisions, malformed dependencies, malformed audit events, and a valid action followed by a malformed action in the same batch. | The RPC rejects each invalid request atomically (rolling back earlier actions in the same malformed batch). No sequence, checkpoint, record, or audit state changes. | `Covered` in `03-incremental-sync.mjs`. |
| API-14 | pull_workplace_changes | Pull more than one page, repeat a page, and pull after the final sequence. | Changes arrive once in server sequence order. `hasMore` and checkpoint match the committed server state. | `Covered` in `03-incremental-sync.mjs`. |
| API-15 | request_workplace_deletion | Request deletion twice as the Owner and once as a foreign User. | The retry preserves the original deadline. Sync writes (`push_workplace_actions`, `publish_workplace`) and reads are blocked while deletion is pending. A foreign User receives `WORKPLACE_ACCESS_DENIED`. | `Covered` in `06-cloud-deletion.mjs`. |
| API-16 | get_workplace_lifecycle_status | Read active, deletion-pending, expired, and missing Workplace states as the Owner and another User. | The response has the correct status, incarnation, deadline, and restore eligibility. A foreign User receives `WORKPLACE_ACCESS_DENIED` (never `not_found`) for an existing Workplace, while a genuinely missing/purged ID returns `not_found`. | `Covered` in `01-identity-access.mjs` & `06-cloud-deletion.mjs`. |
| API-17 | restore_workplace | Restore while pending, at/after expiry, and with a stale incarnation. | Restore succeeds only before expiry. At or after expiry, restore fails (`WORKPLACE_DELETION_EXPIRED`) and purge becomes eligible. Stale incarnation fails with `WORKPLACE_INCARNATION_MISMATCH`. | `Covered` in `06-cloud-deletion.mjs`. |
| API-18 | purge_expired_workplaces | Call as an authenticated User and as service role. Test expiry, `p_batch_limit`, and cascade cleanup. | Only service role can purge. Purge removes all Workplace-owned rows (`workplace_records`, `workplace_audit_events`, `workplace_sync_events`, `workplace_memberships`, `workplace_sync_hints`, and `sync_internal.workplace_conflict_receipts` via FK cascade) and respects `p_batch_limit`. | `Covered` in `06-cloud-deletion.mjs`. |
| API-19 | REST, schema, and Realtime | Attempt direct REST reads and writes for `devices`, `workplaces`, `workplace_memberships`, `workplace_records`, `workplace_audit_events`, and `workplace_sync_events`. Verify hints are suppressed during `deletion_pending` and verify live Realtime hints as User A and User B. | Client REST access to full records, memberships, sync events, and internal tables is denied. An authorized hint contains only Workplace ID and sequence; hints are hidden while `deletion_pending`; User B sees no hint; live Realtime delivers hints only to User A. | `Covered` in `01-identity-access.mjs`, `06-cloud-deletion.mjs`, & `07-protocol-realtime.mjs`. |

## Local data, codec, and outbox matrix

For every supported record type, test create, update, delete or tombstone where supported, encode, decode, download, and local re-read. Assert user-visible records and derived balances, not private helper calls.

| Record type | Required content and invariants | Status and gap |
| --- | --- | --- |
| workplace | Name, icon, currency, and timestamps round-trip. Cloud display values come from the synced Workplace record. | `Covered` for codec & snapshot integrity in `records.test.ts` & `workplaceSnapshotIntegrity.test.ts`. |
| workplace_settings | Every eligible setting round-trips. User appearance, Device settings, and Setup drafts stay local. | `Covered` for codec, snapshot integrity, and repository outbox (`records.test.ts`, `WorkplaceSettingsRepository.test.ts`). |
| account | Parent links and embedded metadata round-trip. Parent and pay-from dependencies prevent a child from applying before its account. | `Covered` for codec, snapshot cross-refs, and outbox (`records.test.ts`, `workplaceSnapshotIntegrity.test.ts`, `SyncProducerOutbox.test.ts`). |
| account_matcher | Create, edit, move, coalesce, enable, disable, and delete preserve the final matching behavior. | `Covered` for codec, snapshot cross-refs, and outbox (`records.test.ts`, `AccountMatcherOutbox.test.ts`). |
| budget | Scopes round-trip with the budget. Removing a budget does not leave active scopes. | `Covered` for codec, snapshot cross-refs, outbox, and pull apply (`records.test.ts`, `SyncProducerOutbox.test.ts`, `WorkplaceIncrementalSyncService.test.ts`). |
| planned_payment | Schedule, cursor, FX fields, and status round-trip. Cursor changes alone cannot skip an occurrence. | `Partial`: codec & snapshot cross-refs covered (`records.test.ts`, `workplaceSnapshotIntegrity.test.ts`); repository outbox producer test still needed. |
| journal | Journal, transactions, and metadata apply atomically. Posted financial invariants, private-field scrubbing, and audit references remain valid. | `Partial`: codec, scrubbing, tombstones, and snapshot integrity covered (`records.test.ts`, `workplaceSnapshotIntegrity.test.ts`); repository outbox producer test still needed. |
| person | Contact fields, including email, round-trip. Private metadata and unsupported local-only fields do not. | `Covered` for codec, snapshot integrity, and outbox (`records.test.ts`, `PersonOutbox.test.ts`). |
| person_account | Link and unlink preserve the referenced Person and Account relationship. | `Covered` for codec, snapshot cross-refs, and outbox (`records.test.ts`, `PersonOutbox.test.ts`). |
| open_item | Open balance, status, and links remain consistent after download and conflict resolution. | `Partial`: codec, tombstone, and snapshot cross-refs covered (`records.test.ts`, `workplaceSnapshotIntegrity.test.ts`); outbox and download apply tests still needed. |
| settlement_allocation | Allocation amounts and related open item, Person, journal, and account references remain valid. | `Partial`: codec, tombstone, and snapshot cross-refs covered (`records.test.ts`, `workplaceSnapshotIntegrity.test.ts`); outbox and download apply tests still needed. |
| inbox_record | Only supported SMS and voice transaction records sync. Raw message body, sender, and email-channel records do not. The normalized record's `deviceSourceId` is part of its current payload and must not be mistaken for the separate device-only inbox row. SMS fingerprints remain privacy-protected. | `Covered` for codec, email rejection, scrubbing, snapshot cross-refs, and outbox (`records.test.ts`, `WorkplaceAndInboxOutbox.test.ts`). |

Test the local write producers that were changed by this branch.

| ID | Write path | Required observable result | Status and gap |
| --- | --- | --- | --- |
| DATA-01 | Account create, update, archive, hierarchy change, refresh, and merge | The final account tree is correct. Related records and their audit references publish in the required atomic actions. | `Covered` in `SyncProducerOutbox.test.ts` & `AccountMatcherOutbox.test.ts`. |
| DATA-02 | Account matcher create, update, disable, enable, forget, and merge collision | The final rules match locally and after download. Deleted or coalesced rules do not reappear. | `Partial`: outbox covered in `AccountMatcherOutbox.test.ts`; download re-apply check missing. |
| DATA-03 | Budget create, update, scope edit, merge, and delete | Budget values and scopes remain consistent across devices. | `Covered` in `SyncProducerOutbox.test.ts`. |
| DATA-04 | Journal create, edit, delete, cross-journal move, plan attach, capture metadata, planned payment, open item, and settlement | Every committed edit has its required related writes, dependencies, and audit events in `sync_outbox_actions`. A failed batch leaves no partial state. | `Missing`: no outbox assertions on `JournalPersistenceRepository`, `PlannedPaymentRepository`, or `open_item` / `settlement_allocation` writers. |
| DATA-05 | Person create, edit, archive, unarchive, create with account, and account link | Person and account links remain consistent. Email syncs; private fields do not. | `Covered` for outbox in `PersonOutbox.test.ts`; download round-trip missing. |
| DATA-06 | Workplace settings patch and account merge remap | One committed change produces the correct final settings and dependencies. A no-op patch produces no user-visible sync change. | `Covered` in `WorkplaceSettingsRepository.test.ts`. |
| DATA-07 | SMS and voice capture versus email inbox import | Eligible normalized records sync. Raw SMS, email inbox content, and device-only inbox rows stay local. Verify separately that the normalized record's `deviceSourceId` does not expose raw content or require a matching local device row on download. | `Partial`: outbox & email exclusion covered in `WorkplaceAndInboxOutbox.test.ts`; download without a matching local device row missing. |
| DATA-08 | File restore and data import | A restored local-only Workplace can publish as a new cloud Workplace. It cannot merge into an unrelated existing cloud Workplace. | `Missing`: `ImportRepository.test.ts` covers local import preflight only. |
| DATA-09 | Failed local database batch (`AccountingWriteSession`) | Neither the book edit nor its outbox action becomes visible, cached prepared models are restored cleanly, and a later valid edit can sync. | `Covered` in `SyncProducerOutbox.test.ts`. |
| DATA-10 | Retry statuses, held dependencies, and `failed_validation` / `LOCAL_ONLY_DIVERGENCE` | A lost response reuses the action ID. A `failed_validation` or `LOCAL_ONLY_DIVERGENCE` row does not deadlock later independent edits and can be discarded cleanly. | `Partial`: retry/non-deadlock covered in `SyncOutboxRepository.test.ts` and UI discard in `SyncConflictsView.test.tsx`; full service E2E missing. |

## Authentication and disclosure

| ID | Procedure | Expected result | Status and gap |
| --- | --- | --- | --- |
| AUTH-01 | Sign up with a local Workplace and inspect cloud state before and after Device enrollment. | No Workplace, book record, audit event, or sync hint is created before explicit opt-in. | `Covered` in `CloudAuthService.test.ts` & `workplace-sync.spec.ts`. |
| AUTH-02 | Accept the first-upload disclosure, publish, and inspect the uploaded record and audit counts. | The upload begins only after consent. The disclosure names the uploaded data and links the privacy policy. | `Covered` at service/component unit layers (`WorkplaceSnapshotSyncService.test.ts`, `CloudAccountView.test.tsx`). |
| AUTH-03 | Cancel the disclosure, then navigate away and return. | No upload starts. Local books remain usable. | `Missing` as an integrated UI / E2E test. |
| AUTH-04 | Sign in, sign out locally, switch to User B, and resolve Device enrollment. | Cached enrollment from User A is never used for User B. | `Covered` in `CloudAuthService.test.ts`. |
| AUTH-05 | Expire the session while edits are pending, then sign in again as the same User. | Sync pauses (`auth_required`) without losing edits and resumes against the same cloud identity after authentication returns. | `Partial`: session-required & auth-pause tested in unit specs; full expire-then-reauth resume flow missing. |
| AUTH-06 | Build or launch with missing or invalid `EXPO_PUBLIC_SUPABASE_URL` or `EXPO_PUBLIC_SUPABASE_ANON_KEY`. | Local bookkeeping remains usable. Cloud Account shows the unconfigured state cleanly without attempting publication. No service-role credential appears in the app bundle. | `Partial`: `check-migrations.mjs`, `workplace-sync.spec.ts`, and `CloudAccountView.test.tsx` verify zero service-role exposure and unconfigured UI; full launch/publish rejection with missing env vars untested end-to-end. |

## Snapshot publication and download

| ID | Procedure | Expected result | Status and gap |
| --- | --- | --- | --- |
| SNAP-01 | Publish an empty Workplace, then one with one record and audit event. | Both publish successfully with the expected record and audit counts. | `Partial`: non-empty publish covered; empty Workplace publish untested. |
| SNAP-02 | Publish and download a Workplace larger than the configured snapshot page size (`500`). | Every record arrives in key order. No record is omitted or duplicated across pages. | `Missing` in `WorkplaceSnapshotSyncService.test.ts`. |
| SNAP-03 | Lose the publish response after the server accepts the snapshot. Retry from the app, and test foreign `alreadyPublished` rejection. | The server contains one publication. The client recovers the receipt without duplicating records/audits, and aborts `pendingPublish` on foreign generation rejection. | `Covered` in `WorkplaceSnapshotSyncService.test.ts`. |
| SNAP-04 | Edit records locally while initial publication is in flight. | The frozen snapshot is published. Later local edits remain queued and sync against the accepted revisions. | `Covered` in `WorkplaceSnapshotSyncService.test.ts`. |
| SNAP-05 | Change the cloud checkpoint between snapshot or audit pages. | The client discards the partial snapshot and retries (up to 8 attempts). It never opens a mixed checkpoint. | `Missing` in `WorkplaceSnapshotSyncService.test.ts`. |
| SNAP-06 | Replace or expire the cloud incarnation between snapshot pages. | The client discards the partial snapshot and does not apply records from the new generation to the old local copy. | `Missing` in `WorkplaceSnapshotSyncService.test.ts`. |
| SNAP-07 | Download records and audit events over multiple pages. | The client validates the complete snapshot before local activation. Audit history and unknown attribution remain intact. | `Partial`: single-page download + audit history covered; multi-page record + audit download missing. |
| SNAP-08 | Return a duplicate key, invalid payload, missing reference, invalid journal balance, or malformed audit record on download. | The client rejects the snapshot. No partial Workplace becomes active. Existing local books remain unchanged. | `Partial`: `validateSyncSnapshotIntegrity` now covers all 12 record types and cross-references; service-level rejection in `WorkplaceSnapshotSyncService.test.ts` missing. |
| SNAP-09 | Download a cloud Workplace while another Workplace is active. | The app switches active Workplace only after download and validation finish. A failed download leaves the previous active Workplace selected. | `Partial`: covered in mocked `useCloudAccountViewModel.test.ts`; real DB + service integration missing. |
| SNAP-10 | Publish a local-only Workplace restored from a file backup. | The app publishes a new cloud Workplace ID. It never attaches the restored copy to another cloud Workplace. | `Missing`. |

## Incremental sync, checkpoints, and worker triggers

| ID | Procedure | Expected result | Status and gap |
| --- | --- | --- | --- |
| SYNC-01 | Create unrelated edits on Device A and Device B while both are offline. Reconnect in reverse order. | Both devices converge to the same accepted records. Each action appears once. | `Covered` in `e2e/web/specs/workplace-sync.spec.ts`. |
| SYNC-02 | Lose the response after an accepted push, then retry. | The retry is idempotent. The client removes the action only after it observes durable acceptance. | `Covered` in `WorkplaceIncrementalSyncService.test.ts`. |
| SYNC-03 | Queue more actions than the configured push batch size (`25`) and pull more changes than the configured page size (`100`). | Batches and pages make forward progress. No action is skipped or reordered. | `Covered` in `WorkplaceIncrementalSyncService.test.ts`. |
| SYNC-04 | Queue a dependent action before its parent exists. Create the parent on another device and sync again. | The dependent action waits (`rejected_dependency`), then releases and applies after the parent exists via pull. | `Covered` in `WorkplaceIncrementalSyncService.test.ts` & `04-conflicts.mjs`. |
| SYNC-05 | Delete a dependency while a dependent action is held. | The dependent action remains recoverable (`failed_validation` / `MISSING_DEPENDENCY`) and reports a clear validation outcome. It does not silently apply with a missing reference. | `Partial`: backend `rejected_dependency` on deleted dependency covered in `04-conflicts.mjs`; client-side service transition missing. |
| SYNC-06 | Kill the app after a push, after a pull, and after local apply but before checkpoint persistence. Relaunch each time. | The worker retries safely (`requeueInFlight`). Accepted actions and pulled changes are not duplicated or lost. The checkpoint never outruns durable local state. | `Partial`: `requeueInFlight` exists in code; crash/restart boundary tests missing. |
| SYNC-07 | Disable sync (`off`), make local edits, receive a cloud update on another device, then re-enable sync (`automatic`). | No transfer occurs while disabled. Both pending local and cloud changes reconcile after re-enable. | `Covered` in `WorkplaceSyncWorker.test.ts`. |
| SYNC-08 | Trigger sync through app launch, foreground resume, local edit, reconnect, Realtime hint, and Sync now. | Each trigger catches up. Overlapping triggers coalesce via single-flight loop without duplicate writes or corrupt state. | `Partial`: worker triggers covered in `WorkplaceSyncWorker.test.ts`; web `online` reconnect and overlapping single-flight stress missing. |
| SYNC-09 | Deliver duplicate and out-of-order Realtime hints, then suppress all hints. | Hints trigger pulls but carry no records. Duplicate and reordered hints are harmless. A later launch or reconnect catches up without hints. | `Partial`: debounced mock hints covered in `WorkplaceSyncWorker.test.ts` and live hint delivery in `07-protocol-realtime.mjs`; live channel reconnect recovery missing. |
| SYNC-10 | Return a timeout, rate limit (429), server error (5xx), auth error, and offline error at each network boundary. | The UI reports a retryable or authentication outcome accurately. Pending data remains intact and exponential backoff schedules retries without duplicate effects. | `Missing` across `WorkplaceIncrementalSyncService.test.ts` and `WorkplaceSyncWorker.test.ts`. |
| SYNC-11 | Change the server incarnation, return null local incarnation, or hit `WORKPLACE_ACCESS_DENIED` while signed into another account. | Incarnation mismatch pauses sync (`incarnation_mismatch`) preserving books and outbox; foreign-account `WORKPLACE_ACCESS_DENIED` never unlinks local state as `not_found`. | `Covered` for null and mid-session incarnation mismatch in `WorkplaceIncrementalSyncService.test.ts` & foreign `WORKPLACE_ACCESS_DENIED` in `01-identity-access.mjs`. |
| SYNC-12 | Return no changes and then a later accepted change after a long offline period. | The client resumes from its checkpoint and catches up in server sequence order. | `Covered` in `WorkplaceIncrementalSyncService.test.ts`. |

## Conflicts and financial convergence

| ID | Procedure | Expected result | Status and gap |
| --- | --- | --- | --- |
| CON-01 | Edit the same record from the same base revision on two devices. | The first accepted value remains current. The other proposal appears in Conflicts with the accepted value and revision. | `Partial`: seeded conflict + Keep cloud/mine covered in `WorkplaceConflictResolutionService.test.ts` & `workplace-sync.spec.ts`; full push-conflict -> pull -> UI loop missing. |
| CON-02 | Make one action contain several record writes, with one stale write. | The server applies none of the action and the client keeps the accepted cloud state on discard. | `Covered` in `04-conflicts.mjs` & `WorkplaceConflictResolutionService.test.ts`. |
| CON-03 | Conflict one action while another independent action is pending (including in the same push batch). | The conflict does not block the independent action. | `Covered` at backend in `04-conflicts.mjs`; client incremental loop check still useful. |
| CON-04 | Choose Keep cloud (including after a newer cloud pull has already arrived). | The local proposal is discarded. The newest accepted cloud record remains current. | `Covered` in `WorkplaceConflictResolutionService.test.ts`. |
| CON-05 | Choose Keep mine, then change the cloud record before the replacement push. | Replacement uses a new `actionId` rebased on `acceptedRevision`. If cloud changed again, the app shows the latest conflict (`reconflicted`) and never claims acceptance. | `Partial`: queued -> applied covered in `WorkplaceConflictResolutionService.test.ts`; RPC-driven `reconflicted` path untested in service integration. |
| CON-06 | Discard all displayed conflicts while conflict-free edits remain pending. | Only disputed proposals are discarded. Independent edits remain queued and sync. | `Partial`: compound discard tested in `WorkplaceConflictResolutionService.test.ts`; verifying unrelated pending edits remain queued missing. |
| CON-07 | Update a record locally while another device deletes it. Resolve both directions. | The accepted deletion is clearly shown. Keep mine can reinstate eligible entity types against the deletion revision. Local balances and audit references remain valid. | `Missing` in service/integration tests (`accepted_deletion` only checked in `04-conflicts.mjs` & presentation unit test). |
| CON-08 | Resolve a conflict on a parent Account or Budget while dependent actions are held. | The client revalidates dependencies. Invalid actions remain held (`MISSING_DEPENDENCY`) or fail visibly; valid actions resume. | `Missing` in `WorkplaceConflictResolutionService.test.ts` (only mocked in `useSyncConflictsViewModel.test.ts`). |
| CON-09 | Keep an old-generation proposal after the Workplace expires/republishes or is kept local-only after an incarnation mismatch. | Prior-generation conflicts retire as `LOCAL_ONLY_DIVERGENCE` (`failed_validation`) without applying over newer local edits or re-uploading on republish, and can be explicitly discarded. | `Covered` for republish in `WorkplaceSnapshotSyncService.test.ts` and UI discard in `SyncConflictsView.test.tsx`; `keepLocalOnlyAfterGenerationPause` retirement E2E missing. |
| CON-10 | Retry an accepted or conflicted action with its original action ID. | The server returns `duplicate_idempotent`. No duplicate conflict or audit review item appears. | `Partial`: server check in `04-conflicts.mjs`; client `WorkplaceIncrementalSyncService` duplicate conflict receipt test missing. |
| CON-11 | Conflict `workplace`, `workplace_settings`, and `inbox_record` (both edit and cloud-deletion cases). | Matches the implemented capability policy ([conflictTypes.ts](../../../src/domain/sync/conflictTypes.ts)): deletion reinstatement notice indicates reinstatement is unsupported for `workplace`, `workplace_settings`, and `inbox_record`, while `Keep mine` is disabled only for `planned_occurrence_diverged` (confirm before release whether `inbox_record` should also block `Keep mine`). | `Missing`. |
| CON-12 | Verify debit and credit totals, balances, open items, and reports after upload, download, conflict resolution, and rebuild. | Derived balances and reports match the canonical records on both devices. | `Missing` as an end-to-end financial convergence assertion. |

## Planned Payment occurrence convergence

| ID | Procedure | Expected result | Status and gap |
| --- | --- | --- | --- |
| PLAN-01 | Generate the same scheduled occurrence offline on two devices. Sync both. | One occurrence remains. A generated copy cannot move a posted or skipped occurrence back to planned. | `Partial`: domain unit test covered in `occurrenceConvergence.test.ts`; missing `SyncPullApplyRepository` integration test. |
| PLAN-02 | Post the same occurrence on both devices with identical financial entries. | One posting remains. Eligible evidence and transaction notes/links from both devices converge deterministically regardless of ordering. | `Partial`: domain unit test covered in `occurrenceConvergence.test.ts`; missing DB/sync service integration test. |
| PLAN-03 | Post the same occurrence with different financial entries. | The accepted posting remains current. The competing posting is stored as `planned_occurrence_diverged` with `Keep mine` disabled in UI. | `Partial`: domain test (`occurrenceConvergence.test.ts`) + `SyncConflictsView` UI unit test covered; missing `SyncPullApplyRepository` / `SyncConflictRepository` integration test. |
| PLAN-04 | Sync a late generated copy after another device posted or skipped the occurrence. | The late copy cannot reverse the accepted occurrence state or move the schedule cursor (`nextOccurrence`) backward. | `Partial`: domain unit test & non-regressing cursor test covered in `occurrenceConvergence.test.ts`; missing DB cursor reconciliation test. |
| PLAN-05 | Generate adjacent installments, different plan IDs, and manually created journals with similar amounts. | Distinct scheduled occurrences and manual journal IDs remain distinct. Similar data does not merge them. | `Partial`: ID scoping tested in `WorkplacePlannedPaymentConvergence.test.ts`; full sync pull apply test missing. |
| PLAN-06 | Run the same cases across date, timezone, and daylight saving boundaries. | Occurrence identity remains stable for the scheduled local date. | `Covered` at domain unit layer in `occurrenceConvergence.test.ts`. |

## Cloud deletion, restore, and sign out

| ID | Procedure | Expected result | Status and gap |
| --- | --- | --- | --- |
| LIFE-01 | Remove a synced Workplace from this Device. Select Remove from this Device. | Only local records and local sync state are removed. The cloud Workplace remains selectable. | `Covered` at service layer in `WorkplaceCloudDeletionService.test.ts`. |
| LIFE-02 | Start cloud deletion with pending edits and conflicts. Cancel the confirmation. | No server deletion request occurs. Pending counts and 30-day deadline display accurately; local data remains intact. | `Partial`: `inspectRemovalImpact` tested in service spec; UI cancel flow untested. |
| LIFE-03 | Confirm cloud deletion, then lose the response and retry. | The server remains in deletion pending state with the original deadline. The app deletes local data only after the request is confirmed. | `Covered` in `WorkplaceCloudDeletionService.test.ts`. |
| LIFE-04 | Reconnect another Device while cloud deletion is pending. | Sync pauses (`deletion_pending`) without advancing its checkpoint or dropping outbox actions. The app shows deletion status and restore options. | `Covered` in `WorkplaceCloudDeletionService.test.ts`. |
| LIFE-05 | Restore before expiry from the Owner Device. | The cloud Workplace becomes active. Other enrolled devices resume catch-up. | `Covered` in `WorkplaceCloudDeletionService.test.ts`. |
| LIFE-06 | Attempt restore after expiry and after purge. | Restore fails with `deletion_expired`. The app preserves any disconnected local copy as local-only (`cloud_expired`) and does not auto-publish it. | `Covered` in `WorkplaceCloudDeletionService.test.ts`. |
| LIFE-07 | Purge an expired Workplace. Inspect all Workplace-owned backend tables. | `workplace_records`, `workplace_audit_events`, `workplace_sync_events`, `workplace_memberships`, `workplace_sync_hints`, and `sync_internal.workplace_conflict_receipts` are all removed. | `Covered` in `06-cloud-deletion.mjs` (verifies all 5 public tables; `sync_internal.workplace_conflict_receipts` cascades via FK on `workplaces`). |
| LIFE-08 | Republish the same local Workplace ID after the prior cloud generation expires. | The new publication has a new incarnation and clean revisions. Old conflicts and outbox data cannot apply to it. | `Covered` in `WorkplaceSnapshotSyncService.test.ts` & `06-cloud-deletion.mjs`. |
| LIFE-09 | Sign out with a Workplace published here, a downloaded Workplace, local-only books, pending edits, and conflicts. Cancel reset. | No local data is removed. The summary reports correct counts and warns about local-only data. | `Partial`: service tested in `CloudSignOutService.test.ts`; UI confirm dialog cancel flow untested. |
| LIFE-10 | Choose Sync before signing out. Test success, failure, and unresolved conflicts. | The app reports the remaining pending and conflict counts accurately. It still requires explicit reset confirmation. | `Covered` in `CloudSignOutService.test.ts`. |
| LIFE-11 | Confirm sign out when remote Supabase sign out succeeds and when it fails. | The local Factory Reset completes in both cases. Cloud books remain available after the User signs in again. Sign out never requests cloud deletion. | `Covered` in `CloudSignOutService.test.ts` & `WorkplaceCloudDeletionService.test.ts`. |

## Web platform cases

Run these cases in the required two-client CI test (`e2e/web/specs/workplace-sync.spec.ts`).

| ID | Procedure | Expected result | Status and gap |
| --- | --- | --- | --- |
| WEB-01 | Sign in from two isolated browser contexts and reload both. | The contexts retain separate installation keys and Device enrollments. Each Device ID remains stable in its own context. | `Covered` in `e2e/web/specs/workplace-sync.spec.ts`. |
| WEB-02 | Publish from Context A and download from Context B. | Context B opens only after the complete snapshot validates and commits. Both browser databases show the same canonical records. | `Covered` in `e2e/web/specs/workplace-sync.spec.ts`. |
| WEB-03 | Make distinct offline edits in each context and reconnect in reverse order. | Both contexts converge. Each edit appears once. | `Covered` in `e2e/web/specs/workplace-sync.spec.ts`. |
| WEB-04 | Make competing edits to the same record from both contexts. | The accepted revision wins. The competing proposal appears in Conflicts and can be resolved in the web UI. | `Covered` in `e2e/web/specs/workplace-sync.spec.ts`. |
| WEB-05 | Reload after sync and after a Realtime reconnect. | The app catches up from its checkpoint. Browser reload and Realtime reconnect do not lose or duplicate actions. | `Covered` in `e2e/web/specs/workplace-sync.spec.ts`. |

## Settings and safety UI

| ID | Procedure | Expected result | Status and gap |
| --- | --- | --- | --- |
| UI-01 | Open Cloud Account while signed out, loading, signed in, and after an auth error. | Each state has the correct controls and a recoverable error. Workplace actions stay unavailable until the session and Device enrollment are ready. | `Partial`: mocked component tests in `CloudAccountView.test.tsx`. |
| UI-02 | Open the cloud Workplace list with active, pending, expired, and empty results. | Status, display fallback, restore eligibility, and empty state match server results. | `Partial`: mocked component tests in `CloudAccountView.test.tsx`. |
| UI-03 | Toggle Automatic and Off, run Sync now, and observe active sync, pause, failure, and conflict outcomes. | The status, last sync time, retry action, and conflict count match observable sync state. | `Partial`: mocked component & VM tests in `WorkplaceSettingsView.test.tsx` & `useWorkplaceSettingsViewModel.test.ts`. |
| UI-04 | Review first-upload disclosure and each delete, remove, discard, and sign-out confirmation. | The app names the affected data and scope. Cancel has no destructive effect. Confirm performs only the selected action. | `Partial`: `syncSafetyConfirms.tsx` dialog flows untested end-to-end. |
| UI-05 | Inspect conflict rows for an update, accepted deletion, stale proposal (`LOCAL_ONLY_DIVERGENCE`), and planned occurrence divergence. | The screen never dumps raw JSON. It explains the available decision, disables unsupported choices, and lets users discard retired/failed proposals. | `Covered` in `SyncConflictsView.test.tsx`. |
| UI-06 | Test screen readers, large text, keyboard navigation on web, and narrow screens. | Actions remain labeled, reachable, and understandable without clipping or hidden destructive controls. | `Missing`. |

## Fault injection and scale

Run these cases after the functional suite passes.

| ID | Fault or load | Expected result | Status and gap |
| --- | --- | --- | --- |
| ROB-01 | Interrupt connectivity at every request and local apply boundary. | Retries converge. No committed edit disappears and no action or audit event duplicates. | `Missing`. |
| ROB-02 | Force process termination during snapshot publish, snapshot download, push, pull, and reset. | Relaunch resumes or reports a recoverable state. It never activates a partial snapshot or advances an unsafe checkpoint. | `Missing`. |
| ROB-03 | Expire the session during each transfer and then restore it. | Sync pauses with local data intact and resumes after reauthentication. | `Missing`. |
| ROB-04 | Run two writers that update disjoint records, then the same record, at the same time. | Disjoint writes both apply. Same-record writes produce one accepted revision and a conflict. | `Missing`. |
| ROB-05 | Sync a dataset above three configured record and audit pages (`> 1500` rows), above three pull pages (`> 300` entries), and above two push batches (`> 50` actions). | Every item is accounted for exactly once. Memory use and UI responsiveness stay within release targets set by the team. | `Missing`. |
| ROB-06 | Run with client clocks ahead and behind server time. | Server ordering and revisions remain authoritative. Client edit timestamps remain attribution metadata only. | `Missing`. |
| ROB-07 | Upgrade a pre-sync local database (schema < v42) with existing Workplaces, then sign in and opt in. | Consolidated v42 schema migration preserves existing books and keeps them local until explicit publication. | `Partial`: SQL schema migration tested in `migrations.test.ts` & `workplaceSyncSchema.test.ts`; full pre-sync -> opt-in runtime test missing. |
| ROB-08 | Run web to web in CI. Run web to iOS, web to Android, and iOS to Android in release smoke. | Auth storage, installation identity, foreground triggers, and local persistence behave correctly on each platform pair. | `Partial`: web-to-web CI wired; native iOS/Android staging smoke remaining. |

## Execution order and release gate

1. Run unit, repository, schema, type, architecture, privacy, and lint checks with `bun run verify`.
2. Start local Supabase, reset to the baseline migration, and run `bun run verify:sync-local` (`API-01`–`API-19`, `LIFE-07`).
3. Reset local Supabase again so the app test starts from a clean database. Create a confirmed synthetic auth user with test-runner credentials that never enter the web bundle.
4. Set `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` from local Supabase configuration. Run `bun run e2e:setup:web`, `bun run e2e:build:web`, and `bun run e2e:test:web` with the two-context cloud sync spec (`WEB-01`–`WEB-05`).
5. Close remaining `Partial` / `Missing` service and repository integration items (`DATA-04`, `DATA-08`, `SNAP-02/05/06/08`, `SYNC-10`, `CON-05/07/08/11/12`, DB-backed `PLAN-01`–`PLAN-05`).
6. Run the native release smoke on staging (`ROB-08`) and verify `UI-06` and `ROB-01`–`ROB-07`. Confirm public anon configuration, RLS, Realtime publication, and scheduled `purge-expired-cloud-workplaces` pg_cron execution.
7. Sign off only when all P0 cases pass, the two-client web test passes in CI, the data privacy sentinels pass, no action or checkpoint loss is observed, and an iOS to Android pair converges.

The current repository commands are documented in [sync setup](setup.md). Run them in CI or a disposable development environment. Do not point destructive tests at production.

## Remaining decision

- Set numeric release targets for sync memory, elapsed time, and acceptable UI blocking before running the scale cases (`ROB-05`).
- Confirm whether `inbox_record` conflicts (`CON-11`) should allow **Keep mine** on edits (current behavior) or explicitly block **Keep mine** like `planned_occurrence_diverged`.
