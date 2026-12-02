import { AppConfig } from '@/src/constants';
import { act, renderHook } from '@testing-library/react-native';
import React from 'react';
import { ArchiveVisibilityScopeProvider } from '@/src/contexts/ArchiveVisibilityScope';
import { preferences } from '@/src/services/preferences';
import { AccountType } from '@/src/types/enums';
import { asAccountId } from '@/src/types/ids';
import type { AccountFields } from '@/src/types/plainDtos';
import {
  buildJournalPickerSections,
  findArchivedMatchingPersonAccount,
  filterPersonAccountsByType,
  formatPersonPickerLabel,
  isPersonPickerSelection,
} from '../personAccountGrouping';
import { useAccountPickerList } from '../useAccountPickerList';

const accounts: AccountFields[] = [
  { id: asAccountId('mine'), name: 'Cash', accountType: AccountType.ASSET, currencyCode: 'INR' },
  {
    id: asAccountId('maya'),
    name: 'Maya loan',
    accountType: AccountType.LIABILITY,
    currencyCode: 'INR',
  },
  {
    id: asAccountId('zoe'),
    name: 'Zoe loan',
    accountType: AccountType.LIABILITY,
    currencyCode: 'INR',
  },
  {
    id: asAccountId('dad-expense'),
    name: 'Dad',
    accountType: AccountType.EXPENSE,
    currencyCode: 'INR',
  },
  {
    id: asAccountId('dad-recv'),
    name: 'Dad (Receivable · INR)',
    accountType: AccountType.ASSET,
    currencyCode: 'INR',
  },
];
const people = [
  { personId: 'maya-id', personName: 'Maya', accountIds: [asAccountId('maya')] },
  { personId: 'zoe-id', personName: 'Zoe', archived: true, accountIds: [asAccountId('zoe')] },
  {
    personId: 'dad-id',
    personName: 'Dad',
    accountIds: [asAccountId('dad-expense'), asAccountId('dad-recv')],
  },
] as const;

describe('journal picker person grouping', () => {
  it('keeps personal asset accounts out of a payable-only picker without hiding my assets', () => {
    const visible = filterPersonAccountsByType(accounts, people, AccountType.LIABILITY);
    expect(visible.map(account => account.id)).toEqual([
      asAccountId('mine'),
      asAccountId('maya'),
      asAccountId('zoe'),
    ]);
  });

  it('preserves standard account sections when people are omitted', () => {
    expect(buildJournalPickerSections(accounts).map(section => section.title)).toEqual([
      AppConfig.strings.accounts.sections.assets,
      AppConfig.strings.accounts.sections.liabilities,
      AppConfig.strings.accounts.sections.expenses,
    ]);
  });

  it('collapses a person with multiple linked accounts into one People row', () => {
    expect(
      buildJournalPickerSections(accounts, people).map(section => [
        section.title,
        section.data.map(a => a.id),
      ]),
    ).toEqual([
      [AppConfig.strings.accounts.sections.assets, [accounts[0].id]],
      [AppConfig.strings.accounts.picker.people, [asAccountId('dad-recv'), accounts[1].id]],
    ]);
  });

  it('labels people by name even when they have multiple accounts', () => {
    expect(formatPersonPickerLabel(accounts[4]!, people)).toBe('Dad');
    expect(formatPersonPickerLabel(accounts[1]!, people)).toBe('Maya');
  });

  it('treats any linked account as selected for the person pill', () => {
    expect(
      isPersonPickerSelection(asAccountId('dad-recv'), asAccountId('dad-expense'), people),
    ).toBe(true);
  });

  it('hides archived people by default and includes them on request', () => {
    expect(
      buildJournalPickerSections(accounts, people).some(section =>
        section.data.some(account => account.id === accounts[2].id),
      ),
    ).toBe(false);
    expect(
      buildJournalPickerSections(accounts, people, true).some(
        section =>
          section.title === 'People' && section.data.some(account => account.id === accounts[2].id),
      ),
    ).toBe(true);
  });

  it('searching a person name surfaces their linked accounts', () => {
    jest.useFakeTimers();
    const { result } = renderHook(
      () => useAccountPickerList({ accounts, excludeParentAccounts: false, peopleGroups: people }),
      {
        wrapper: ({ children }) =>
          React.createElement(ArchiveVisibilityScopeProvider, null, children),
      },
    );
    act(() => result.current.setSearchQuery('Maya'));
    act(() => jest.advanceTimersByTime(151));
    expect(
      result.current.sections.flatMap(section => section.data.map(account => account.id)),
    ).toEqual([accounts[1].id]);
    jest.useRealTimers();
  });

  it('updates account section headings when the wording changes', () => {
    preferences.update({ copyTone: 'friendly' });
    const { result, unmount } = renderHook(
      () => useAccountPickerList({ accounts: [accounts[0]!], excludeParentAccounts: false }),
      {
        wrapper: ({ children }) =>
          React.createElement(ArchiveVisibilityScopeProvider, null, children),
      },
    );

    expect(result.current.sections[0]?.title).toBe('Money you have');
    act(() => preferences.update({ copyTone: 'classic' }));
    expect(result.current.sections[0]?.title).toBe('Assets');
    unmount();
    preferences.update({ copyTone: 'friendly' });
  });

  it('finds an archived person account matching role and currency', () => {
    const maya = {
      personId: 'maya-id',
      personName: 'Maya',
      accountIds: [asAccountId('maya-archived'), asAccountId('maya-expense')],
    } as const;
    const personAccounts: AccountFields[] = [
      {
        id: asAccountId('maya-archived'),
        name: 'Maya (Payable · USD)',
        accountType: AccountType.LIABILITY,
        currencyCode: ' usd ',
        archivedAt: new Date(),
      } as AccountFields,
      {
        id: asAccountId('maya-expense'),
        name: 'Maya (Expense · USD)',
        accountType: AccountType.EXPENSE,
        currencyCode: 'USD',
      } as AccountFields,
    ];

    expect(findArchivedMatchingPersonAccount(maya, personAccounts, 'payable', 'USD')).toBe(
      personAccounts[0],
    );
    expect(
      findArchivedMatchingPersonAccount(maya, personAccounts, 'expense', 'USD'),
    ).toBeUndefined();
  });

  it('supports filtering person accounts to multiple allowed types without hiding personal accounts', () => {
    const sharedIncome = {
      id: asAccountId('maya-income'),
      name: 'Maya (Income · INR)',
      accountType: AccountType.INCOME,
      currencyCode: 'INR',
    } as AccountFields;
    const extendedAccounts = [...accounts, sharedIncome];
    const extendedPeople = [
      people[0],
      people[1],
      {
        personId: 'dad-id',
        personName: 'Dad',
        accountIds: [asAccountId('dad-expense'), asAccountId('dad-recv'), sharedIncome.id],
      },
    ] as const;

    const visible = filterPersonAccountsByType(extendedAccounts, extendedPeople, [
      AccountType.LIABILITY,
      AccountType.INCOME,
    ]);

    expect(visible.map(account => account.id)).toEqual([
      asAccountId('mine'),
      asAccountId('maya'),
      asAccountId('zoe'),
      sharedIncome.id,
    ]);
  });
});
