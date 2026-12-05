# Phase 1 Workplace sync contract

**Status:** Frozen PR 1 contract for [Phase 1 Workplace sync](spec.md).

**Contract version:** `workplace-sync.v1`

**Local database baseline:** WatermelonDB schema `v42` ([`schema.ts`](../../../src/data/database/schema.ts)).

This document freezes the Phase 1 field-level allowlist, exclusions, atomic write groups, dependency rules, identity/provenance/revision semantics, versioned request/response shapes, conflict proposal representation, and repository boundary mapping so backend (`supabase/`) and app implementation PRs build against one explicit contract. `Person.email` is an allowed contact field. Gmail messages, email inbox records, and raw email content remain excluded.

It implements the settled product decisions in [the Workplace sync spec](spec.md) without reopening them. It does not assume [`WORKPLACE_DATA_TABLES`](../../../src/services/workplace/workplaceDataTables.ts) is the cloud allowlist.

---

## 1. Contract invariants and compatibility

1. **Explicit allowlist.** Only entities and fields explicitly listed as **Synced** in §2 may leave the Device or be accepted by the server. Unknown entities, unknown fields, excluded local fields, Gmail/email message data, or raw SMS content MUST be rejected by schema validation on both publish and incremental push. The explicitly allowlisted `Person.email` contact field is not email message data.
2. **Protocol versioning & compatibility matrix.** Every request and response carries `contractVersion: "workplace-sync.v1"`. Clients also send `clientSchemaVersion` (integer, currently `45`, minimum supported `42`) and `clientAppVersion` for diagnostics and minimum-version enforcement. Authoritative server metadata is exposed via `public.get_sync_compatibility_matrix()` and mirrored in `src/services/sync/compatibilityMatrix.ts`.
   - When the server does not accept a client's `contractVersion` or `clientSchemaVersion`, it rejects requests with `CONTRACT_VERSION_UNSUPPORTED` or `CLIENT_SCHEMA_VERSION_UNSUPPORTED:min=42`, without modifying cloud books.
   - On either error, the client pauses sync for that Workplace (`syncPausedReason = 'update_required'`), shows **Update required to sync**, preserves `lastAcceptedCheckpoint`, all local outbox/conflict rows, and local books, and allows continued offline editing until upgraded.

### 1.1 Compatibility matrix (`workplace-sync.v1`)

| Server Contract | Client Contract | Client Schema Version | Status | Behavior |
| --- | --- | --- | --- | --- |
| `workplace-sync.v1` | `workplace-sync.v1` | `45` (current) | **Supported** | Full Phase 1 sync, including legacy budget interval repair and 30-day cloud deletion metadata. |
| `workplace-sync.v1` | `workplace-sync.v1` | `44` | **Supported** | Full Phase 1 sync including 30-day cloud deletion metadata. |
| `workplace-sync.v1` | `workplace-sync.v1` | `43` (PR 5–9a) | **Supported (additive)** | Full incremental sync, conflicts, and Planned Payment convergence across additive migrations. |
| `workplace-sync.v1` | `workplace-sync.v1` | `42` (PR 1–4 baseline) | **Supported (oldest)** | Publish/download and baseline v1 RPCs remain compatible across additive migrations. |
| `workplace-sync.v1` | `workplace-sync.v1` | `<= 41` | **Unsupported** | Server rejects with `CLIENT_SCHEMA_VERSION_UNSUPPORTED:min=42`; client pauses sync (`update_required`) and retains checkpoint, outbox, and local data. |
| `workplace-sync.v1` | Other (`v0`, `v2+`) | Any | **Unsupported** | Server rejects with `CONTRACT_VERSION_UNSUPPORTED`; client pauses sync (`update_required`) and retains checkpoint, outbox, and local data. |
3. **Auth, ownership, and device binding.**
   - `actingUserId` is always derived server-side from the authenticated Supabase Auth session (`auth.uid()`), never trusted from a client payload.
   - `originDeviceId` is the client's stable cloud `deviceEnrollmentId` (separate from local `deviceRegistered`, telemetry `anonymizedId`, and `localAuditActorId`). Every sync read/write verifies that `(actingUserId, originDeviceId)` is an active enrolled Device and `actingUserId` is the `owner` of `workplaceId`.
4. **Separate cloud vs historical local attribution.**
   - Historical local `audit_logs.changes.actor` (for example `{ type: "user", id, idScope: "local-install" }`, `{ type: "system" }`, or `{ type: "unknown" }` / omitted) is preserved verbatim as historical provenance. Unknown historical attribution remains unknown; publish never backfills it with the publishing cloud User or Device.
   - Cloud attribution (`ownerUserId`, `publishedByDeviceId`, `actingUserId`, `originDeviceId`, `serverAcceptedAt`, `clientEditedAt`, `syncActionId`) is recorded on cloud sync metadata and feed envelopes without mutating historical local `changes.actor`.
5. **Revisions, server order, and checkpoints.**
   - **Aggregate revision (`revision`)** is a server-assigned positive integer (`1, 2, 3, ...`) per sync aggregate (or row) within a `workplaceId`, incremented on every accepted cloud mutation to that aggregate.
   - **Accepted server order (`serverSeq`)** is a strictly monotonic integer sequence scoped per `workplaceId`, assigned by the server when an action (or initial publish) is committed.
   - **Checkpoint (`checkpoint`)** is the highest `serverSeq` durably applied by a Device for a `workplaceId`. It is strictly separate from `baseRevision` and from any `journal.journalDate`.
   - **Idempotency key (`actionId`)** is a client-generated UUID per atomic outbox action, unique within `(workplaceId, actionId)`. Retries after lost responses return the originally persisted outcome (`duplicate_idempotent`) without re-applying the write or creating a second `serverSeq` entry.

---

## 2. Field-by-field entity allowlist and exclusions

Every WatermelonDB table in [`schema.ts`](../../../src/data/database/schema.ts) (21 tables) and every MMKV / local persistence bag in [`src/services/preferences/`](../../../src/services/preferences/PreferencesFacade.ts) and [`src/data/`](../../../src/data/database/Database.ts) is classified below.

Across **all** WatermelonDB tables, WatermelonDB internal sync columns (`_status`, `_changed`) are **excluded** from the wire contract.

### 2.1 Classification summary

| Storage / Entity | Cloud Sync Status | Conflict Mechanism | Notes |
| --- | --- | --- | --- |
| `workplaces` | **Synced** | Standard | Root Workplace shell |
| `accounts` + `account_metadata` | **Synced** | Standard (aggregate) | `account_metadata` is 1:1 owned by `account` |
| `account_matchers` | **Synced** | Standard | Hard-deleted locally; tombstone on wire |
| `journals` + `transactions` + `journal_metadata` | **Synced (partial)** | Standard (or Planned occurrence rule) | Excludes `transactions.running_balance`, `journal_metadata.original_sms_sender`, `original_sms_body`, and raw message keys in `metadata_json` |
| `budgets` + `budget_scopes` | **Synced** | Standard (aggregate) | `budget_scopes` owned by `budget`; hard-deleted locally; tombstone on wire |
| `planned_payments` | **Synced** | Standard (schedule) + Cursor rule (`next_occurrence`) | Occurrence generation/posting follows §5 |
| `people` | **Synced** | Standard | Profile entity |
| `person_accounts` | **Synced** | Standard (+ unique active `account_id`) | Links one `account` to one `person` |
| `open_items` | **Synced** | Standard (via originating `Journal` action) | Mutated inside originating journal write session |
| `settlement_allocations` | **Synced** | Standard (via settlement `Journal` action) | Mutated inside settlement journal write session |
| `transaction_inbox_records` | **Synced (SMS and voice only, sanitized)** | Standard (or with `Journal` action) | Email-channel rows and email data are excluded from Phase 1. Excludes `raw_body`, `sender_address`, and raw SMS content in `metadata_json` |
| `audit_logs` | **Synced (append-only, sanitized)** | **Never conflicts** | Deduplicated by `(workplace_id, id)`; raw SMS/email keys stripped |
| `workplace_settings` (allowlisted `WorkplacePreferences`) | **Synced** | Standard | Syncs only the 8 book/capture-affecting keys; 7 local keys excluded |
| `device_sms_inbox_records` | **Excluded (Device-local)** | N/A | Device SMS feed + raw bodies + notification state |
| `balance_snapshots` | **Excluded (Derived projection)** | N/A | Rebuilt locally on each Device (in `WORKPLACE_DATA_TABLES` for backup/purge only) |
| `balance_rebuild_intents` | **Excluded (Derived local queue)** | N/A | Local projection work queue (`purgeOnly: true` in `WORKPLACE_DATA_TABLES`) |
| `currencies` | **Excluded (Local catalog)** | N/A | Global static currency catalog seeded locally |
| `exchange_rates` | **Excluded (Global local cache)** | N/A | Global API/manual rate cache; committed ledger FX lives on `transactions` / `planned_payments` |
| `UserPreferences` (`UIPreferences`) | **Excluded (Local User UI)** | N/A | Display name, theme, font, privacy mask, notifications; cleared on Factory Reset |
| `DevicePreferences` & device MMKV keys | **Excluded (Device-local)** | N/A | Device registration, active Workplace, app lock, Gmail binding, SMS cursor, Setup draft, snapshots, widgets |

---

### 2.2 Synced entities — field-by-field rules

For every entity below, `revision` is a server-tracked integer maintained alongside the cloud record and cached in local sync metadata. It is not an existing WatermelonDB schema v42 column.

#### 1. `workplaces` (`Workplace`)
- **Eligible fields:** `id` (UUID), `name` (string), `icon` (string / `IconName`, optional in schema, default `'briefcase'`), `default_currency_code` (string, ISO 4217), `created_at` (epoch ms), `updated_at` (epoch ms).
- **Excluded fields:** `_status`, `_changed`; local sync state columns added in PR 3 (`last_checkpoint`, `sync_mode`, `sync_api_version`, etc.).
- **Relationships / FKs:** Root entity; referenced by `workplace_id` on all Workplace-scoped tables.
- **Atomic write group:**
  - Create (Publish): Published as the root of the Workplace snapshot along with all initial books and audit logs.
  - Update: Standalone (`workplace.update`) with `audit_logs`.
