# Workplace sync test plan

## Purpose

Use this plan to decide whether Phase 1 Workplace sync is safe to release. A release passes only when a local edit survives retries and device restarts, reaches the right cloud Workplace, and appears on another enrolled device without losing data, duplicating actions, or uploading excluded data.

The plan covers one owner syncing one Workplace across devices. Invitations, shared editing by multiple users, historical cloud backups, and client-side encryption are outside Phase 1, as defined in the [Workplace sync specification](spec.md).

Status: active implementation & audit. Web, iOS, and Android are in release scope. The two-client web test is a required CI gate.

## Scope and test layers

Run tests at four layers.

| Layer | Environment | Purpose |
| --- | --- | --- |
| Unit and repository | Jest with the WatermelonDB test database | Validate codecs, invariants, local atomic writes, outbox transitions, conflicts, and view models. |
| Backend contract | Local Supabase started from the repository migration | Validate SQL RPCs, RLS, sequence behavior, ownership, deletion, and Realtime hints. |
| App integration in CI | Two isolated Playwright browser contexts running the web app against local Supabase | Validate separate installation identities and user-visible behavior across sign-in, publish, download, offline edits, conflicts, pause, and recovery. |
| Native release smoke | Staging Supabase with release builds on iOS and Android | Validate native auth storage, app lifecycle triggers, Realtime publication, scheduled purge, and a cross-device round trip. |

Use synthetic financial and contact data. Never use a personal Workplace or a production Supabase project for destructive cases.

## Existing coverage and current gaps

| Area | Existing evidence | Current status and gap |
| --- | --- | --- |
| Domain codecs, keys, snapshot validation, and occurrence convergence | [Sync domain tests](../../../src/domain/sync/__tests__), [validateSyncSnapshot.test.ts](../../../src/services/import/__tests__/validateSyncSnapshot.test.ts) | `Covered` for synced record codecs (`records.test.ts`), snapshot integrity (`validateSyncSnapshot.test.ts`), and occurrence convergence (`occurrenceConvergence.test.ts`). |
| Local sync schema and repository writes | [Sync schema test](../../../src/data/database/__tests__/workplaceSyncSchema.test.ts), [migrations test](../../../src/data/database/__tests__/migrations.test.ts), [repository tests](../../../src/data/repositories/__tests__) | `Partial`. Outbox staging is covered for `person`/`person_account`, `account_matcher`, `workplace`, `workplace_settings`, `account` (`DATA-01`), `budget` (`DATA-03`), failed SQLite batch rollback (`DATA-09`, `SyncProducerOutbox.test.ts`), and retry handling. Journal/planned-payment/open-item/settlement outbox producer assertions (`DATA-04`) and restored-backup publish (`DATA-08`) still need dedicated tests. |
| Auth, snapshot, incremental sync, worker, conflicts, deletion, and sign out | [Sync service tests](../../../src/services/sync/__tests__) | `Partial`. Multi-batch push (`> 25`) and no-op-then-change catch-up are covered in `WorkplaceIncrementalSyncService.test.ts`. Multi-page snapshot downloads (`> 500`), mid-download checkpoint shifts, invalid snapshot rejection, RPC-driven `reconflicted` / reinstatement, and DB-backed Planned Payment pull-apply integration remain. |
| Settings and conflict presentation | [Settings component tests](../../../src/features/settings/components/__tests__), [settings view model tests](../../../src/features/settings/hooks/__tests__), and [sync utility tests](../../../src/features/settings/utils/__tests__) | `Partial`. Conflict card rendering, `failedValidationActions`, and discard callbacks are covered in `SyncConflictsView.test.tsx`. Accessibility/keyboard/narrow-screen checks (`UI-06`) and end-to-end confirm-dialog flows (`UI-04`) remain. |
| Supabase RPC and RLS behavior | [Local verification runner](../../../scripts/sync/verify-local.mjs) and [verification checks](../../../scripts/sync/checks) | `Covered`. `01`–`07` cover enrollment, snapshots, incremental push/pull, conflicts, cloud deletion/restore/purge, REST isolation, and live Realtime hint delivery. |
| E2E navigation and two-client web sync | [Settings navigation E2E](../../../e2e/specs/settings/settings-navigation.e2e.ts), [web E2E setup](../../../e2e/web/README.md), and [web Playwright specs](../../../e2e/web/specs/workplace-sync.spec.ts) | `Covered` (harness & CI wired). `e2e/web/specs/workplace-sync.spec.ts` exercises two isolated browser contexts against local Supabase (`WEB-01`–`WEB-05`), and `.github/workflows/ci.yml` runs it inside `supabase-sync-verify`. |

### CI workflow requirements

