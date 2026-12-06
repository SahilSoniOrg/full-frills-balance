import type {
  SyncAccountMatcherPayload,
  SyncAccountMetadataPayload,
  SyncAccountPayload,
  SyncBudgetPayload,
  SyncBudgetScopePayload,
  SyncPlannedPaymentPayload,
} from '@/src/services/sync/accountSyncPayload';
import type {
  SyncInboxRecordPayload,
  SyncJournalMetadataPayload,
  SyncJournalPayload,
  SyncOpenItemPayload,
  SyncSettlementAllocationPayload,
  SyncTransactionPayload,
} from '@/src/services/sync/journalSyncPayload';
import type { SyncAuditEventPayload } from '@/src/services/sync/outboxContracts';
import type {
  SyncPersonAccountPayload,
  SyncPersonPayload,
} from '@/src/services/sync/personSyncPayload';
import type { SyncWorkplaceSettingsPayload } from '@/src/services/sync/workplaceSettingsSyncPayload';
import type { SyncWorkplacePayload } from '@/src/services/sync/workplaceSyncPayload';

export interface SyncWorkplaceSnapshotPayload {
  workplace: SyncWorkplacePayload;
  workplaceSettings: SyncWorkplaceSettingsPayload;
  accounts: SyncAccountPayload[];
  accountMetadata: SyncAccountMetadataPayload[];
  accountMatchers: SyncAccountMatcherPayload[];
  budgets: SyncBudgetPayload[];
  budgetScopes: SyncBudgetScopePayload[];
  plannedPayments: SyncPlannedPaymentPayload[];
  journals: SyncJournalPayload[];
  transactions: SyncTransactionPayload[];
  journalMetadata: SyncJournalMetadataPayload[];
  people: SyncPersonPayload[];
  personAccounts: SyncPersonAccountPayload[];
  openItems: SyncOpenItemPayload[];
  settlementAllocations: SyncSettlementAllocationPayload[];
  transactionInboxRecords: SyncInboxRecordPayload[];
  auditLogs: SyncAuditEventPayload[];
}

export interface SyncInboxRecordUpsertPayload {
  inboxRecord: SyncInboxRecordPayload;
  journalMetadata?: SyncJournalMetadataPayload | null;
}