- **Create / Update / Delete:**
  - Created via **Publish** (§4.1), never via incremental push into an existing Workplace.
  - Updated via `workplace.update` (`name`, `icon`, `default_currency_code`).
  - Delete: Removing a Workplace from this Device leaves the cloud Workplace intact. Explicit cloud deletion marks the cloud Workplace for deletion and permanently removes it after 30 days, including all Workplace-owned data. Sign-out does not request cloud deletion.
- **Identity, revision, provenance:** `id` is preserved across Publish and Download. Server assigns `revision = 1` on Publish, `ownerUserId`, `publishedByDeviceId`, `publishedAt`.
- **Conflict behavior:** Standard conflict mechanism on `workplaces.id`.

#### 2. `accounts` (`Account`) and `account_metadata` (`AccountMetadata`)
- **`accounts` eligible fields:** `id`, `workplace_id`, `name`, `account_type`, `account_subtype` (nullable), `currency_code`, `parent_account_id` (nullable), `description` (nullable), `icon` (nullable), `color` (nullable), `order_num` (nullable), `reconciled_at` (nullable epoch ms), `archived_at` (nullable epoch ms), `created_at`, `updated_at`, `deleted_at` (nullable epoch ms).
- **`account_metadata` eligible fields:** `id`, `workplace_id`, `account_id`, `statement_day` (nullable), `due_day` (nullable), `minimum_payment_amount` (nullable), `minimum_balance_amount` (nullable), `credit_limit_amount` (nullable), `apr_bps` (nullable), `emi_day` (nullable), `loan_tenure_months` (nullable), `autopay_enabled` (nullable), `grace_period_days` (nullable), `pay_from_account_id` (nullable), `min_payment_only` (nullable), `minimum_payment_percent` (nullable), `notes` (nullable), `created_at`, `updated_at`.
- **Excluded fields:** `_status`, `_changed` on both tables.
- **Relationships / FKs:**
  - `accounts.workplace_id` → `workplaces.id`
  - `accounts.parent_account_id` → `accounts.id` (same `workplace_id`, same `account_type`, acyclic, parent cannot be linked in `person_accounts`)
  - `account_metadata.account_id` → `accounts.id` (1:0..1 owned child; server enforces unique `(workplace_id, account_id)`)
  - `account_metadata.pay_from_account_id` → `accounts.id`
- **Atomic write groups:**
  - **Single account mutation (`account.upsert`):** `account` + optional `account_metadata` (or explicit `metadata: null` deletion) + optional opening balance `journal` / `transactions` / `accounts` (`Opening Balances` system account if first created) + `audit_logs`.
  - **Tree / group mutation (`account.tree_update`):** Multiple `accounts` (`parent_account_id`, `order_num`, and `deleted_at` when disbanding a group via `disbandAccountGroup`) + `audit_logs` in one atomic batch.
  - **Account delete / recover (`account.delete` / `account.recover`):** `account` (`deleted_at` set/cleared) + `audit_logs`.
  - **Account merge (`account.merge`):** `sourceAccounts` (`deleted_at`), `movedChildren` (`parent_account_id`, `order_num`), `account_metadata` (retargeted `pay_from_account_id` + removed source metadata), retargeted `transactions`, `journal_metadata`, `planned_payments`, `budgets`, `budget_scopes`, `account_matchers`, and `audit_logs` in one atomic `AccountingWriteSession`.
- **Create / Update / Delete:**
  - `accounts` uses soft delete (`deleted_at`), guarded by live reference checks (`deleteBlockers`: active `transactions`, child `accounts`, `budget_scopes`, `budget.asset_account_ids`, `planned_payments`, `pay_from_account_id`, and `people`/`open_items`/`settlement_allocations`).
  - `account_metadata` is hard-deleted locally (`prepareDestroyPermanently()`) when cleared (`metadata: null`) or when its source account is merged; on the wire it is carried inside the owning `account` aggregate (`metadata: AccountMetadataPayload | null`).
- **Identity, revision, provenance:** `account.id` (and `account_metadata.id`) are client UUIDs (or deterministic system IDs `${workplaceId}:system:opening-balances` / `${workplaceId}:system:balance-corrections`). `revision` is tracked per `account` aggregate (covering `account` + `account_metadata`).
- **Conflict behavior:** Standard conflict mechanism. Uniqueness of active `name` (case-insensitive trimmed within `workplace_id`), parent-cycle checks, currency-change locks (when transactions exist or linked to a Person), and `deleteBlockers` are re-validated at server acceptance; invariant violations (for example, Device A adds a transaction while Device B deletes the account, or two Devices create active accounts with the same name) produce a conflict proposal rather than corrupting books.

#### 3. `account_matchers` (`AccountMatcher`)
- **Eligible fields:** `id`, `workplace_id`, `account_id`, `definition_json` (structured matcher rule `{ version: 1, sender?, body?, flow? }`), `conditions_key`, `is_enabled`, `provenance`, `created_at`, `updated_at`.
- **Excluded fields:** `_status`, `_changed`.
- **Relationships / FKs:** `workplace_id` → `workplaces.id`, `account_id` → `accounts.id`.
- **Atomic write group:** Standalone (`account_matcher.upsert`, `account_matcher.delete`) + `audit_logs`, or bundled inside `account.merge`.
- **Create / Update / Delete:**
  - `forgetInSession` and `mergeAccountsInSession` hard-delete rows locally (`prepareDestroyPermanently()`).
  - Sync contract transmits an explicit `account_matcher.delete` op by `id` (with `baseRevision`), and the server retains a tombstone (`deleted_at` / tombstoned feed entry) so other Devices converge by destroying the local row.
- **Identity, revision, provenance:** `id` is canonical UUID; server enforces unique active `(workplace_id, account_id, conditions_key)`.
- **Conflict behavior:** Standard conflict mechanism on `id` (and unique `(workplace_id, account_id, conditions_key)` collision).

#### 4. `journals` (`Journal`), `transactions` (`Transaction`), `journal_metadata` (`JournalMetadata`)
- **`journals` eligible fields:** `id`, `workplace_id`, `journal_date`, `description` (nullable), `notes` (nullable), `currency_code`, `status` (`POSTED | REVERSED | PLANNED | SKIPPED | PAUSED`; note `DRAFT` is non-persisted editor state), `original_journal_id` (nullable), `reversing_journal_id` (nullable), `planned_payment_id` (nullable), `total_amount`, `transaction_count`, `display_type`, `created_at`, `updated_at`, `deleted_at` (nullable).
- **`transactions` eligible fields:** `id`, `workplace_id`, `journal_id`, `account_id`, `amount` (positive decimal), `transaction_type` (`DEBIT | CREDIT`), `currency_code`, `transaction_date`, `notes` (nullable), `exchange_rate` (nullable), `created_at`, `updated_at`, `deleted_at` (nullable).
- **`transactions` EXCLUDED fields:**
  - **`running_balance`** — **Derived local projection.** Written only by local balance rebuilds (`AccountingRebuildService` / `journalPutRunningBalance`); stripped from sync payloads and ignored on download/pull.
  - `_status`, `_changed`.
- **`journal_metadata` eligible fields:** `id`, `workplace_id`, `journal_id`, `import_source` (nullable; `null` when Phase 1 email-only provenance is withheld), `original_sms_id` (nullable opaque source ID), `metadata_json` (nullable, **sanitized** via `sanitizeSmsMetadataJson` + `hashSmsMetadataFingerprints` + raw email/SMS key stripping; retains `transactionCapture`, `historicalSmsEvidence`, `originalPlannedDate`, `referenceNumber`, and FX metadata), `reference_number` (nullable normalized bank reference), `capture_review_state` (nullable projection of `metadata_json.transactionCapture`), `has_historical_sms_evidence` (nullable boolean projection), `created_at`, `updated_at`.
  - When a `journal_metadata` row has local `import_source === 'email'`, Phase 1 sync omits email provenance by serializing `importSource: null` (rather than relabeling it `'manual'` or inventing a sentinel) while stripping email capture sources (`channel === 'email'`) and excluded raw email keys from `metadata_json`, preserving non-email fields such as `originalPlannedDate`, FX metadata, `historicalSmsEvidence`, `referenceNumber`, `captureReviewState`, `hasHistoricalSmsEvidence`, and categorization `allocations`.
- **`journal_metadata` EXCLUDED fields:**
  - **`original_sms_sender`** — Raw SMS sender phone/address. **Never syncs.**
  - **`original_sms_body`** — Raw SMS message text. **Never syncs.**
  - Any raw SMS/email keys inside `metadata_json` (`rawSmsBody`, `rawSmsSender`, `originalSmsBody`, `originalSmsSender`, `rawBody`, `senderAddress`, `emailSubject`, `body`, `message`, `messageBody`, `smsBody`, `smsSender`, `sender`).
  - `_status`, `_changed`.
- **Relationships / FKs:**
  - `journals.workplace_id` → `workplaces.id`
  - `journals.original_journal_id` → `journals.id`
  - `journals.reversing_journal_id` → `journals.id`
  - `journals.planned_payment_id` → `planned_payments.id`
  - `transactions.journal_id` → `journals.id`
  - `transactions.account_id` → `accounts.id`
  - `journal_metadata.journal_id` → `journals.id`
