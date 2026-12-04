Privacy Policy for Full Frills Balance

Effective Date: December 4, 2026

Last Updated: December 4, 2026

Public copy: https://fullfrills.sahilsoni.in/privacy.html

Welcome to Full Frills Balance. This Privacy Policy explains how Full Frills Balance handles your information and protects your privacy.

Policy update (December 4, 2026): This update documents optional Phase 1 cloud sync for explicitly selected Workplaces. Phase 1 cloud sync uploads synced financial records without client-side encryption, meaning the service can read synced books. It also identifies synced Person contact email addresses (`Person.email`), confirms that Gmail messages, email inbox records, and raw email content stay excluded from cloud sync, and documents per-Device pause controls, full local Factory Reset on explicit cloud sign-out, and cloud Workplace deletion with a 30-day locked retention and Owner restore window before permanent server deletion.

1. Overview

Full Frills Balance is designed primarily as a local-first personal money management application. It does not connect to bank accounts; financial records are based on information you enter, SMS messages you choose to import, files you choose to import, or transaction emails you choose to connect.

By default, financial data entered or generated inside the app remains stored locally on your device and is not uploaded to external servers. If you choose to sign in to a cloud account and explicitly enable Phase 1 cloud sync for a Workplace, allowlisted records for that Workplace are synced through our cloud backend (Supabase) as described in Section 12.

2. Financial Data Stored Locally

Unless you explicitly enable optional Phase 1 cloud sync for a Workplace, the following data is stored only on your device:

income and expense entries

balances

journals

account names

categories

transaction descriptions

imported transaction records, including selected details from matched Gmail messages

rule-based tagging preferences

For Workplaces where you do not enable cloud sync, we do not store this financial data on our servers.

The app may also store the version of this Privacy Policy you acknowledged and the acknowledgement time. That local record is the app's acknowledgement state and remains on your device. If product analytics is enabled, the app may send a best-effort pseudonymous acknowledgement event to PostHog with the policy version as its event-specific data, alongside the standard analytics and device context described below. This telemetry is not a signed legal record. It does not send the policy text, a signature, or your financial records.

3. SMS Access and Transaction Import

On Android, Full Frills Balance may request SMS permissions to automatically check incoming messages for transaction details. Automatic SMS import is optional and starts only after you enable it in Settings.

SMS access is used only to:

scan your inbox when you manually start an import

read incoming SMS messages while automatic import is enabled

detect whether a message is transaction-related

extract transaction details such as amount, sender, and transaction type

create transaction entries inside the app

SMS scanning and parsing happen on your device. The first time you enable automatic import, the app scans up to 50 recent inbox messages as an initial catch-up. Matching transaction messages enter the SMS import flow and may be auto-posted under rules you configured. While automatic import is enabled, the app checks every incoming SMS locally to determine whether it contains a transaction, including messages it later ignores. Android may start a short background task when an SMS arrives, even if the app is not open. The app also checks for missed messages at startup and when it returns to the foreground. Android may delay background work while the app is force-stopped or restricted; the app catches up when it can run again. Disabling automatic import stops future arrival-triggered processing.

On iOS, you can set up an optional Apple Shortcuts automation for bank texts. Shortcuts sends messages that match your filter to Full Frills Balance. The app may hold the text, sender, and arrival time locally until it can process the message. It removes the temporary copy after processing and adds transaction messages to the shared Device inbox for review. Turn off the automation in Shortcuts to stop sending new messages to the app.

For transaction-related messages captured in the SMS inbox, the app retains the sender and original message body locally, including after review, dismissal, import, or auto-posting. Linked journal details can display that source message so you can check the transaction against the original SMS. New captures keep the original message in the shared Device inbox; workplace records and journals reference it instead of making additional raw copies. Older inbox records and journal metadata may retain existing source content. Imported financial entries also retain extracted details such as amount, currency, merchant, and reference number, plus a one-way deduplication digest. Privacy maintenance hashes older deduplication identities and removes raw SMS fields from machine-generated audit payloads; it does not erase retained source messages or user-written notes. New SMS imports do not copy raw messages into journal notes, audit fields, or analytics.

