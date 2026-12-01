import {
  applyJournalLineAccountSelection,
  resolveExpensePersonSourceBlock,
  resolveJournalEntrySelectableAccounts,
  resolveJournalEntrySelectedAccountId,
} from '../journalEntryAccountPickerPolicy';
import { SPLIT_SOURCE_LINE_ID } from '@/src/services/journal/splitJournalHelpers';
import { AccountId, EMPTY_ACCOUNT_ID } from '@/src/types/ids';
import { AccountType, TransactionType } from '@/src/types/enums';
import type { JournalEntryLine } from '@/src/types/domainJournal';
import { type AccountFields } from '@/src/types/plainDtos';

describe('journalEntryAccountPickerPolicy', () => {
  const accounts = [
    { id: 'a1' as AccountId, accountType: 'asset', name: 'Cash' },
    { id: 'a2' as AccountId, accountType: 'expense', name: 'Food' },
  ] as unknown as AccountFields[];

  it('resolveJournalEntrySelectedAccountId reads split source and row ids', () => {
    expect(
      resolveJournalEntrySelectedAccountId({
        activeMode: 'allocation',
        activeLineId: SPLIT_SOURCE_LINE_ID,
        lines: [],
        splitSourceAccountId: 'a1' as AccountId,
        splitRows: [{ id: 'row-1', accountId: 'a2' as AccountId }],
      }),
    ).toBe('a1');

    expect(
      resolveJournalEntrySelectedAccountId({
        activeMode: 'allocation',
        activeLineId: 'row-1',
        lines: [],
        splitSourceAccountId: EMPTY_ACCOUNT_ID,
        splitRows: [{ id: 'row-1', accountId: 'a2' as AccountId }],
      }),
    ).toBe('a2');
  });

  it('resolveJournalEntrySelectableAccounts returns all accounts when no active line', () => {
    expect(
      resolveJournalEntrySelectableAccounts({
        accounts,
        activeLineId: null,
        activeMode: 'basic',
        transactionType: 'expense',
        lines: [],
      }),
    ).toHaveLength(2);
  });

  it('includes person-linked receivables on Simple Expense destination only', () => {
    const receivable = {
      id: 'person-receivable' as AccountId,
      accountType: AccountType.ASSET,
      name: 'Maya Receivable',
    } as AccountFields;
    const otherAsset = {
      id: 'other-asset' as AccountId,
      accountType: AccountType.ASSET,
      name: 'Savings',
    } as AccountFields;
    const expense = {
      id: 'food' as AccountId,
      accountType: AccountType.EXPENSE,
      name: 'Food',
    } as AccountFields;
    const lines: JournalEntryLine[] = [
      {
        id: 'debit-line' as JournalEntryLine['id'],
        accountId: expense.id,
        accountName: expense.name,
        accountType: AccountType.EXPENSE,
        amount: '10',
        transactionType: TransactionType.DEBIT,
        notes: '',
        exchangeRate: '',
      },
    ];

    const visible = resolveJournalEntrySelectableAccounts({
      accounts: [receivable, otherAsset, expense],
      activeLineId: 'debit-line',
      activeMode: 'basic',
      transactionType: 'expense',
      lines,
      personAccountIds: new Set([receivable.id]),
    });

    expect(visible.map(account => account.id)).toEqual([expense.id, receivable.id]);
  });

  it('includes person-linked payables on Simple Income source only', () => {
    const payable = {
      id: 'person-payable' as AccountId,
      accountType: AccountType.LIABILITY,
      name: 'Maya Payable',
    } as AccountFields;
    const otherLiability = {
      id: 'other-liability' as AccountId,
      accountType: AccountType.LIABILITY,
      name: 'Credit card',
    } as AccountFields;
    const income = {
      id: 'salary' as AccountId,
      accountType: AccountType.INCOME,
      name: 'Salary',
    } as AccountFields;
    const lines: JournalEntryLine[] = [
      {
        id: 'credit-line' as JournalEntryLine['id'],
        accountId: income.id,
        accountName: income.name,
        accountType: AccountType.INCOME,
        amount: '10',
        transactionType: TransactionType.CREDIT,
        notes: '',
        exchangeRate: '',
      },
    ];

    const visible = resolveJournalEntrySelectableAccounts({
      accounts: [payable, otherLiability, income],
      activeLineId: 'credit-line',
      activeMode: 'basic',
      transactionType: 'income',
      lines,
      personAccountIds: new Set([payable.id]),
    });

    expect(visible.map(account => account.id)).toEqual([income.id, payable.id]);
  });

  it('includes person-linked Shared income on Expense source in basic and allocation modes', () => {
    const personIncome = {
      id: 'person-income' as AccountId,
      accountType: AccountType.INCOME,
      name: 'T (Income · USD)',
    } as AccountFields;
    const regularIncome = {
      id: 'salary' as AccountId,
      accountType: AccountType.INCOME,
      name: 'Salary',
    } as AccountFields;
    const cash = {
      id: 'cash' as AccountId,
      accountType: AccountType.ASSET,
      name: 'Cash',
    } as AccountFields;
    const lines: JournalEntryLine[] = [
      {
        id: 'credit-line' as JournalEntryLine['id'],
        accountId: cash.id,
        accountName: cash.name,
        accountType: AccountType.ASSET,
        amount: '10',
        transactionType: TransactionType.CREDIT,
        notes: '',
        exchangeRate: '',
      },
    ];

    const basicVisible = resolveJournalEntrySelectableAccounts({
      accounts: [personIncome, regularIncome, cash],
      activeLineId: 'credit-line',
      activeMode: 'basic',
      transactionType: 'expense',
      lines,
      personAccountIds: new Set([personIncome.id]),
    });
    const splitVisible = resolveJournalEntrySelectableAccounts({
      accounts: [personIncome, regularIncome, cash],
      activeLineId: SPLIT_SOURCE_LINE_ID,
      activeMode: 'allocation',
      transactionType: 'expense',
      lines,
      personAccountIds: new Set([personIncome.id]),
    });

    expect(basicVisible.map(account => account.id)).toEqual([cash.id, personIncome.id]);
    expect(splitVisible.map(account => account.id)).toEqual([cash.id, personIncome.id]);
  });

  it('applyJournalLineAccountSelection patches the target line', () => {
    const updateLine = jest.fn();
    applyJournalLineAccountSelection({
      lineId: 'line-1',
      accountId: 'a2' as AccountId,
      accounts,
      updateLine,
    });

    expect(updateLine).toHaveBeenCalledWith('line-1', {
      accountId: 'a2',
      accountName: 'Food',
      accountType: 'expense',
      accountCurrency: undefined,
    });
  });

  it('blocks an expense source that is a person-linked asset account', () => {
    const personAsset = {
      id: 'person-asset' as AccountId,
      accountType: AccountType.ASSET,
      name: 'Maya',
    } as AccountFields;
    const peopleGroups = [
      { personId: 'person-1', personName: 'Maya', accountIds: [personAsset.id] },
    ];

    expect(
      resolveExpensePersonSourceBlock({
        lines: [{ accountId: personAsset.id, transactionType: TransactionType.CREDIT }],
        accounts: [personAsset],
        peopleGroups,
        peopleLoading: false,
        peopleError: null,
      }),
    ).toBe('reselect_person');
  });

  it('blocks synthesized batch expense source lines linked to people', () => {
    const personAsset = {
      id: 'person-asset' as AccountId,
      accountType: AccountType.ASSET,
      name: 'Maya',
    } as AccountFields;
    const peopleGroups = [
      { personId: 'person-1', personName: 'Maya', accountIds: [personAsset.id] },
    ];
    const batchRow = { transactionType: 'expense' as const, sourceId: personAsset.id };
    const expenseLines =
      batchRow.transactionType === 'expense'
        ? [{ accountId: batchRow.sourceId, transactionType: TransactionType.CREDIT }]
        : [];

    expect(
      resolveExpensePersonSourceBlock({
        lines: expenseLines,
        accounts: [personAsset],
        peopleGroups,
        peopleLoading: false,
        peopleError: null,
      }),
    ).toBe('reselect_person');
  });
});