- **Atomic write groups (journal + entries + links = 1 atomic accounting action):**
  - **`journal.upsert` (`put` / `putInSession` / `post` / `rename` / `revertToPlanned`):** `journal` + full set of changed/created/soft-deleted `transactions` lines + optional `journal_metadata` + People `open_items` / `settlement_allocations` + optional `transaction_inbox_records` link + optional `planned_payments` cursor update + `audit_logs`.
    - When `status === POSTED`, server validates that active `transactions` balance (`sum debits == sum credits` in `journal.currency_code` using currency precision) and that `total_amount`, `transaction_count`, and `display_type` match the active lines.
  - **`journal.reverse`:** `originalJournal` (`status = REVERSED`, `reversing_journal_id`) + `reversingJournal` (`original_journal_id`, lines, metadata) + People `open_items`/`settlement_allocations` updates + `audit_logs` in one atomic action.
  - **`journal.delete` / `journal.bulk_delete`:** Soft-deletes `journal(s)` and active `transactions` with synchronized `deleted_at`, soft-deletes/deactivates affected `open_items` and `settlement_allocations`, and appends `audit_logs`. Reversal pairs (`original_journal_id` ↔ `reversing_journal_id`) must be deleted together in one atomic action.
  - **`journal.recover` / `journal.bulk_restore`:** Restores `deleted_at = null` on `journal(s)` + matching `transactions` + `open_items` + `is_active = true` on `settlement_allocations` after validating posted balance and People invariants, plus `audit_logs`.
  - **`journal.merge`:** Creates merged `journal` + `transactions` + `journal_metadata`, soft-deletes source `journals` + `transactions`, retargets `journal_metadata` + `transaction_inbox_records`, and appends `audit_logs` atomically.
  - **`journal.plan_attach` / `journal.undo_plan_attach`:** Updates capture `journal` (`planned_payment_id`, optional rewritten `transactions`, `journal_metadata`), retires/restores the `PLANNED` occurrence `journal` + its `transactions`, updates/deactivates `settlement_allocations`, and appends `audit_logs` atomically.
  - **`journal.status_update` (`setNonPostedStatusesInSession`):** Updates `status` on non-posted (`PLANNED` / `PAUSED` / `SKIPPED`) journals + `audit_logs`.
- **Create / Update / Delete:**
  - Independent `journal.id`s sync independently; similar amounts, accounts, and dates never merge or conflict manually created journals.
  - If a Device creates and deletes a journal locally before the server ever accepted its creation (`baseRevision === null` and creation never left the local outbox), the Device may drop both pending outbox actions locally. Otherwise, the deletion syncs by `journal.id` so all Devices converge.
  - On line replacement (`stagePut`), `oldTransactions` are soft-deleted (`deleted_at` set) and replacement `transactions` rows are created with new UUIDs; both retired and new line records travel in the same atomic `journal.upsert` payload so `transactions.id` remains identical across all Devices.
- **Identity, revision, provenance:** `journal.id` is canonical UUID; `revision` is tracked at the **Journal aggregate** level (covering `journal` + its `transactions` + its `journal_metadata`).
- **Conflict behavior:**
  - Non-plan journals (and manual edits to plan-linked journals not covered by automatic occurrence convergence in §5) use the standard conflict mechanism at the Journal aggregate level.
  - Accepted deletion vs local edit: accepted deletion stays in the books; the local edit moves to **Conflicts** marked as deleted in cloud. **Keep mine** submits a validated reinstatement action (`deleted_at: null` + edited lines/fields against `acceptedRevision`), preserves links to prior `audit_logs`, and triggers local balance rebuild.
  - Reversal pairs: existing reversal pairs and links sync and are preserved; creating or undoing a reversal through sync conflict resolution is outside Phase 1.

#### 5. `budgets` (`Budget`) and `budget_scopes` (`BudgetScope`)
- **`budgets` eligible fields:** `id`, `workplace_id`, `name`, `amount`, `currency_code`, `start_month`, `interval_type`, `interval_n`, `start_date` (nullable), `recurrence_day` (nullable), `recurrence_month` (nullable), `active`, `asset_account_ids` (nullable JSON/CSV list of funding `AccountId`s; normalized on wire as `string[]`), `created_at`, `updated_at`.
- **`budget_scopes` eligible fields:** `id`, `workplace_id`, `budget_id`, `account_id`, `created_at`, `updated_at`.
- **Excluded fields:** `_status`, `_changed` on both tables.
- **Relationships / FKs:**
  - `budgets.workplace_id` → `workplaces.id`
  - `budgets.asset_account_ids[]` → `accounts.id` (must have `>= 1` valid funding account per repository invariant or non-empty configured scope)
  - `budget_scopes.budget_id` → `budgets.id`
  - `budget_scopes.account_id` → `accounts.id`
- **Atomic write group:** `budget` + its full `budget_scopes` set + `audit_logs` always mutate, sync, and resolve as one aggregate (`budget.upsert`, `budget.delete`).
- **Create / Update / Delete:**
  - `budgets` and `budget_scopes` have no `deleted_at` column in schema v42 and are hard-deleted locally (`prepareDestroyPermanently()`).
  - Sync contract transmits explicit `budget.delete` by `budget.id` with `baseRevision`; server stores a tombstone so other Devices remove the `budget` and its `budget_scopes`.
- **Identity, revision, provenance:** `budget.id` is canonical UUID; `revision` is tracked per `budget` aggregate (including its `budget_scopes`).
- **Conflict behavior:** Standard conflict mechanism at the `budget` aggregate level.

#### 6. `planned_payments` (`PlannedPayment`)
- **Eligible fields:** `id`, `workplace_id`, `name`, `description` (nullable), `amount`, `currency_code`, `fx_mode` (nullable `'automatic' | 'fixed' | 'manual'`), `destination_amount` (nullable), `from_account_id`, `to_account_id` (nullable in schema; required for posting/generation), `interval_n`, `interval_type`, `start_date`, `end_date` (nullable), `next_occurrence`, `status` (`ACTIVE | PAUSED | COMPLETED`), `is_auto_post`, `recurrence_day` (nullable), `recurrence_month` (nullable), `created_at`, `updated_at`, `deleted_at` (nullable).
- **Excluded fields:** `_status`, `_changed`.
- **Relationships / FKs:** `workplace_id` → `workplaces.id`, `from_account_id` → `accounts.id`, `to_account_id` → `accounts.id`.
- **Atomic write groups:**
  - Schedule create / edit (`planned_payment.upsert`): `planned_payment` + (when schedule fields change) soft-deletion of future non-posted `journals`/`transactions` + `audit_logs`.
  - Schedule delete (`planned_payment.delete`): `planned_payment` (`deleted_at`) + soft-deletion of unposted `journals`/`transactions` + `audit_logs`.
  - Occurrence generation / posting / skipping (`planned_payment.occurrence_settle`): occurrence `journal` (+ `transactions` + `journal_metadata` + People rows) + optional `planned_payment` cursor advance (`next_occurrence`, and `status = COMPLETED` if `end_date` exceeded) + `audit_logs`.
- **Identity, revision, provenance:** `id` is canonical UUID. Server tracks a schedule revision (`revision`) and reconciles `next_occurrence` monotonically (see §5).
- **Conflict behavior:**
  - User edits to schedule definition (`name`, `description`, `amount`, `currency_code`, `fx_mode`, `destination_amount`, `from_account_id`, `to_account_id`, `interval_n`, `interval_type`, `start_date`, `end_date`, `is_auto_post`, `recurrence_day`, `recurrence_month`, manual `PAUSED`/`ACTIVE`, delete) use the standard conflict mechanism.
  - Generation progress (`next_occurrence`, automatic `COMPLETED` transition) and occurrence journals follow §5.

#### 7. `people` (`Person`), `person_accounts` (`PersonAccount`), `open_items` (`OpenItem`), `settlement_allocations` (`SettlementAllocation`)
- **`people` eligible fields:** `id`, `workplace_id`, `name`, `notes` (nullable), `icon` (nullable), `color` (nullable), `default_currency_code` (nullable), `payment_handle` (nullable), `phone` (nullable), `email` (nullable), `is_pinned` (nullable), `archived_at` (nullable), `created_at`, `updated_at`, `deleted_at` (nullable).
- **`person_accounts` eligible fields:** `id`, `workplace_id`, `person_id`, `account_id`, `created_at`, `updated_at`, `deleted_at` (nullable).
- **`open_items` eligible fields:** `id`, `workplace_id`, `person_id`, `originating_journal_id`, `account_id`, `direction` (`'receivable' | 'payable'`), `original_amount`, `currency_code`, `created_at`, `updated_at`, `deleted_at` (nullable).
- **`settlement_allocations` eligible fields:** `id`, `workplace_id`, `person_id`, `open_item_id`, `settlement_journal_id`, `account_id`, `allocation_kind` (`'repayment' | 'write_off' | 'auto_settle'`), `amount`, `is_active`, `created_at`, `updated_at`, `deleted_at` (nullable).
- **Excluded fields:** `_status`, `_changed` on all four tables.
- **Relationships / FKs & uniqueness:**
  - `person_accounts`: `person_id` → `people.id`, `account_id` → `accounts.id`. Unique active `(workplace_id, account_id) WHERE deleted_at IS NULL`.
  - `open_items`: `person_id` → `people.id`, `originating_journal_id` → `journals.id`, `account_id` → `accounts.id`. Unique active `(workplace_id, originating_journal_id, account_id) WHERE deleted_at IS NULL`.
  - `settlement_allocations`: `person_id` → `people.id`, `open_item_id` → `open_items.id`, `settlement_journal_id` → `journals.id`, `account_id` → `accounts.id`.
- **Atomic write groups:**
  - `person.upsert` (`createPersonInSession`, `updatePersonInSession`, `setPersonArchivedInSession`): `person` + `audit_logs`. Unlinked Person creates and later profile/archive updates keep this standalone action.
  - `person.create_linked` (`createPerson` with `initialAccountId`, `createPersonWithReceivable`): `person` + `person_account` + optional newly-created `account` + `audit_logs` in one atomic action. A link to an existing account declares `account:<id>` as a dependency instead of embedding the account. Individual `person.upsert`, `person_account.link`, and `account.upsert` actions MUST NOT also be emitted for entities claimed by this action.
  - `person_account.link` / `person_account.unlink`: `person_account` + `audit_logs`. Standalone links (including `ensurePersonAccount` on an existing Person) keep these actions.
  - `open_items` and `settlement_allocations`: Never written standalone by UI; always bundled inside their originating/settlement `Journal` atomic write group (`journal.upsert`, `journal.delete`, `journal.recover`, `journal.reverse`, `journal.plan_attach`, `journal.undo_plan_attach`).
- **Create / Update / Delete:** All four tables use soft delete (`deleted_at`); `settlement_allocations` also uses `is_active = false` deactivation when a settlement journal is deleted/reversed/reverted.
- **Conflict behavior:**
  - `people` and `person_accounts`: Standard conflict mechanism (including unique `(workplace_id, account_id)` violation if two Devices link the same account to different People).
  - `open_items` and `settlement_allocations`: Conflict and resolve as part of their owning `Journal` aggregate (and server validates that active `settlement_allocations` sum does not exceed `open_item.original_amount` or the settlement journal posting amount).

