import { database } from '@/src/data/database/Database';
import Journal from '@/src/data/models/Journal';
import OpenItem from '@/src/data/models/OpenItem';
import SettlementAllocation from '@/src/data/models/SettlementAllocation';
import Transaction from '@/src/data/models/Transaction';
import TransactionInboxRecord from '@/src/data/models/TransactionInboxRecord';
import { isRowSoftDeleted, setTimestamps } from '@/src/data/repositories/syncEntityRowPrep';
import { JournalStatus } from '@/src/types/enums';
import type { AccountId, JournalId, WorkplaceId } from '@/src/types/ids';
import { Model, Q } from '@nozbe/watermelondb';

export interface DuplicateOccurrenceRows {
  journal: Journal | undefined;
  transactions: readonly Transaction[];
  openItems: readonly OpenItem[];
  settlementAllocations: readonly SettlementAllocation[];
  inboxRecords: readonly TransactionInboxRecord[];
}

export async function loadDuplicateOccurrenceRows(
  workplaceId: WorkplaceId,
  duplicateJournalId: string,
): Promise<DuplicateOccurrenceRows> {
  const [journals, transactions, openItems, settlementAllocations, inboxRecords] =
    await Promise.all([
      database
        .get<Journal>('journals')
        .query(Q.where('workplace_id', workplaceId), Q.where('id', duplicateJournalId))
        .fetch(),
      database
        .get<Transaction>('transactions')
        .query(Q.where('workplace_id', workplaceId), Q.where('journal_id', duplicateJournalId))
        .fetch(),
      database
        .get<OpenItem>('open_items')
        .query(
          Q.where('workplace_id', workplaceId),
          Q.where('originating_journal_id', duplicateJournalId),
        )
        .fetch(),
      database
        .get<SettlementAllocation>('settlement_allocations')
        .query(
          Q.where('workplace_id', workplaceId),
          Q.where('settlement_journal_id', duplicateJournalId),
        )
        .fetch(),
      database
        .get<TransactionInboxRecord>('transaction_inbox_records')
        .query(
          Q.where('workplace_id', workplaceId),
          Q.or(
            Q.where('linked_journal_id', duplicateJournalId),
            Q.where('duplicate_journal_id', duplicateJournalId),
          ),
        )
        .fetch(),
    ]);

  return {
    journal: journals[0],
    transactions,
    openItems,
    settlementAllocations,
    inboxRecords,
  };
}

/**
 * Canonical retirement for a duplicate planned-payment occurrence journal:
 * soft-deletes the duplicate journal and its child transactions, open items,
 * and settlement allocations (requesting balance rebuilds when the retired
 * journal was POSTED), and retargets any inbox records to `canonicalJournalId`.
 */
export function stageDuplicateOccurrenceRetirement(params: {
  duplicateJournalId: string;
  canonicalJournalId?: string | null;
  rows: DuplicateOccurrenceRows;
  retiredAt: number;
  forceRebuildOnTransactions?: boolean;
  stageOp: (table: string, id: string, op: Model) => void;
  onRebuildAccount: (accountId: AccountId, transactionDate: number) => void;
}): boolean {
  const {
    duplicateJournalId,
    canonicalJournalId,
    rows,
    retiredAt,
    forceRebuildOnTransactions = false,
    stageOp,
    onRebuildAccount,
  } = params;

  let retiredJournal = false;
  const shouldRebuild = forceRebuildOnTransactions || rows.journal?.status === JournalStatus.POSTED;

  if (rows.journal && !isRowSoftDeleted(rows.journal)) {
    retiredJournal = true;
    stageOp(
      'journals',
      rows.journal.id,
      rows.journal.prepareUpdate(row => {
        setTimestamps(row, { updatedAt: retiredAt, deletedAt: retiredAt });
      }),
    );
  }

  for (const tx of rows.transactions) {
    if (!isRowSoftDeleted(tx)) {
      if (shouldRebuild) {
        onRebuildAccount(tx.accountId, tx.transactionDate);
      }
      stageOp(
        'transactions',
        tx.id,
        tx.prepareUpdate(row => {
          setTimestamps(row, { updatedAt: retiredAt, deletedAt: retiredAt });
        }),
      );
    }
  }

  for (const oi of rows.openItems) {
    if (!isRowSoftDeleted(oi)) {
      stageOp(
        'open_items',
        oi.id,
        oi.prepareUpdate(row => {
          setTimestamps(row, { updatedAt: retiredAt, deletedAt: retiredAt });
        }),
      );
    }
  }

  for (const sa of rows.settlementAllocations) {
    if (!isRowSoftDeleted(sa)) {
      stageOp(
        'settlement_allocations',
        sa.id,
        sa.prepareUpdate(row => {
          row.isActive = false;
          setTimestamps(row, { updatedAt: retiredAt, deletedAt: retiredAt });
        }),
      );
    }
  }

  if (canonicalJournalId) {
    for (const inb of rows.inboxRecords) {
      if (
        inb.linkedJournalId === duplicateJournalId ||
        inb.duplicateJournalId === duplicateJournalId
      ) {
        stageOp(
          'transaction_inbox_records',
          inb.id,
          inb.prepareUpdate(row => {
            if (row.linkedJournalId === duplicateJournalId) {
              row.linkedJournalId = canonicalJournalId as JournalId;
            }
            if (row.duplicateJournalId === duplicateJournalId) {
              row.duplicateJournalId = canonicalJournalId as JournalId;
            }
            setTimestamps(row, { updatedAt: retiredAt });
          }),
        );
      }
    }
  }

  return retiredJournal;
}
