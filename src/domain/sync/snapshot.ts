import type { SyncAuditEventPayload } from './keys';
import type {
  SyncAccountPayload,
  SyncAccountMetadataPayload,
  SyncPlannedPaymentPayload,
  SyncBudgetPayload,
  SyncBudgetScopePayload,
  SyncAccountMatcherPayload,
  SyncJournalPayload,
  SyncTransactionPayload,
  SyncJournalMetadataPayload,
  SyncOpenItemPayload,
  SyncSettlementAllocationPayload,
  SyncInboxRecordPayload,
  SyncPersonPayload,
  SyncPersonAccountPayload,
  SyncWorkplacePayload,
  SyncWorkplaceSettingsPayload,
} from './rows';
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