#### 8. `transaction_inbox_records` (`TransactionInboxRecord`) — Workplace inbox copies
- **Eligible fields:** SMS and voice channel rows only. Email-channel rows are excluded entirely from Phase 1 sync. Eligible fields are `id`, `workplace_id`, `channel` (`'sms' | 'voice'`), `device_source_id`, `input_date`, `input_fingerprint` (MUST be SHA-256 hashed via `hashLegacySmsFingerprint` for SMS), `parse_status`, `parsed_amount` (nullable), `parsed_currency_code` (nullable), `parsed_merchant` (nullable), `parsed_account_source` (nullable), `reference_number` (nullable), `direction`, `processing_status`, `linked_journal_id` (nullable), `duplicate_journal_id` (nullable), `duplicate_confidence` (nullable), `parse_confidence` (nullable), `parse_reason` (nullable), `metadata_json` (nullable, strictly sanitized; strips raw message keys and hashes legacy `smsFingerprint`), `first_seen_at`, `last_scanned_at`, `processed_at` (nullable), `created_at`, and `updated_at`.
- **EXCLUDED fields (MUST NEVER leave Device):**
  - **`raw_body`** — Raw SMS body or voice transcript.
  - **`sender_address`** — Raw SMS phone number or email sender address.
  - Raw email/SMS keys inside `metadata_json` (`emailSubject`, `rawBody`, `senderAddress`, `originalSmsBody`, `originalSmsSender`, `rawSmsBody`, `rawSmsSender`, `body`, `message`, `messageBody`, `smsBody`, `smsSender`, `sender`).
  - `_status`, `_changed`.
- **Relationships / FKs:** `workplace_id` → `workplaces.id`, `linked_journal_id` → `journals.id` (nullable), `duplicate_journal_id` → `journals.id` (nullable).
- **Atomic write group:**
  - When linked/auto-posted alongside a journal (`putAndLinkInboxRecord`, `processScanBatchItem`): bundled inside the `Journal` atomic action. Email-channel ingestion (`ingestGmailObservation`) stays local and never enters a Phase 1 sync payload.
  - When dismissed or status-updated or unlinked standalone (`persistInboxStatus`, `persistInboxUnlink`): `transaction_inbox_record` (+ `journal_metadata` source removal if unlinked) + `audit_logs`.
- **Create / Update / Delete:** Upserted on consumption/dismissal (SMS) or Workplace ingestion (voice). Email-channel inbox rows are excluded from Phase 1 sync. Never hard-deleted individually outside Workplace purge.
- **Identity, revision, provenance:** `id` is canonical UUID; `revision` tracked per row.
- **Conflict behavior:** Standard conflict mechanism on `id` (with `linked_journal_id` dependency hold).

#### 9. `audit_logs` (`AuditLog`) — Append-only audit history
- **Eligible fields:** `id`, `workplace_id`, `entity_type`, `entity_id`, `action` (`CREATE | UPDATE | DELETE`), `changes` (JSON string, **sanitized** via `sanitizeSmsAuditChanges` + `hashSmsMetadataFingerprints` so raw SMS/email keys never enter the payload), `timestamp` (epoch ms), `created_at` (epoch ms), `source` (nullable), `event_type` (nullable), `correlation_id` (nullable).
- **Excluded fields:** `_status`, `_changed`; raw SMS/email keys inside `changes`.
- **Additional cloud provenance fields (stored on cloud audit record / envelope, separate from historical `changes.actor`):** `actingUserId`, `originDeviceId`, `serverAcceptedAt`, `syncActionId` (nullable for pre-publish historical rows).
- **Relationships / FKs:** `workplace_id` → `workplaces.id`. `entity_id` is an immutable historical reference (not a hard FK, so audit entries remain readable even if a budget/matcher/account was deleted).
- **Atomic write group:** Travels inside the `auditEvents[]` array of the atomic `SyncAction` that produced it (or in the Publish snapshot). Also supports `audit.append` when a standalone audit event is emitted.
- **Create / Update / Delete:** **Strictly append-only.** No updates or deletes.
- **Conflict behavior:** **Never enters Conflicts.** Retries and replays are idempotently deduplicated by `(workplace_id, id)`.

#### 10. `workplace_settings` (Allowlisted `WorkplacePreferences` from MMKV)
Backed today by [`workplaceTypes.ts`](../../../src/services/preferences/workplaceTypes.ts) (`full_frills_balance_workplace_prefs:<workplaceId>`).
- **Eligible fields:**
  - `auto_settle_people_balances` (`autoSettlePeopleBalances?: boolean`)
  - `automatic_transaction_capture` (`automaticTransactionCapture?: { enabled: boolean; enabledAt?: number; uncategorizedAccountIds: Record<string, AccountId> }`)
  - `open_capture_merchants` (`openCaptureMerchants?: string[]`)
  - `capture_description_defaults` (`captureDescriptionDefaults?: Record<string, string>`)
  - `capture_category_defaults` (`captureCategoryDefaults?: CaptureCategoryDefault[]`)
  - `dismissed_pattern_ids` (`dismissedPatternIds: string[]`)
  - `account_matcher_suppressions` (`accountMatcherSuppressions?: AccountMatcherSuppression[]`)
  - `safe_to_spend_days` (`safeToSpendDays: number` — `30 | 60 | 90`)
- **EXCLUDED fields (Device-local / UI navigation state inside `WorkplacePreferences`):**
  - `historicalSmsCaptureBackfillVersion` (device-local migration/backfill state)
  - `historicalSmsMerchantRepairVersion` (device-local repair state)
  - `accountMatcherRefreshPending` (device-local discovery refresh flag)
  - `lastSelectedAccountId`, `lastDateRange`, `lastUsedSourceAccountId`, `lastUsedDestinationAccountId` (device-local UI navigation/composer convenience state)
- **Relationships / FKs:** Keyed by `workplace_id` (1:1 with `workplaces`). `automatic_transaction_capture.uncategorized_account_ids`, `capture_category_defaults[].financialAccountId` / `categoryAccountId`, and `account_matcher_suppressions[].accountId` reference `accounts.id`.
- **Conflict behavior:** Standard conflict mechanism keyed by `workplace_id` (`workplace_settings.update`).

---

### 2.3 Excluded local-only entities and derived projections

The following local tables, MMKV bags, and caches **NEVER** sync to or from the cloud:

1. **`device_sms_inbox_records` (`DeviceSmsInboxRecord`) — Device-local inbox:**
   All 26 columns (`device_source_id`, `provider_aliases_json`, `sender_address`, `raw_body`, `input_date`, `input_fingerprint`, `content_digest`, `parse_status`, `parsed_*`, `reference_number`, `direction`, `review_states_json`, `notification_*`, `first_seen_at`, `last_scanned_at`, `created_at`, `updated_at`).
2. **`balance_snapshots` (`BalanceSnapshot`) — Derived local projection:**
   All columns (`account_id`, `transaction_id`, `transaction_date`, `absolute_balance`, `transaction_count`, `workplace_id`, `created_at`, `updated_at`). Even though present in `WORKPLACE_DATA_TABLES` for offline zip backups, it is rebuilt locally by `AccountingRebuildService` after snapshot download and incremental pulls.
3. **`balance_rebuild_intents` (`BalanceRebuildIntent`) — Derived local projection queue:**
   All columns (`account_id`, `from_date`, `people_settlement_journal_date`, `revision`, `workplace_id`, `created_at`, `updated_at`). Marked `purgeOnly: true` in `WORKPLACE_DATA_TABLES`.
4. **`currencies` (`Currency`) — Local reference catalog:**
   Global table (`code`, `symbol`, `name`, `precision`, `created_at`, `updated_at`, `deleted_at`) seeded on launch by `CurrencyInitService`.
5. **`exchange_rates` (`ExchangeRate`) — Global local cache:**
   Global table (`from_currency`, `to_currency`, `rate`, `effective_date`, `requested_date`, `source`, `created_at`, `updated_at`). Committed FX values live on `transactions.exchange_rate`, `planned_payments.destination_amount`, and `journal_metadata.metadata_json`.
6. **`UserPreferences` (`UIPreferences`, `full_frills_balance_user_preferences`):**
   `userName`, `theme`, `hourCyclePreference`, `themeId`, `fontId`, `copyTone`, `isPrivacyMode`, `isWidgetPrivacyEnabled`, `privacyPolicyAcknowledgement`, `showAccountMonthlyStats`, `useCompactAccountPicker`, `advancedMode`, `notificationCadence`, `notificationHour`, `notificationMinute`, `notificationWeekday`, `defaultShareFormat`, `showSafeToSpendChart`.
7. **`DevicePreferences` (`full_frills_balance_device_preferences`) & Device MMKV state:**
   - `deviceRegistered`, `isAppLockEnabled`, `anonymizedId`, `activeWorkplaceId`, `isAutomaticSmsImportEnabled`, `areSmsReviewNotificationsEnabled`, `showSmsNotificationDetails`, `reduceMotion`, `hasTrackedInstall`.
   - `setup_draft_v1`, `setup_draft_recovery_v1`, `pending_workplace_*` (Setup drafts).
   - `gmail_capture_device:<workplaceId>` (Device Gmail OAuth/account binding & `historyId` cursor).
   - `full_frills_balance_audit_actor_id_v1` (local install audit actor UUID).
   - `LAST_SMS_ID_KEY`, `SmsNotificationIntentStore` keys, `PRIVACY_MIGRATION_KEY`, `ShortcutSmsIntakeService` queue.
   - `SnapshotService` MMKV projections, `WidgetProjectionService` keys, `RebuildQueueService`, `integrityOrchestrator` / `accountSnapshotBackfill` version markers, `journalBalanceInsightService` keys, `versionPolicyService` / `updateInsightService` caches, `analyticsService` feature flag cache.