The CI workflow ([ci.yml](../../../.github/workflows/ci.yml)) runs `bun run verify` and `supabase-sync-verify`:

1. **PR path filter (`Covered`):** Matches `supabase/`, `scripts/sync/`, `src/services/sync/`, `src/domain/sync/`, `src/data/database/`, and `e2e/web/` (and runs unconditionally on pushes to `main`/`master`).
2. **Two-client web E2E job (`Covered`):** Runs `e2e:setup:web`, `e2e:build:web`, and `e2e:test:web` against the disposable local Supabase instance after a fresh `supabase db reset`, keeping `SERVICE_ROLE_KEY` scoped strictly to the Playwright runner process and never in the web bundle (verified by `scripts/check-architecture.mjs`).

## Test data and controls

Create this fixture in an isolated database for each run.

- Owner A has two enrolled installations, Device A and Device B.
- User B has a separate account and Device C.
- Workplace W is owned by User A. User B has no membership.
- Workplace W contains one record of every supported synced type, with valid cross-references (workplace, workplace_settings, account, account_matcher, budget, planned_payment, journal, person, person_account, open_item, settlement_allocation, audit_log).
- Add email/SMS inbox records, raw SMS content, device inbox data, device preferences, Setup drafts, and user appearance preferences as exclusion sentinels.
- Fix the test clock and keep generated IDs deterministic within one run.

Use the test helpers in [syncFixtures.ts](../../../src/testing/syncFixtures.ts) where they match the scenario.

## Required two-client CI test

Run this test in the sync CI job against the same disposable local Supabase instance used by the backend verification job. Use two Playwright browser contexts with isolated browser storage and separate app databases.

1. Create one confirmed test user through local Supabase test setup. Do not use production credentials or expose a service-role key to the web bundle.
2. Open the web app in Context A and Context B. Sign both contexts in as the same User through the real Supabase Auth flow.
3. Enroll each context. Verify that each gets a distinct Device ID and that reload preserves that context's installation identity.
4. In Context A, create a local Workplace and verify that signup, sign-in, and enrollment did not publish it.
5. Accept the disclosure and publish from Context A. In Context B, select and download the cloud Workplace.
6. Create a different record in each context while offline. Reconnect in reverse order and verify that both contexts converge.
7. Edit the same record from the same base revision in both contexts. Verify one accepted edit and one visible conflict. Resolve the conflict and verify the accepted result in both contexts.
8. Reload both contexts and verify the final records, checkpoint, and conflict state remain correct.
9. Reset the local Supabase project and browser contexts after the run.

```sh
bun run e2e:setup:web
bun run e2e:build:web
bun run e2e:test:web
```

## Release invariants

Every case must preserve these requirements.

1. Signup, sign-in, and Device enrollment do not upload a Workplace.
2. A local edit and its sync action either commit together or do not commit.
3. A retry does not duplicate an accepted action or audit record.
4. A multi-record action applies all writes or none.
5. A checkpoint never moves past changes that are not durable locally.
6. Republishing after cloud expiry mints a fresh `cloud_workplace_id` so old generations never collide.
7. Conflicted actions remain recoverable and pause subsequent FIFO outbox writes for that Workplace until resolved.
8. Sync-disabled and local-only Workplaces remain usable without network access.
9. Private and device-local data (including `TransactionInboxRecord` rows, raw SMS, and raw email) never enters a sync payload.
10. A cloud deletion does not silently erase a disconnected device's local copy.

## Backend RPC and access matrix

Run the positive and negative cases against local Supabase. For every rejected write, verify that neither records, checkpoints, nor sequence numbers changed.

