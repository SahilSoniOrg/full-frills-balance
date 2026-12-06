# Workplace sync

**Status** · Implemented on the unreleased sync branch. Contract version `workplace-sync.v1`.

One User can edit the same Workplace on multiple Devices, including while offline. Each enrolled Device keeps a complete local copy of the in-scope books in WatermelonDB. Supabase holds the latest accepted state. A local save is immediately usable on that Device and becomes visible on other Devices after sync.

Phase 1 supports one Owner per cloud Workplace and automatic sync. Invitations, shared editing across Users, historical cloud backups, and client-side encryption are outside this phase.

## Ownership and consent

- The User signs up or signs in through Supabase Auth. Once the User has an authenticated session, enroll this installation as a Device for that User. Use a stable enrollment ID across retries. Cloud enrollment is separate from local Device registration and the telemetry ID.
- The server checks the User's Owner relationship with the Workplace on every synced read and write. It also checks Device enrollment. The Device's active Workplace selection stays local. [User, Device, Workplace, and Setup](../user-device-workplace/spec.md)
- Sign-in and Device enrollment leave each Workplace's sync state unchanged. The User explicitly enables sync for a local Workplace or selects an existing cloud Workplace to download on this Device.
- Phase 1 uploads financial records without client-side encryption. The service can read the synced books. Before first upload, tell the User which data will leave the Device, including contact email addresses on Person records. State that the service can read it, and link the updated privacy policy. Update the policy before enabling sync for real users. [Current privacy policy](../../../PRIVACY.MD)
- Use an explicit allowlist for cloud data. Sync the canonical books, eligible Workplace settings, audit references, and `Person.email` contact addresses. Keep Gmail messages, email inbox records, raw email content, raw SMS, the Device inbox, Device preferences, Setup drafts, and User appearance preferences local. Rebuild derived balances and reports on each Device.

## Enroll a Workplace

1. **Publish a local Workplace.** After opt-in, prepare a consistent set of eligible records and audit events. Preserve their existing IDs, timestamps, and known provenance. Record who published the cloud Workplace and from which Device. Leave unknown historical attribution unknown. Create the Owner relationship and establish a sync checkpoint for the uploaded state. Retries reuse the same cloud identity. Edits outside the uploaded state remain pending.
2. **Download a cloud Workplace.** Show the cloud Workplaces the signed-in User owns. When the User selects one, download a consistent set of books and its matching checkpoint. Validate and publish the local copy before opening it through the launch coordinator.

An enrolled local copy already has a cloud Workplace identity and a checkpoint. A local-only Workplace, including a file-restored copy, can publish as a new cloud Workplace. There is no flow that merges an independent local Workplace into an existing cloud Workplace.

## Exchange changes