8. **Local sync control state (added in PR 3):**
   `cloud_workplace_id`, `last_accepted_checkpoint`, `sync_mode` (`'automatic' | 'off'`), `last_synced_at`, `last_sync_error`, `pending_sync_actions`, `sync_conflicts`, and `cloud_device_enrollment_id`. (All wiped by Factory Reset on explicit sign-out.)

---

## 3. Dependency map and ordering rules

### 3.1 Foreign-key & atomic write-group dependencies

```mermaid
graph TD
  WP[workplaces] --> ACC[accounts + account_metadata]
  WP --> PPL[people]
  WP --> WSET[workplace_settings]
  WP --> AUD[audit_logs]

  ACC -->|parent_account_id / pay_from_account_id| ACC
  ACC --> AM[account_matchers]
  ACC --> BDG[budgets + budget_scopes]
  ACC --> PP[planned_payments]
  ACC --> PA[person_accounts]
  PPL --> PA

  ACC --> JRN[journals + transactions + journal_metadata]
  PP -->|planned_payment_id| JRN
  JRN -->|original/reversing pair| JRN

  JRN -->|originating_journal_id| OI[open_items]
  PPL --> OI
  ACC --> OI

  JRN -->|settlement_journal_id| SA[settlement_allocations]
  OI -->|open_item_id| SA
  PPL --> SA
  ACC --> SA

  JRN -->|linked_journal_id| INB[transaction_inbox_records]
  WP --> INB
```

### 3.2 Atomic action groupings vs cross-action waits

| Action Kind | Records Committed Atomically | Must Wait / Hold For |
| --- | --- | --- |
| `workplace.publish` | `workplace` + `workplace_settings` + all books + `audit_logs` | Authenticated session + Device enrollment |
| `workplace.update` | `workplace` + `audit_logs` | Published `workplace` |
| `workplace_settings.update` | `workplace_settings` + `audit_logs` | Referenced `accounts` in capture defaults/roles/suppressions |
| `account.upsert` | `account` + `account_metadata` (optional) + optional opening `journal` + `transactions` + `audit_logs` | `parent_account_id` and `pay_from_account_id` (if set) |
| `account.tree_update` | All affected `accounts` + `audit_logs` | Any referenced `parent_account_id` not in this batch |
| `account.delete` / `recover` | `account` + `audit_logs` | Any pending child/transaction actions on that account |
| `account.merge` | `sourceAccounts` + `movedChildren` + `account_metadata` + `transactions` + `journal_metadata` + `planned_payments` + `budgets` + `budget_scopes` + `account_matchers` + `audit_logs` | Pending creations/edits on any source or target account or affected journals |
| `account_matcher.upsert` / `delete` | `account_matcher` + `audit_logs` | Referenced `account_id` |
| `budget.upsert` / `delete` | `budget` + full `budget_scopes[]` + `audit_logs` | All `asset_account_ids[]` and `budget_scopes[].account_id` |
| `planned_payment.upsert` / `delete` | `planned_payment` + (if schedule changed/deleted) soft-deleted unposted `journals`/`transactions` + `audit_logs` | `from_account_id` and `to_account_id` |
| `planned_payment.occurrence_settle` | `journal` + `transactions` + `journal_metadata` + `open_items`/`settlement_allocations` + optional `planned_payment` (`next_occurrence`, `status`) + `audit_logs` | `planned_payment_id` and line `account_id`s |
| `journal.upsert` | `journal` + retired & active `transactions[]` + `journal_metadata?` + `open_items[]` + `settlement_allocations[]` + `transaction_inbox_records?` + `audit_logs` | Line `account_id`s, `planned_payment_id` (if set), `person_id` & referenced `open_item_id`s (for repayments) |
| `journal.reverse` | `originalJournal` + `reversingJournal` + `transactions[]` + `journal_metadata?` + People updates + `audit_logs` | `originalJournal` |
| `journal.merge` | Merged `journal` + `transactions[]` + `journal_metadata` + soft-deleted source `journals`/`transactions` + retargeted `journal_metadata` + `transaction_inbox_records` + `audit_logs` | All `sourceJournalIds` |
| `journal.plan_attach` / `undo_plan_attach` | Capture `journal` + `transactions[]` + `journal_metadata` + retired/restored `PLANNED` twin `journal` + `transactions[]` + `settlement_allocations[]` + `audit_logs` | `captureJournalId`, `plannedPaymentId`, `plannedJournalId` (unless minted in batch) |
| `journal.delete` / `recover` / `status_update` | Target `journal(s)` (including reversal partner) + `transactions[]` + `open_items[]` + `settlement_allocations[]` + `audit_logs` | Target `journal(s)` and (for `recover`) referenced `accounts` / `open_items` |
| `person.upsert` | `person` + `audit_logs` | Published `workplace` |
| `person.create_linked` | `person` + `person_account` + optional `account` + `audit_logs` | Existing `account_id` when the linked account is not created in this action |
| `person_account.link` / `unlink` | `person_account` + `audit_logs` | `person_id` and `account_id` |
| `inbox_record.upsert` | `transaction_inbox_record` (+ `journal_metadata` if unlinked) + `audit_logs` | `linked_journal_id` (if linking to an existing journal not created in same action) |
| `audit.append` | `audit_logs[]` | Published `workplace` (never held on conflict) |

### 3.3 Independent progress and conflict holding

1. **Outbox partitioning:** Each pending action tracks `dependsOnKeys: AggregateKey[]` (and `prerequisiteActionIds`). An action is **held** if any prerequisite action is still in `Conflicts` or failed validation, or if any referenced foreign key does not exist in accepted/pending non-conflicted state.
2. **Non-blocking parallel paths:** A conflict on one entity (for example, `account:acc-1` or `journal:j-1`) NEVER blocks uploading or pulling unrelated actions (for example, `journal:j-2` referencing existing `account:acc-existing`).
3. **Revalidation after resolution:** When a conflict resolves (**Keep cloud**, **Keep mine**, or **Discard my conflicts**), held dependent actions are immediately revalidated against the resulting local state:
   - If prerequisites are now satisfied (for example, `Keep cloud` kept `account:acc-1`, or `Keep mine` updated it), held actions become eligible to push.
   - If a referenced parent no longer exists (for example, `Keep cloud` deleted `account:acc-1`), the held action cannot silently apply and is surfaced to the user for resolution/discard.

---

## 4. Versioned sync protocol (`workplace-sync.v1`)

All timestamps in payloads are UTC epoch milliseconds (`number`). All IDs are canonical UUID strings (or deterministic system account IDs `${workplaceId}:system:*`).

### 4.1 Publish a local Workplace (`POST /sync/v1/workplaces/publish`)

Used once per local-only Workplace after explicit User opt-in and disclosure acknowledgement.

**Request:**

```json
{
  "contractVersion": "workplace-sync.v1",
  "clientSchemaVersion": 42,
  "clientAppVersion": "1.14.0",
  "idempotencyKey": "pub-018f7c10-9a22-7000-8000-000000000001",
  "originDeviceId": "dev-9c1e2a3b-4d5e-4f60-8a1b-2c3d4e5f6a7b",
  "clientPublishedAt": 1796295600000,
  "snapshot": {
    "workplace": {
      "id": "wp-11111111-1111-4111-8111-111111111111",
      "name": "Personal",
      "icon": "briefcase",
      "defaultCurrencyCode": "INR",
      "createdAt": 1760000000000,
      "updatedAt": 1796295000000
    },
    "workplaceSettings": {
      "workplaceId": "wp-11111111-1111-4111-8111-111111111111",
      "autoSettlePeopleBalances": true,
      "automaticTransactionCapture": {
        "enabled": true,
        "enabledAt": 1765000000000,
        "uncategorizedAccountIds": {
          "expense:INR": "acc-uncat-exp-inr"
        }
      },
      "openCaptureMerchants": ["amazon"],
      "captureDescriptionDefaults": { "swiggy": "Lunch / Dinner" },
      "captureCategoryDefaults": [
        {
          "merchant": "swiggy",
          "financialAccountId": "acc-hdfc",
          "kind": "expense",
          "currencyCode": "INR",
          "categoryAccountId": "acc-food"
        }
      ],
      "dismissedPatternIds": ["pat-1"],
      "accountMatcherSuppressions": [],
      "safeToSpendDays": 30
    },
    "accounts": [
      {
        "id": "acc-hdfc",
        "workplaceId": "wp-11111111-1111-4111-8111-111111111111",
        "name": "HDFC Checking",
        "accountType": "ASSET",
        "accountSubtype": "BANK_CHECKING",
        "currencyCode": "INR",
        "parentAccountId": null,
        "description": null,
        "icon": "landmark",
        "color": "#7DD3A8",
        "orderNum": 0,
        "reconciledAt": null,
        "archivedAt": null,
        "createdAt": 1760000000000,
        "updatedAt": 1760000000000,
        "deletedAt": null
      }
    ],
    "accountMetadata": [],
    "accountMatchers": [],
    "budgets": [],
    "budgetScopes": [],
    "plannedPayments": [],
    "journals": [
      {
        "id": "jrn-1",
        "workplaceId": "wp-11111111-1111-4111-8111-111111111111",
        "journalDate": 1796200000000,
        "description": "Coffee",
        "notes": null,
        "currencyCode": "INR",
        "status": "POSTED",
        "originalJournalId": null,
        "reversingJournalId": null,
        "plannedPaymentId": null,
        "totalAmount": 250,
        "transactionCount": 2,
        "displayType": "EXPENSE",
        "createdAt": 1796200100000,
        "updatedAt": 1796200100000,
        "deletedAt": null
      }
    ],
    "transactions": [
      {
        "id": "tx-1",
        "workplaceId": "wp-11111111-1111-4111-8111-111111111111",
        "journalId": "jrn-1",
        "accountId": "acc-food",
        "amount": 250,
        "transactionType": "DEBIT",
        "currencyCode": "INR",
        "transactionDate": 1796200000000,
        "notes": null,
        "exchangeRate": null,
        "createdAt": 1796200100000,
        "updatedAt": 1796200100000,
        "deletedAt": null
      },
      {
        "id": "tx-2",
        "workplaceId": "wp-11111111-1111-4111-8111-111111111111",
        "journalId": "jrn-1",
        "accountId": "acc-hdfc",
        "amount": 250,
        "transactionType": "CREDIT",
        "currencyCode": "INR",
        "transactionDate": 1796200000000,
        "notes": null,
        "exchangeRate": null,
        "createdAt": 1796200100000,
        "updatedAt": 1796200100000,
        "deletedAt": null
      }
    ],
    "journalMetadata": [
      {
        "id": "jm-1",
        "workplaceId": "wp-11111111-1111-4111-8111-111111111111",
        "journalId": "jrn-1",
        "importSource": "sms",
        "originalSmsId": "sms-42",
        "metadataJson": "{\"transactionCapture\":{\"version\":1,\"merchant\":\"Blue Tokai\",\"economicKind\":\"expense\",\"reviewState\":\"confirmed\",\"allocations\":[{\"accountId\":\"acc-food\",\"amount\":250,\"transactionType\":\"DEBIT\",\"currencyCode\":\"INR\",\"origin\":\"user\",\"confirmedAt\":1796200100000}],\"sources\":[{\"channel\":\"sms\",\"sourceId\":\"sms-42\",\"occurredAt\":1796200000000,\"fingerprint\":\"sha256:9f86...\"}]}}",
        "referenceNumber": "UTR123456",
        "captureReviewState": "confirmed",
        "hasHistoricalSmsEvidence": null,
        "createdAt": 1796200100000,
        "updatedAt": 1796200100000
      }
    ],
    "people": [],
    "personAccounts": [],
    "openItems": [],
    "settlementAllocations": [],
    "transactionInboxRecords": [],
    "auditLogs": [
      {
        "id": "aud-legacy-1",
        "workplaceId": "wp-11111111-1111-4111-8111-111111111111",
        "entityType": "journal",
        "entityId": "jrn-1",
        "action": "CREATE",
        "changes": "{\"schemaVersion\":2,\"action\":\"CREATE\",\"eventType\":\"journal.created\",\"source\":\"app\",\"undoable\":false,\"details\":{},\"after\":{\"journalDate\":1796200000000,\"currencyCode\":\"INR\",\"status\":\"POSTED\",\"totalAmount\":250}}",
        "timestamp": 1796200100000,
        "createdAt": 1796200100000,
        "source": "app",
        "eventType": "journal.created",
        "correlationId": null
      }
    ]
  }
}
```