SMS review notifications are optional and scheduled locally on your device. Their enablement and detail-preview settings apply to this device and are not included in exported backups. By default they contain a generic review prompt. You can choose detailed previews with extracted transaction information; the app hides these details while Privacy Mode or app lock is enabled. Notification routing uses local inbox and workplace identifiers rather than raw SMS content. The pending inbox is shared on the device; posting, dismissing, and rule decisions belong to each workplace.

SMS permissions are optional, and the app remains usable without granting SMS access or enabling automatic import. Android inbox scanning and arrival-triggered import require Android's SMS read and receive permissions.

We do not intentionally upload full SMS content, sender details, or message bodies to external servers, including when Phase 1 cloud sync is enabled.

Retained SMS source content has no automatic expiry. Importing, auto-posting, dismissing a message, or disabling automatic import does not delete it. It remains until you clear the app data, use Factory Reset, or uninstall the app. Privacy Mode hides the original SMS body in journal details. Backups you explicitly export may include original SMS content associated with the exported workplace records, including older journal source fields; the shared Device pending feed is not part of a workplace backup. These files remain under your control and are not encrypted by the app. Clearing app data does not delete backup files you previously saved or shared. SMS rule configuration may retain conditions you chose.

4. Gmail Access and Transaction Email Import

On supported iOS and Android devices, you may connect a Google account and grant Full Frills Balance the Google `gmail.readonly` permission. This permission can read messages across your Gmail mailbox, not only transaction emails. The app's capture search is limited to Inbox messages received after you connect it to a Workplace, and it may inspect unrelated Inbox messages on your device while matching. Google does not offer a read-only permission limited to transaction emails. Connecting Gmail is optional. The app remains usable without it. Automatic transaction capture and background Gmail checks on supported devices are separate optional settings.

When Gmail is connected, the app checks Inbox messages received after you connect Gmail for a Workplace. It may inspect messages unrelated to transactions to decide whether they match. The app reads message sender, subject, received time, message identifiers, and message text for this on-device check. For a matched transaction email, it processes the content on your device to identify transaction direction, amount, currency, merchant, reference number, and possible account. A transaction goes to the local inbox for review unless you separately enable automatic capture and the message meets the app's verification and matching requirements. Automatic capture applies only to eligible messages received after you enable it.

The app does not send Gmail messages, email inbox records, or raw email content to Full Frills Balance servers, including when optional Phase 1 cloud sync is enabled. Email parsing and transaction matching happen on your device. The app does not save the full email body as a transaction record. For a matched email, it stores selected details locally: sender, subject, received time, Gmail message identifiers, parsed transaction fields, processing status, and account-recognition details used for matching. These details are kept in the local transaction inbox and may also be present in related journal records and exported backups. Disconnecting Gmail or dismissing an inbox item does not delete its saved details. Gmail inbox items have no separate delete control; to remove those local records from this device, use Factory Reset or clear app data, which also removes other local app data. Enabled Apple or Android device backups may retain a copy of app data, including these details. Workplace backups you explicitly export may include saved transaction inbox and journal details; the app does not encrypt exported backups. Unmatched messages are not saved by the app. Message content temporarily fetched for parsing, previews, or signature checks is processed in memory and is not intentionally written to the app database, logs, or analytics.

Google processes sign-in and Gmail API requests under Google's own terms and privacy policy. The app uses Google's sign-in components and Gmail API directly from your device; analytics and crash-reporting providers do not receive Gmail bodies, sender details, subjects, access tokens, or parsed transaction content. Google's sign-in components provide and cache access credentials; the app does not write tokens to transaction records, logs, analytics, or exported backups. If you enable verified automatic capture, the app queries Google Public DNS with the sender domain and DKIM key selector to look up a public signing key; it does not send email content in that DNS request. The app stores a local association between the selected Workplace and Google account identifier, along with the Gmail history cursor and local capture settings.

The app's use of information received from Google APIs follows the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including its Limited Use requirements, and the [Google Workspace User Data and Developer Policy](https://developers.google.com/workspace/workspace-api-user-data-developer-policy). Gmail data is used only for the transaction capture and bookkeeping features described here.

