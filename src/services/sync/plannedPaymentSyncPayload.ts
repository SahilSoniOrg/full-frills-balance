import type { SyncPlannedPaymentPayload } from '@/src/services/sync/accountSyncPayload';
import type {
  SyncJournalPayload,
  SyncTransactionPayload,
} from '@/src/services/sync/journalSyncPayload';

export interface SyncPlannedPaymentUpsertPayload {
  plannedPayment: SyncPlannedPaymentPayload;
  deletedJournals: SyncJournalPayload[];
  deletedTransactions: SyncTransactionPayload[];
}

export interface SyncPlannedPaymentDeletePayload {
  plannedPayment: SyncPlannedPaymentPayload;
  deletedJournals: SyncJournalPayload[];
  deletedTransactions: SyncTransactionPayload[];
}