**Response (`201 Created` or `200 OK` on idempotent retry):**

```json
{
  "contractVersion": "workplace-sync.v1",
  "workplaceId": "wp-11111111-1111-4111-8111-111111111111",
  "ownerUserId": "usr-00000000-0000-4000-8000-000000000001",
  "publishedByDeviceId": "dev-9c1e2a3b-4d5e-4f60-8a1b-2c3d4e5f6a7b",
  "serverAcceptedAt": 1796295601200,
  "checkpoint": 1,
  "revisions": {
    "workplace:wp-11111111-1111-4111-8111-111111111111": 1,
    "workplace_settings:wp-11111111-1111-4111-8111-111111111111": 1,
    "account:acc-hdfc": 1,
    "journal:jrn-1": 1
  },
  "acceptedAuditIds": ["aud-legacy-1"]
}
```

### 4.2 List and download a cloud Workplace (`GET /sync/v1/workplaces`, `GET /sync/v1/workplaces/:workplaceId/snapshot`)

`GET /sync/v1/workplaces` returns only Workplaces owned by `auth.uid()`:

```json
{
  "contractVersion": "workplace-sync.v1",
  "workplaces": [
    {
      "workplaceId": "wp-11111111-1111-4111-8111-111111111111",
      "name": "Personal",
      "icon": "briefcase",
      "defaultCurrencyCode": "INR",
      "updatedAt": 1796295000000,
      "currentCheckpoint": 42,
      "publishedAt": 1796295601200
    }
  ]
}
```

`GET /sync/v1/workplaces/:workplaceId/snapshot` returns a consistent database snapshot pinned to one `checkpoint`:

```json
{
  "contractVersion": "workplace-sync.v1",
  "workplaceId": "wp-11111111-1111-4111-8111-111111111111",
  "checkpoint": 42,
  "serverSnapshotAt": 1796300000000,
  "revisions": {
    "workplace:wp-11111111-1111-4111-8111-111111111111": 1,
    "workplace_settings:wp-11111111-1111-4111-8111-111111111111": 2,
    "account:acc-hdfc": 3,
    "journal:jrn-1": 4
  },
  "snapshot": {
    "workplace": { "...": "..." },
    "workplaceSettings": { "...": "..." },
    "accounts": [],
    "accountMetadata": [],
    "accountMatchers": [],
    "budgets": [],
    "budgetScopes": [],
    "plannedPayments": [],
    "journals": [],
    "transactions": [],
    "journalMetadata": [],
    "people": [],
    "personAccounts": [],
    "openItems": [],
    "settlementAllocations": [],
    "transactionInboxRecords": [],
    "auditLogs": []
  },
  "hasMoreAuditLogs": false,
  "nextAuditCursor": null
}
```

Client rules on download:
- Validate the complete snapshot (allowlisted fields only, valid FK graph, balanced `POSTED` journals) before registering `workplaces` locally.
- Commit records with `lastAcceptedCheckpoint = checkpoint`, enqueue `balance_rebuild_intents` for all accounts, and only then emit the Workplace to the launch coordinator.

### 4.3 Incremental push (`POST /sync/v1/workplaces/:workplaceId/actions`)

**Request:**

```json
{
  "contractVersion": "workplace-sync.v1",
  "clientSchemaVersion": 42,
  "originDeviceId": "dev-22222222-2222-4222-8222-222222222222",
  "actions": [
    {
      "actionId": "act-018f7c20-0001-7000-8000-000000000001",
      "kind": "journal.upsert",
      "clientEditedAt": 1796301000000,
      "baseRevisions": {
        "journal:jrn-1": 4
      },
      "dependencies": ["account:acc-hdfc", "account:acc-food"],
      "payload": {
        "journal": {
          "id": "jrn-1",
          "workplaceId": "wp-11111111-1111-4111-8111-111111111111",
          "journalDate": 1796200000000,
          "description": "Blue Tokai Coffee",
          "notes": "Oat latte",
          "currencyCode": "INR",
          "status": "POSTED",
          "originalJournalId": null,
          "reversingJournalId": null,
          "plannedPaymentId": null,
          "totalAmount": 300,
          "transactionCount": 2,
          "displayType": "EXPENSE",
          "createdAt": 1796200100000,
          "updatedAt": 1796301000000,
          "deletedAt": null
        },
        "transactions": [
          {
            "id": "tx-1",
            "workplaceId": "wp-11111111-1111-4111-8111-111111111111",
            "journalId": "jrn-1",
            "accountId": "acc-food",
            "amount": 250,
            "transactionType": "DEBIT",
            "currencyCode": "INR",
            "transactionDate": 1796200000000,
            "notes": null,
            "exchangeRate": null,
            "createdAt": 1796200100000,
            "updatedAt": 1796301000000,
            "deletedAt": 1796301000000
          },
          {
            "id": "tx-2",
            "workplaceId": "wp-11111111-1111-4111-8111-111111111111",
            "journalId": "jrn-1",
            "accountId": "acc-hdfc",
            "amount": 250,
            "transactionType": "CREDIT",
            "currencyCode": "INR",
            "transactionDate": 1796200000000,
            "notes": null,
            "exchangeRate": null,
            "createdAt": 1796200100000,
            "updatedAt": 1796301000000,
            "deletedAt": 1796301000000
          },
          {
            "id": "tx-3",
            "workplaceId": "wp-11111111-1111-4111-8111-111111111111",
            "journalId": "jrn-1",
            "accountId": "acc-food",
            "amount": 300,
            "transactionType": "DEBIT",
            "currencyCode": "INR",
            "transactionDate": 1796200000000,
            "notes": null,
            "exchangeRate": null,
            "createdAt": 1796301000000,
            "updatedAt": 1796301000000,
            "deletedAt": null
          },
          {
            "id": "tx-4",
            "workplaceId": "wp-11111111-1111-4111-8111-111111111111",
            "journalId": "jrn-1",
            "accountId": "acc-hdfc",
            "amount": 300,
            "transactionType": "CREDIT",
            "currencyCode": "INR",
            "transactionDate": 1796200000000,
            "notes": null,
            "exchangeRate": null,
            "createdAt": 1796301000000,
            "updatedAt": 1796301000000,
            "deletedAt": null
          }
        ],
        "journalMetadata": null,
        "openItems": [],
        "settlementAllocations": [],
        "inboxRecords": []
      },
      "auditEvents": [
        {
          "id": "aud-018f7c20-0001-7000-8000-000000000002",
          "workplaceId": "wp-11111111-1111-4111-8111-111111111111",
          "entityType": "journal",
          "entityId": "jrn-1",
          "action": "UPDATE",
          "changes": "{\"schemaVersion\":2,\"action\":\"UPDATE\",\"eventType\":\"journal.updated\",\"source\":\"app\",\"actor\":{\"type\":\"user\",\"id\":\"local-actor-b\",\"idScope\":\"local-install\"},\"undoable\":true,\"details\":{},\"before\":{\"totalAmount\":250},\"after\":{\"totalAmount\":300}}",
          "timestamp": 1796301000000,
          "createdAt": 1796301000000,
          "source": "app",
          "eventType": "journal.updated",
          "correlationId": null
        }
      ]
    }
  ]
}
```

**Response (`200 OK`) — showing both an accepted result and a conflict proposal in the same batch:**

