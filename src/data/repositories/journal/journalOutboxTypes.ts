import type AuditLog from '@/src/data/models/AuditLog';
import type Journal from '@/src/data/models/Journal';
import type JournalMetadata from '@/src/data/models/JournalMetadata';
import type OpenItem from '@/src/data/models/OpenItem';
import type PlannedPayment from '@/src/data/models/PlannedPayment';
import type SettlementAllocation from '@/src/data/models/SettlementAllocation';
import type Transaction from '@/src/data/models/Transaction';
import type TransactionInboxRecord from '@/src/data/models/TransactionInboxRecord';
import type { JournalId, PlannedPaymentId, WorkplaceId } from '@/src/types/ids';

export type JournalSyncIntent =
  | {
      kind: 'journal.upsert';
      workplaceId: WorkplaceId;
      journalId: JournalId;
      inboxRecordIds?: readonly string[];
    }
  | {
      kind: 'journal.reverse';
      workplaceId: WorkplaceId;
      originalJournalId: JournalId;
      reversingJournalId: JournalId;
    }
  | {
      kind: 'journal.merge';
      workplaceId: WorkplaceId;
      mergedJournalId: JournalId;
      sourceJournalIds: readonly JournalId[];
      retargetedMetadataIds?: readonly string[];
      inboxRecordIds?: readonly string[];
    }
  | {
      kind: 'journal.plan_attach';
      workplaceId: WorkplaceId;
      captureJournalId: JournalId;
      plannedPaymentId: PlannedPaymentId;
      retiredPlannedJournalId: JournalId;
      mintedPlannedTwinInSession: boolean;
    }
  | {
      kind: 'journal.undo_plan_attach';
      workplaceId: WorkplaceId;
      captureJournalId: JournalId;
      restoredPlannedJournalId: JournalId;
      plannedPaymentId?: PlannedPaymentId;
    }
  | {
      kind: 'journal.delete';
      workplaceId: WorkplaceId;
      journalIds: readonly JournalId[];
    }
  | {
      kind: 'journal.recover';
      workplaceId: WorkplaceId;
      journalIds: readonly JournalId[];
    }
  | {
      kind: 'journal.status_update';
      workplaceId: WorkplaceId;
      journalIds: readonly JournalId[];
    }
  | {
      kind: 'planned_payment.occurrence_settle';
      workplaceId: WorkplaceId;
      plannedPaymentId: PlannedPaymentId;
      occurrenceDay: number;
      journalId?: JournalId;
      retiredPlannedJournalId?: JournalId;
      skippedJournalIds?: readonly JournalId[];
      inboxRecordIds?: readonly string[];
      correlationId?: string;
    };

export interface WorkplaceStagedJournalModels {
  journalsById: Map<JournalId, Journal>;
  plannedPaymentsById: Map<PlannedPaymentId, PlannedPayment>;
  transactionsByJournal: Map<JournalId, Transaction[]>;
  metadataByJournal: Map<JournalId, JournalMetadata[]>;
  openItemsByOriginJournal: Map<JournalId, OpenItem[]>;
  allocationsBySettlementJournal: Map<JournalId, SettlementAllocation[]>;
  eligibleInboxById: Map<string, TransactionInboxRecord>;
  eligibleInboxByLinkedJournal: Map<JournalId, TransactionInboxRecord[]>;
  excludedEmailInboxIds: Set<string>;
  auditLogsByJournalId: Map<JournalId, AuditLog[]>;
  auditLogsByInboxId: Map<string, AuditLog[]>;
  auditLogsByPlannedPaymentId: Map<PlannedPaymentId, AuditLog[]>;
}
