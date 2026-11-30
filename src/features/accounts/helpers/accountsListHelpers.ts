import type { AccountFields } from '@/src/types/plainDtos';
import { AccountSectionViewModel } from '@/src/features/accounts/utils/transformAccounts';
import { AccountBalance } from '@/src/types/domainReadModels';
import { AccountId } from '@/src/types/ids';
import { AccountType } from '@/src/types/enums';
import { getCurrentMonthRange, getLastNRange } from '@/src/domain/calendar/dateRanges';
import { roundToPrecision } from '@/src/domain/money/money';
import { AppConfig } from '@/src/constants/app-config';
import { createAccountTreeSnapshot } from '@/src/domain/accounts/accountTree';

export type AccountsListInflowPeriod = 'overall' | 'month' | '30days';
export type AccountsListTab = 'accounts' | 'categories';

export function resolveInflowReportDateRange(
  period: AccountsListInflowPeriod,
): { startDate: number; endDate: number } | null {
  if (period === 'overall') return null;
  if (period === 'month') return getCurrentMonthRange();
  return getLastNRange(30, 'days');
}

export function filterAccountsBySearch<
  T extends Pick<AccountFields, 'id' | 'name' | 'parentAccountId'>,
>(accounts: T[], searchQuery: string, displayNames?: ReadonlyMap<AccountId, string>): T[] {
  const lowercaseQuery = searchQuery.trim().toLowerCase();
  if (!lowercaseQuery) return accounts;
  const matches = accounts.filter(
    a =>
      a.name.toLowerCase().includes(lowercaseQuery) ||
      displayNames?.get(a.id)?.toLowerCase().includes(lowercaseQuery),
  );
  if (matches.length === 0) return [];
  if (matches.length === accounts.length) return accounts;

  // A matching group remains a group: retain its subtree so expansion still works.
  const tree = createAccountTreeSnapshot(accounts);
  const includedIds = new Set(matches.flatMap(a => [a.id, ...tree.getDescendants(a.id)]));
  return accounts.filter(a => includedIds.has(a.id));
}

export function isCategoryAccount(account: Pick<AccountFields, 'accountType'>): boolean {
  return account.accountType === AccountType.INCOME || account.accountType === AccountType.EXPENSE;
}

export function filterAccountsForListTab<T extends Pick<AccountFields, 'accountType'>>(
  accounts: T[],
  activeTab: AccountsListTab,
): T[] {
  return accounts.filter(a => {
    const isCategory = isCategoryAccount(a);
    return activeTab === 'categories' ? isCategory : !isCategory;
  });
}

const ACCOUNT_TAB_SECTION_TYPES = [
  AccountType.ASSET,
  AccountType.LIABILITY,
  AccountType.EQUITY,
] as const;

const CATEGORY_TAB_SECTION_TYPES = [AccountType.INCOME, AccountType.EXPENSE] as const;

export function filterAccountSectionsForTab(
  sections: AccountSectionViewModel[],
  activeTab: AccountsListTab,
): AccountSectionViewModel[] {
  if (activeTab === 'accounts') {
    return sections.filter(
      s =>
        !s.type ||
        ACCOUNT_TAB_SECTION_TYPES.includes(s.type as (typeof ACCOUNT_TAB_SECTION_TYPES)[number]),
    );
  }
  return sections.filter(
    s =>
      s.type &&
      CATEGORY_TAB_SECTION_TYPES.includes(s.type as (typeof CATEGORY_TAB_SECTION_TYPES)[number]),
  );
}

export type AccountListPressAction = 'expand' | 'navigate';

export function resolveAccountListPressAction(
  accountId: AccountId,
  accounts: Pick<AccountFields, 'id' | 'parentAccountId'>[],
  expandedAccountIds: Set<string>,
): AccountListPressAction {
  const hasChildren = accounts.some(a => a.parentAccountId === accountId);
  const isExpanded = expandedAccountIds.has(accountId);
  if (hasChildren && !isExpanded) return 'expand';
  return 'navigate';
}

/** Month-to-date income/expense from the shared account-list balance stream (see observeAggregatedAccountBalances). */
export function aggregateLeafPeriodIncomeExpense(
  accounts: Pick<AccountFields, 'id' | 'parentAccountId'>[],
  balances: AccountBalance[],
): { income: number; expense: number } {
  const parentIds = new Set(
    accounts.map(a => a.parentAccountId).filter((id): id is AccountId => id != null && id !== ''),
  );
  const balanceById = new Map(balances.map(b => [b.accountId, b]));
  let income = 0;
  let expense = 0;
  const precision = AppConfig.constants.precision;

  for (const account of accounts) {
    if (parentIds.has(account.id)) continue;
    const balance = balanceById.get(account.id);
    if (!balance?.accountType) continue;
    if (balance.accountType === AccountType.INCOME) {
      income += balance.monthlyIncome ?? 0;
    } else if (balance.accountType === AccountType.EXPENSE) {
      expense += balance.monthlyExpenses ?? 0;
    }
  }

  return {
    income: roundToPrecision(income, precision),
    expense: roundToPrecision(expense, precision),
  };
}

export function resolveInflowTotals(input: {
  inflowPeriod: AccountsListInflowPeriod;
  totalIncome: number;
  totalExpense: number;
  periodTotals: { income: number; expense: number } | null;
}): { inflowIncome: number; inflowExpense: number } {
  if (input.inflowPeriod === 'overall') {
    return { inflowIncome: input.totalIncome, inflowExpense: input.totalExpense };
  }
  return {
    inflowIncome: input.periodTotals?.income || 0,
    inflowExpense: input.periodTotals?.expense || 0,
  };
}
