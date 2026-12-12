# Test workplace sync on iOS

Use this plan for the iOS sync release smoke and for new Detox coverage. The goal is to prove that a person can opt in, use the same books on another device, understand sync problems, and recover without losing unsent work.

## Prepare

- Use the approved disposable iOS simulator and a disposable Supabase project with the current migration. Do not reset a simulator or database containing personal data.
- The current Detox suite runs Device A in iOS and models Device B with a second Supabase client. Use a second simulator for manual verification that depends on Device B's UI.
- Create synthetic owners and cloud workplaces per test. Keep credentials out of the repository and test logs.
- Give the first workplace an account and a recognizable transaction. Keep the second workplace local only.
- The Detox recovery case opens a generated recovery deep link directly. Configure a local mail sink to cover the full reset-email request and delivery path. The current “offline” case pauses sync in the app; it does not disable network connectivity.
- Confirm both clients use the disposable backend. Keep the original backend and simulator data untouched.

The current Detox launch helpers reset app data. Run them only on a disposable simulator. The existing [two-context web sync spec](../../../e2e/web/specs/workplace-sync.spec.ts) exercises backend operations with two clients; it does not replace an iOS user-interface round trip.

## Release-blocking journeys

| Case | Procedure | Expected result | Automation target |
| --- | --- | --- | --- |
| First-device opt-in | Open Workplace settings, choose **Sign in to sync**, authenticate, and review the disclosure. Cancel once, then confirm. | Sign-in alone uploads nothing. The disclosure identifies the chosen workplace and describes unencrypted data. Publication starts only after confirmation. | Detox with a disposable local backend. |
| Fresh-device restore | On a clean installation, enter a name, accept the privacy notice, and choose **Sign in & restore from Cloud**. Sign in and download the workplace. | Cloud Account opens from setup. The downloaded workplace opens with its account and transaction. Setup does not restart after relaunch. | Detox with a second simulator and a seeded cloud workplace. |
| Local edits and sync | Edit the same workplace on each device in turn. Use **Sync now**, then reopen the other device. | Each accepted edit appears on the other device. The status and last-sync time match the result. | Detox for the UI plus backend assertions for final records. |
| Paused sync and resume | Turn sync off in the iOS app, edit locally, and confirm the backend has not received the edit. Turn sync on and sync again. | The edit remains usable locally and reaches cloud after sync resumes. | Detox with the iOS app and the backend Device B client. |
| Conflict | Turn sync off in the iOS app, rename a record locally, then update the same cloud record through Device B. Resume sync, review the conflict, and choose a version. | The app identifies the conflict and the chosen value reaches cloud. | Detox with the iOS app and the backend Device B client. A second UI device is still needed to verify both-device presentation. |
| Remove from device | Queue an edit or conflict, then choose **Remove from this Device**. Cancel. Repeat with explicit confirmation only on disposable data. | The warning states that unsent work will be lost. Cancel preserves the local copy. Confirm removes only the local copy; the cloud retains its last accepted state. | Detox with seeded pending work. |
| Sign out | Leave one synced workplace with pending work and one local-only workplace. Open sign-out review. Cancel, then complete sign-out with the required confirmation. | The review identifies unsent work. Cancel preserves both workplaces. Sign-out retains the local-only workplace and removes the synced local copy. | Detox with seeded pending work. |
| Cloud deletion and restore | Seed a pending deletion through Device B, sync in iOS, and restore. Then request cloud deletion in iOS and restore from Cloud Account. | iOS explains the deletion, cancels it when asked, and lists the pending cloud copy for restore. The registered empty device returns to setup with a Cloud restore action. | Current Detox coverage uses Device B's backend client. A second simulator is needed to verify the other device's local copy and paused status. |
| Password recovery | Open a generated recovery link on iOS, set a new password, and sign in. Repeat with an expired link. | A valid link opens the reset screen and the new password works. An expired link gives a useful recovery path. | Detox deep-link coverage. Email delivery and link opening from Mail still need a local mail sink and manual iOS check. |

## Additional UX checks

1. Check first use, repeat use, loading, empty, error, and retry states in Cloud Account.
2. Check that issue counts and labels agree in the dashboard, drawer, Workplace settings, and conflict screen.
3. Check a long workplace name, a small screen, large text, and VoiceOver labels for the disclosure and destructive confirmations.
4. Restart the app after an interrupted download, a queued edit, and a failed sync. Confirm the data and recovery action remain available.
5. Revoke the second device using synthetic data. Verify that it cannot sync until re-enrolled.

## Record results

For each case, record the app commit, simulator and iOS version, backend identity, observed result, and evidence. Mark a case **blocked** when a prerequisite is unavailable. Do not infer an iOS UI pass from unit tests, a backend RPC, or a web test.
