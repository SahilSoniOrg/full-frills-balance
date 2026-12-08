# Workplace sync

**Status** · Implemented on the unreleased sync branch. App and backend ship together before the first release.

A User can edit one cloud Workplace from multiple Devices, including while offline. Each enrolled Device keeps a complete local copy of the synced books in WatermelonDB. Supabase stores opaque copies of the latest accepted records. Local edits remain usable before sync.

Phase 1 supports one Owner per cloud Workplace and automatic sync. Invitations, shared editing across Users, historical cloud backups, and client-side encryption are outside this phase.

## Ownership and consent

- The User signs up or signs in through Supabase Auth. Enroll each installation as a Device after sign-in. Reuse its stable installation key across retries. Cloud enrollment is separate from local Device registration and the telemetry ID.
- The server checks the authenticated User, enrolled Device, and Owner membership on every sync read and write. The active Workplace selection stays local. [User, Device, Workplace, and Setup](../user-device-workplace/spec.md)
- Sign-in and Device enrollment do not change Workplace sync state. The User explicitly enables sync for a local Workplace or selects an existing cloud Workplace to download on this Device.
- Sync payloads are not encrypted. Supabase can read the uploaded books. Before the first upload, tell the User which data leaves the Device, including contact email addresses on Person records. Link the updated privacy policy. [Current privacy policy](../../../PRIVACY.MD)
- Sync the canonical books, eligible Workplace settings, audit references, and <code>Person.email</code> contact addresses. Keep Gmail messages, email inbox records, raw email content, raw SMS, the Device inbox, Device preferences, Setup drafts, and User appearance preferences local. Rebuild derived balances and reports on each Device.

## What the server owns

Cloud ownership and attribution use the Supabase Auth User ID (`auth.users.id`) as the User ID. There is no mirror User row or identity mapping. RLS remains enabled on every public table. Clients read identity and Workplace state through RPCs; only active-workplace sync hints grant direct SELECT for Realtime. When Supabase Auth links another provider identity to an existing account, that account's User ID remains the same; distinct Auth accounts are not merged.

Each book item lives in <code>public.workplace_records</code> under a client-defined <code>record_key</code>. A row stores its revision, server sequence, deletion flag, attribution, update time, and opaque JSON payload. A deleted record keeps any summary in its payload. The server does not interpret financial fields, check references, balance journals, merge occurrences, or reconcile schedule cursors.

Audit items live in <code>public.workplace_audit_events</code>. The server stores each opaque payload with its stable ID, server sequence, acceptance time, and known User and Device attribution. Unknown historical attribution stays NULL. The publisher is never substituted for missing historical attribution.

On first publication, supplied historical User and Device IDs must exist on the server; when both are known, the Device must belong to that User. Historical attribution is client-asserted metadata: these checks validate that the IDs exist and that a known Device belongs to a known User, but do not verify who originally performed the historical event. This does not require historical actors to be current Workplace members, so a future member's earlier events keep their attribution. Auth User ID changes do not rewrite stored historical IDs. Unknown attribution remains NULL through download, backup, and later publication.

Clients read records and audit events only through RPCs. The <code>workplace_sync_hints</code> table contains only Workplace IDs and sequence numbers. It wakes a Device so it can call the pull RPC.

<code>public.workplaces</code> stores the Owner, publishing Device, incarnation ID, publish time, current checkpoint, lifecycle timestamps, and creation and update times. It does not store display fields. Republishing after deletion expires can reuse the Workplace ID with a new incarnation. Sync operations that continue an existing cloud link check the expected incarnation before applying it to that generation. <code>list_cloud_workplaces</code> reads name, icon, and defaultCurrencyCode from the workplace:<uuid> record for all owned Workplaces. Missing or blank values fall back to Workplace, briefcase, and INR. It returns active Workplaces first, ordered by update time descending and ID ascending, followed by pending or expired deletions ordered by expiry time ascending and ID ascending. Each entry includes a <code>lifecycleStatus</code>; deletion entries also include deletion timestamps and <code>canRestore</code>.

## Enroll a Workplace

1. **Publish a local Workplace.** After opt-in, prepare a consistent set of records and audit events. Preserve record keys, payloads, audit IDs, and known historical attribution. Send them together in one `publish_workplace` RPC. The server creates the Owner membership and sets checkpoint 1. An Owner retry with the same Workplace ID returns the existing publication.
2. **Download a cloud Workplace.** Show active Workplaces returned by <code>list_cloud_workplaces</code>. Call <code>get_workplace_snapshot</code> until <code>hasMore</code> is false. The server reports the checkpoint and incarnation on every page. If either changes between pages, discard the partial snapshot and restart. Download audit events with <code>get_workplace_audit_page</code> at that checkpoint and incarnation. Validate and publish the local copy before opening it through the launch coordinator.

