# Workplace sync

**Status** · Implemented on the unreleased sync branch. App and backend ship together before the first release.

A User can edit one cloud Workplace from multiple Devices, including while offline. Each enrolled Device keeps a complete local copy of the synced books in WatermelonDB. Supabase stores opaque copies of the latest accepted records. Local edits remain usable before sync.

Phase 1 supports one Owner per cloud Workplace and automatic sync. Invitations, shared editing across Users, historical cloud backups, and client-side encryption are outside this phase.

## Ownership and consent

- The User signs up or signs in through Supabase Auth. Enroll each installation as a Device after sign-in. Reuse its stable installation key across retries. Cloud enrollment is separate from local Device registration and the telemetry ID.
- The server checks the authenticated User, enrolled Device, and Owner membership on every sync read and write. The active Workplace selection stays local. [User, Device, Workplace, and Setup](../user-device-workplace/spec.md)
- Sign-in and Device enrollment do not change Workplace sync state. The User explicitly enables sync for a local Workplace or selects an existing cloud Workplace to download on this Device.
- Sync payloads are not encrypted. Supabase can read the uploaded books. Before the first upload, tell the User which data leaves the Device, including contact email addresses on Person records. Link the updated privacy policy. [Current privacy policy](../../../PRIVACY.MD)
- Sync the canonical books, eligible Workplace settings, audit records (`audit_log:*`), and `Person.email` contact addresses. Keep `TransactionInboxRecord` rows, Gmail messages, raw email content, raw SMS, the Device inbox, Device preferences, Setup drafts, and User appearance preferences local. Rebuild derived balances and reports on each Device.

## What the server owns

Cloud ownership and attribution use the Supabase Auth User ID (`auth.users.id`) as the User ID. There is no mirror User row or identity mapping. RLS remains enabled on every public table. Clients read identity and Workplace state through RPCs; only active-workplace sync hints grant direct SELECT for Realtime. When Supabase Auth links another provider identity to an existing account, that account's User ID remains the same; distinct Auth accounts are not merged.

Each synced item—including `audit_log:*` records—lives in `public.workplace_records` under a client-defined `record_key`. A row stores its revision, server sequence, deletion flag, attribution (`acting_user_id`, `origin_device_id`), update time, and opaque JSON payload. A deleted record keeps any summary in its payload. The server does not interpret financial fields, check references, balance journals, merge occurrences, or reconcile schedule cursors.

Clients read records only through RPCs. The `workplace_sync_hints` table contains only Workplace IDs and sequence numbers. It wakes a Device so it can call the pull RPC.

`public.workplaces` stores the Owner, publishing Device, display fields extracted from the `workplace:<id>` record, publish time, current checkpoint, lifecycle timestamps, and update time. Each publication (including republishing after cloud deletion expires) mints a fresh `cloud_workplace_id` UUID, structurally isolating expired and republished generations. `list_cloud_workplaces` returns active Workplaces first (ordered by update time descending and ID ascending), followed by pending or expired deletions (ordered by expiry time ascending and ID ascending). Each entry includes `lifecycleStatus`, `deletionExpiresAt`, and `canRestore`.

## Enroll a Workplace

1. **Publish a local Workplace.** After opt-in, assign a stable cloud Workplace ID and a fresh attempt ID for each upload. Guard local writes during the upload. For more than 500 records, stage chunks of up to 500 records under the attempt ID. If staging stops early, start a new attempt from current local data. Before the final request, persist the exact snapshot, including synced audit records. The server validates the complete key set, creates the Owner membership and sets checkpoint 1 atomically. If the reply is lost, retry with the frozen snapshot and the same cloud Workplace ID. When linking the Workplace, queue any later local edits in the same local transaction. Pull subsequent cloud changes from checkpoint 1.
2. **Download a cloud Workplace.** Show active Workplaces returned by `list_cloud_workplaces`. Call `get_workplace_snapshot` until `hasMore` is false. The server reports the checkpoint on every page; if it changes between pages, discard the partial snapshot and restart. Validate and commit the local copy before opening it through the launch coordinator.

An enrolled local copy stores its `cloud_workplace_id` and checkpoint in `workplace_sync_states`. A local-only Workplace, including a file-restored copy, can publish as a new cloud Workplace. There is no flow that merges an independent local Workplace into an existing cloud Workplace.

## Exchange changes

