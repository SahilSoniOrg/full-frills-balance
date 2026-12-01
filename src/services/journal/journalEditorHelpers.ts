import { AccountType, TransactionType } from '@/src/types/enums';
import { AccountId, EMPTY_ACCOUNT_ID, TransactionId } from '@/src/types/ids';
import { JournalEntryLine, TabType } from '@/src/types/domainJournal';
import type { AccountFields } from '@/src/types/plainDtos';
import { isAccountAllowedOnGuidedLegWithPeople } from '@/src/services/journal/guidedJournalAccountEligibility';

export type LineAccountPatch = Pick<
  JournalEntryLine,
  'accountId' | 'accountName' | 'accountType' | 'accountCurrency'
>;

/**
 * Account fields a journal line carries for a selected account id.
 * `fallbackType` applies when the id is empty or the account is not in the list.
 */
export function lineAccountPatch(
  accountId: AccountId,
  account: Pick<AccountFields, 'name' | 'accountType' | 'currencyCode'> | undefined,
  fallbackType: AccountType,
): LineAccountPatch {
  if (!accountId || accountId === EMPTY_ACCOUNT_ID || !account) {
    return {
      accountId: accountId || EMPTY_ACCOUNT_ID,
      accountName: '',
      accountType: fallbackType,
      accountCurrency: undefined,
    };
  }
  return {
    accountId,
    accountName: account.name || '',
    accountType: account.accountType || fallbackType,
    accountCurrency: account.currencyCode,
  };
}

/** Builds metadata patches for selected journal lines whose account list arrived later. */
export function buildMissingLineAccountMetadataUpdates(
  lines: readonly JournalEntryLine[],
  accounts: readonly AccountFields[],
): Record<string, Partial<JournalEntryLine>> {
  const accountsById = new Map(accounts.map(account => [account.id, account]));
  const updates: Record<string, Partial<JournalEntryLine>> = {};

  lines.forEach(line => {
    if (!line.accountId || line.accountId === EMPTY_ACCOUNT_ID || line.accountName) return;
    const account = accountsById.get(line.accountId);
    if (!account) return;
    updates[line.id] = lineAccountPatch(line.accountId, account, line.accountType);
  });

  return updates;
}

/** Person receivable accounts remain valid expense allocations in Split mode. */
export function isAccountAllowedOnSplitDebitRow(
  account: AccountFields,
  tab: TabType,
  personAccountIds?: ReadonlySet<AccountId>,
): boolean {
  return isAccountAllowedOnGuidedLegWithPeople(
    account,
    tab,
    TransactionType.DEBIT,
    personAccountIds,
  );
}

/** Person Shared income accounts remain valid expense sources in Split mode. */
export function isAccountAllowedOnSplitCreditRow(
  account: AccountFields,
  tab: TabType,
  personAccountIds?: ReadonlySet<AccountId>,
): boolean {
  return isAccountAllowedOnGuidedLegWithPeople(
    account,
    tab,
    TransactionType.CREDIT,
    personAccountIds,
  );
}

/** Enriched journal leg as returned for edit-mode load (transaction service / repository). */
export interface JournalEditorEnrichedLine {
  id: TransactionId | string;
  accountId: AccountId | string;
  accountName?: string;
  accountType?: AccountType;
  amount: number;
  transactionType: TransactionType | string;
  notes?: string | null;
  exchangeRate?: number | null;
  currencyCode?: string;
}

function isTransactionType(value: string): value is TransactionType {
  return value === TransactionType.DEBIT || value === TransactionType.CREDIT;
}

/**
 * Infers simple-mode tab (expense / income / transfer) from credit and debit account types.
 * Credit leg is treated as the "source" in guided mode.
 */
export function inferSimpleTabTypeFromTwoLegs(
  creditAccountType: AccountType | undefined,
  debitAccountType: AccountType | undefined,
): TabType {
  if (!creditAccountType || !debitAccountType) {
    return 'transfer';
  }

  const sourceIsAssetLiab =
    creditAccountType === AccountType.ASSET || creditAccountType === AccountType.LIABILITY;
  const destIsExpense = debitAccountType === AccountType.EXPENSE;
  const sourceIsIncome = creditAccountType === AccountType.INCOME;
  const destIsAssetLiab =
    debitAccountType === AccountType.ASSET || debitAccountType === AccountType.LIABILITY;

  if ((sourceIsAssetLiab || sourceIsIncome) && destIsExpense) return 'expense';
  if (sourceIsIncome && destIsAssetLiab) return 'income';
  return 'transfer';
}

