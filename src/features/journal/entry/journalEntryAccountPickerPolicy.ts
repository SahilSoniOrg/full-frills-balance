import type { AccountFields } from '@/src/types/plainDtos';
import { AccountType, TransactionType } from '@/src/types/enums';
import { AccountId, EMPTY_ACCOUNT_ID } from '@/src/types/ids';
import { JournalEntryLine, TabType } from '@/src/types/domainJournal';

import {
  filterGuidedLegAccounts,
  filterToLeafAccounts,
} from '@/src/services/journal/guidedJournalAccountEligibility';
import { lineAccountPatch } from '@/src/services/journal/journalEditorHelpers';
import { JournalEntryScreenMode } from '@/src/features/journal/entry/journalEntryPresentation';
import { SPLIT_SOURCE_LINE_ID } from '@/src/services/journal/splitJournalHelpers';
import type { PersonPickerGroup } from '@/src/components/account-selection/personAccountGrouping';

type SplitRowPick = { id: string; accountId?: AccountId };

/** Apply a picker choice directly to a journal line (guided / advanced shell path). */
export function applyJournalLineAccountSelection(input: {
  lineId: string;
  accountId: AccountId;
  accounts: AccountFields[];
  updateLine: (lineId: string, patch: Partial<JournalEntryLine>) => void;
}): void {
  const { lineId, accountId, accounts, updateLine } = input;
  if (!lineId || !accountId || accountId === EMPTY_ACCOUNT_ID) return;
  const account = accounts.find(item => item.id === accountId);
  updateLine(lineId, lineAccountPatch(accountId, account, AccountType.ASSET));
}

export function resolveJournalEntrySelectableAccounts(input: {
  accounts: AccountFields[];
  activeLineId: string | null;
  activeMode: JournalEntryScreenMode;
  transactionType: TabType;
  lines: JournalEntryLine[];
  personAccountIds?: ReadonlySet<AccountId>;
}): AccountFields[] {
  const { accounts, activeLineId, activeMode, transactionType, lines, personAccountIds } = input;
  if (!activeLineId) return accounts;

  const modeTab =
    activeMode === 'allocation' ? 'expense' : activeMode === 'basic' ? transactionType : null;
  if (!modeTab) return accounts;

  const line = lines.find(l => l.id === activeLineId);
  const lineSide =
    line?.transactionType ??
    (activeLineId === SPLIT_SOURCE_LINE_ID ? TransactionType.CREDIT : TransactionType.DEBIT);

  const leafAccounts = filterToLeafAccounts(accounts);
  const guidedAccounts = filterGuidedLegAccounts(leafAccounts, modeTab, lineSide);
  if (activeMode !== 'basic' || !personAccountIds) return guidedAccounts;

  const personAccountType =
    modeTab === 'expense' && lineSide === TransactionType.DEBIT
      ? AccountType.ASSET
      : modeTab === 'income' && lineSide === TransactionType.CREDIT
        ? AccountType.LIABILITY
        : undefined;
  if (!personAccountType) return guidedAccounts;

  return [
    ...guidedAccounts,
    ...leafAccounts.filter(
      account => personAccountIds.has(account.id) && account.accountType === personAccountType,
    ),
  ];
}

export function resolveJournalEntrySelectedAccountId(input: {
  activeMode: JournalEntryScreenMode;
  activeLineId: string | null;
  lines: JournalEntryLine[];
  splitSourceAccountId?: AccountId;
  splitRows: SplitRowPick[];
}): AccountId | undefined {
  const { activeMode, activeLineId, lines, splitSourceAccountId, splitRows } = input;
  if (activeMode === 'allocation' && activeLineId) {
    if (activeLineId === SPLIT_SOURCE_LINE_ID) {
      return splitSourceAccountId;
    }
    return splitRows.find(s => s.id === activeLineId)?.accountId;
  }
  return lines.find(l => l.id === activeLineId)?.accountId;
}

export function resolveExpensePersonSourceBlock(input: {
  lines: readonly { accountId: AccountId; transactionType: TransactionType }[];
  accounts: readonly AccountFields[];
  peopleGroups: readonly PersonPickerGroup[];
  peopleLoading: boolean;
  peopleError: Error | null;
}): 'wait_people' | 'retry_people' | 'reselect_person' | null {
  const { lines, accounts, peopleGroups, peopleLoading, peopleError } = input;
  const hasAssetSource = lines.some(line => {
    if (line.transactionType !== TransactionType.CREDIT) return false;
    return (
      accounts.find(account => account.id === line.accountId)?.accountType === AccountType.ASSET
    );
  });
  if (!hasAssetSource) return null;
  if (peopleLoading) return 'wait_people';
  if (peopleError) return 'retry_people';

  const hasPersonLinkedSource = lines.some(line => {
    if (line.transactionType !== TransactionType.CREDIT) return false;
    const account = accounts.find(candidate => candidate.id === line.accountId);
    return (
      account?.accountType === AccountType.ASSET &&
      peopleGroups.some(group => group.accountIds.includes(account.id))
    );
  });
  return hasPersonLinkedSource ? 'reselect_person' : null;
}