```json
{
  "contractVersion": "workplace-sync.v1",
  "workplaceId": "wp-11111111-1111-4111-8111-111111111111",
  "results": [
    {
      "actionId": "act-018f7c20-0001-7000-8000-000000000001",
      "status": "applied",
      "serverSeq": 43,
      "serverAcceptedAt": 1796301002500,
      "actingUserId": "usr-00000000-0000-4000-8000-000000000001",
      "newRevisions": {
        "journal:jrn-1": 5
      },
      "acceptedAuditIds": ["aud-018f7c20-0001-7000-8000-000000000002"]
    },
    {
      "actionId": "act-018f7c20-0002-7000-8000-000000000001",
      "status": "conflict",
      "conflict": {
        "conflictId": "cnf-018f7c20-0002-7000-8000-000000000099",
        "actionId": "act-018f7c20-0002-7000-8000-000000000001",
        "workplaceId": "wp-11111111-1111-4111-8111-111111111111",
        "aggregateKey": "journal:jrn-2",
        "entityType": "journal",
        "entityId": "jrn-2",
        "conflictReason": "accepted_deletion",
        "acceptedRevision": 3,
        "acceptedSeq": 41,
        "acceptedAt": 1796300900000,
        "acceptedByDeviceId": "dev-9c1e2a3b-4d5e-4f60-8a1b-2c3d4e5f6a7b",
        "acceptedState": {
          "deleted": true,
          "journal": {
            "id": "jrn-2",
            "deletedAt": 1796300890000,
            "updatedAt": 1796300890000
          }
        },
        "proposedBaseRevision": 2,
        "proposedActionKind": "journal.upsert"
      }
    }
  ]
}
```

Possible `ActionResult.status` values:
- `applied` — Committed on server at `serverSeq`, assigned `newRevisions`.
- `duplicate_idempotent` — `(workplaceId, actionId)` was already processed; returns stored result verbatim without advancing `serverSeq`.
- `planned_occurrence_converged` — Planned Payment generation or agreeing post converged per §5; returns canonical `journalId`, updated `nextOccurrence`, and `serverSeq` (if a state update/audit occurred).
- `conflict` — Stale `baseRevisions`, accepted deletion vs edit, unique constraint collision (account name, `person_accounts.account_id`), or diverging Planned Payment occurrence posting; returns `ConflictProposal`.
- `rejected_dependency` — A referenced prerequisite FK does not exist or failed earlier in the batch; client holds action locally until dependency resolves.
- `rejected_validation` — Malformed payload, excluded field present, unbalanced `POSTED` journal, or invalid invariant; client surfaces error/quarantine rather than retrying blindly.

Possible `conflictReason` values:
- `revision_mismatch` — Another Device's edit was accepted first (`currentRevision !== baseRevision`).
- `accepted_deletion` — Entity was soft-deleted or tombstoned on server (`deletedAt != null` / tombstoned) while this Device edited it.
- `unique_constraint` — Distinct IDs collided on a unique Workplace constraint (e.g., active `accounts.name`, `person_accounts.account_id`, `account_matchers.(account_id, conditions_key)`).
- `invariant_violation` — Concurrent accepted state broke an accounting/reference rule (e.g., `open_item` reduced below active `settlement_allocations`, or `account` deleted while another Device added a journal line).
- `planned_occurrence_diverged` — Two Devices posted the same Planned Payment occurrence with differing financial entries.

### 4.4 Pull and checkpoint (`GET /sync/v1/workplaces/:workplaceId/changes`)

**Request:** `GET /sync/v1/workplaces/:workplaceId/changes?afterSeq=42&limit=100`

**Response (`200 OK`):**

```json
{
  "contractVersion": "workplace-sync.v1",
  "workplaceId": "wp-11111111-1111-4111-8111-111111111111",
  "fromSeq": 42,
  "nextSeq": 43,
  "hasMore": false,
  "latestServerSeq": 43,
  "entries": [
    {
      "serverSeq": 43,
      "actionId": "act-018f7c20-0001-7000-8000-000000000001",
      "kind": "journal.upsert",
      "actingUserId": "usr-00000000-0000-4000-8000-000000000001",
      "originDeviceId": "dev-22222222-2222-4222-8222-222222222222",
      "clientEditedAt": 1796301000000,
      "serverAcceptedAt": 1796301002500,
      "revisions": {
        "journal:jrn-1": 5
      },
      "entities": {
        "journals": [{ "...": "..." }],
        "transactions": [{ "...": "..." }, { "...": "..." }],
        "journalMetadata": [],
        "openItems": [],
        "settlementAllocations": [],
        "inboxRecords": []
      },
      "tombstones": [],
      "auditLogs": [{ "...": "..." }]
    }
  ]
}
```

