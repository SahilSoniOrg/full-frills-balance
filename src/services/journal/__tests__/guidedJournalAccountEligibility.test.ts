import { AccountId, asAccountId, EMPTY_ACCOUNT_ID } from '@/src/types/ids';
import { AccountType, TransactionType } from '@/src/types/enums';
import {
  filterGuidedLegAccounts,
  filterGuidedLegAccountsWithPeople,
  filterToLeafAccounts,
  isAccountAllowedOnGuidedLegWithPeople,
  resolveGuidedAccountsAfterTabChange,
} from '@/src/services/journal/guidedJournalAccountEligibility';
import { testAccountFields as acct } from '@/src/testing/journalAccountTestFixtures';

describe('guidedJournalAccountEligibility', () => {
  const cash = acct({ id: 'cash' as AccountId, name: 'Cash', accountType: AccountType.ASSET });
  const food = acct({ id: 'food' as AccountId, name: 'Food', accountType: AccountType.EXPENSE });
  const salary = acct({
    id: 'salary' as AccountId,
    name: 'Salary',
    accountType: AccountType.INCOME,
  });
  const equity = acct({
    id: 'equity' as AccountId,
    name: 'Equity',
    accountType: AccountType.EQUITY,
  });
  const parent = acct({
    id: 'parent' as AccountId,
    name: 'Group',
    accountType: AccountType.ASSET,
  });
  const child = acct({
    id: 'child' as AccountId,
    name: 'Child',
    accountType: AccountType.ASSET,
    parentAccountId: 'parent' as AccountId,
  });

  it('filterToLeafAccounts removes parents', () => {
    expect(filterToLeafAccounts([parent, child])).toEqual([child]);
  });

  it('filterGuidedLegAccounts matches expense source and destination', () => {
    const leaves = [cash, food, salary, equity];
    expect(filterGuidedLegAccounts(leaves, 'expense', TransactionType.CREDIT)).toEqual([cash]);
    expect(filterGuidedLegAccounts(leaves, 'expense', TransactionType.DEBIT)).toEqual([food]);
  });

  it('excludes equity from income source accounts', () => {
    expect(
      filterGuidedLegAccounts([cash, salary, equity], 'income', TransactionType.DEBIT),
    ).toEqual([cash]);
  });

  it('filterGuidedLegAccounts allows any leaf type on transfer legs', () => {
    const leaves = [cash, food, salary];
    expect(filterGuidedLegAccounts(leaves, 'transfer', TransactionType.CREDIT)).toHaveLength(3);
    expect(filterGuidedLegAccounts(leaves, 'transfer', TransactionType.DEBIT)).toHaveLength(3);
  });

  it('resolveGuidedAccountsAfterTabChange clears categories and migrates cash expense→income', () => {
    const byId = new Map([
      [cash.id, cash],
      [food.id, food],
    ]);
    const result = resolveGuidedAccountsAfterTabChange('income', byId, cash.id, food.id);
    expect(result.sourceAccountId).toBe(EMPTY_ACCOUNT_ID);
    expect(result.destinationAccountId).toBe(cash.id);
  });

  it.each([
    ['income', 'cash', 'food', '', 'cash'],
    ['expense', 'salary', 'cash', 'cash', ''],
    ['transfer', 'cash', 'food', 'cash', ''],
    ['income', 'cash', 'parent', '', 'parent'],
    ['expense', 'parent', 'cash', 'parent', ''],
    ['transfer', 'cash', 'parent', 'cash', 'parent'],
    ['income', 'equity', 'food', '', ''],
    ['transfer', 'equity', 'salary', 'equity', ''],
    ['expense', 'missing', 'cash', 'cash', ''],
    ['transfer', 'missing', 'cash', '', 'cash'],
    ['expense', '', '', '', ''],
    ['income', 'cash', 'cash', '', 'cash'],
    ['transfer', 'cash', 'cash', 'cash', 'cash'],
    ['income', 'salary', 'cash', '', 'cash'],
  ] as const)(
    'switches to %s with %s → %s as %s → %s',
    (tab, source, destination, nextSource, nextDestination) => {
      const byId = new Map(
        [cash, food, salary, equity, parent].map(account => [account.id, account]),
      );
      expect(
        resolveGuidedAccountsAfterTabChange(
          tab,
          byId,
          asAccountId(source),
          asAccountId(destination),
        ),
      ).toEqual({
        sourceAccountId: nextSource,
        destinationAccountId: nextDestination,
      });
    },
  );

  it('surfaces person Shared income on expense origin without surfacing regular income categories', () => {
    const sharedIncome = acct({
      id: 't-income' as AccountId,
      name: 'T (Income · USD)',
      accountType: AccountType.INCOME,
    });
    const personIds = new Set([sharedIncome.id]);
    const leaves = [cash, salary, sharedIncome, food];

    expect(
      filterGuidedLegAccountsWithPeople(leaves, 'expense', TransactionType.CREDIT, personIds).map(
        account => account.id,
      ),
    ).toEqual([cash.id, sharedIncome.id]);

    expect(
      isAccountAllowedOnGuidedLegWithPeople(
        sharedIncome,
        'expense',
        TransactionType.CREDIT,
        personIds,
      ),
    ).toBe(true);
    expect(
      isAccountAllowedOnGuidedLegWithPeople(salary, 'expense', TransactionType.CREDIT, personIds),
    ).toBe(false);

    const byId = new Map(leaves.map(account => [account.id, account]));
    expect(
      resolveGuidedAccountsAfterTabChange('expense', byId, sharedIncome.id, cash.id, personIds),
    ).toEqual({
      sourceAccountId: sharedIncome.id,
      destinationAccountId: EMPTY_ACCOUNT_ID,
    });
    expect(
      resolveGuidedAccountsAfterTabChange('transfer', byId, sharedIncome.id, food.id, personIds),
    ).toEqual({
      sourceAccountId: EMPTY_ACCOUNT_ID,
      destinationAccountId: EMPTY_ACCOUNT_ID,
    });
  });
});
