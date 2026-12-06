import type {
  AccountMatcherSuppression,
  AutomaticTransactionCapturePreferences,
} from '@/src/types/syncedWorkplacePreferences';
import type { CaptureCategoryDefault } from '@/src/domain/transaction-intelligence/categoryDefaults';
import type {
  AccountSubtype,
  AccountType,
  InboxParseStatus,
  InboxProcessingStatus,
  JournalDisplayType,
  JournalStatus,
  PlannedPaymentInterval,
  PlannedPaymentStatus,
  TransactionDirection,
  TransactionType,
} from '@/src/types/enums';
import type {
  AccountId,
  BudgetId,
  JournalId,
  OpenItemId,
  PersonAccountId,
  PersonId,
  PlannedPaymentId,
  SettlementAllocationId,
  TransactionId,
  WorkplaceId,
} from '@/src/types/ids';
import type { PlannedPaymentFxMode } from '@/src/types/plainDtos';
import type { SyncAuditEventPayload } from './keys';
export interface SyncAccountPayload {
  id: AccountId;
  workplaceId: WorkplaceId;
  name: string;
  accountType: AccountType;
  accountSubtype: AccountSubtype | null;
  currencyCode: string;
  parentAccountId: AccountId | null;
  description: string | null;
  icon: string | null;
  color: string | null;
  orderNum: number | null;
  reconciledAt: number | null;
  archivedAt: number | null;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface SyncAccountMetadataPayload {
  id: string;
  workplaceId: WorkplaceId;
  accountId: AccountId;
  statementDay: number | null;
  dueDay: number | null;
  minimumPaymentAmount: number | null;
  minimumBalanceAmount: number | null;
  creditLimitAmount: number | null;
  aprBps: number | null;
  emiDay: number | null;
  loanTenureMonths: number | null;
  autopayEnabled: boolean | null;
  gracePeriodDays: number | null;
  payFromAccountId: AccountId | null;
  minPaymentOnly: boolean | null;
  minimumPaymentPercent: number | null;
  notes: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface SyncPlannedPaymentPayload {
  id: PlannedPaymentId;
  workplaceId: WorkplaceId;
  name: string;
  description: string | null;
  amount: number;
  currencyCode: string;
  fxMode: PlannedPaymentFxMode | null;
  destinationAmount: number | null;
  fromAccountId: AccountId;
  toAccountId: AccountId | null;
  intervalN: number;
  intervalType: PlannedPaymentInterval;
  startDate: number;
  endDate: number | null;
  nextOccurrence: number;
  status: PlannedPaymentStatus;
  isAutoPost: boolean;
  recurrenceDay: number | null;
  recurrenceMonth: number | null;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface SyncBudgetPayload {
  id: BudgetId;
  workplaceId: WorkplaceId;
  name: string;
  amount: number;
  currencyCode: string;
  startMonth: string;
  intervalType: string;
  intervalN: number;
  startDate: number | null;
  recurrenceDay: number | null;
  recurrenceMonth: number | null;
  active: boolean;
  assetAccountIds: AccountId[];
  createdAt: number;
  updatedAt: number;
}

export interface SyncBudgetScopePayload {
  id: string;
  workplaceId: WorkplaceId;
  budgetId: BudgetId;
  accountId: AccountId;
  createdAt: number;
  updatedAt: number;
}

export interface SyncAccountMatcherPayload {
  id: string;
  workplaceId: WorkplaceId;
  accountId: AccountId;
  definitionJson: string;
  conditionsKey: string;
  isEnabled: boolean;
  provenance: string;
  createdAt: number;
  updatedAt: number;
}

export interface SyncJournalPayload {
  id: JournalId;
  workplaceId: WorkplaceId;
  journalDate: number;
  description: string | null;
  notes: string | null;
  currencyCode: string;
  status: JournalStatus;
  originalJournalId: JournalId | null;
  reversingJournalId: JournalId | null;
  plannedPaymentId: PlannedPaymentId | null;
  totalAmount: number;
  transactionCount: number;
  displayType: JournalDisplayType;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface SyncTransactionPayload {
  id: TransactionId;
  workplaceId: WorkplaceId;
  journalId: JournalId;
  accountId: AccountId;
  amount: number;
  transactionType: TransactionType;
  currencyCode: string;
  transactionDate: number;
  notes: string | null;
  exchangeRate: number | null;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface SyncJournalMetadataPayload {
  id: string;
  workplaceId: WorkplaceId;
  journalId: JournalId;
  importSource: string | null;
  originalSmsId: string | null;
  metadataJson: string | null;
  referenceNumber: string | null;
  captureReviewState: string | null;
  hasHistoricalSmsEvidence: boolean | null;
  createdAt: number;
  updatedAt: number;
}

export interface SyncOpenItemPayload {
  id: OpenItemId;
  workplaceId: WorkplaceId;
  personId: PersonId;
  originatingJournalId: JournalId;
  accountId: AccountId;
  direction: 'receivable' | 'payable';
  originalAmount: number;
  currencyCode: string;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface SyncSettlementAllocationPayload {
  id: SettlementAllocationId;
  workplaceId: WorkplaceId;
  personId: PersonId;
  openItemId: OpenItemId;
  settlementJournalId: JournalId;
  accountId: AccountId;
  allocationKind: 'repayment' | 'write_off' | 'auto_settle';
  amount: number;
  isActive: boolean;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface SyncInboxRecordPayload {
  id: string;
  workplaceId: WorkplaceId;
  channel: 'sms' | 'voice';
  deviceSourceId: string;
  inputDate: number;
  inputFingerprint: string;
  parseStatus: InboxParseStatus;
  parsedAmount: number | null;
  parsedCurrencyCode: string | null;
  parsedMerchant: string | null;
  parsedAccountSource: string | null;
  referenceNumber: string | null;
  direction: TransactionDirection;
  processingStatus: InboxProcessingStatus;
  linkedJournalId: JournalId | null;
  duplicateJournalId: JournalId | null;
  duplicateConfidence: number | null;
  parseConfidence: number | null;
  parseReason: string | null;
  metadataJson: string | null;
  firstSeenAt: number;
  lastScannedAt: number;
  processedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface SyncPersonPayload {
  id: PersonId;
  workplaceId: WorkplaceId;
  name: string;
  notes: string | null;
  icon: string | null;
  color: string | null;
  defaultCurrencyCode: string | null;
  paymentHandle: string | null;
  phone: string | null;
  email: string | null;
  isPinned: boolean | null;
  archivedAt: number | null;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface SyncPersonAccountPayload {
  id: PersonAccountId;
  workplaceId: WorkplaceId;
  personId: PersonId;
  accountId: AccountId;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface SyncWorkplacePayload {
  id: WorkplaceId;
  name: string;
  icon: string;
  defaultCurrencyCode: string;
  createdAt: number;
  updatedAt: number;
}

export interface SyncWorkplaceSettingsPayload {
  workplaceId: WorkplaceId;
  autoSettlePeopleBalances: boolean;
  automaticTransactionCapture: AutomaticTransactionCapturePreferences | null;
  openCaptureMerchants: string[];
  captureDescriptionDefaults: Record<string, string>;
  captureCategoryDefaults: CaptureCategoryDefault[];
  dismissedPatternIds: string[];
  accountMatcherSuppressions: AccountMatcherSuppression[];
  safeToSpendDays: number;
}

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