**Local application and checkpoint semantics:**
1. Pull entries are strictly ordered by `serverSeq ASC`.
2. Inside **one atomic local database transaction** per page:
   - If `entry.actionId` matches an action already marked applied locally (for example, from this Device's own push), update any missing revision metadata and advance the checkpoint without duplicating records or clobbering newer unpushed local edits.
   - If `entry` touches an aggregate that has an unpushed pending action in this Device's outbox (from a lower `baseRevision`), apply `entry` to the active local books, convert the pending local action into a local `ConflictProposal` (unless it falls under §5 automatic Planned Payment convergence), and hold any dependent pending outbox actions.
   - Otherwise, apply `entry.entities` and `entry.tombstones` directly to WatermelonDB / allowlisted `workplace_settings` and update stored `revision`s.
   - Append `entry.auditLogs` idempotently by `id` (never enter **Conflicts**).
   - Stage `balance_rebuild_intents` for affected accounts.
   - Persist `lastAcceptedCheckpoint = nextSeq` **last inside the same transaction**.
3. If the app crashes before commit, `lastAcceptedCheckpoint` does not advance and the pull retries idempotently from the prior `afterSeq`.

### 4.5 Conflict resolution actions

- **Keep cloud:** Local-only operation. Deletes the `ConflictProposal` and its conflicted local outbox action(s), confirms the accepted cloud state (already at `acceptedRevision`) remains in books, and revalidates held dependent actions.
- **Keep mine:** Client creates a **new** `actionId` containing the User's chosen proposal rebased to `baseRevisions: { [aggregateKey]: conflict.acceptedRevision }`.
  - If `conflictReason === 'accepted_deletion'` (for example, reinstating an edited journal), the action sets `deletedAt: null` on the journal and its active lines (plus `open_items` / `isActive` on `settlement_allocations` if valid), attaches a reinstatement `audit_logs` entry preserving prior audit history, and validates all accounting invariants on both client and server.
  - If the server's current revision changed again while the User was reviewing, the server returns a new `conflict` with the latest `acceptedRevision` and `acceptedState`.
- **Discard my conflicts:** Local-only bulk operation discarding all open `ConflictProposal` rows and their conflicted local outbox actions (and revalidating/marking invalid any actions held exclusively on those discarded proposals), leaving unrelated conflict-free pending edits in the outbox to continue syncing.

### 4.6 Cloud Workplace deletion, 30-day retention, and restore

Cloud Workplaces carry an explicit server-managed lifecycle state: `active` or `deletion_pending`, with server-clock timestamps `deletion_requested_at` and `deletion_expires_at` (`deletion_requested_at + 30 days`).

1. **Request deletion (`request_workplace_deletion`):**
   - Owner-only on an active enrolled Device. Serialized transactionally per `workplaceId` with push, publish, restore, and purge.
   - Immediately transitions `active` → `deletion_pending`, locking all sync/publish/snapshot/access RPCs (`WORKPLACE_DELETION_PENDING:<expiresAtMs>`) and RLS reads (`sync_policy_owned_workplace`), and hides the Workplace from normal new-device listing (`list_owned_workplaces`).
   - Strictly idempotent: retrying returns the original `deletionRequestedAt` and `deletionExpiresAt` (`alreadyPending: true`) without extending the 30-day retention window.
   - Requesting Device must confirm server `deletion_pending` state (querying `get_workplace_lifecycle_status` or retrying idempotently if the response is lost) before deleting its local Workplace and local sync state.
2. **Inspect pending status (`list_pending_deletion_workplaces`, `get_workplace_lifecycle_status`):**
   - Owner-only, enrolled-device RPCs returning `lifecycleStatus` (`active | deletion_pending | deletion_expired | not_found`), `deletionRequestedAt`, `deletionExpiresAt`, and `canRestore` (`deletion_expires_at > now()`).
   - `get_workplace_lifecycle_status` returns identical `not_found` for non-existent, permanently purged, or non-owned IDs.
   - Other Devices with a local copy refresh status on reconnect/sync, stop both push and pull without advancing checkpoints or discarding queued outbox actions, and display pending-deletion status with the deadline.
3. **Restore before deadline (`restore_workplace`):**
   - Owner-only on an active enrolled Device. Allowed strictly while `now() < deletion_expires_at`.
   - At or after `deletion_expires_at`, the server rejects restore with `WORKPLACE_DELETION_EXPIRED:<expiresAtMs>` even if the purge job has not yet run.
   - Successful restore transitions `deletion_pending` → `active`, clears deletion timestamps, returns the Workplace to normal selection, and resumes catch-up on Devices that still hold a local copy.
4. **Permanent purge (`sync_internal.purge_expired_workplaces`, scheduled hourly via `pg_cron` with bounded 60-minute delay):**
   - Access, sync, download, and restore are blocked **immediately at exact server expiry** (`deletion_expires_at <= now()`), returning `WORKPLACE_DELETION_EXPIRED:<expiresAtMs>` even before physical deletion runs.
   - Physical deletion is executed by the hourly `pg_cron` job `purge-expired-cloud-workplaces` (`15 * * * *`, batch limit 100), bounding physical removal delay to **at most 60 minutes** after `deletion_expires_at` (exposed as `maxPurgeDelayMinutes: 60` via `get_workplace_purge_schedule_status()` and `get_sync_compatibility_matrix()`).
   - Idempotent and transactionally locked per `workplaceId` against concurrent restore; permanently deletes `sync_internal.publish_sessions` (and chunks) and cascades `public.workplaces` deletion across all Workplace-owned cloud tables.
   - When an offline Device reconnects after expiry/purge (`WORKPLACE_DELETION_EXPIRED` or `not_found`), it preserves its local Workplace as local-only (`cloudWorkplaceId = null`, `syncMode = 'off'`, `syncPausedReason = 'cloud_expired'`), never auto-publishing, merging, or erasing local books.
5. **Distinction from local-only removal and sign-out:**
   - **Remove from this Device** deletes only the local Workplace and local sync state; cloud state and other Devices are unaffected.
   - Explicit sign-out runs local Factory Reset and never requests cloud deletion.

---

## 5. Planned Payment occurrence and cursor reconciliation

Each Planned Payment occurrence has canonical identity `(workplaceId, plannedPaymentId, occurrenceDay)`, where `occurrenceDay = normalizeToStartOfDay(originalPlannedDate ?? journal.journalDate)`.

1. **Duplicate `PLANNED` generation:**
   - When Device B pushes a `PLANNED` occurrence for `(workplaceId, plannedPaymentId, occurrenceDay)` and the server already has an accepted `PLANNED` journal for that occurrence, the server keeps the accepted cloud `PLANNED` journal and returns `planned_occurrence_converged` with `canonicalJournalId` (the cloud journal ID) and the accepted `nextOccurrence`.
   - Device B retires/removes its local duplicate `PLANNED` journal, adopts `canonicalJournalId`, and rewrites any locally queued dependent actions (for example, an offline post or edit targeting the local duplicate ID) to target `canonicalJournalId`.
2. **Late `PLANNED` generation vs already `POSTED` / `SKIPPED` occurrence:**
   - If the server already has a `POSTED` or `SKIPPED` journal (or retired `PLANNED` twin from a `plan_attach`) claiming `(workplaceId, plannedPaymentId, occurrenceDay)`, an incoming `PLANNED` generation copy MUST NOT demote the occurrence back to `PLANNED`. Server returns `planned_occurrence_converged` pointing to the claiming journal; Device B drops its redundant `PLANNED` copy.
3. **Concurrent `POSTED` occurrences:**
   - Compare the incoming posting's financial entries against the accepted claiming `POSTED` journal:
     - Same `journal.currencyCode`, and identical multiset of active `transactions` lines `(accountId, transactionType, amount, currencyCode, exchangeRate)`.
   - **If financial entries agree:** Settle once. Server returns `planned_occurrence_converged` with `canonicalJournalId`, appends eligible `auditLogs`, and merges any non-conflicting `journalMetadata` evidence links (`transactionCapture.sources`, `transactionInboxRecords` links) onto the canonical journal.
   - **If financial entries differ:** Keep the accepted posting in the books and return `status: 'conflict'` (`conflictReason: 'planned_occurrence_diverged'`) so the User resolves the competing posting against that single occurrence via **Keep cloud** or **Keep mine** (never leaving two active `POSTED` journals for one occurrence).
4. **Cursor (`nextOccurrence`) monotonicity:**
   - `nextOccurrence` (and automatic `COMPLETED` transition when `nextOccurrence > endDate`) is generation progress, not a standalone user conflict.
   - Server advances `nextOccurrence` monotonically with accepted generation; an incoming `nextOccurrence` alone never skips ungenerated occurrences or regresses an already-advanced cursor.
   - Concurrent User edits to the schedule definition (`amount`, `name`, `intervalN`, etc.) still follow the standard schedule conflict rule, reconciled against accepted occurrence progress.
5. **Plan isolation:**
   - Distinct `plannedPaymentId`s remain separate even when `fromAccountId`, `toAccountId`, `amount`, and `occurrenceDay` match. Bank evidence links are secondary to `(plannedPaymentId, occurrenceDay)`.

---

## 6. Mapping to current repository and write-session boundaries

The contract maps directly onto existing persistence boundaries without inventing premature sync runtime layers in PR 1:

1. **Atomic accounting write boundary ([`AccountingWriteSession.ts`](../../../src/data/repositories/AccountingWriteSession.ts)):**
   - `runAccountingWriteSession` already opens a single `database.write` transaction, stages model operations across repositories (`JournalPersistenceRepository`, `AccountWriteRepository`, `PersonWriteRepository`, `PlannedPaymentRepository`, `TransactionInboxRepository`, `AccountMatcherRepository`, `AuditRepository`), and commits them in one `database.batch(...)`.
   - The local sync schema and outbox repository exist. Production writers for every current incremental `SyncActionKind` stage outbox actions in the same database batch as the entity changes. PR 4 will create `workplace.publish`; it is not a local outbox action. `WorkplaceRepository` stages `workplace.update`; standalone SMS and voice inbox changes stage `inbox_record.upsert`. Device-only writes stay local. File restore does not replay incremental actions; PR 4 treats a restored Workplace as a new publish. Run the focused repository checks before marking PR 3 verified.
2. **Projection rebuild decoupling ([`BalanceRebuildIntentRepository.ts`](../../../src/data/repositories/BalanceRebuildIntentRepository.ts)):**
   - `stageBalanceRebuildIntents` already records durable rebuild work per `(workplaceId, accountId)` inside the same `database.batch(...)` as ledger writes, consumed asynchronously by `AccountingRebuildService`.
   - Sync downloads and incremental pulls will stage `balanceRebuildIntentRepository.prepareUpserts(...)` identically, keeping `transactions.running_balance` and `balance_snapshots` strictly local.
3. **Optimistic revision checks already established in repositories:**
   - [`journalAuditGuard.ts`](../../../src/data/repositories/journal/journalAuditGuard.ts) (`assertExpectedJournalSnapshot`), [`PlannedPaymentRepository.ts`](../../../src/data/repositories/PlannedPaymentRepository.ts) (`expected`), and [`WorkplaceRepository.ts`](../../../src/data/repositories/WorkplaceRepository.ts) (`expectedCurrent`) already validate expected current state inside the write session. Sync `baseRevisions` follows this same pattern.
4. **Sanitization and privacy boundaries already present:**
   - [`smsPrivateMetadata.ts`](../../../src/domain/transaction-intelligence/smsPrivateMetadata.ts) (`sanitizeSmsMetadataJson`, `sanitizeSmsAuditChanges`, `hashSmsMetadataFingerprints`) and [`inboxAuditState.ts`](../../../src/data/repositories/inboxAuditState.ts) provide the baseline scrubbing patterns, which sync payloads tighten by also excluding `raw_body`, `sender_address`, `original_sms_sender`, `original_sms_body`, and `emailSubject`.
5. **Workplace settings persistence ([`WorkplaceSettingsRepository.ts`](../../../src/data/repositories/WorkplaceSettingsRepository.ts)):**
   - The local sync schema has a SQLite `workplace_settings` table. `WorkplaceSettingsRepository` stages allowlisted setting changes and outbox actions through `AccountingWriteSession`. MMKV remains a preference cache. Run the focused repository checks to verify allowlisted setting writes use this durable path.
6. **Sign-out Factory Reset ([`integrityMaintenance.ts`](../../../src/services/integrity/integrityMaintenance.ts)):**
   - `resetDatabase()` wipes WatermelonDB, MMKV (`storage.clearAll()`), preferences, `clearLocalAuditActorId()`, reactive caches, `SnapshotService`, and `WidgetProjectionService`. The Cloud Account sign-out handler currently signs out of Supabase without invoking this reset or the required pending-work confirmation. PR 9 must connect the flow before cloud sync is enabled.

---

## 7. Unresolved implementation questions (for PRs 2–8)

These are genuine implementation choices not dictated by settled product behavior and deferred to their owning implementation PRs:

1. **Resolved — hard-delete tombstones:** `budgets`, `budget_scopes`, `account_matchers`, and `account_metadata` continue to use local `prepareDestroyPermanently()`. A `budget.delete` or `account_matcher.delete` writes a self-contained `SyncHardDeleteTombstone` (`entityType`, `entityId`, `workplaceId`, `deletedAt`, and optional `lastKnownSummary`) to `sync_outbox_actions` in the same `database.write` batch as the hard delete. Owned children need no standalone tombstone: clear account metadata using `account.upsert` with `metadata: null`, and remove budget scopes through `budget.upsert` or `budget.delete`.
2. **Resolved — `workplace_settings` storage:** The 8 allowlisted Workplace settings are stored canonically in the SQLite `workplace_settings` table. MMKV remains a preference cache; `WorkplaceSettingsRepository` and `AccountingWriteSession` persist settings changes, audit events, and sync outbox actions atomically.
3. **Server retention of soft-deleted `transactions` from line replacements (PR 4 / PR 5):** `stagePut` soft-deletes prior `Transaction` rows and creates new line UUIDs on every line edit. PR 5 must decide whether Postgres retains all historical soft-deleted `transactions` rows indefinitely or compacts tombstones older than active device checkpoints.
4. **Snapshot chunking / pagination threshold (PR 4):** Large Workplaces (10,000+ records and long `audit_logs` history) may exceed single-response Edge Function / RPC payload budgets. PR 4 must fix the page size and chunking mechanism for `publish` and `snapshot` download while preserving single-`checkpoint` consistency.
5. **Resolved — email scope:** `Person.email` is an allowed contact field and remains in the `people` allowlist and serializer. Gmail messages, email-channel `transaction_inbox_records`, email capture sources, raw email content, raw email keys, and email provenance remain excluded. The first-upload disclosure and privacy policy must identify synced Person contact email addresses.
6. **Manual `ExchangeRate` (`source: 'manual'`) sync scope (PR 4 / PR 5):** `ExchangeRateRepository.cacheManualRates` currently writes a global (non-`workplace_id`) row in `exchange_rates` alongside a `workplace_id`-scoped `AuditLog`. While `exchange_rates` is excluded in Phase 1 (and committed journal/plan FX rates already sync on `transactions` / `planned_payments`), future work should confirm whether user-entered FX presets remain device-local or move into `workplace_settings`.
7. **Calendar-day vs exact timestamp in agreeing Planned Payment posts (PR 8):** When two Devices post the same occurrence offline (for example, auto-post vs evidence-driven settle vs manual post), `journal_date` (`postedAt`) will differ by milliseconds or by actual debit day. PR 8 must confirm whether agreeing financial entries compare lines + currency only (keeping the accepted `journal_date`) or also require matching local calendar day before settling once.
8. **Resolved — Workplace removal and cloud deletion (PR 4 / PR 9b):** Specified in §4.6. Require confirmation, then offer **Remove from this Device** (local-only removal leaving cloud and other Devices intact) or **Delete from cloud and this Device** (shows 30-day deadline and pending edit/conflict counts, immediately locks cloud uploads/downloads and hides from normal selection, allows Owner restore before the server-side deadline, preserves other Devices' local copies in paused pending-deletion state, and permanently purges all cloud Workplace data via scheduled `pg_cron` job at expiry; offline Devices reconnecting after expiry preserve their copy as local-only). Sign-out remains Factory Reset and never requests cloud deletion.
