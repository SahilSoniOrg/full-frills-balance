import type { JournalEntryLine } from '@/src/types/domainJournal';
import type { BulkJournalRow } from '@/src/features/journal/entry/types/bulkJournal';
import { isBulkJournalRowEmpty } from './bulkJournalHelpers';

export type JournalDraftFingerprintInput = {
  description: string;
  notes: string;
  journalDate: string;
  journalTime: string;
  transactionType: string;
  lines: JournalEntryLine[];
  batchRows: BulkJournalRow[];
};

/** Stable user-authored state only; blank batch placeholders, generated ids and derived FX are excluded. */
export function createJournalDraftFingerprint(input: JournalDraftFingerprintInput): string {
  return JSON.stringify({
    description: input.description,
    notes: input.notes,
    journalDate: input.journalDate,
    journalTime: input.journalTime,
    transactionType: input.transactionType,
    lines: input.lines.map(line => ({
      accountId: line.accountId,
      amount: line.amount,
      transactionType: line.transactionType,
      notes: line.notes,
      exchangeRate: line.exchangeRate,
    })),
    batchRows: input.batchRows
      .filter(row => !isBulkJournalRowEmpty(row))
      .map(row => ({
        description: row.description,
        notes: row.notes,
        amount: row.amount,
        sourceId: row.sourceId,
        destinationId: row.destinationId,
        journalDate: row.journalDate,
      })),
  });
}
