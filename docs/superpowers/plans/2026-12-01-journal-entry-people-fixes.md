# Journal Entry People Handling Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix all state, race-condition, validation, and mode-parity issues in how the journal creation screen handles People across Simple, Split, Advanced, Batch, and shared account pickers.

**Architecture:** Extract small pure helpers in `journalEditorHelpers.ts` and `personAccountGrouping.ts` so line metadata backfill, split participant retention, and archived person-account detection live in one place. Wire those fixes into `useSplitJournalEditor`, `usePeopleTransferSeed`, `useTransferOpenItems`, `useSimpleJournalEditor`, `AccountPickerPanel`, `AccountPickerList`, and `useJournalEntryShell` without modifying persistence or repository code.

**Tech Stack:** React Native, Expo Router, TypeScript, RxJS, WatermelonDB, Jest, React Native Testing Library, Bun.

**Spec:** `docs/superpowers/specs/2026-12-01-journal-entry-people-fixes-design.md`

## Global Constraints

- Follow `.agents/rules/constraints.md`: no `any` types, no UI DB writes, no sibling feature imports, no `console.log`, no speculative columns/models, no unbalanced journals, and scoped diffs only.
- Follow `.agents/rules/quirks.md`: use `bun run ...` (never `npm`), do not mix React state mutations with observable hooks in render, and respect feature/layer boundaries checked by `scripts/check-architecture.mjs`.
- Keep all repository persistence (`syncPutJournalPeopleInSession`), schema, and edit-tab inference (`inferSimpleTabTypeFromTwoLegs`) unchanged.
- Do not change currency selection rules between modes: Split uses `displayCurrency` (`sourceAccount?.currencyCode || workplaceCurrency`), and inline `AccountPickerPanel` uses `person.defaultCurrencyCode || workplace.defaultCurrencyCode`.

## Review Focus

- Quick-adding a person in Split mode when `useAccounts` has not yet emitted the new account must produce zero `account_metadata_mismatch` issues and leave Save enabled once amounts balance.
- Launching Simple Transfer repayment for a `LIABILITY` (`payable`) open item without a route `amount` must display and retain `openItem.remainder` as the hero amount when `sourceAccount` is empty, same-currency, or cross-currency.
- Launching Simple Transfer with a settled or out-of-scope `openItemId` (0 open items on the active leg) must never lock Save behind `"Review the repayment items before saving, or wait for them to load."`.
- Launching Split mode with `initialPersonId` on a cold mount where `peopleGroups` initially starts as `[]` with `peopleLoading=true` must select that person once `peopleGroups` emits.
- Tapping a person in an inline picker when their only matching role-and-currency account is archived and `showArchived` is `false` must show an alert directing the user to `Show archived` or People settings rather than creating a duplicate account.

---

### Task 1: Fix Split Mode Quick-Add Metadata, Cold-Mount `initialPersonId`, Double-Tap Guard, and `Expense` Switch

**Files:**
- Modify: `src/services/journal/journalEditorHelpers.ts`
- Modify: `src/features/journal/entry/hooks/useSimpleJournalAccountSync.ts`
- Modify: `src/features/journal/entry/hooks/useSplitJournalEditor.ts`
- Modify: `src/features/journal/entry/hooks/useJournalEntryShell.ts`
- Modify: `src/features/journal/entry/modes/split/SplitModePanel.tsx`
- Modify: `src/features/journal/entry/components/JournalEntryView.tsx`
- Modify: `src/features/journal/entry/components/SplitForm.tsx`
- Modify: `src/features/journal/entry/components/SplitPeopleParticipantsBar.tsx`
- Test: `src/features/journal/entry/hooks/__tests__/useSplitJournalEditor.test.ts`
- Test: `src/features/journal/entry/__tests__/SplitForm.people.test.tsx`

**Interfaces:**
- Produces in `src/services/journal/journalEditorHelpers.ts`:
  - `buildMissingLineAccountMetadataUpdates(lines: readonly JournalEntryLine[], accounts: readonly AccountFields[]): Record<string, Partial<JournalEntryLine>>`
  - `isAccountAllowedOnSplitDebitRow(account: AccountFields, tab: TabType, personAccountIds?: ReadonlySet<AccountId>): boolean`
