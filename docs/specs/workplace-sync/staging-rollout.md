# Phase 1 Workplace Sync — Staging Promotion & Acceptance Checklist

This runbook governs **staging** promotion and acceptance verification for Phase 1 Workplace sync (`workplace-sync.v1`).

> **Scope boundary (PR 10):** Production Supabase deployment, enabling `EXPO_PUBLIC_ENABLE_CLOUD_WORKPLACE_UPLOAD=1` for real users, publishing `PRIVACY.MD` to production, and App Store / Play Store releases are **out of scope** for this stage and remain gated until all staging acceptance criteria pass.

---

## 1. Credential Isolation Rules

| Credential / Config                                                | Allowed Locations                                                                   | Forbidden Locations                                                                                  |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `EXPO_PUBLIC_SUPABASE_URL`                                         | `.env.local`, EAS `staging` / `preview` / `production` env                          | — (public project URL)                                                                               |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY`                                    | `.env.local`, EAS `staging` / `preview` / `production` env                          | — (public RLS-governed anon key)                                                                     |
| `EXPO_PUBLIC_APP_ENV` (`development` \| `staging` \| `production`) | `.env.local`, `eas.json`                                                            | —                                                                                                    |
| `EXPO_PUBLIC_ENABLE_CLOUD_WORKPLACE_UPLOAD`                        | Unset / `0` by default; `1` **only** in isolated synthetic-data staging test builds | Never hardcoded `true` in `src/constants/app-config.ts` or enabled in production before release gate |
| `SUPABASE_SERVICE_ROLE_KEY`                                        | CI secrets / operator shell for `verify-local.mjs` and ops scripts only             | **NEVER** in `EXPO_PUBLIC_*`, `eas.json`, `app.config.ts`, `src/`, `app/`, or any Expo client bundle |
| `SUPABASE_DB_PASSWORD` / `SUPABASE_ACCESS_TOKEN`                   | CI secrets / operator shell for `supabase db push` only                             | **NEVER** in `EXPO_PUBLIC_*`, `eas.json`, `app.config.ts`, or client code                            |

Automated enforcement: `node scripts/sync/check-migrations.mjs` (run in CI and `bun run verify`) fails if any `src/`, `app/`, `app.config.ts`, or `eas.json` file references `SUPABASE_SERVICE_ROLE_KEY` or `EXPO_PUBLIC_*SERVICE_ROLE*`, or if `cloudWorkplaceUploadEnabled` is not env-gated.

---

## 2. Staging Promotion Process (Migrations Before Client)

Always promote **additive backend migrations first**, verify server compatibility with the oldest supported client (`workplace-sync.v1`, schema `v42`), and **only then** build and distribute the staging Expo client.

### Step 1 — Pre-flight local & CI verification

1. Confirm GitHub Actions CI passes both `verify` (`check:architecture`, `check:privacy-policy`, `check:sync-migrations`, `typecheck`, `test:ci`, `lint`) and `supabase-sync-verify` (clean `supabase start`, `supabase db reset`, `node scripts/sync/verify-local.mjs`).
2. When running locally with Docker active:
   ```bash
   node scripts/sync/check-migrations.mjs
   supabase db reset && node scripts/sync/verify-local.mjs
   ```
3. Confirm `supabase/migrations/` changes are strictly additive (no unannotated `DROP TABLE` / `DROP COLUMN`) so existing `workplace-sync.v1` clients (`schema >= 42`) continue operating without interruption.

### Step 2 — Apply migrations to hosted **staging** Supabase (before client rollout)

1. Using operator/CI credentials (never from Expo env), link to the **staging** project ref and inspect pending migrations:
   ```bash
   supabase link --project-ref <STAGING_PROJECT_REF>
   supabase db push --dry-run
   ```
2. Apply migrations to staging:
   ```bash
   supabase db push
   ```
3. Verify server-side readiness on staging (via service-role SQL/RPC inspection, never via client bundle):
   - `select public.get_sync_compatibility_matrix();` returns `currentContractVersion: "workplace-sync.v1"`, `minSupportedClientSchemaVersion: 42`, `currentClientSchemaVersion: 45`, `retentionDays: 30`, `maxPurgeDelayMinutes: 60`.
   - `select public.get_workplace_purge_schedule_status();` returns `scheduled: true`, `active: true`, `jobName: "purge-expired-cloud-workplaces"`, `schedule: "15 * * * *"`, `maxPurgeDelayMinutes: 60`.
   - Confirm `workplace_sync_hints` is in the `supabase_realtime` publication. The full `workplace_sync_events` feed remains device-gated; current clients subscribe only to the payload-free hints.

### Step 3 — Verify oldest supported client against staging

1. Before rolling out the new staging build, run the oldest supported `workplace-sync.v1` client (schema `v42`) against the migrated staging backend and confirm listing, publish/download, push, and pull succeed.

### Step 4 — Build & distribute staging Expo client

1. Configure EAS `staging` environment variables (`EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`, `EXPO_PUBLIC_APP_ENV=staging`; no service-role keys).
2. Build the internal staging binary (`eas build --profile staging`) with synthetic test accounts only.
3. Run every item in the **Staging Acceptance Checklist** (§3) and record evidence in `docs/specs/workplace-sync/plan.md`.

### Step 5 — Forward-fix / rollback rule

- Never roll back by dropping columns or tables used by already-shipped builds.
- If a staging migration causes a regression, pause client distribution, revert or forward-fix the SQL RPC/function in a new timestamped migration, re-run `supabase db reset && node scripts/sync/verify-local.mjs`, and re-promote to staging.

---

## 3. Staging Acceptance Checklist

Run all checks on supported iOS and Android staging builds using **synthetic test data only**.

### A. Identity, Opt-in & Two-Device Offline/Online Sync

- [ ] Sign up and sign in on Device A with existing local books; confirm **zero** books upload until explicit Workplace publish opt-in and plaintext disclosure acknowledgement.
- [ ] Retry Device enrollment and confirm the same `deviceId` is returned; verify a second User (User B) cannot read or write User A's Workplace.
- [ ] Publish Workplace from Device A; select and download it on Device B; verify journals, accounts, `Person.email`, historical audit timestamps/attribution, and rebuilt balances match.
- [ ] Verify excluded data (`device_sms_inbox_records`, raw SMS bodies/senders, Gmail/email inbox rows, `transactions.running_balance`, `balance_snapshots`, Device/User preferences) never leaves Device A.
- [ ] Create distinct journals offline on Device A and Device B; reconnect both and confirm each journal arrives once on both Devices.
- [ ] Simulate a dropped push response (retry with same `actionId`) and a missed Realtime signal (reconnect catch-up from checkpoint); confirm zero duplicates and complete convergence.
- [ ] Confirm an active Workplace owner receives a `workplace_sync_hints` event, a non-owner receives none, and the Realtime payload contains no synced entity data.

### B. Conflicts & Resolution

- [ ] Edit the same Journal offline on Device A and Device B; confirm first accepted edit shows in active books, stale proposal lands in **Conflicts**, and an unrelated pending journal still syncs.
- [ ] Exercise **Keep cloud**, **Keep mine** (including re-conflict if cloud moved again), and confirmed **Discard my conflicts** (preserving unrelated pending edits).
- [ ] Edit a Journal on Device A while Device B deletes it; verify **Conflicts** labels the accepted deletion, **Keep mine** reinstates the journal with balanced entries, rebuilt balances, and `journal.reinstated` audit linkage, and existing reversal pairs retain both entries and links.
- [ ] Trigger conflicts on Account, Budget, and Planned Payment; confirm dependent actions hold until resolution, independent actions keep syncing, and replayed audit events never enter **Conflicts** or duplicate.

### C. Planned Payment Convergence

- [ ] Generate the same Planned Payment occurrence (`PLANNED`) offline on Device A and Device B; reconnect and confirm one canonical `PLANNED` journal and monotonic `nextOccurrence` advancement.
- [ ] Send a late `PLANNED` copy after the occurrence is already `POSTED` or `SKIPPED`; confirm it converges without demoting the occurrence.
- [ ] Post the same occurrence offline on both Devices with matching financial entries; confirm single settlement with merged non-conflicting evidence and audit events.
- [ ] Post the same occurrence offline on both Devices with differing amounts; confirm one active `POSTED` journal in books and one `planned_occurrence_diverged` conflict.
- [ ] Verify a distinct `plannedPaymentId` on the same day/accounts/amount stays separate, and settling past `endDate` transitions status to `COMPLETED`.

### D. Per-Device Pause/Resume & Sign-Out Factory Reset

- [ ] Switch Workplace sync to **Off** on Device A; edit on both Devices; verify zero uploads/downloads on Device A while paused and full bidirectional catch-up when switched back to **Automatic**.
- [ ] Initiate cloud sign-out with a published Workplace, a downloaded Workplace, a local-only Workplace, pending edits, and open conflicts; verify counts, backup export, **Sync before signing out**, and cancel preservation.
- [ ] Confirm sign-out runs full local Factory Reset, does **not** request cloud deletion, and signing back in lets the User download accepted cloud Workplaces again.

### E. Cloud Workplace Deletion, Restore & Expiry

- [ ] Run **Remove from this Device** on Device A; verify local copy is removed while cloud Workplace and Device B remain intact and selectable.
- [ ] Run **Delete from cloud and this Device** on Device A; verify pre-confirmation screen shows the 30-day deadline, pending edit count, and open conflict count; confirm server lock is verified before local deletion (including lost-response recovery).
- [ ] Verify pending-deletion Workplace is hidden from normal new-device selection (`list_owned_workplaces`) and all sync/download RPCs return `WORKPLACE_DELETION_PENDING`.
- [ ] Verify Device B preserves its local data, outbox, and checkpoint, pauses sync, and displays pending-deletion status on reconnect.
- [ ] Restore as Owner before the 30-day deadline; verify Workplace returns to normal selection and Device B resumes catch-up.
- [ ] Re-request deletion and advance/verify past `deletion_expires_at`: confirm restore and sync are rejected **immediately** (`WORKPLACE_DELETION_EXPIRED`) even before the hourly `pg_cron` sweep runs, physical cascade purge completes within the bounded **60-minute** `pg_cron` window (and is idempotent on retry), and offline Device B reconnecting after expiry preserves its local books as local-only without auto-publishing, merging, or erasing them.

### F. Old-Client Compatibility & Rollout Safety

- [ ] Reconnect the oldest supported build (`workplace-sync.v1`, schema `v42`) after staging migrations; confirm listing, push, and pull succeed cleanly.
- [ ] Reconnect an unsupported client (schema `<= 41` or unsupported `contractVersion`) with pending edits; confirm sync pauses with **Update required to sync**, checkpoint/outbox/local books remain intact, offline editing continues, and upgrading to a compatible build resumes sync from the preserved checkpoint.
- [ ] Measure staging sync API p95 latency and error rate at 2x expected pilot concurrency (target: `< 500 ms` p95, `< 1%` error rate).