You can turn off automatic capture and background checks in Gmail settings, or disconnect Gmail from a Workplace. Disconnecting stops future checks for that Workplace and removes its local connection and history cursor. If no other Workplace uses the same Google account, the app also asks Google Sign-In to revoke the app's access and signs out. Disconnecting does not erase transaction inbox details or journals already created. To remove saved Gmail inbox details from this device, use Factory Reset or clear app data; this also removes other local app data. You can review or revoke Google access from your Google Account security settings. Exported files and enabled device backups are managed separately and may retain copies.

5. Voice Entry

Voice entry is optional and asks for microphone and speech-recognition permission only when you start it. On iOS, the app uses Apple Speech Recognition; captured audio may be sent to Apple servers for processing. On Android, the device's selected speech-recognition service (for example Google) may process audio online under that provider's own privacy terms. The service returns transcript text to the app, which parses it on your device. If you apply the voice draft, its transcript is added to the local transaction note and may be included in backups you export. The app does not store audio recordings. Analytics may record that voice entry was started or that permission was denied, but not audio or transcript content.

6. Analytics and Telemetry

We use PostHog for product analytics and Sentry for crash reporting and performance traces.

Analytics may include only allowlisted event fields and values, including:

pages visited inside the app

onboarding completion

journal and budget creation (event counts only, not monetary values)

import and export actions (counts and formats, not row contents)

SMS import setting changes (enabled or disabled) and whether an SMS rule auto-posted a transaction (boolean values only)

Gmail feature setting changes, sync success or failure, and counts of captured transactions (channel and counts only; no email content or parsed transaction values)

in-app account creation events (account type and currency code only)

selected currency preference

app version, build, and variant

operating system name and version, and tablet flag

pseudonymous analytics identifiers

the network IP address sent with analytics requests and approximate location inferred from it, such as country, region, city, or postal code. The current PostHog project does not discard IP addresses.

privacy policy acknowledgement events (policy version as event-specific data)

We do not intentionally send:

transaction or budget amounts

conversion or funnel monetary values

merchant names

SMS text

balances

user-entered notes

privacy policy text or signatures

Analytics identifiers are pseudonymous and are used only to understand app usage and improve functionality.

PostHog session replay is disabled. We do not record in-app screenshots or screen replays for product analytics.