- Produces in `src/features/journal/entry/hooks/useJournalEntryShell.ts` (`JournalEntryShell`):
  - `peopleLoading: boolean`
  - `onQuickAddPerson: (name: string, currencyCode?: string) => Promise<Pick<AccountFields, 'id' | 'name' | 'accountType' | 'currencyCode'>>`
- Consumes in `SplitModePanelProps` / `SplitFormProps` / `SplitPeopleParticipantsBarProps`:
  - `peopleLoading?: boolean`
  - `onQuickAddPerson?: (name: string, currencyCode?: string) => Promise<Pick<AccountFields, 'id' | 'name' | 'accountType' | 'currencyCode'> | AccountId | void>`
- Consumes in `UseSplitJournalEditorProps`:
  - `personAccountIds?: ReadonlySet<AccountId>`

- [ ] **Step 1: Write the failing tests for Split editor metadata backfill, tab-switch participant retention, quick-add name preservation, cold-mount `initialPersonId`, and chip double-tap**

Add tests in `src/features/journal/entry/hooks/__tests__/useSplitJournalEditor.test.ts`:
```ts
it('backfills missing accountName on split lines once accounts update', () => {
  // Render useSplitJournalEditor with a split line whose accountId exists in updated accounts
  // with accountName: '' initially, rerender with accounts containing the new account,
  // and assert updateLines patches accountName, accountType, and accountCurrency.
});

it('preserves person receivable asset rows when switching transactionType to expense', () => {
  // Render useSplitJournalEditor on 'transfer' with a debit line pointing to a person ASSET account
  // passed via personAccountIds, call result.current.setTransactionType('expense'),
  // and assert the person ASSET line is not cleared to EMPTY_ACCOUNT_ID.
});
```

