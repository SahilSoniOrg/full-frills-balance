# Transaction editor follow-up (W-006)

Scope: journal entry, suggestions, bulk entry, and save. Code changes are limited to `src/features/journal/entry` and `src/features/journal/hooks`. No commits, no device runs.

## Investigation

| Surface | What the user waits on | Evidence |
| --- | --- | --- |
| New / edit editor | Blank entry does not load a journal. Edit/copy waits on `useJournalEditorLoader` → `getJournalForEditor` (journal + legs, then linked accounts). | `useJournalEditorLoader.ts`, `journalReadService.ts` |
| Suggestions | Load starts on description focus. Non-empty queries wait 160 ms, then `findJournalSuggestions` (`LIKE %query%`, limit 50). Retained results stay visible while the next query is in flight, but they are ranked, not filtered, until the new page settles. | `useJournalSuggestions.ts`, `JournalEnrichmentQueries.ts`, `JournalSuggestionsDropdown.tsx` |
| Bulk typing | Each keystroke copies drafts, reprojects every row, and previously allocated a new object for every row. `BulkEntryRow` is memoized, so new `row` identities forced every mounted card to rebuild account sections, FX, and suggestion hooks. Web maps all rows; native uses FlashList. Cap is 100. | Baseline Jest: 10/50/100 rows × 25 amount edits → **100% sibling identity churn** (225 / 1225 / 2475 replacements). Hook time stayed ~1 ms; the cost is card rerender, not projection. |
| Save | Submit waits on `postPostingPlan` / `saveBulkJournalEntries`. Success haptic and `onSuccess` run immediately; `onAfterSave` is not awaited. Leave is delayed `saveConfirmMs` (320 ms) unless reduced motion is on. Bulk save shows the summary modal. | `useJournalEditorSubmission.ts`, `useJournalEntryShell.ts`, `useBulkJournalEditor.ts` |

Save confirmation, haptics, and error alerts were left unchanged. Suggestion SQL and persist/rebuild live outside the allowed edit paths.

## Change shipped

`useBulkJournalEditor` now caches projected rows by draft identity, accounts array, and workplace currency. Editing one row keeps sibling `row` objects stable so memoized cards can skip work. Debounced validation and failed-save validation reuse a draft when `validationError` is unchanged, and skip `setDrafts` when no error changed.

FX reprojection still runs when the accounts array or workplace currency identity changes.

## Measurement (Jest, this host)

After the cache:

- Same 10/50/100 × 25 amount-edit loop: **0 sibling identity replacements**; unchanged counts 225 / 1225 / 2475.
- `BulkEntryRow.memo.test.tsx`: editing one row calls `EntryTransactionCard` once more; the unchanged sibling does not rerender.

No on-device input-to-visible or frame trace in this pass.

## Risks

- Cache keys on **array identity**. If a parent passed a new `accounts` array every render, reuse would stop and behavior would match the old path. `useAccounts` currently keeps the observable array until the next emission.
- Stale FX is possible only if account currency fields mutated in place without a new array. Existing account updates replace the array.
- Validation messages still appear after 1 s of idle, or immediately on save / duplicate accounts.
- Suggestion list lag (160 ms + `LIKE %query%`) remains. Prefetch-on-open and local filtering of retained hits were not shipped; both change query timing or visible ranking.

## Checks

- `bunx jest src/features/journal/entry/hooks/__tests__/useBulkJournalEditor.test.ts src/features/journal/entry/__tests__/BulkEntryRow.memo.test.tsx src/features/journal/entry/__tests__/BulkEntryRow.test.tsx src/features/journal/entry/__tests__/BulkEntryGrid.test.tsx src/features/journal/hooks/__tests__/useJournalSuggestions.test.ts src/features/journal/entry/hooks/__tests__/useJournalEditor.test.ts --runInBand --coverage=false`
- Manual: bulk-enter 20+ rows, type an amount in row 1 — other rows should stay interactive; change an account currency and confirm converted amounts update; save still shows haptic / confirm pulse / bulk summary.