| ID | RPC or boundary | Procedure | Expected result | Status |
| --- | --- | --- | --- | --- |
| API-01 | `enroll_device` | Call without a session, with a valid session, and then retry the same installation key. | Unauthenticated enrollment fails. A retry returns the same Device enrollment with `userId === auth.uid()`. | `Covered` (`01-identity-access.mjs`) |
| API-02 | `enroll_device` | Enroll a second installation for User A and an installation for User B. | Each installation gets its own Device. User B's Device belongs only to User B. | `Covered` (`01-identity-access.mjs`) |
| API-03 | `enroll_device` | Send an empty or oversized (>255) installation key and unsupported platform values. | Rejects invalid input without creating a Device. | `Covered` (`01-identity-access.mjs`) |
| API-04 | `publish_workplace` | Publish a Workplace with records (including `audit_log:*`), then repeat the same request. | Creates one active Workplace at checkpoint 1. Retry returns `alreadyPublished: true` without duplicating rows. | `Covered` (`02-snapshots.mjs`, `07-protocol-realtime.mjs`) |
| API-05 | `publish_workplace` | Retry from a foreign User or second Device; attempt publish while `deletion_pending`; republish under a fresh `cloud_workplace_id` after expiry. | Foreign User gets `WORKPLACE_ACCESS_DENIED`; owner retry is idempotent; `deletion_pending` raises `WORKPLACE_DELETION_PENDING`; fresh `cloud_workplace_id` publishes cleanly. | `Covered` (`06-cloud-deletion.mjs`, `07-protocol-realtime.mjs`) |
| API-06 | `publish_workplace` | Include invalid record keys, duplicate keys, or missing payloads. | Fails atomically with no partial Workplace created. | `Covered` (`02-snapshots.mjs`) |
| API-07 | `list_cloud_workplaces` | List as User A, User B, and an unenrolled Device with active, pending, and expired Workplaces. | User A sees only owned Workplaces; unenrolled Device gets `DEVICE_NOT_ENROLLED`. Fallback display fields and sort order match the spec. | `Covered` (`01-identity-access.mjs`, `06-cloud-deletion.mjs`, `07-protocol-realtime.mjs`) |
| API-08 | `get_workplace_snapshot` | Read a Workplace across multiple pages, with tombstones, and as a foreign Device. | Pages are ordered by `recordKey` with consistent checkpoint; tombstones return `deleted: true`; foreign Device gets `WORKPLACE_ACCESS_DENIED`. | `Covered` (`02-snapshots.mjs`) |
| API-10 | `push_workplace_actions` | Submit a valid new action, retry it, then reuse the same `actionId` with altered writes. | First action applies once; retries return `duplicate_idempotent` without mutating accepted data. | `Covered` (`03-incremental-sync.mjs`) |
| API-11 | `push_workplace_actions` | Submit a stale base revision, a write based on an accepted deletion, a multi-write action with one conflict, and a mixed-outcome batch. | Conflicts return accepted record/revision/deleted; multi-write conflict applies nothing and does not advance checkpoint; independent action in the same batch applies. | `Covered` (`04-conflicts.mjs`) |
| API-13 | `push_workplace_actions` | Submit malformed envelopes, duplicate keys, negative base revisions, and a valid action followed by a malformed action. | Rejects atomically and rolls back earlier actions in the malformed batch. | `Covered` (`03-incremental-sync.mjs`) |
| API-14 | `pull_workplace_changes` | Pull multiple pages, repeat a page, and pull at/past the final sequence. | Records arrive once in `serverSeq` order; `hasMore` and `checkpoint` match committed server state. | `Covered` (`03-incremental-sync.mjs`) |
| API-15 | `request_workplace_deletion` | Request deletion twice as Owner and once as foreign User. | Retry preserves the original `deletionExpiresAt`; sync reads/writes are blocked while pending; foreign User gets `WORKPLACE_ACCESS_DENIED`. | `Covered` (`06-cloud-deletion.mjs`) |
| API-17 | `restore_workplace` | Restore while pending and at/after expiry. | Succeeds before expiry (`lifecycleStatus: 'active'`); rejects after expiry with `WORKPLACE_DELETION_EXPIRED`. | `Covered` (`06-cloud-deletion.mjs`) |
| API-18 | `purge_expired_workplaces` | Call as authenticated User and as service role with `p_batch_limit`. | Only service role can purge; cascades across `workplace_records`, `workplace_memberships`, `workplace_sync_hints`, and `sync_internal.applied_actions`. | `Covered` (`06-cloud-deletion.mjs`) |
| API-19 | REST, schema, and Realtime | Attempt direct REST reads/writes on protected tables; verify hint suppression during `deletion_pending` and live Realtime hint isolation. | Direct REST access to `devices`, `workplaces`, `workplace_memberships`, and `workplace_records` is denied; hints hide during `deletion_pending` and deliver via Realtime only to Owner. | `Covered` (`01-identity-access.mjs`, `06-cloud-deletion.mjs`, `07-protocol-realtime.mjs`) |

## Execution order and release gate

1. Run unit, repository, schema, type, architecture (including credential isolation), privacy, and lint checks with `bun run verify`.
2. Start local Supabase, reset to the baseline migration, and run `bun run verify:sync-local`.
3. Reset local Supabase again and run the two-context web E2E suite (`bun run e2e:setup:web`, `bun run e2e:build:web`, `bun run e2e:test:web`).
4. Close remaining `Partial` / `Missing` repository and service integration gaps (`DATA-04`, `DATA-08`, multi-page snapshot download, network fault/backoff tests, DB-backed Planned Payment pull-apply).
5. Run native release smoke on staging (iOS and Android) and verify public anon configuration, RLS, Realtime publication, and scheduled `purge-expired-cloud-workplaces` `pg_cron` execution.

The repository commands are documented in [sync setup](setup.md).