- **Automatic** sync attempts uploads after local changes and checks for downloads when the app opens, reconnects, or receives a Realtime signal. **Sync now** retries immediately while sync is enabled. A Realtime signal prompts a pull. The checkpoint lets the Device catch up after a missed signal. [Supabase Realtime delivery behavior](https://supabase.com/blog/realtime-or-pipelines-how-to-choose-the-right-tool)
- **Off** pauses uploads and downloads on this Device for that Workplace. The User can keep editing. The Device retains the checkpoint and pending edits and shows when it last synced. Returning to **Automatic** resumes both directions.
- Store a local edit and its pending sync action together. Give each action a stable UUID so a retry after a lost response cannot post it twice. Keep a journal and its related records in one atomic action when the client requires them to change together.
- Push outbox actions in `sequence_num` order with transitive per-`recordKey` blocking per Workplace: if an action is conflicted, failed validation, or backing off, only subsequent actions that share (directly or transitively) a `recordKey` with it wait, while edits to unrelated records keep syncing. Send each action as `{ actionId, writes }`. Each write is `{ recordKey, baseRevision, deleted, payload }`. A new record uses `baseRevision: null`. The payload is opaque JSON.
- Postgres checks the action envelope, record-key strings, base revisions, and Device ownership. It applies all writes in an action or none. A stale base revision returns a conflict with the accepted record, revision, and deletion flag. A retry of an accepted action returns `duplicate_idempotent` via `sync_internal.applied_actions`.
- The server increments `current_checkpoint` for each applied action and upserts `workplace_sync_hints`. Revision conflicts do not advance it. Pull accepted changes in `serverSeq` order. Advance the local checkpoint only after the changes and any resulting conflict records are durable on the Device.
- On upload, derive the acting User from the authenticated session (`auth.uid()`) and record server acceptance time. Revisions and server order determine sync progress and conflicts.

### RPC contract

RPCs with `p_origin_device_id` require an authenticated session and an enrolled Device owned by that User. Sync RPC responses include `protocolVersion: 1`. `enroll_device` needs an authenticated session and registers the Device under `auth.uid()`, reusing the same installation key across retries and recording an optional human-readable `device_name`. Its `userId` is an `AuthUserId` (`auth.users.id`). Users can inspect enrolled devices with `list_enrolled_devices` and revoke another device with `revoke_device` (which deletes the device row and sets `published_by_device_id = null` on any workplaces it originally published). `purge_expired_workplaces` is service-role-only.

- `enroll_device(p_installation_key text, p_platform text, p_device_name text default null)` returns `{ protocolVersion, userId, deviceId, installationKey, platform, deviceName }`.
- `list_enrolled_devices(p_origin_device_id uuid)` returns `{ protocolVersion, devices }` where each item includes `deviceId`, `platform`, `deviceName`, `createdAt`, `updatedAt`, and `isCurrentDevice`.
- `revoke_device(p_origin_device_id uuid, p_target_device_id uuid)` revokes another enrolled device owned by `auth.uid()` (rejecting self-revocation) and returns `{ protocolVersion, revokedDeviceId }`.
- `stage_workplace_publish_chunk(p_workplace_id uuid, p_origin_device_id uuid, p_records jsonb, p_attempt_id uuid)` requires a non-null `p_attempt_id` and stages a batch of records for that attempt in `sync_internal.publish_staging_records` (pruned after 24h) before calling `publish_workplace`.
- `publish_workplace(p_workplace_id uuid, p_origin_device_id uuid, p_records jsonb, p_attempt_id uuid, p_expected_record_keys jsonb)` requires a non-null `p_attempt_id` and a `p_expected_record_keys` array. It merges staged records for that attempt with inline records shaped as `{ recordKey, payload }`, rejects the publish if the merged key set differs from `p_expected_record_keys`, and extracts Workplace display metadata from the `workplace:*` record. Returns `{ protocolVersion, workplaceId, ownerUserId, publishedByDeviceId, serverAcceptedAt, currentCheckpoint, recordCount, alreadyPublished }`.
- `get_workplace_snapshot(p_workplace_id uuid, p_origin_device_id uuid, p_after_key text default null, p_limit integer default 500)` returns `{ protocolVersion, workplaceId, checkpoint, records, hasMore, nextAfterKey }`. Each record is `{ recordKey, revision, serverSeq, deleted, payload }`, ordered by `recordKey`.
- `push_workplace_actions(p_workplace_id uuid, p_origin_device_id uuid, p_actions jsonb)` returns `{ protocolVersion, workplaceId, results }`. Each result is `applied`, `duplicate_idempotent`, or `conflict` (carrying a `conflicts` array of `{ recordKey, conflictReason, proposedBaseRevision, acceptedRevision, acceptedDeleted, acceptedPayload }`).
- `pull_workplace_changes(p_workplace_id uuid, p_origin_device_id uuid, p_after_seq bigint default 0, p_limit integer default 100)` returns `{ protocolVersion, workplaceId, checkpoint, hasMore, records, nextAfterSeq }`.
- `list_cloud_workplaces(p_origin_device_id uuid)` returns `{ protocolVersion, workplaces }`. Each workplace has `workplaceId`, `name`, `icon`, `defaultCurrencyCode`, `updatedAt`, `lifecycleStatus` (`active`, `deletion_pending`, or `deletion_expired`), `deletionExpiresAt`, and `canRestore`.
- `request_workplace_deletion(p_workplace_id uuid, p_origin_device_id uuid)` returns `{ protocolVersion, workplaceId, lifecycleStatus, deletionExpiresAt }`.
- `restore_workplace(p_workplace_id uuid, p_origin_device_id uuid)` returns `{ protocolVersion, workplaceId, lifecycleStatus }`.
- `purge_expired_workplaces(p_batch_limit integer default 100)` is service-role-only and runs through `pg_cron`.

## Resolve conflicts

The server compares revisions by `record_key`. If two Devices edit the same record from the same base revision, the first accepted write remains current. The other proposal goes to local **Conflicts**. If one write in an action conflicts, the server applies none of that action's writes. Because outbox actions use transitive per-`recordKey` blocking, only newer edits touching the conflicted record wait while unrelated records continue syncing.

Audit records (`audit_log:*`) are append-only and never enter **Conflicts**.

| Choice | Result |
| --- | --- |
| **Keep cloud** | Discard the local proposal. The accepted cloud record remains current. |
| **Keep mine** | Submit the chosen local proposal against the accepted revision the User reviewed. If that revision changed again, show the latest conflict. |
| **Discard my conflicts** | Discard only the displayed disputed local proposals. Conflict-free pending edits still sync. |

Show accepted deletions as such in the conflict. **Keep mine** can reinstate a record by writing against the accepted deletion revision. The client rebuilds affected balances and preserves prior audit references.

## Reconcile Planned Payment occurrences

Each Device can generate upcoming PLANNED journals and auto-post independently, including offline. Use the Workplace, Planned Payment ID, and stable scheduled occurrence identity from generation through posting. Different installments remain separate. The date the money moved can differ from the scheduled occurrence. [Occurrence model](../evidence-driven-planned-payment-settlement/spec.md#occurrence-model-current-code)

The client owns occurrence reconciliation. It sends the resulting records as ordinary opaque writes. Postgres does not compare financial entries, choose a canonical occurrence, merge evidence, or advance a Planned Payment cursor. Record revision conflicts still apply when two actions write the same record key.

- When two Devices automatically generate the same occurrence, the client keeps the accepted occurrence. A generated copy cannot move an already posted or skipped occurrence back to PLANNED.
- Treat `nextOccurrence` as client-side generation progress. Reconcile it with the accepted schedule and generated records. A cursor by itself cannot skip an occurrence. Concurrent User edits to a schedule follow the normal record conflict rule.
- If two Devices post the same occurrence and the financial entries agree, the client settles it once and retains eligible audit and evidence links from both sides.
- If the same occurrence has different financial entries, the client keeps the accepted posting and lets the User resolve the competing posting.
- Distinct Planned Payment IDs remain distinct even when bank details match. Manually created journals with distinct record keys sync independently. Similar amounts, accounts, and times cannot merge records or create a server-side financial conflict. [Planned Payment settlement](../evidence-driven-planned-payment-settlement/spec.md#concurrency)

## Sign out

Remote removal blocks sync and re-enrollment for the account and installation key. Updated apps check on startup, foreground, sign-in, web reconnect, a revoked sync result, and once per minute while active. Only confirmed revocation signs out the matching session. Local books, pending edits and exports remain accessible. Offline or older clients may remain signed in. A new installation identity is outside this restriction.

Another enrolled device can use **Registered devices → Removed devices → Allow again**. This permits re-enrollment with a new registration ID. It does not sign the device in. An existing session that missed the removal can reconnect. Only the matching account's revocation pauses are cleared, preserving manual sync settings.

Approval marks the installation for review even if it missed the entire removal interval. The server rejects incremental pushes until the returning client confirms that it has staged the review. The client reads accepted versions by key and atomically restores the cloud versions and saves each unapplied write as a conflict in each linked Workplace owned by this account. This includes matching revisions, local creations, deletions, retries and edits queued before removal. A missing cloud record is shown as **Not in cloud**. On the returning device, **Review changes** opens the Space’s saved proposals. **Later** leaves a reminder on the dashboard. **Apply local change** queues a reviewed write against the displayed revision. **Keep cloud version** discards the affected proposal. Local-only transaction proposals offer **Add transaction** and **Discard local transaction**. Grouped discards require confirmation. The review screen distinguishes paused or pending sync from completion. Unchanged records and local-only Workplaces are excluded. Once review preparation succeeds, normal sync resumes for unrelated new edits. Ordinary offline use without remote removal is unaffected.

Explicit sign-out removes synced Workplaces and their local sync state, outbox and conflicts. It preserves local-only books and clears interrupted publication metadata. The app verifies removal before clearing enrollment and signing out this Device. Other Devices stay signed in. Accepted cloud books remain safe in the cloud for when the User signs in again. If local-only Workplaces remain and the active Workplace was removed, the app switches to a remaining local Workplace; if no Workplaces remain on this Device, normal launch and Setup resolve the empty installation. Session expiry pauses sync until the User signs in again.

Before signing out, show how many synced Workplaces will be removed, confirm that local-only Workplaces stay untouched, and surface any non-zero pending edits, interrupted publishes, conflicts, or unsent changes. Offer **Sync before signing out** (and **Export backup** when unsynced changes exist), and require typed confirmation (`SIGN OUT`) whenever signing out would discard unsynced changes or conflicts.

## Remove a synced Workplace

Ask the User to confirm before removing a synced Workplace. Then offer two choices:

- **Remove from this Device** deletes the local copy and local sync state. The cloud Workplace remains available, so the User can select it and resume sync later.
- **Delete from cloud and this Device** deletes the local copy and marks the cloud Workplace for deletion. The backend retains the marked Workplace for 30 days, then permanently deletes it and all data owned by that Workplace through cascading deletion.

Cloud deletion applies to the whole Workplace. Signing out does not request cloud deletion.

## Acceptance cases

1. Sign in with existing local books. Confirm that upload starts only after explicit Workplace opt-in. Select that Workplace on a second Device and verify that it opens with the expected journals and balances.
2. Create different records on two offline Devices. Reconnect both and verify that each accepted action arrives once. Repeat with a lost upload response and a missed Realtime signal.
3. Edit the same record on two Devices. Verify that the accepted version stays current, the other proposal reaches **Conflicts**, and resolving it unblocks pending edits. Exercise both resolution choices and the bulk conflict action.
4. Edit a record on one Device while another deletes it. Verify that either outcome can be chosen, that reinstating the edited record keeps local balances correct, and that prior audit events remain traceable.
5. Generate the same Planned Payment occurrence on two offline Devices. Verify one upcoming journal and consistent client-side generation progress. Repeat with a late generated copy after posting. Verify one posting for matching entries and a conflict for differing amounts. Verify another occurrence and a different plan remain separate.
6. Pause sync, make edits on both Devices, and resume. Verify that the paused Device does no transfers until it resumes, then catches up.
7. Verify that another User cannot read or write the Workplace and that sync RPCs preserve opaque financial and audit payloads. Verify that clients cannot read records through REST.
8. Sign out with a Workplace first published here, one downloaded here, local-only books, and pending edits. Verify disclosure and cancellation before reset. Confirm that an approved reset clears all local app data and that accepted cloud books can be downloaded after signing in again.
9. Confirm that sign-up can complete and Device enrollment can retry without uploading books. Publish a Workplace with old audit records and verify that original payloads are preserved.
10. Remove a synced Workplace from one Device and verify that its cloud copy remains selectable. Request cloud deletion and verify that the backend marks it for deletion, then cascade-deletes its records after 30 days. Verify that `Person.email` syncs as contact information while inbox records, Gmail messages, and raw email/SMS content never enter a Phase 1 sync payload.
