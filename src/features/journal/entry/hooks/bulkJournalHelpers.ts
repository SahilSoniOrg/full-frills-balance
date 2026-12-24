import { getCurrencyPrecision } from '@/src/domain/money/currencyPrecision';
import type { AccountFields } from '@/src/types/plainDtos';
import { TransactionType, AccountType } from '@/src/types/enums';
import { JournalEntryLine } from '@/src/types/domainJournal';
import { WorkplaceId, EMPTY_ACCOUNT_ID, TransactionId } from '@/src/types/ids';

import { generator as generateId } from '@/src/utils/idGenerator';
import { parsePositiveRate } from '@/src/domain/accounting/parsePositiveRate';
import { sanitizeAmount } from '@/src/domain/money/amountInput';
import { formatJournalLineRate } from '@/src/domain/accounting/manualBaseRate';

import { formatRoundedAmount } from '@/src/domain/money/money';
import type { BulkJournalRow } from '../types/bulkJournal';

export const DUPLICATE_ACCOUNT_ERROR = 'Source and destination accounts must be distinct';

export function getBulkJournalDuplicateAccountError(
  sourceId: BulkJournalRow['sourceId'],
  destinationId: BulkJournalRow['destinationId'],
): string | undefined {
  return sourceId && sourceId === destinationId ? DUPLICATE_ACCOUNT_ERROR : undefined;
}

export function validateBulkJournalRow(row: BulkJournalRow): string | undefined {
  if (!row.description.trim()) return 'Description is required';
  const sanitizedVal = sanitizeAmount(row.amount);
  if (sanitizedVal === null || sanitizedVal <= 0) return 'Amount must be greater than 0';
  if (!row.sourceId || row.sourceId === EMPTY_ACCOUNT_ID) return 'Source account is required';
  if (!row.destinationId || row.destinationId === EMPTY_ACCOUNT_ID)
    return 'Destination account is required';
  if (row.sourceId === row.destinationId) return DUPLICATE_ACCOUNT_ERROR;
  if (row.isLoadingRate) return 'Exchange rate is loading...';
  if (row.isCrossCurrency && parsePositiveRate(row.exchangeRate) === null) {
    return 'Exchange rate is required for cross-currency';
  }
  if (
    row.pair.needsBaseRate &&
    (parsePositiveRate(row.sourceBaseRate) === null || parsePositiveRate(row.destBaseRate) === null)
  ) {
    return `Exchange rate to ${row.pair.baseCurrency} is required`;
  }
  return undefined;
}

export function isBulkJournalRowEmpty(row: BulkJournalRow): boolean {
  return (
    !row.description.trim() &&
    !row.notes.trim() &&
    !row.amount &&
    !row.sourceId &&
    !row.destinationId
  );
}

export function getBulkJournalRowError(row: BulkJournalRow): string | undefined {
  return row.rateError ?? row.validationError;
}

export function buildBulkJournalEntries(
  rows: BulkJournalRow[],
  accounts: AccountFields[],
  workplaceCurrency: string,
  workplaceId: WorkplaceId,
) {
  return rows.map(row => {
    const sourceAccount = accounts.find(account => account.id === row.sourceId);
    const destAccount = accounts.find(account => account.id === row.destinationId);
    const sourceCurrency = sourceAccount?.currencyCode || workplaceCurrency;
    const destCurrency = destAccount?.currencyCode || workplaceCurrency;
    const isCross = row.isCrossCurrency;
    const lines: JournalEntryLine[] = [
      {
        id: generateId() as TransactionId,
        accountId: row.destinationId,
        accountName: destAccount?.name || '',
        accountType: destAccount?.accountType || AccountType.ASSET,
        amount: isCross
          ? formatRoundedAmount(row.convertedAmount, getCurrencyPrecision(destCurrency))
          : row.amount,
        transactionType: TransactionType.DEBIT,
        notes: '',
        exchangeRate:
          destCurrency !== workplaceCurrency && row.destBaseRate
            ? formatJournalLineRate(row.destBaseRate)
            : '',
        accountCurrency: destCurrency,
      },
      {
        id: generateId() as TransactionId,
        accountId: row.sourceId,
        accountName: sourceAccount?.name || '',
        accountType: sourceAccount?.accountType || AccountType.ASSET,
        amount: row.amount,
        transactionType: TransactionType.CREDIT,
        notes: '',
        exchangeRate:
          sourceCurrency !== workplaceCurrency && row.sourceBaseRate
            ? formatJournalLineRate(row.sourceBaseRate)
            : '',
        accountCurrency: sourceCurrency,
      },
    ];

    return {
      lines,
      description: row.description,
      notes: row.notes,
      journalDate: row.journalDate,
      planned: row.plannedMode ?? 'auto',
      workplaceId,
    };
  });
}