export interface NormalizeGuidedModeResult {
  lines: JournalEntryLine[];
  forceAdvancedMode: boolean;
}

/** Collapses journal lines to the two-leg credit-then-debit shape used in guided mode. */
export function normalizeJournalLinesForGuidedMode(
  lines: JournalEntryLine[],
): NormalizeGuidedModeResult {
  const debit = lines.find(l => l.transactionType === TransactionType.DEBIT);
  const credit = lines.find(l => l.transactionType === TransactionType.CREDIT);
  if (!debit || !credit) {
    return { lines, forceAdvancedMode: true };
  }
  return {
    lines: [
      { ...credit, id: '1' as TransactionId, transactionType: TransactionType.CREDIT },
      { ...debit, id: '2' as TransactionId, transactionType: TransactionType.DEBIT },
    ],
    forceAdvancedMode: false,
  };
}

export interface JournalEditorLoadFromEnrichedResult {
  lines: JournalEntryLine[];
  forceAdvancedMode: boolean;
  simpleTabType?: TabType;
}

/** Maps enriched journal legs into editor state when loading an existing journal. */
export function mapEnrichedLinesToEditorState(
  txs: JournalEditorEnrichedLine[],
): JournalEditorLoadFromEnrichedResult {
  let forceAdvancedMode = txs.length > 2;
  let simpleTabType: TabType | undefined;

  const lines: JournalEntryLine[] = txs.map(tx => {
    const rawType = String(tx.transactionType);
    const transactionType = isTransactionType(rawType) ? rawType : undefined;
    if (!tx.accountType || !transactionType) {
      forceAdvancedMode = true;
    }

    return {
      id: tx.id as TransactionId,
      accountId: tx.accountId as AccountId,
      accountName: tx.accountName || '',
      // Placeholder only when forcing advanced; guided mode requires real types.
      accountType: tx.accountType ?? AccountType.ASSET,
      amount: tx.amount.toString(),
      transactionType: transactionType ?? TransactionType.DEBIT,
      notes: tx.notes || '',
      exchangeRate: tx.exchangeRate ? tx.exchangeRate.toString() : '',
      accountCurrency: tx.currencyCode,
    };
  });

  if (!forceAdvancedMode && txs.length === 2) {
    const creditTx = txs.find(t => t.transactionType === TransactionType.CREDIT);
    const debitTx = txs.find(t => t.transactionType === TransactionType.DEBIT);
    if (creditTx?.accountType && debitTx?.accountType) {
      simpleTabType = inferSimpleTabTypeFromTwoLegs(creditTx.accountType, debitTx.accountType);
    } else {
      forceAdvancedMode = true;
    }
  }

  return { lines, forceAdvancedMode, simpleTabType };
}

/** Line counts toward the simple-mode two-leg limit only when the user has entered data. */
export function isSubstantiveEditorLine(line: JournalEntryLine): boolean {
  const hasAccount = line.accountId !== EMPTY_ACCOUNT_ID;
  const amountStr = String(line.amount ?? '').trim();
  const hasAmount = amountStr !== '' && !Number.isNaN(Number.parseFloat(amountStr));
  const hasNotes = String(line.notes ?? '').trim() !== '';
  const hasExchangeRate = String(line.exchangeRate ?? '').trim() !== '';
  return hasAccount || hasAmount || hasNotes || hasExchangeRate;
}

export function countSubstantiveEditorLines(lines: JournalEntryLine[]): number {
  return lines.filter(isSubstantiveEditorLine).length;
}

export function isSimpleModeDisabledByLines(lines: JournalEntryLine[]): boolean {
  return countSubstantiveEditorLines(lines) > 2;
}

/** Split mode can only represent one source credit with one or more debit allocations. */
export function isSplitModeDisabledByLines(lines: JournalEntryLine[]): boolean {
  return lines.filter(line => line.transactionType === TransactionType.CREDIT).length !== 1;
}
