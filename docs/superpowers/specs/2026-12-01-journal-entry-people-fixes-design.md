# Journal Entry People Handling Fixes Design

**Context:** An audit of the journal creation and edit entry screen (`app/journal-entry.tsx` and `src/features/journal/entry/`) surfaced several state bugs, async race conditions, and mode inconsistencies in how People are selected, seeded, validated, and settled. This design locks down the targeted fixes against the product contract in [ADR 0008](../../adr/0008-people-group-ledger-accounts.md) and [FUL-97](https://linear.app/full-frills-balance/issue/FUL-97/people-books-person-open-items-splits-and-settle-up-in-a-workplace).

## Intent and Goals

- Unblock saving in Split mode after quick-adding a person and in Simple transfer mode when settling payable open items or stale/settled open-item links.
- Eliminate cold-mount and double-tap race conditions when selecting People in Split mode and inline account pickers.
- Prevent silent duplicate account creation when a matching person-linked account is archived, and surface existing `Receivable` / `Payable` accounts when re-picking a person on Simple `Expense` or `Income`.
- Bring `People` picker grouping and the Batch expense-source asset guard to Batch and Advanced modes, and align `AccountPickerList`'s `People` section header with `AccountPickerPanel`.

## Approaches Considered

1. **Patch each UI component locally without updating shared helpers.** Quickest diff, but duplicates line-metadata backfill across hooks and leaves `AccountPickerList` / `Batch` / `Advanced` inconsistent with `Simple` and `Split`. Rejected.
2. **Scoped shared-helper + mode-wiring fixes (Chosen).** Fix the root state/race causes in the entry hooks (`useSplitJournalEditor`, `usePeopleTransferSeed`, `useTransferOpenItems`, `useJournalEntryShell`) and picker components (`AccountPickerPanel`, `AccountPickerList`, `SimpleFormAccountSections`) using shared pure helpers in `journalEditorHelpers.ts` and `personAccountGrouping.ts`. Leaves schema, repositories, and `journalPeopleIntegrity.ts` untouched.
3. **Full unification of Simple, Split, Advanced, and Batch controllers plus edit-tab re-inference.** Would force `TransferOpenItemsCard` into Split/Batch and re-classify `ASSET -> ASSET` edits back to `Expense`. Rejected because `FUL-97` intentionally supports unallocated repayments on direct non-Simple transfers, and `Cash -> Receivable` is indistinguishable at the ledger level from a cash loan (`Transfer`).

## Key Design Decisions and Non-Goals

- **Split quick-add metadata sync:** `onQuickAddPerson` returns `{ id, name, accountType, currencyCode }` so `SplitForm` populates `accountName` immediately, backed by a shared `buildMissingLineAccountMetadataUpdates` effect in `useSplitJournalEditor` matching `useSimpleJournalAccountSync`.
- **Payable (`LIABILITY`) transfer seed:** When `usePeopleTransferSeed` seeds a `LIABILITY` destination (`DEBIT`) open-item remainder and the `CREDIT` leg is untouched (empty account or same currency), seed `openItemAmount` on both legs so `resolveSimpleHeroAmount` and `buildSimpleCrossCurrencyLineUpdates` preserve the prefilled amount. When a cross-currency source account is already pre-selected with an empty amount, wait for the resolved rate rather than overwriting the seeded destination amount with `'0.00'`.
- **Transfer open-item readiness:** `unresolvedInitialSelection` in `useTransferOpenItems` gates saving only while `isLoading` is `true` and the initial item has not arrived; once loaded, a missing or already-settled `initialOpenItemId` falls back cleanly to `'fifo'` instead of locking out Save.
- **Cold-mount `initialPersonId` and participant retention:** `SplitForm` waits until `peopleGroups` contains `initialPersonId` (or `peopleLoading` finishes) before latching `initialPersonSelected`, locks concurrent taps per `personId` in `onTogglePerson`, and `useSplitJournalEditor.setTransactionType` preserves person-linked `ASSET` debit rows when switching to `Expense`.
- **Picker safety and hidden `Receivable`/`Payable`:** `AccountPickerPanel` warns instead of creating a duplicate account if a matching archived linked account already exists for that role and currency, keeps `selectionVersion` scoped to side/role/workplace instead of `expansionPosition` collapses, and `SimpleForm` keeps person-linked `ASSET` accounts on `Expense` destinations and `LIABILITY` accounts on `Income` sources when `peopleGroups` is provided.
- **Currency policy stays aligned with `FUL-97`:** Split mode continues using `displayCurrency` (`sourceAccount?.currencyCode || workplaceCurrency`) because splits are single-currency per bill, while inline `AccountPickerPanel` keeps `person.defaultCurrencyCode || workplaceCurrency` for single-leg lending/borrowing.
- **Non-goals:** No database schema or `journalPeopleIntegrity.ts` changes; no `TransferOpenItemsCard` UI in Split/Advanced/Batch; `inferSimpleTabTypeFromTwoLegs` continues opening `ASSET -> ASSET` and `LIABILITY -> ASSET` entries on the `Transfer` tab on edit.