An enrolled local copy already has a cloud Workplace identity and a checkpoint. A local-only Workplace, including a file-restored copy, can publish as a new cloud Workplace. There is no flow that merges an independent local Workplace into an existing cloud Workplace.

## Exchange changes

- **Automatic** sync attempts uploads after local changes and checks for downloads when the app opens, reconnects, or receives a Realtime signal. **Sync now** retries immediately while sync is enabled. A Realtime signal prompts a pull. The checkpoint lets the Device catch up after a missed signal. [Supabase Realtime delivery behavior](https://supabase.com/blog/realtime-or-pipelines-how-to-choose-the-right-tool)
- **Off** pauses uploads and downloads on this Device for that Workplace. The User can keep editing. The Device retains the checkpoint and pending edits and shows when it last synced. Returning to **Automatic** resumes both directions.
- Store a local edit and its pending sync action together. Give each action a stable UUID so a retry after a lost response cannot post it twice. Keep a journal and its related records in one atomic action when the client requires them to change together.
- Send each action as { <code>actionId</code>, <code>clientEditedAt</code>, writes, <code>dependencies</code>?, <code>auditEvents</code>? }. Each write is { <code>recordKey</code>, <code>baseRevision</code>, deleted, payload }. A new record uses <code>baseRevision</code>: null. The payload is opaque JSON. Audit writes are { id, payload }.
- Postgres checks the action envelope, record-key strings, <code>dependencies</code>, base revisions, and Device ownership. It applies all writes in an action or none. A stale base revision returns a conflict with the accepted record, revision, sequence, time, and Device. A missing dependency returns <code>rejected_dependency</code>. A retry of an accepted or conflicted action returns <code>duplicate_idempotent</code>.
- The server increments <code>current_checkpoint</code> for each applied action. Rejected <code>dependencies</code> and revision conflicts do not advance it. Pull accepted changes in <code>serverSeq</code> order. Advance the local checkpoint only after the changes and any resulting conflict records are durable on the Device.
- Record the originating Device and local edit time with each action. On upload, derive the acting User from the authenticated session and record the server acceptance time. Link accepted audit events to that User and Device. Revisions and server order determine sync progress and conflicts.

### RPC contract

RPCs with <code>p_origin_device_id</code> require an authenticated session and an enrolled Device owned by that User. There is no Device revocation path in Phase 1; enrollment ownership is the Device gate. <code>enroll_device</code> needs an authenticated session and registers the Device under <code>auth.uid()</code>, reusing the same installation key across retries. Its <code>userId</code> is an <code>AuthUserId</code>, the ID from <code>auth.users</code>. Write RPCs keep <code>p_origin_device_id</code> for audit attribution. <code>purge_expired_workplaces</code> is service-role-only.

- <code>publish_workplace</code>(p_workplace_id uuid, p_origin_device_id uuid, p_incarnation_id uuid, p_records jsonb default '[]', p_audit_events jsonb default '[]') accepts records shaped as { <code>recordKey</code>, payload } and audit events shaped as { id, payload, actingUserId?, originDeviceId? }. It returns { workplaceId, incarnationId, ownerUserId, publishedByDeviceId, serverAcceptedAt, currentCheckpoint, recordCount, auditCount, alreadyPublished }. <code>ownerUserId</code> and audit <code>actingUserId</code> values are <code>AuthUserId</code> values.
- <code>get_workplace_snapshot</code>(p_workplace_id uuid, p_origin_device_id uuid, p_expected_incarnation_id uuid default null, p_after_key text default null, p_limit integer default 500) returns { workplaceId, incarnationId, checkpoint, records, <code>hasMore</code>, nextAfterKey }. Each record is { <code>recordKey</code>, revision, <code>serverSeq</code>, deleted, payload }, ordered by <code>recordKey</code>. Pass the first page's incarnation on later pages.
- <code>get_workplace_audit_page</code>(p_workplace_id uuid, p_origin_device_id uuid, p_expected_incarnation_id uuid, p_checkpoint bigint, p_after_seq bigint default 0, p_after_id text default null, p_limit integer default 500) returns { workplaceId, incarnationId, checkpoint, <code>auditEvents</code>, <code>hasMore</code>, nextAfterSeq, nextAfterId }. Each event is { id, <code>serverSeq</code>, actingUserId, originDeviceId, serverAcceptedAt, payload }.
- <code>push_workplace_actions</code>(p_workplace_id uuid, p_origin_device_id uuid, p_expected_incarnation_id uuid, p_actions jsonb) returns { workplaceId, results }. Each result is applied, conflict, <code>rejected_dependency</code>, or <code>duplicate_idempotent</code>. Conflict results carry a <code>conflicts</code> array.
- <code>pull_workplace_changes</code>(p_workplace_id uuid, p_origin_device_id uuid, p_expected_incarnation_id uuid, p_after_seq bigint default 0, p_limit integer default 100) returns { workplaceId, incarnationId, checkpoint, <code>hasMore</code>, entries }. Each entry is { <code>serverSeq</code>, <code>actionId</code>, actingUserId, originDeviceId, <code>clientEditedAt</code>, serverAcceptedAt, writes, <code>auditEvents</code> }.
- <code>list_cloud_workplaces</code>(p_origin_device_id uuid) returns { workplaces }. Each workplace has <code>workplaceId</code>, <code>incarnationId</code>, name, icon, <code>defaultCurrencyCode</code>, <code>updatedAt</code>, <code>publishedAt</code>, <code>currentCheckpoint</code>, and a <code>lifecycleStatus</code> of <code>active</code>, <code>deletion_pending</code>, or <code>deletion_expired</code>. Deletion entries also include <code>deletionRequestedAt</code>, <code>deletionExpiresAt</code>, and <code>canRestore</code>.
- <code>enroll_device</code>(p_installation_key text, p_platform text) returns a <code>userId</code> of type <code>AuthUserId</code> and Device enrollment fields. <code>request_workplace_deletion</code>(p_workplace_id uuid, p_origin_device_id uuid, p_expected_incarnation_id uuid) and <code>restore_workplace</code>(p_workplace_id uuid, p_origin_device_id uuid, p_expected_incarnation_id uuid) return the current <code>incarnationId</code>. <code>get_workplace_lifecycle_status</code>(p_workplace_id uuid, p_origin_device_id uuid) returns lifecycle state and a nullable incarnation. <code>purge_expired_workplaces</code>(p_batch_limit integer default 100) is service-role-only and runs through pg_cron.

## Resolve conflicts

The server compares revisions by <code>record_key</code>. If two Devices edit the same record from the same base revision, the first accepted write remains current. The other proposal goes to local **Conflicts**. If one write in an action conflicts, the server applies none of that action's writes. Independent actions can keep syncing. The client owns financial grouping and decides which records belong in one atomic action.

A dependent action waits until each dependency exists and is not deleted. Revalidate held actions after conflict resolution.

Audit events are append-only. Preserve distinct eligible events by their stable IDs and deduplicate retries. Audit events never enter **Conflicts**.

| Choice                   | Result                                                                                                                                        |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| **Keep cloud**           | Discard the local proposal. The accepted cloud record remains current.                                                                          |
| **Keep mine**            | Submit the chosen local proposal against the accepted revision the User reviewed. If that revision changed again, show the latest conflict.   |
| **Discard my conflicts** | Discard only the displayed disputed local proposals. Conflict-free pending edits still sync.                                                     |

Show accepted deletions as such in the conflict. **Keep mine** can reinstate a record by writing against the accepted deletion revision. The client rebuilds affected balances and preserves prior audit references.

When a local cloud link has a missing or different incarnation, pause sync. Do not apply records from the current cloud generation to the local books. Keep local books and queued edits intact. The User can export a backup, keep this copy as local-only, or remove it from this Device and download the current cloud Workplace. If the User keeps the copy as local-only, retire its old-generation conflicts as local-only proposals so the old cloud state cannot be applied later through conflict resolution.

An old-generation conflict proposal may not be present in the local books. Keep it listed as an unsent proposal without applying it or uploading it to a new generation. The User can recreate the edit manually or explicitly discard the proposal without changing the local books.

## Reconcile Planned Payment occurrences

Each Device can generate upcoming PLANNED journals and auto-post independently, including offline. Use the Workplace, Planned Payment ID, and stable scheduled occurrence identity from generation through posting. Different installments remain separate. The date the money moved can differ from the scheduled occurrence. [Occurrence model](../evidence-driven-planned-payment-settlement/spec.md#occurrence-model-current-code)

The client owns occurrence reconciliation. It sends the resulting records as ordinary opaque writes. Postgres does not compare financial entries, choose a canonical occurrence, merge evidence, or advance a Planned Payment cursor. Record revision conflicts still apply when two actions write the same record key.

- When two Devices automatically generate the same occurrence, the client keeps the accepted occurrence. A generated copy cannot move an already posted or skipped occurrence back to PLANNED.
- Treat nextOccurrence as client-side generation progress. Reconcile it with the accepted schedule and generated records. A cursor by itself cannot skip an occurrence. Concurrent User edits to a schedule follow the normal record conflict rule.
- If two Devices post the same occurrence and the financial entries agree, the client settles it once and retains eligible audit and evidence links from both sides.
- If the same occurrence has different financial entries, the client keeps the accepted posting and lets the User resolve the competing posting.
- Distinct Planned Payment IDs remain distinct even when bank details match. Manually created journals with distinct record keys sync independently. Similar amounts, accounts, and times cannot merge records or create a server-side financial conflict. [Planned Payment settlement](../evidence-driven-planned-payment-settlement/spec.md#concurrency)

## Sign out

Explicit sign-out performs the app's local Factory Reset. It clears the current session, all local Workplaces, pending edits, conflicts, and other app data on this Device. A Workplace first published from this Device follows the same rule as one downloaded to it. Accepted cloud books remain available to the User. After reset, normal launch and Setup resolve the empty installation. Session expiry pauses sync until the User signs in again.

Before resetting, show the number of pending edits and conflicts, and identify any local-only Workplaces or publications the server has yet to accept. Explain that local-only books will be lost and can be exported before continuing. Offer **Sync before signing out** for pending cloud changes. If that attempt fails or leaves conflicts, show the remaining count. Require explicit confirmation before resetting.

## Remove a synced Workplace

Ask the User to confirm before removing a synced Workplace. Then offer two choices:

- **Remove from this Device** deletes the local copy and local sync state. The cloud Workplace remains available, so the User can select it and resume sync later.
- **Delete from cloud and this Device** deletes the local copy and marks the cloud Workplace for deletion. The backend retains the marked Workplace for 30 days, then permanently deletes it and all data owned by that Workplace through cascading deletion.

Cloud deletion applies to the whole Workplace. Signing out does not request cloud deletion.

## Acceptance cases

1. Sign in with existing local books. Confirm that upload starts only after explicit Workplace opt-in. Select that Workplace on a second Device and verify that it opens with the expected journals and balances.
2. Create different records on two offline Devices. Reconnect both and verify that each accepted action arrives once. Repeat with a lost upload response and a missed Realtime signal.
3. Edit the same record on two Devices. Verify that the accepted version stays current, the other proposal reaches **Conflicts**, and an unrelated pending action still syncs. Exercise both resolution choices and the bulk conflict action.
4. Edit a record on one Device while another deletes it. Verify that either outcome can be chosen, that reinstating the edited record keeps local balances correct, and that prior audit events remain traceable.
5. Generate the same Planned Payment occurrence on two offline Devices. Verify one upcoming journal and consistent client-side generation progress. Repeat with a late generated copy after posting. Verify one posting for matching entries and a conflict for differing amounts. Verify another occurrence and a different plan remain separate.
6. Pause sync, make edits on both Devices, and resume. Verify that the paused Device does no transfers until it resumes, then catches up.
7. Verify that another User cannot read or write the Workplace and that sync RPCs preserve opaque financial and audit payloads. Verify that clients cannot read records or full sync events through REST.
8. Edit the same Account, Budget, or Planned Payment record on two Devices. Verify that the shared record conflict flow keeps independent actions moving and holds actions that depend on the disputed record. Verify that retrying audit events creates no duplicates or review items.
9. Sign out with a Workplace first published here, one downloaded here, local-only books, and pending edits. Verify disclosure and cancellation before reset. Confirm that an approved reset clears all local app data and that accepted cloud books can be downloaded after signing in again.
10. Confirm that sign-up can complete and Device enrollment can retry without uploading books. Publish a Workplace with old audit records and verify that original payloads and known attribution are preserved. Unknown attribution stays unknown.
11. Remove a synced Workplace from one Device and verify that its cloud copy remains selectable. Request cloud deletion and verify that the backend marks it for deletion, then cascade-deletes its records after 30 days. Verify that <code>Person.email</code> syncs as contact information while Gmail messages, email inbox records, and raw email content never enter a Phase 1 sync payload.
