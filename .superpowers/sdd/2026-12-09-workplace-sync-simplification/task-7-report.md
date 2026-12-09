# Task 7 report: verification scripts, tests, and CI gate

## Goal

Update sync verification scripts and the web E2E spec for the simplified workplace sync contract, then run the requested gates and commit the result.

## Changes

- Removed incarnation parameters and response assertions from the sync verification context and checks.
- Updated incremental pull assertions to read `records` and `auditEvents`; removed the obsolete dependency-key and sync-events assertions while retaining the sync-hints check.
- Removed the rejected-dependency cases and the SQL symbol blacklist. Kept opaque payload round trips and the two competing journal records at revision 1.
- Updated deletion and protocol checks for fresh cloud workplace IDs, direct record pulls, idempotent publish retries, and realtime hints written by `push_workplace_actions`.
- Updated the E2E spec to use `cloudWorkplaceId` and the record-based pull response.
- Merged the duplicate `ids.ts` import in `actions.test.ts`, which caused the zero-warning lint gate to fail.

## Commands and results

| Command | Result |
| --- | --- |
| `bun run verify` | Passed after the import fix. Architecture, privacy, migration, TypeScript, Jest, and lint stages completed. Jest reported 724 suites passed, 5,438 tests passed, 117 todo, and 9 snapshots passed. |
| `bun run typecheck:e2e:web` | Passed. `tsc --noEmit -p e2e/web/tsconfig.json` exited 0. |
| `supabase status -o env` | Local Supabase is running at `http://127.0.0.1:54321`. |
| `supabase migration list --local` | Reports migration `20261212000000` applied. |
| `bun run verify:sync-local` | Failed at `publish_workplace`. PostgREST reports the running database function still takes `p_incarnation_id`; the checked-in migration defines the new signature without it. The gate log has the full error. |
| `git diff --check` | Passed. |

The local database and migration history disagree. Resetting the local database would erase its data, so I did not reset it. The SQL migration file has the current RPC signature; no source change can update an already-applied local database migration in place. Rerun `bun run verify:sync-local` after the local database is reset or otherwise brought up to the checked-in migration.

Jest passed and returned success. Its output still contains `Cannot log after tests are done` warnings from `RebuildQueue` and a worker shutdown warning. These warnings did not fail `test:ci`; no changes to rebuild queue behavior were made in this task.

The first `bun run verify` attempt passed tests but failed lint on the duplicate import listed above. The final run passed after merging the import.

## Files changed

- `scripts/sync/checks/context.mjs`
- `scripts/sync/checks/01-identity-access.mjs`
- `scripts/sync/checks/02-snapshots.mjs`
- `scripts/sync/checks/03-incremental-sync.mjs`
- `scripts/sync/checks/04-conflicts.mjs`
- `scripts/sync/checks/05-opaque-records.mjs`
- `scripts/sync/checks/06-cloud-deletion.mjs`
- `scripts/sync/checks/07-protocol-realtime.mjs`
- `e2e/web/specs/workplace-sync.spec.ts`
- `src/domain/sync/__tests__/actions.test.ts`

## Logs

- `task-7-verify.log`
- `task-7-e2e-typecheck.log`
- `task-7-sync-local.log`

All logs are in `.superpowers/sdd/2026-12-09-workplace-sync-simplification/`.

## Verification trail

The simplified sync assertions parse, typecheck, and pass full CI. The live sync predicate is not verified because the running database exposes a stale RPC signature. The report and logs preserve that failure without claiming a pass.