**Sentry (crash reporting)** is separate from PostHog. When enabled, error reports and performance traces may include error types, code locations (function names, file paths and line numbers from the app's own code), and navigation timing; error message text is removed before sending. Native crash reporting is disabled because its reports bypass the JavaScript privacy filters. Native crashes, freezes and out-of-memory terminations are not reported through the native SDK. We do not attach screenshots or screen layouts, and we do not enable Sentry session replay or screen recording.

7. Internet Use

Although Full Frills Balance is primarily offline, internet access is used for limited features:

retrieving currency exchange rates from ExchangeRate-API

sending analytics telemetry

connecting to Google for sign-in and, only if you connect Gmail, reading Inbox messages for transaction capture

using Apple Speech Recognition on iOS or the selected system speech-recognition service on Android when you start voice entry

looking up email signature keys through Google Public DNS when verified Gmail automatic capture is enabled (sender domain and DKIM key selector only)

authenticating your optional cloud account, enrolling your device, and syncing explicitly chosen Workplaces through Supabase when you use Phase 1 cloud sync

Exchange-rate requests do not include your transaction history or personal financial records.

8. Export and Backup

You may export app data as ZIP backup files containing your personal records.

Exported files remain under your control on your device.

Backups are not encrypted by the app, so you are responsible for protecting exported files.

If iCloud Backup or Android device backup is enabled, Apple or Android may include the app's local data in a backup associated with your account. This may include saved Gmail transaction details. These backups are controlled by your device and account settings, not by Full Frills Balance, and may retain copies after you clear app data or use Factory Reset. The app cannot access or remove those backup copies.

9. No Required App Account

Full Frills Balance does not require an app account or sign-in for ordinary local use. Gmail capture is optional and requires you to connect a Google account and grant Gmail read-only access. Phase 1 cloud sync is optional and requires you to create or sign in to a cloud account (email and password through Supabase Auth) and explicitly opt in per Workplace. Local-only use does not require:

login

email registration

phone number verification

cloud account

10. Data Sharing

We do not sell personal data.

Limited technical analytics may be processed by PostHog and Sentry strictly for app improvement and reliability. PostHog receives the network IP address sent with analytics requests; the current project does not discard it and may infer approximate location such as country, region, and city. If you connect Gmail, Google processes sign-in and Gmail API requests so the app can read messages you authorize. When verified Gmail automatic capture is enabled, Google Public DNS receives the sender domain and DKIM key selector so the app can look up the email's public signing key; this lookup contains no email body or parsed transaction data. Full Frills Balance does not send Gmail messages, email inbox records, or raw email content to its own servers or analytics providers.

If you sign in to a cloud account and enable Phase 1 cloud sync for a Workplace, Supabase hosts authentication, device enrollment, and your allowlisted synced Workplace records so your enrolled devices can exchange changes.

When you use voice entry, Apple Speech Recognition on iOS may receive captured audio for processing on Apple's servers. On Android, the selected system speech-recognition service may process audio online. The app parses the returned transcript locally and does not store audio recordings.

11. Permissions

Depending on features you choose to use, the app may request:

SMS permission for transaction import

Google Public DNS lookups for sender domain and DKIM key selector, if you enable verified Gmail automatic capture

Google sign-in and Gmail read-only access, if you connect Gmail

microphone and speech-recognition access, when you start voice entry

storage access for export and backup

Permissions are optional where possible and used only for app functionality.

12. Optional Phase 1 Cloud Sync

Full Frills Balance offers optional Phase 1 multi-device cloud sync for Workplaces you explicitly choose to publish or download. Declining cloud sync keeps local-only use available. Signing in and enrolling a device do not upload any local books until you explicitly publish a Workplace after reviewing the first-upload disclosure.

**Unencrypted client-side storage (readable by the service):** Phase 1 cloud sync does **not** use client-side encryption. Synced financial records are transmitted over HTTPS and stored in our Supabase backend in plaintext form, which means the service and its operators can read your synced books. Client-side encryption is not part of Phase 1.

**What Phase 1 cloud sync uploads (explicit allowlist):** When you enable cloud sync for a Workplace, only allowlisted records for that Workplace leave your device:

- Workplace name, icon, and default currency
- accounts, account metadata, and account matchers
- budgets and budget scopes
- planned payments and schedules
- journals, transaction lines (excluding derived running balances), and sanitized journal metadata
- People records, including synced Person contact email addresses (`Person.email`), phone numbers, payment handles, person-account links, open items, and settlement allocations
- sanitized SMS and voice transaction inbox records (parsed fields and one-way hashes only, without raw message bodies or senders)
- eligible Workplace settings (such as Safe to Spend horizon, auto-settle preference, and capture defaults)
- append-only sanitized audit history and cloud attribution metadata (authenticated User ID, enrolled Device ID, and edit/acceptance timestamps)

**What stays local-only and is excluded from Phase 1 cloud sync:**

- Gmail messages, email inbox records, raw email content, email subjects, and email capture provenance
- raw SMS message bodies, SMS sender addresses, and the shared Device SMS inbox
- derived balances, balance snapshots, and reports (rebuilt locally on each device)
- Device preferences, App Lock settings, Setup drafts, and User appearance preferences

**Pausing sync on a device:** Each synced Workplace has a per-Device **Automatic** and **Off** control. Switching a Workplace to **Off** stops both uploads and downloads on that device while allowing offline edits and preserving the local sync checkpoint and pending outbox. Switching back to **Automatic** resumes catch-up in both directions.

**Signing out and Factory Reset:** Explicit cloud-account sign-out runs the app's full local Factory Reset on this device. Before resetting, the app shows counts of local-only Workplaces, pending edits, conflicts, and failed uploads, offers backup export and **Sync before signing out**, and requires explicit confirmation. Canceling preserves all local data. Confirming sign-out clears downloaded cloud Workplaces, local books, pending edits, conflicts, sync state, and cached cloud identity from this device. Signing out does **not** delete your accepted cloud Workplaces from the server, so you can download them again after signing back in.

**Removing a synced Workplace or requesting cloud deletion:** Synced Workplaces offer two distinct removal choices. **Remove from this Device** deletes only the local copy and local sync state on this device while leaving the cloud Workplace and other devices untouched. **Delete from cloud and this Device** requires explicit confirmation after showing the 30-day deletion deadline and local pending edit/conflict counts; it immediately locks cloud uploads and downloads for that Workplace, hides it from normal new-device selection, removes this device's local copy once confirmed by the server, and pauses sync on other devices while preserving their local copies. As the Owner, you can restore a pending-deletion cloud Workplace from an enrolled device before the 30-day server deadline. At or after the exact 30-day server deadline, restoration and sync are immediately blocked and an automated hourly server purge permanently deletes the cloud Workplace and all Workplace-owned cloud data within up to 1 hour of expiry; any offline device that reconnects after expiry keeps its local copy as local-only without automatically republishing, merging, or erasing it.

13. Security

Local financial records and Gmail-derived transaction details stored on your device have no separate app-level encryption; you are responsible for securing your device and exported backup files.

For Workplaces where you opt in to Phase 1 cloud sync, data is transmitted over HTTPS and access is restricted on the server to your authenticated User account and enrolled Devices. Because Phase 1 synced records are not encrypted client-side, they are readable by the service.

14. Children’s Privacy

Full Frills Balance is not directed to children. If you are below the age at which you can provide valid consent under the law that applies to you, use the app only with a parent or legal guardian involved.

15. Privacy Requests and Contact

Local-only financial records and Gmail-derived transaction details are stored on your device, so we generally cannot access or recover them from our servers. Use the app’s Settings controls for export, restore, factory reset, sync pause, cloud sign-out, and Gmail disconnection. Disconnecting Gmail stops future checks but does not delete transaction records already saved locally. You can revoke Google access in your Google Account settings.

For data processed by Full Frills Balance or its service providers — including synced Phase 1 cloud Workplace records — you may contact us about privacy questions or requests such as access, correction, deletion, or withdrawal of consent where applicable. We may need to verify a request and may retain information where required by law.

Sahil Soni

sscsps@gmail.com

16. Changes to This Policy

This Privacy Policy may be updated when app features or data practices change. When an update materially changes how data is handled, we will update the effective and last-updated dates and provide an in-app or other appropriate notice where practical.

Update history:

- December 4, 2026 — documented optional Phase 1 cloud sync via Supabase, stating that synced financial records are not encrypted client-side and are readable by the service; named synced Person contact email addresses (`Person.email`); confirmed Gmail messages, email inbox records, and raw email content remain excluded from cloud sync; documented per-Device Automatic/Off controls, full local Factory Reset on explicit cloud sign-out, and cloud Workplace deletion with a 30-day locked retention and Owner restore window before permanent server deletion.
- November 12, 2026 — disclosed possible Apple server processing of iOS speech audio, Android system speech-provider processing, local storage of an applied transcript, and PostHog's IP-based approximate location; clarified Gmail data protection and retention.
- November 9, 2026 — documented optional Google sign-in and Gmail read-only access, on-device Inbox checks and transaction parsing, locally retained matched-email details, optional automatic and background capture, the effect of disconnecting, dismissing, Factory Reset, and clearing app data, and adherence to Google's Limited Use requirements.
- October 4, 2026 — documented optional automatic SMS import on Android at startup and on new-message arrival; documented retention of original transaction SMS for journal details and user-controlled backups, privacy maintenance, and allowlisted diagnostics and analytics.
- September 7, 2026 — clarified current local-first and no-bank behavior, export files, analytics and crash reporting, and planned privacy principles for optional encrypted sync. No sync feature was enabled by this update.
- March 5, 2026 — initial policy published.
