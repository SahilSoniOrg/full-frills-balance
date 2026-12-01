import type { AccountFields } from '@/src/types/plainDtos';
import { AccountType, TransactionType } from '@/src/types/enums';
import { AccountId, EMPTY_ACCOUNT_ID } from '@/src/types/ids';
import { TabType } from '@/src/types/domainJournal';

import { getAllowedAccountTypes } from '@/src/domain/journal/journalAccountTypes';
import {
  isBalanceSheetAccount,
  isCategoryAccountType,
} from '@/src/domain/accounts/accountClassification';

/** Postable accounts only — excludes parents that have child accounts. */
export function filterToLeafAccounts(accounts: AccountFields[]): AccountFields[] {
  const parentIds = new Set(accounts.map(a => a.parentAccountId).filter(Boolean) as string[]);
  return accounts.filter(a => !parentIds.has(a.id));
}

/** Person-linked category/debt account types surfaced onto guided legs alongside ordinary types. */
export function guidedLegExtraPersonAccountType(
  tab: TabType,
  side: TransactionType,
): AccountType | undefined {
  if (tab === 'expense' && side === TransactionType.CREDIT) return AccountType.INCOME;
  if (tab === 'expense' && side === TransactionType.DEBIT) return AccountType.ASSET;
  if (tab === 'income' && side === TransactionType.CREDIT) return AccountType.LIABILITY;
  return undefined;
}

/** Accounts eligible for one guided leg, aligned with full account browse policy. */
export function filterGuidedLegAccounts(
  leafAccounts: AccountFields[],
  tab: TabType,
  side: TransactionType,
): AccountFields[] {
  const allowedTypes = getAllowedAccountTypes(tab, side);
  return leafAccounts.filter(a => allowedTypes.includes(a.accountType));
}

/** Guided leg eligibility plus the matching person-linked account type for that leg. */
export function filterGuidedLegAccountsWithPeople(
  leafAccounts: AccountFields[],
  tab: TabType,
  side: TransactionType,
  personAccountIds?: ReadonlySet<AccountId>,
): AccountFields[] {
  const guidedAccounts = filterGuidedLegAccounts(leafAccounts, tab, side);
  const extraType = guidedLegExtraPersonAccountType(tab, side);
  if (!extraType || !personAccountIds) return guidedAccounts;

  const existingIds = new Set(guidedAccounts.map(account => account.id));
  return [
    ...guidedAccounts,
    ...leafAccounts.filter(
      account =>
        personAccountIds.has(account.id) &&
        account.accountType === extraType &&
        !existingIds.has(account.id),
    ),
  ];
}

export function isAccountAllowedOnGuidedLeg(
  account: AccountFields,
  tab: TabType,
  side: TransactionType,
): boolean {
  return getAllowedAccountTypes(tab, side).includes(account.accountType);
}

/** Returns whether an account is allowed on a guided leg when including person-linked accounts. */
export function isAccountAllowedOnGuidedLegWithPeople(
  account: AccountFields,
  tab: TabType,
  side: TransactionType,
  personAccountIds?: ReadonlySet<AccountId>,
): boolean {
  const extraType = guidedLegExtraPersonAccountType(tab, side);
  return (
    isAccountAllowedOnGuidedLeg(account, tab, side) ||
    (extraType !== undefined &&
      Boolean(personAccountIds?.has(account.id)) &&
      account.accountType === extraType)
  );
}

/**
 * When changing guided tab type: drop categories (except person-linked Shared income where eligible);
 * keep balance-sheet picks on the same leg when still valid; otherwise try to place a remembered
 * balance-sheet account on an empty leg.
 */
export function resolveGuidedAccountsAfterTabChange(
  newType: TabType,
  accountsById: Map<string, AccountFields>,
  sourceAccountId: AccountId,
  destinationAccountId: AccountId,
  personAccountIds?: ReadonlySet<AccountId>,
): { sourceAccountId: AccountId; destinationAccountId: AccountId } {
  const balanceSheetPool = [...new Set([sourceAccountId, destinationAccountId])].filter(id => {
    const account = accountsById.get(id);
    return id && account && isBalanceSheetAccount(account.accountType);
  });
  const canKeep = (id: AccountId, side: TransactionType) => {
    const account = accountsById.get(id);
    if (!account) return false;
    const extraType = guidedLegExtraPersonAccountType(newType, side);
    const matchesExtraPerson =
      extraType !== undefined &&
      Boolean(personAccountIds?.has(account.id)) &&
      account.accountType === extraType;
    return (
      (!isCategoryAccountType(account.accountType) &&
        isAccountAllowedOnGuidedLeg(account, newType, side)) ||
      matchesExtraPerson
    );
  };
  const tryFill = (side: TransactionType, current: AccountId, opposite: AccountId): AccountId =>
    current ||
    balanceSheetPool.find(id => id !== opposite && canKeep(id, side)) ||
    EMPTY_ACCOUNT_ID;

  let nextSource = canKeep(sourceAccountId, TransactionType.CREDIT)
    ? sourceAccountId
    : EMPTY_ACCOUNT_ID;
  let nextDest = canKeep(destinationAccountId, TransactionType.DEBIT)
    ? destinationAccountId
    : EMPTY_ACCOUNT_ID;
  nextSource = tryFill(TransactionType.CREDIT, nextSource, nextDest);
  nextDest = tryFill(TransactionType.DEBIT, nextDest, nextSource);

  return { sourceAccountId: nextSource, destinationAccountId: nextDest };
}
