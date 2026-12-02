import { Icon } from '@/src/types/domainIcons';
import {
  CopyToneIds,
  DEFAULT_COPY_TONE_ID,
  setActiveCopyTone,
} from '@/src/constants/copy/copyTone';
import { Theme } from '@/src/constants/design-tokens';
import { AccountType } from '@/src/types/enums';
import { AccountId } from '@/src/types/ids';
import { PlainAccount } from '@/src/types/plainDtos';

import { transformAccountsToSections } from '../transformAccounts';
import { filterAccountsBySearch } from '@/src/features/accounts/helpers/accountsListHelpers';

describe('transformAccountsToSections', () => {
  const defaultOptions = {
    balancesByAccountId: new Map(),
    defaultCurrency: 'USD',
    showAccountMonthlyStats: false,
    isLoading: false,
    collapsedSections: new Set<string>(),
    theme: { background: '#ffffff', asset: '#10B981', text: '#1F2937' } as Theme,
    totalAssets: 1000,
    totalLiabilities: 0,
    totalEquity: 0,
    totalIncome: 0,
    totalExpense: 0,
    expandedAccountIds: new Set<string>(),
    onContrast: () => '#000000',
  };

  it('keeps three-decimal balance updates when account metadata is unchanged', () => {
    const account: PlainAccount = {
      id: 'kwd-cache' as AccountId,
      name: 'Dinar account',
      accountType: AccountType.ASSET,
      currencyCode: 'KWD',
    };
    const present = (balance: number) =>
      transformAccountsToSections([account], {
        ...defaultOptions,
        balancesByAccountId: new Map([
          [account.id, { balance, monthlyIncome: 0, monthlyExpenses: 0 }],
        ]),
      })[0].data[0];

    expect(present(1.001).balance).toBe(1.001);
    expect(present(1.002).balance).toBe(1.002);
  });

  it('refreshes colors when theme tokens change without changing the background', () => {
    const account: PlainAccount = {
      id: 'theme-cache' as AccountId,
      name: 'Checking',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
    };
    const first = transformAccountsToSections([account], defaultOptions)[0].data[0];
    const next = transformAccountsToSections([account], {
      ...defaultOptions,
      theme: { ...defaultOptions.theme, asset: '#112233' },
      onContrast: () => '#ffffff',
    })[0].data[0];

    expect(next.categoryColor).toBe('#112233');
    expect(next.categoryColor).not.toBe(first.categoryColor);
    expect(next.textColor).toBe('#ffffff');
  });

  it('keeps a searched parent expandable and shows its full subtree on expansion', () => {
    const parent: PlainAccount = {
      id: 'search-parent' as AccountId,
      name: 'All accounts',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
    };
    const child: PlainAccount = {
      ...parent,
      id: 'search-child' as AccountId,
      name: 'Bank group',
      parentAccountId: parent.id,
    };
    const leaf: PlainAccount = {
      ...parent,
      id: 'search-leaf' as AccountId,
      name: 'Savings',
      parentAccountId: child.id,
    };
    const unrelated: PlainAccount = { ...parent, id: 'search-other' as AccountId, name: 'Cash' };
    const accounts = [parent, child, leaf, unrelated];
    const filtered = filterAccountsBySearch(accounts, 'all');
    const collapsed = transformAccountsToSections(filtered, defaultOptions)[0].data;
    expect(collapsed.map(a => a.id)).toEqual([parent.id]);
    expect(collapsed[0].hasChildren).toBe(true);
    const expanded = transformAccountsToSections(filtered, {
      ...defaultOptions,
      expandedAccountIds: new Set([parent.id, child.id]),
    })[0].data;
    expect(expanded.map(a => [a.id, a.depth])).toEqual([
      [parent.id, 0],
      [child.id, 1],
      [leaf.id, 2],
    ]);
    expect(expanded[0].isExpanded).toBe(true);
    const recollapsed = transformAccountsToSections(filtered, defaultOptions)[0].data;
    expect(recollapsed).toHaveLength(1);
    expect(recollapsed[0].hasChildren).toBe(true);
  });

  it('updates the view model icon when the account icon changes', () => {
    const accountV1: PlainAccount = {
      id: 'acc_1' as AccountId,
      name: 'Checking Account',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      icon: Icon.Wallet,
    };

    const sectionsV1 = transformAccountsToSections([accountV1], defaultOptions);
    const cardV1 = sectionsV1[0].data[0];
    expect(cardV1.icon).toBe('wallet');

    // Update icon to 'creditCard'
    const accountV2: PlainAccount = {
      ...accountV1,
      icon: Icon.CreditCard,
    };

    const sectionsV2 = transformAccountsToSections([accountV2], defaultOptions);
    const cardV2 = sectionsV2[0].data[0];
    expect(cardV2.icon).toBe('creditCard');
  });

  it('keeps category color when a custom account color is present', () => {
    const account: PlainAccount = {
      id: 'acc_colors' as AccountId,
      name: 'Blue Checking',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      color: '#F87171',
    };

    const card = transformAccountsToSections([account], defaultOptions)[0].data[0];

    expect(card.accountColor).toBe('#F87171');
    expect(card.categoryColor).toBeDefined();
    expect(card.categoryColor).not.toBe(card.accountColor);
  });

  it('updates the view model name when the account name changes', () => {
    const accountV1: PlainAccount = {
      id: 'acc_2' as AccountId,
      name: 'Old Name',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      icon: Icon.Bank,
    };

    const sectionsV1 = transformAccountsToSections([accountV1], defaultOptions);
    expect(sectionsV1[0].data[0].name).toBe('Old Name');

    const accountV2: PlainAccount = {
      ...accountV1,
      name: 'New Name',
    };

    const sectionsV2 = transformAccountsToSections([accountV2], defaultOptions);
    expect(sectionsV2[0].data[0].name).toBe('New Name');
  });

  it('updates hasChildren when a child account is added or removed', () => {
    const parent: PlainAccount = {
      id: 'acc_3' as AccountId,
      name: 'Parent Account',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      icon: Icon.Bank,
    };

    const withoutChild = transformAccountsToSections([parent], defaultOptions);
    expect(withoutChild[0].data[0].hasChildren).toBe(false);

    const child: PlainAccount = {
      id: 'acc_4' as AccountId,
      name: 'Child Account',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      icon: Icon.Wallet,
      parentAccountId: parent.id,
    };

    const withChild = transformAccountsToSections([parent, child], defaultOptions);
    expect(withChild[0].data[0].hasChildren).toBe(true);

    const childRemoved = transformAccountsToSections([parent], defaultOptions);
    expect(childRemoved[0].data[0].hasChildren).toBe(false);
  });

  it('returns raw numeric amounts (privacy masking is presentational)', () => {
    const account: PlainAccount = {
      id: 'acc_priv' as AccountId,
      name: 'Private Vault',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
    };

    const balancesByAccountId = new Map([
      [
        account.id,
        { balance: 1234.56, monthlyIncome: 100, monthlyExpenses: 50, currencyCode: 'USD' },
      ],
    ]);

    const sections = transformAccountsToSections([account], {
      ...defaultOptions,
      balancesByAccountId,
    });

    const card = sections[0].data[0];
    expect(card.balance).toBe(1234.56);
    expect(card.monthlyIncome).toBe(100);
    expect(card.monthlyExpenses).toBe(50);
    expect(sections[0].total).toBe(1000);
  });

  it('enables monthly stats when card is expanded or global stats toggle is on', () => {
    const account: PlainAccount = {
      id: 'acc_expanded' as AccountId,
      name: 'Business Account',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
    };

    const collapsedSections = transformAccountsToSections([account], defaultOptions);
    expect(collapsedSections[0].data[0].showMonthlyStats).toBe(false);

    const expandedSections = transformAccountsToSections([account], {
      ...defaultOptions,
      expandedAccountIds: new Set([account.id]),
    });
    expect(expandedSections[0].data[0].showMonthlyStats).toBe(true);

    const globalStatsSections = transformAccountsToSections([account], {
      ...defaultOptions,
      showAccountMonthlyStats: true,
    });
    expect(globalStatsSections[0].data[0].showMonthlyStats).toBe(true);
  });

  it('assigns smart fallback icons based on accountType when icon property is omitted', () => {
    const expenseAcc: PlainAccount = {
      id: 'acc_exp' as AccountId,
      name: 'Groceries',
      accountType: AccountType.EXPENSE,
      currencyCode: 'USD',
    };

    const incomeAcc: PlainAccount = {
      id: 'acc_inc' as AccountId,
      name: 'Salary',
      accountType: AccountType.INCOME,
      currencyCode: 'USD',
    };

    const sections = transformAccountsToSections([expenseAcc, incomeAcc], defaultOptions);

    const expenseCard = sections.find(s => s.title.includes('Expense'))?.data[0];
    const incomeCard = sections.find(s => s.title.includes('Income'))?.data[0];

    expect(expenseCard?.icon).toBeDefined();
    expect(incomeCard?.icon).toBeDefined();
  });

  it('keeps Equity collapsed across all wording tones when keyed by AccountType.EQUITY', () => {
    const equityAccount: PlainAccount = {
      id: 'acc_eq' as AccountId,
      name: 'Opening Balances',
      accountType: AccountType.EQUITY,
      currencyCode: 'USD',
    };
    const collapsedSections = new Set<string>([AccountType.EQUITY]);
    try {
      for (const tone of [
        CopyToneIds.FRIENDLY,
        CopyToneIds.PLAYFUL,
        CopyToneIds.MINIMAL,
        CopyToneIds.CLASSIC,
      ]) {
        setActiveCopyTone(tone);
        const sections = transformAccountsToSections([equityAccount], {
          ...defaultOptions,
          collapsedSections,
        });
        expect(sections).toHaveLength(1);
        expect(sections[0].type).toBe(AccountType.EQUITY);
        expect(sections[0].isCollapsed).toBe(true);
        expect(sections[0].data).toEqual([]);
      }
    } finally {
      setActiveCopyTone(DEFAULT_COPY_TONE_ID);
    }
  });
});