Add tests in `src/features/journal/entry/__tests__/SplitForm.people.test.tsx`:
```tsx
it('passes created account metadata to addSplitRowWithAccount on quick add', async () => {
  // Mock onQuickAddPerson resolving { id: newAccId, name: 'Sam (Receivable · USD)', accountType: AccountType.ASSET, currencyCode: 'USD' }.
  // Open Quick add, submit 'Sam', and assert addSplitRowWithAccount was called with name: 'Sam (Receivable · USD)'.
});

it('waits for peopleLoading before latching initialPersonId selection', () => {
  // Render SplitForm with initialPersonId='p1', peopleGroups=[], peopleLoading=true;
  // assert ensurePersonAccount is not called yet.
  // Rerender with peopleLoading=false and peopleGroups containing 'p1';
  // assert ensurePersonAccount is called once with 'p1'.
});

it('ignores duplicate taps on a participant chip while ensurePersonAccount is in flight', async () => {
  // Mock ensurePersonAccount returning a deferred promise; press split-participant-p twice rapidly;
  // resolve promise and assert addSplitRowWithAccount was called only once.
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `bun run test src/features/journal/entry/hooks/__tests__/useSplitJournalEditor.test.ts src/features/journal/entry/__tests__/SplitForm.people.test.tsx`
Expected: FAIL on the new assertions.

- [ ] **Step 3: Implement shared helpers and Split fixes**

1. In `src/services/journal/journalEditorHelpers.ts`:
   - Implement `buildMissingLineAccountMetadataUpdates(lines, accounts)` returning updates via `lineAccountPatch` for any line with non-empty `accountId` and `!line.accountName` whose `account` exists in `accounts`.
   - Implement `isAccountAllowedOnSplitDebitRow(account, tab, personAccountIds)` returning `isAccountAllowedOnGuidedLeg(account, tab, TransactionType.DEBIT) || (tab === 'expense' && Boolean(personAccountIds?.has(account.id)) && account.accountType === AccountType.ASSET)`.
2. In `src/features/journal/entry/hooks/useSimpleJournalAccountSync.ts`:
   - Replace the inline missing-metadata loop with `buildMissingLineAccountMetadataUpdates(editor.lines, accounts)`.
3. In `src/features/journal/entry/hooks/useSplitJournalEditor.ts`:
   - Accept optional `personAccountIds?: ReadonlySet<AccountId>`.
   - Add a `useEffect` calling `updateLines(updates)` when `buildMissingLineAccountMetadataUpdates(editor.lines, accounts)` is non-empty.
   - In `setTransactionType`, use `isAccountAllowedOnSplitDebitRow(account, nextType, personAccountIds)` for `destinationLines`.
4. In `src/features/journal/entry/hooks/useJournalEntryShell.ts`:
   - Change `onQuickAddPerson` to return `{ id: account.id, name: account.name, accountType: account.accountType, currencyCode: account.currencyCode }`.
   - Expose `peopleLoading` on `JournalEntryShell`.
5. In `src/features/journal/entry/components/JournalEntryView.tsx` and `src/features/journal/entry/modes/split/SplitModePanel.tsx`:
   - Forward `peopleLoading` to `SplitForm`, and pass `personAccountIds` (memoized `Set` from `peopleGroups`) into `useSplitJournalEditor`.
6. In `src/features/journal/entry/components/SplitPeopleParticipantsBar.tsx` and `src/features/journal/entry/components/SplitForm.tsx`:
   - Widen `onQuickAddPerson` type on `SplitPeopleParticipantsBarProps` so returning the created account object works without TS errors.
   - In `SplitForm.handleQuickAddPerson`, handle object or `AccountId` return and pass `{ name, accountType, currencyCode }` into `addSplitRowWithAccount`.
   - Add `togglingPersonIdsRef = useRef(new Set<PersonId>())` around `onTogglePerson` with `try / finally`.
   - In the `initialPersonId` `useEffect`, check `const group = peopleGroups.find(candidate => candidate.personId === initialPersonId)`: if `!group`, return early without setting `initialPersonSelected.current = true` while `peopleLoading` is true, and latch only when `!peopleLoading` or `group` is found.

- [ ] **Step 4: Run tests to verify they pass**

Run: `bun run test src/features/journal/entry/hooks/__tests__/useSplitJournalEditor.test.ts src/features/journal/entry/__tests__/SplitForm.people.test.tsx src/features/journal/entry/hooks/__tests__/useSimpleJournalEditor.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/services/journal/journalEditorHelpers.ts src/features/journal/entry/hooks/useSimpleJournalAccountSync.ts src/features/journal/entry/hooks/useSplitJournalEditor.ts src/features/journal/entry/hooks/useJournalEntryShell.ts src/features/journal/entry/modes/split/SplitModePanel.tsx src/features/journal/entry/components/JournalEntryView.tsx src/features/journal/entry/components/SplitForm.tsx src/features/journal/entry/components/SplitPeopleParticipantsBar.tsx src/features/journal/entry/hooks/__tests__/useSplitJournalEditor.test.ts src/features/journal/entry/__tests__/SplitForm.people.test.tsx
git commit -m "fix(journal): repair Split quick-add metadata, initialPersonId race, and tab switch"
```

---

### Task 2: Fix Payable (`LIABILITY`) Transfer Seeding and Stale `openItemId` Save Lock-Out

**Files:**
- Modify: `src/features/journal/entry/hooks/usePeopleTransferSeed.ts`
- Modify: `src/features/journal/entry/hooks/useSimpleJournalEditor.ts`
- Modify: `src/features/journal/entry/hooks/useTransferOpenItems.ts`
- Test: `src/features/journal/entry/hooks/__tests__/usePeopleTransferSeed.test.ts`
- Test: `src/features/journal/entry/__tests__/TransferOpenItemsCard.test.tsx`
- Test: `src/features/journal/entry/__tests__/SimpleForm.transferOpenItems.test.tsx`

**Interfaces:**
- Modifies `usePeopleTransferSeed` (`src/features/journal/entry/hooks/usePeopleTransferSeed.ts`): keeps signature identical; preserves behavior for `ASSET` (`CREDIT`) seeds while also populating an untouched empty/same-currency `CREDIT` leg when seeding a `LIABILITY` (`DEBIT`) open-item amount.
- Modifies `useSimpleJournalEditor` (`src/features/journal/entry/hooks/useSimpleJournalEditor.ts`): avoids zeroing a seeded `DEBIT` destination amount when `isCrossCurrency && !amount && destinationLineAmount` before any user/amount input, or computes `sourceLine.amount` from `fxPair.pairRate` when `!hasEditedSimpleDraft` / seeded destination exists.
- Modifies `useTransferOpenItems` (`src/features/journal/entry/hooks/useTransferOpenItems.ts`): sets `unresolvedInitialSelection` to `Boolean(initialOpenItemId && isLoading && !initialItemInScope && !scoped)`.

- [ ] **Step 1: Write the failing tests for `LIABILITY` transfer seed, cross-currency seeded destination preservation, and settled/missing `initialOpenItemId`**

Add tests in `src/features/journal/entry/hooks/__tests__/usePeopleTransferSeed.test.ts`:
```ts
it('prefills both DEBIT and untouched CREDIT legs for a LIABILITY open item and keeps hero amount in useSimpleJournalEditor', async () => {
  // Mock getPersonDetail returning a LIABILITY open item with remainder 42 in CAD.
  // Render useJournalEditorLineState + usePeopleTransferSeed + useSimpleJournalEditor.
  // Finish lookup and assert destination (DEBIT) is seeded to CAD account with amount '42',
  // source (CREDIT) amount is '42', and simpleEditor.amount stays '42' (never wiped to '').
});