- **Automatic** sync attempts uploads after local changes and checks for downloads when the app opens, reconnects, or receives a Realtime signal. **Sync now** retries immediately while sync is enabled. A Realtime signal prompts a pull. The checkpoint also lets the Device catch up after a missed signal. [Supabase Realtime delivery behavior](https://supabase.com/blog/realtime-or-pipelines-how-to-choose-the-right-tool)
- **Off** pauses uploads and downloads on this Device for that Workplace. The User can keep editing. The Device retains the checkpoint and pending edits and shows when it last synced. Returning to **Automatic** resumes both directions.
- Record a local edit and its pending sync action together. Give each action a stable ID so a retry after a lost response cannot post it twice. Treat a journal and its affected entries and links as one accounting action. Accept or apply the whole action atomically.
- Record the originating Device and local edit time with each pending action. On upload, derive the acting User from the authenticated session and record the server acceptance time. Link the accepted action to its eligible audit events. User and Device attribution explain history. Revisions and server order determine conflicts and sync progress.
- Pull accepted changes in server order. Advance the checkpoint only after the changes and any resulting conflict records are durable on the Device. Keep the checkpoint separate from the revision an edit was based on. A journal's financial date has no bearing on sync order.
- New journals with independent IDs sync independently. If a Device creates and deletes a journal that it can prove the server never accepted, it can drop both pending actions. Otherwise, sync the deletion by journal ID so other Devices converge. A separate journal keeps its own identity.

## Resolve conflicts

One conflict mechanism covers every synced Workplace entity. When the same entity changes on two Devices, the first change the server accepts becomes current. Apply the accepted version to the active books and preserve the stale proposal in **Conflicts**. Keep multi-record actions together. For example, a journal and its entries resolve as one accounting action.

Independent changes keep syncing. Hold an action when it requires the result of an unresolved action. For example, a pending journal waits for the Account creation it references. A journal that uses existing Accounts can continue. Revalidate held actions after resolution.

Audit logs are append-only. Preserve distinct eligible events by their stable IDs and deduplicate retries of the same event. Audit records never enter **Conflicts**.

| Choice                   | Result                                                                                                                                        |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| **Keep cloud**           | Discard the local proposal. The accepted cloud version remains in the books.                                                                  |
| **Keep mine**            | Submit the chosen local proposal against the cloud revision the User reviewed. If the cloud revision changed again, show the latest conflict. |
| **Discard my conflicts** | Discard only the displayed disputed local proposals. Conflict-free pending edits still sync.                                                  |

Show an accepted deletion as such in the conflict. **Keep mine** can reinstate the edited journal through a validated action. Preserve its link to the prior audit history and rebuild affected balances. Preserve existing reversal pairs and their links when syncing books that contain them. Creating or undoing a reversal through sync conflict resolution is outside Phase 1.

## Reconcile Planned Payment occurrences

Each Device can generate upcoming `PLANNED` journals and auto-post independently, including offline. Use the Workplace, Planned Payment ID, and stable scheduled occurrence identity from generation through posting. Different installments remain separate. The date the money moved can differ from the scheduled occurrence. [Occurrence model](../evidence-driven-planned-payment-settlement/spec.md#occurrence-model-current-code)

- When two Devices automatically generate the same occurrence, keep the accepted cloud occurrence. An incoming generated copy cannot move an already posted or skipped occurrence back to `PLANNED`. Resolve generation automatically and carry dependent actions forward against the accepted occurrence.
- Treat `nextOccurrence` as generation progress. Advance the accepted cursor with the corresponding accepted generation. When a Device's cursor differs, reconcile it with the accepted schedule and generated occurrences. An incoming cursor by itself cannot skip an occurrence. Concurrent User edits to a schedule follow the normal conflict rule.
- If two Devices post the same occurrence and the financial entries agree, settle it once. Retain eligible audit and evidence links from both sides.
- If the same occurrence has different financial entries, keep the accepted posting in the books and let the User resolve the competing posting. Apply the decision to one occurrence and count its financial effect once.
- Distinct Planned Payment IDs remain distinct even when bank details match. Bank evidence is secondary to plan and occurrence identity. Manually created journals with distinct IDs sync independently. Similar amounts, accounts, and times cannot merge them or create a sync conflict. [Planned Payment settlement](../evidence-driven-planned-payment-settlement/spec.md#concurrency)

## Sign out

Explicit sign-out performs the app's local Factory Reset. It clears the current session, all local Workplaces, pending edits, conflicts, and other app data on this Device. A Workplace first published from this Device follows the same rule as one downloaded to it. Accepted cloud books remain available to the User. After reset, normal launch and Setup resolve the empty installation. Session expiry pauses sync until the User signs in again.

Before resetting, show the number of pending edits and conflicts, and identify any local-only Workplaces or publications the server has yet to accept. Explain that local-only books will be lost and can be exported before continuing. Offer **Sync before signing out** for pending cloud changes. If that attempt fails or leaves conflicts, show the remaining count. Require explicit confirmation before resetting.

## Remove a synced Workplace

Ask the User to confirm before removing a synced Workplace. Then offer two choices:

- **Remove from this Device** deletes the local copy and local sync state. The cloud Workplace remains available, so the User can select it and resume sync later.
- **Delete from cloud and this Device** deletes the local copy and marks the cloud Workplace for deletion. The backend retains the marked Workplace for 30 days, then permanently deletes it and all data owned by that Workplace through cascading deletion.

Cloud deletion applies to the whole Workplace. Signing out does not request cloud deletion.

## Release compatibility

The sync contract is a single version, `workplace-sync.v1`. Before the first ship, the app and the backend may change together. There is no supported-client window yet, so do not keep an older client working against a newer backend.

Keep the Supabase config and the SQL baseline in the Expo repository under `supabase/`. Review app and contract changes together. Deploy the backend through local development, hosted staging, and hosted production. When the baseline changes before ship, reset or wipe staging.

Pause sync and show **Update required to sync** only after a supported-client window exists. Until then, that pause stays unused. Preserve the last usable checkpoint and pending work, and let the User keep editing locally. Resume from that state on a compatible build. A normal journal conflict goes to **Conflicts**.

## Acceptance cases

1. Sign in with existing local books. Confirm that upload begins only after explicit Workplace opt-in. Select that Workplace on a second Device and verify that it opens with the expected journals and balances.
2. Create different journals on two offline Devices. Reconnect both and verify that both journals arrive once. Repeat with a lost upload response and a missed Realtime signal.
3. Edit the same journal on two Devices. Verify that the accepted version shows in the books, the other proposal reaches **Conflicts**, and a separate pending journal still syncs. Exercise both resolution choices and the bulk conflict action.
4. Edit a journal on one Device while another deletes it. Verify that either outcome can be chosen, that reinstating the edited journal keeps balances correct, and that prior audit events remain traceable. Verify that existing reversal pairs retain both entries and their links after sync.
5. Generate the same Planned Payment occurrence on two offline Devices. Verify one upcoming journal and consistent generation progress. Repeat with a late generated copy after posting. Verify one posting for matching entries and a conflict for differing amounts. Verify that another occurrence and a different plan remain separate.
6. Pause sync, make edits on both Devices, and resume. Verify that the paused Device does no transfers until it resumes, then catches up.
7. Verify that another User cannot read or write the Workplace and that the sync payload excludes raw source messages. Incompatible-client update handling waits until a supported-client window exists. Until then the app and backend ship together on `workplace-sync.v1`.
8. Edit the same synced Account, Budget, or Planned Payment on two Devices. Verify that the shared conflict flow keeps independent actions moving and holds actions that depend on the disputed change. Verify that retrying audit events creates no duplicates or review items.
9. Sign out with a Workplace first published here, one downloaded here, local-only books, and pending edits. Verify disclosure and cancellation before reset. Confirm that an approved reset clears all local app data and that accepted cloud books can be downloaded after signing in again.
10. Confirm that sign-up can complete and Device enrollment can retry without uploading any books. Publish a Workplace with old audit records and verify that original timestamps and attribution are preserved. Make an offline edit and verify its Device and User attribution after sync.
11. Remove a synced Workplace from one Device and verify that its cloud copy remains selectable. Request cloud deletion and verify that the backend marks it for deletion, then cascade-deletes its data after 30 days. Verify that `Person.email` syncs as contact information while Gmail messages, email inbox records, and raw email content never enter a Phase 1 sync payload.