it('does not copy LIABILITY CAD amount onto a pre-selected USD source account', async () => {
  // Seed initialSourceId='usd-cash' and LIABILITY openItem in CAD;
  // assert DEBIT gets '42' while CREDIT stays '' so CAD amount is not mislabeled as USD.
});
```

Add tests in `src/features/journal/entry/__tests__/TransferOpenItemsCard.test.tsx` and `src/features/journal/entry/__tests__/SimpleForm.transferOpenItems.test.tsx`:
```ts
it('clears unresolvedInitialSelection once open items finish loading without the initialOpenItemId', async () => {
  // In TransferOpenItemsCard.test.tsx: pass initialOpenItemId='settled-id' with observeOpenItems returning [];
  // wait for load and assert result.current.unresolvedInitialSelection is false and allocationMode is 'fifo'.
});

it('publishes an empty fifo repayment plan instead of null when initialOpenItemId is already settled', async () => {
  // In SimpleForm.transferOpenItems.test.tsx: pass initialOpenItemId='settled-id' with observeOpenItems returning of([]);
  // assert onTransferOpenItemPlanChange is called with { personId, targetAccountId, allocationMode: 'fifo', allocations: [] }.
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `bun run test src/features/journal/entry/hooks/__tests__/usePeopleTransferSeed.test.ts src/features/journal/entry/__tests__/TransferOpenItemsCard.test.tsx src/features/journal/entry/__tests__/SimpleForm.transferOpenItems.test.tsx`
Expected: FAIL on the new assertions.

- [ ] **Step 3: Implement transfer seeding and `useTransferOpenItems` fixes**

1. In `src/features/journal/entry/hooks/usePeopleTransferSeed.ts`:
   - When `direction === TransactionType.DEBIT` and `openItemAmount` is set, also check `const sourceLeg = current.find(line => line.transactionType === TransactionType.CREDIT)`.
   - Determine `sourceAccount = sourceLeg && sourceLeg.accountId !== EMPTY_ACCOUNT_ID ? latestAccounts.current.find(a => a.id === sourceLeg.accountId) : undefined`.
   - If `sourceLeg && sourceLeg.amount === '' && (!sourceAccount || sourceAccount.currencyCode === personAccount.currencyCode)`, also patch `sourceLeg` with `amount: openItemAmount`.
2. In `src/features/journal/entry/hooks/useSimpleJournalEditor.ts`:
   - Guard the FX projection effect so if `isCrossCurrency && !amount && destinationLineAmount` while `!sourceLineExchangeRate` (a seeded cross-currency `LIABILITY` destination before user entered source amount), wait to convert rather than overwriting `destinationLine.amount` with `'0.00'`. Once `fxPair.pairRate` resolves and `sourceLine.amount` is still `''` while `destinationLineAmount` is positive, or when the user types via `setAmount`, sync normally. (Verify `setAmount('')` from an edited draft still clears `destinationLine.amount` as existing tests expect by tracking whether `amount` was ever non-empty or cleared by `setAmount`.)
3. In `src/features/journal/entry/hooks/useTransferOpenItems.ts`:
   - Change line 130 to `unresolvedInitialSelection: Boolean(initialOpenItemId && isLoading && !initialItemInScope && !scoped)`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `bun run test src/features/journal/entry/hooks/__tests__/usePeopleTransferSeed.test.ts src/features/journal/entry/__tests__/TransferOpenItemsCard.test.tsx src/features/journal/entry/__tests__/SimpleForm.transferOpenItems.test.tsx src/features/journal/entry/hooks/__tests__/useSimpleJournalEditor.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/features/journal/entry/hooks/usePeopleTransferSeed.ts src/features/journal/entry/hooks/useSimpleJournalEditor.ts src/features/journal/entry/hooks/useTransferOpenItems.ts src/features/journal/entry/hooks/__tests__/usePeopleTransferSeed.test.ts src/features/journal/entry/__tests__/TransferOpenItemsCard.test.tsx src/features/journal/entry/__tests__/SimpleForm.transferOpenItems.test.tsx
git commit -m "fix(journal): preserve payable transfer seed amount and unblock settled openItemId saves"
```

---

### Task 3: Prevent Archived Person Duplicate Creation, Preserve `pendingPersonAccount`, and Surface Person Debt Accounts in Simple Mode

**Files:**
- Modify: `src/components/account-selection/personAccountGrouping.ts`
- Modify: `src/components/account-selection/AccountPickerPanel.tsx`
- Modify: `src/services/journal/simpleJournalHelpers.ts`
- Modify: `src/features/journal/entry/hooks/useSimpleJournalEditor.ts`
- Modify: `src/features/journal/entry/hooks/useGuidedModeController.ts`
- Modify: `src/features/journal/entry/modes/simple/SimpleModePanel.tsx`
- Modify: `src/features/journal/entry/journalEntryAccountPickerPolicy.ts`
- Modify: `src/features/journal/entry/hooks/useJournalEntryAccountPicker.ts`
- Modify: `src/features/journal/entry/hooks/useJournalEntryShell.ts`
- Test: `src/components/account-selection/__tests__/personAccountGrouping.test.ts`
- Test: `src/components/account-selection/__tests__/SimpleFormAccountSections.test.tsx`
- Test: `src/features/journal/entry/__tests__/journalEntryAccountPickerPolicy.test.ts`
- Test: `src/features/journal/entry/hooks/__tests__/useSimpleJournalEditor.test.ts`

**Interfaces:**
- Produces in `src/components/account-selection/personAccountGrouping.ts`:
  - `findArchivedMatchingPersonAccount(person: PersonPickerGroup, accounts: readonly (AccountFields | PlainAccount)[], role: PersonAccountRole, currencyCode: string): (AccountFields | PlainAccount) | undefined`
  - `personAccountTypeForRole(role: PersonAccountRole): AccountType`
- Modifies `buildSimpleFormAccountSections` (`src/services/journal/simpleJournalHelpers.ts`):
  - Adds optional `personAccountIds?: ReadonlySet<AccountId>` on `options` so Simple `Expense` destination includes person-linked `AccountType.ASSET` leaf accounts and Simple `Income` source includes person-linked `AccountType.LIABILITY` leaf accounts.
- Modifies `resolveJournalEntrySelectableAccounts` (`src/features/journal/entry/journalEntryAccountPickerPolicy.ts`):
  - Adds optional `personAccountIds?: ReadonlySet<AccountId>` to match `buildSimpleFormAccountSections` when `activeMode === 'basic'`.

- [ ] **Step 1: Write the failing tests for archived person account detection, `pendingPersonAccount` commit, and Simple `Expense`/`Income` surfacing of existing `Receivable`/`Payable`**

Add tests in `src/components/account-selection/__tests__/personAccountGrouping.test.ts`:
```ts
it('findArchivedMatchingPersonAccount finds an archived account matching role and currency', () => {
  // Create archived PAYABLE USD account linked to Maya and active EXPENSE USD account.
  // Assert findArchivedMatchingPersonAccount(maya, accounts, 'payable', 'USD') returns the archived payable account,
  // and returns undefined for 'expense'.
});
```

Add tests in `src/components/account-selection/__tests__/SimpleFormAccountSections.test.tsx`:
```tsx
it('alerts instead of creating a duplicate when tapping a person whose matching role account is archived', async () => {
  // Spy on ensurePersonAccount and showErrorAlert.
  // Render SimpleFormAccountSections with an active person whose only LIABILITY account is archived and showArchived=false.
  // Press account-picker-person-<id>; assert showErrorAlert is called and ensurePersonAccount is NOT called.
});

it('commits pendingPersonAccount even if expansion collapses right before accounts updates', async () => {
  // Mock ensurePersonAccount resolving newAcc; press person pill, immediately collapse (expansionPosition=null),
  // then rerender with accounts containing newAcc on the same activeSide; assert onSelectSource is called with newAcc.id.
});
```

Add tests in `src/features/journal/entry/__tests__/journalEntryAccountPickerPolicy.test.ts` (and `SimpleFormAccountSections.test.tsx` / `useSimpleJournalEditor.test.ts`):
```ts
it('includes person-linked receivable ASSET accounts on Simple Expense destination when personAccountIds is provided', () => {
  // Call buildSimpleFormAccountSections('expense', { leafAccounts, accountPool, sourceId, destinationId, personAccountIds });
  // Assert person ASSET is included in destination section while non-person ASSET is excluded.
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `bun run test src/components/account-selection/__tests__/personAccountGrouping.test.ts src/components/account-selection/__tests__/SimpleFormAccountSections.test.tsx src/features/journal/entry/__tests__/journalEntryAccountPickerPolicy.test.ts`
Expected: FAIL on the new assertions.

- [ ] **Step 3: Implement archived duplicate guard, `pendingPersonAccount` stability, and Simple leg person inclusion**

1. In `src/components/account-selection/personAccountGrouping.ts`:
   - Add `personAccountTypeForRole(role)` and `findArchivedMatchingPersonAccount(person, accounts, role, currencyCode)` checking `isAccountArchived(account)`, `person.accountIds.includes(account.id)`, `toAccountType(account.accountType) === personAccountTypeForRole(role)`, and matching normalized currency code.
2. In `src/components/account-selection/AccountPickerPanel.tsx`:
   - In `selectPersonWithoutAccount`, compute `currency` and check `findArchivedMatchingPersonAccount(person, allAccounts ?? accounts, personAccountRole, currency)`. If found, call `showErrorAlert(\`${person.personName}'s account for this currency is archived. Turn on Show archived to select it.\`)` and return without calling `ensurePersonAccount`.
   - Remove `expansionPosition` from the `selectionVersion` reset `useEffect` dependencies (keeping `[activeSide, personAccountRole, workplace?.workplaceId]`) so collapsing the dropdown while an already-resolved or in-flight `ensurePersonAccount` settles on the same side does not drop `pendingPersonAccount`.
   - Check `(allAccounts ?? accounts).some(item => item.id === pendingPersonAccount.id)` in the commit `useEffect` so `SplitForm`'s `auditTime(0)` delay on `peopleGroups` never delays or drops selection once the account exists.
3. In `src/services/journal/simpleJournalHelpers.ts` and `src/features/journal/entry/journalEntryAccountPickerPolicy.ts`:
   - Accept optional `personAccountIds?: ReadonlySet<AccountId>` in `buildSimpleFormAccountSections` and `resolveJournalEntrySelectableAccounts`.
   - On `'expense'` `DEBIT`, include `leafAccounts` where `personAccountIds?.has(a.id) && a.accountType === AccountType.ASSET`; on `'income'` `CREDIT`, include `leafAccounts` where `personAccountIds?.has(a.id) && a.accountType === AccountType.LIABILITY`.
4. Thread `peopleGroups` / `personAccountIds` from `SimpleModePanel` through `useGuidedModeController` into `useSimpleJournalEditor` (and into `useJournalEntryAccountPicker` from `useJournalEntryShell`).

- [ ] **Step 4: Run tests to verify they pass**

Run: `bun run test src/components/account-selection/__tests__/personAccountGrouping.test.ts src/components/account-selection/__tests__/SimpleFormAccountSections.test.tsx src/features/journal/entry/__tests__/journalEntryAccountPickerPolicy.test.ts src/features/journal/entry/hooks/__tests__/useSimpleJournalEditor.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/components/account-selection/personAccountGrouping.ts src/components/account-selection/AccountPickerPanel.tsx src/services/journal/simpleJournalHelpers.ts src/features/journal/entry/hooks/useSimpleJournalEditor.ts src/features/journal/entry/hooks/useGuidedModeController.ts src/features/journal/entry/modes/simple/SimpleModePanel.tsx src/features/journal/entry/journalEntryAccountPickerPolicy.ts src/features/journal/entry/hooks/useJournalEntryAccountPicker.ts src/features/journal/entry/hooks/useJournalEntryShell.ts src/components/account-selection/__tests__/personAccountGrouping.test.ts src/components/account-selection/__tests__/SimpleFormAccountSections.test.tsx src/features/journal/entry/__tests__/journalEntryAccountPickerPolicy.test.ts src/features/journal/entry/hooks/__tests__/useSimpleJournalEditor.test.ts
git commit -m "fix(journal): guard archived person accounts and surface existing person debt legs"
```

---

### Task 4: Wire People Parity to Batch and Advanced Modes, Add Batch Expense-Source Guard, and Fix `AccountPickerList`

**Files:**
- Modify: `src/features/journal/entry/components/JournalEntryView.tsx`
- Modify: `src/features/journal/entry/modes/advanced/AdvancedModePanel.tsx`
- Modify: `src/features/journal/entry/components/AdvancedForm.tsx`
- Modify: `src/features/journal/entry/modes/batch/BatchModePanel.tsx`
- Modify: `src/features/journal/entry/components/BulkEntryGrid.tsx`
- Modify: `src/features/journal/entry/components/BulkEntryRow.tsx`
- Modify: `src/features/journal/entry/journalEntryAccountPickerPolicy.ts`
- Modify: `src/features/journal/entry/hooks/useJournalEntryShell.ts`
- Modify: `src/components/account-selection/AccountPickerList.tsx`
- Test: `src/components/account-selection/__tests__/AccountPickerList.test.tsx`
- Test: `src/features/journal/entry/__tests__/AdvancedForm.test.tsx`
- Test: `src/features/journal/entry/__tests__/BulkEntryRow.test.tsx`
- Test: `src/features/journal/entry/__tests__/journalEntryAccountPickerPolicy.test.ts`

**Interfaces:**
- Produces in `src/features/journal/entry/journalEntryAccountPickerPolicy.ts`:
  - `resolveExpensePersonSourceBlock(input: { lines: readonly { accountId: AccountId; transactionType: TransactionType }[]; accounts: readonly AccountFields[]; peopleGroups: readonly PersonPickerGroup[]; peopleLoading: boolean; peopleError: Error | null }): 'wait_people' | 'retry_people' | 'reselect_person' | null` (pure function called by `useJournalEntryShell.onSubmit` for `basic`, `allocation`, and each `'expense'` row in `batchEditor.rows`)
- Updates props on `AdvancedModePanelProps`, `AdvancedForm`, `BatchModePanelProps`, `BulkEntryGridProps`, `BulkEntryRowProps`:
  - Adds optional `peopleGroups?: readonly PersonPickerGroup[]` and `onCreatePersonRequest?: () => void`.

- [ ] **Step 1: Write the failing tests for `AccountPickerList` `People` header, Batch/Advanced prop forwarding, and Batch expense-source person `ASSET` guard**

Add tests in `src/components/account-selection/__tests__/AccountPickerList.test.tsx`:
```tsx
it('renders NewPersonActionPill in the People section header instead of Create People account when onCreatePersonRequest is provided', () => {
  // Render AccountPickerList with peopleAccounts, peopleGroups, onCreateRequest, and onCreatePersonRequest.
  // Assert only one account-picker-new-person-button exists, queryByLabelText('Create People account') is null,
  // and pressing it calls onCreatePersonRequest (not onCreateRequest).
});

it('synthesizes an empty People section when onCreatePersonRequest is passed with no existing person accounts', () => {
  // Render AccountPickerList with non-person accounts, peopleGroups=[], onCreatePersonRequest.
  // Assert account-picker-new-person-button is rendered and calls onCreatePersonRequest on press.
});
```

Add tests in `src/features/journal/entry/__tests__/AdvancedForm.test.tsx` and `src/features/journal/entry/__tests__/BulkEntryRow.test.tsx`:
```tsx
// In AdvancedForm.test.tsx: extend the SplitAllocationRow mock to record passed props,
// pass peopleGroups and onCreatePersonRequest to AdvancedForm, and assert both From and To rows receive them.
it('forwards peopleGroups and onCreatePersonRequest to EntryTransactionCard', () => {
  // In BulkEntryRow.test.tsx: pass peopleGroups and onCreatePersonRequest and assert mockEntryTransactionCard received them.
});
```
And add unit tests in `src/features/journal/entry/__tests__/journalEntryAccountPickerPolicy.test.ts` verifying `resolveExpensePersonSourceBlock` returns `'reselect_person'` when an expense source line (including a synthesized Batch row) points to a person's `ASSET` account.

- [ ] **Step 2: Run tests to verify they fail**

Run: `bun run test src/components/account-selection/__tests__/AccountPickerList.test.tsx src/features/journal/entry/__tests__/AdvancedForm.test.tsx src/features/journal/entry/__tests__/BulkEntryRow.test.tsx src/features/journal/entry/__tests__/journalEntryAccountPickerPolicy.test.ts`
Expected: FAIL on the new assertions.

- [ ] **Step 3: Implement Batch/Advanced People wiring, Batch expense-source guard, and `AccountPickerList` People header fix**

1. In `src/features/journal/entry/components/JournalEntryView.tsx`:
   - Pass `peopleGroups={peopleGroups}` and `onCreatePersonRequest={openPersonCreation}` to `AdvancedModePanel` and `BatchModePanel`.
2. In `AdvancedModePanel.tsx` and `AdvancedForm.tsx`:
   - Accept and forward `peopleGroups` and `onCreatePersonRequest` to both `AllocationRows` instances.
3. In `BatchModePanel.tsx`, `BulkEntryGrid.tsx`, and `BulkEntryRow.tsx`:
   - Accept and forward `peopleGroups` and `onCreatePersonRequest` to `EntryTransactionCard`.
4. In `src/features/journal/entry/journalEntryAccountPickerPolicy.ts` and `src/features/journal/entry/hooks/useJournalEntryShell.ts`:
   - Extract `resolveExpensePersonSourceBlock(...)` into `journalEntryAccountPickerPolicy.ts`.
   - Call it in `useJournalEntryShell.onSubmit` for Simple (`basic`), Split (`allocation`), and every `'expense'` row in `batchEditor.rows` before `saveBatch()`.
5. In `src/components/account-selection/AccountPickerList.tsx`:
   - When `!isSearchMode && onCreatePersonRequest` and `!sections.some(s => s.key === 'people')`, append a synthetic `{ key: 'people', title: AppConfig.strings.accounts.picker.people, accountCount: 0, data: [] }` section to `displaySections` (and render `renderEmpty()` in `ListFooterComponent` if `sections.length === 0` so the empty accounts message is not suppressed when only the synthetic `People` section exists).
   - In `renderSectionHeader`, when `key === 'people'`, render `onCreatePersonRequest && !isSearchMode ? <NewPersonActionPill onPress={onCreatePersonRequest} /> : undefined` as `trailing` instead of `onCreateRequest`, and remove the duplicate `ListHeaderComponent` button.

- [ ] **Step 4: Run tests to verify they pass**

Run: `bun run test src/components/account-selection/__tests__/AccountPickerList.test.tsx src/features/journal/entry/__tests__/AdvancedForm.test.tsx src/features/journal/entry/__tests__/BulkEntryRow.test.tsx src/components/account-selection/__tests__/AccountPickerModal.test.tsx src/features/journal/entry/__tests__/journalEntryAccountPickerPolicy.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/features/journal/entry/components/JournalEntryView.tsx src/features/journal/entry/modes/advanced/AdvancedModePanel.tsx src/features/journal/entry/components/AdvancedForm.tsx src/features/journal/entry/modes/batch/BatchModePanel.tsx src/features/journal/entry/components/BulkEntryGrid.tsx src/features/journal/entry/components/BulkEntryRow.tsx src/features/journal/entry/journalEntryAccountPickerPolicy.ts src/features/journal/entry/hooks/useJournalEntryShell.ts src/components/account-selection/AccountPickerList.tsx src/components/account-selection/__tests__/AccountPickerList.test.tsx src/features/journal/entry/__tests__/AdvancedForm.test.tsx src/features/journal/entry/__tests__/BulkEntryRow.test.tsx src/features/journal/entry/__tests__/journalEntryAccountPickerPolicy.test.ts
git commit -m "feat(journal): wire People picker parity to Batch/Advanced and fix People section header"
```

---

### Task 5: Full Repo Verification

**Files:**
- Verify all touched modules and repository checks pass cleanly with no regressions.

- [ ] **Step 1: Run targeted journal & account-selection test suites**

Run: `bun run test src/features/journal/entry src/components/account-selection`
Expected: All tests PASS.

- [ ] **Step 2: Run full project verification gate**

Run: `bun run verify`
Expected: `check:architecture`, `check:privacy-policy`, `typecheck`, `test:ci`, and `lint` all exit 0.

- [ ] **Step 3: Check `git status` and commit any remaining changes**

Run: `git status --short`
Expected: Clean working tree once Task 1–4 commits land.
