import type {
  AccountSubtype,
  AccountType,
  AuditEntityType,
  JournalDisplayType,
  JournalStatus,
  PlannedPaymentInterval,
  PlannedPaymentStatus,
  TransactionType,
} from '@/src/types/enums';
import type {
  AccountId,
  BudgetId,
  JournalId,
  PlannedPaymentId,
  TransactionId,
} from '@/src/types/ids';
import type { UIPreferences } from '@/src/types/preferences';
import type {
  PlainAccount,
  PlainAccountMetadata,
  PlannedPaymentFxFields,
} from '@/src/types/plainDtos';
import type { AccountMatcherDefinitionV1 } from '@/src/types/accountMatcher';

/** Discriminant for the canonical import contract; extend with new versions as unions. */
export const CANONICAL_IMPORT_VERSION_V1 = 'canonical-import.v1' as const;

/** Versioned contract shared by import plugins, adapters, and persistence. */
export type CanonicalImport = CanonicalImportV1;

export interface CanonicalImportV1 {
  readonly version: typeof CANONICAL_IMPORT_VERSION_V1;
  sourceFormatVersion?: string;
  accounts: CanonicalAccount[];
  journals: CanonicalJournal[];
  transactions: CanonicalTransaction[];
  budgets?: CanonicalBudget[];
  budgetScopes?: CanonicalBudgetScope[];
  auditLogs?: CanonicalAuditLog[];
  currencies?: CanonicalCurrency[];
  exchangeRates?: CanonicalExchangeRate[];
  accountMetadata?: CanonicalAccountMetadata[];
  plannedPayments?: CanonicalPlannedPayment[];
  journalMetadata?: CanonicalJournalMetadata[];
  accountMatchers?: CanonicalAccountMatcher[];
  transactionInboxRecords?: CanonicalTransactionInboxRecord[];
  balanceSnapshots?: CanonicalBalanceSnapshot[];
  people?: CanonicalPerson[];
  personAccounts?: CanonicalPersonAccount[];
  openItems?: CanonicalOpenItem[];
  settlementAllocations?: CanonicalSettlementAllocation[];
  importMetadata?: CanonicalImportMetadata;
}

export interface CanonicalImportMetadata {
  preferences?: Partial<UIPreferences>;
  workplace?: {
    name?: string;
    defaultCurrencyCode?: string;
    icon?: string;
  };
  pluginId?: string;
}

export interface CanonicalPerson {
  id: string;
  name: string;
  icon?: string;
  notes?: string;
  color?: string;
  defaultCurrencyCode?: string;
  paymentHandle?: string;
  phone?: string;
  email?: string;
  isPinned?: boolean;
  archivedAt?: number;
  createdAt?: number;
  updatedAt?: number;
  deletedAt?: number;
}
export interface CanonicalPersonAccount {
  id: string;
  personId: string;
  accountId: AccountId;
  createdAt?: number;
  updatedAt?: number;
  deletedAt?: number;
}
export interface CanonicalOpenItem {
  id: string;
  personId: string;
  originatingJournalId: string;
  accountId: AccountId;
  direction: 'receivable' | 'payable';
  originalAmount: number;
  currencyCode: string;
  createdAt?: number;
  updatedAt?: number;
  deletedAt?: number;
}
export interface CanonicalSettlementAllocation {
  id: string;
  personId: string;
  openItemId: string;
  settlementJournalId: string;
  accountId: AccountId;
  allocationKind: 'repayment' | 'write_off' | 'auto_settle';
  amount: number;
  isActive: boolean;
  createdAt?: number;
  updatedAt?: number;
  deletedAt?: number;
}

export type CanonicalAccount = Omit<
  PlainAccount,
  'id' | 'accountType' | 'accountSubtype' | 'icon'
> & {
  id: string;
  accountType: AccountType | string;
  accountSubtype?: AccountSubtype | string;
  icon?: string;
};

export interface CanonicalJournal {
  id: string;
  journalDate: number;
  description?: string;
  notes?: string;
  currencyCode: string;
  status: JournalStatus | string;
  totalAmount: number;
  transactionCount: number;
  displayType: JournalDisplayType;
  createdAt?: number;
  updatedAt?: number;
  deletedAt?: number;
  originalJournalId?: JournalId;
  reversingJournalId?: JournalId;
  plannedPaymentId?: PlannedPaymentId;
}

export interface CanonicalTransaction {
  id: string;
  journalId: JournalId;
  accountId: AccountId;
  amount: number;
  transactionType: TransactionType | string;
  currencyCode: string;
  transactionDate: number;
  notes?: string;
  exchangeRate?: number;
  runningBalance?: number;
  createdAt?: number;
  updatedAt?: number;
  deletedAt?: number;
}

export interface CanonicalAuditLog {
  id: string;
  entityType: AuditEntityType;
  entityId: string;
  action: string;
  changes: string;
  timestamp: number;
  createdAt?: number;
  /** Historical attribution IDs are client-asserted metadata; null/absent means unknown. */
  actingUserId?: string | null;
  originDeviceId?: string | null;
}

export interface CanonicalBudget {
  id: string;
  name: string;
  amount: number;
  currencyCode: string;
  startMonth: string;
  active: boolean;
  intervalType?: string;
  intervalN?: number;
  startDate?: number;
  recurrenceDay?: number;
  recurrenceMonth?: number;
  assetAccountIds?: string;
  createdAt?: number;
  updatedAt?: number;
}

export interface CanonicalBudgetScope {
  id: string;
  budgetId: BudgetId;
  accountId: AccountId;
  createdAt?: number;
  updatedAt?: number;
}

export interface CanonicalCurrency {
  id: string;
  code: string;
  symbol: string;
  name: string;
  precision: number;
  createdAt?: number;
  updatedAt?: number;
  deletedAt?: number;
}

export interface CanonicalExchangeRate {
  id: string;
  fromCurrency: string;
  toCurrency: string;
  rate: number;
  effectiveDate: number;
  source: string;
  createdAt?: number;
  updatedAt?: number;
}

export type CanonicalAccountMetadata = PlainAccountMetadata & {
  id: string;
  createdAt?: number;
  updatedAt?: number;
};

export interface CanonicalPlannedPayment extends PlannedPaymentFxFields {
  id: string;
  name: string;
  description?: string;
  amount: number;
  currencyCode: string;
  fromAccountId: AccountId;
  toAccountId: AccountId;
  intervalN: number;
  intervalType: PlannedPaymentInterval | string;
  startDate: number;
  endDate?: number;
  nextOccurrence: number;
  status: PlannedPaymentStatus | string;
  isAutoPost: boolean;
  recurrenceDay?: number;
  recurrenceMonth?: number;
  createdAt?: number;
  updatedAt?: number;
  deletedAt?: number;
}

export interface CanonicalJournalMetadata {
  id: string;
  journalId: string;
  importSource: string;
  originalSmsId?: string;
  originalSmsSender?: string;
  originalSmsBody?: string;
  metadataJson?: string;
  createdAt?: number;
  updatedAt?: number;
}

export interface CanonicalTransactionInboxRecord {
  id: string;
  channel: string;
  deviceSourceId: string;
  senderAddress?: string;
  rawBody?: string;
  inputDate: number;
  inputFingerprint: string;
  parseStatus: string;
  parsedAmount?: number;
  parsedCurrencyCode?: string;
  parsedMerchant?: string;
  parsedAccountSource?: string;
  referenceNumber?: string;
  direction: string;
  processingStatus: string;
  linkedJournalId?: JournalId;
  duplicateJournalId?: JournalId;
  duplicateConfidence?: number;
  parseConfidence?: number;
  parseReason?: string;
  metadataJson?: string;
  firstSeenAt: number;
  lastScannedAt: number;
  processedAt?: number;
  createdAt?: number;
  updatedAt?: number;
}

export interface CanonicalAccountMatcher {
  id: string;
  accountId: AccountId;
  definitionJson: string;
  conditionsKey: string;
  isEnabled: boolean;
  provenance: string;
  createdAt?: number;
  updatedAt?: number;
  /** Parsed form accepted by native import adapters and useful to validation callers. */
  definition?: AccountMatcherDefinitionV1;
}

export interface CanonicalBalanceSnapshot {
  id: string;
  accountId: AccountId;
  transactionId: TransactionId;
  transactionDate: number;
  absoluteBalance: number;
  transactionCount: number;
  createdAt?: number;
  updatedAt?: number;
}

/** Persistence-facing batch shape for an already-normalized import. */
export interface BatchImportData {
  sourceFormatVersion?: string;
  importMetadata?: CanonicalImportMetadata;
  accounts: CanonicalAccount[];
  journals: CanonicalJournal[];
  transactions: CanonicalTransaction[];
  budgets?: CanonicalBudget[];
  budgetScopes?: CanonicalBudgetScope[];
  auditLogs?: CanonicalAuditLog[];
  currencies?: CanonicalCurrency[];
  exchangeRates?: CanonicalExchangeRate[];
  accountMetadata?: CanonicalAccountMetadata[];
  plannedPayments?: CanonicalPlannedPayment[];
  journalMetadata?: CanonicalJournalMetadata[];
  accountMatchers?: CanonicalAccountMatcher[];
  transactionInboxRecords?: CanonicalTransactionInboxRecord[];
  balanceSnapshots?: CanonicalBalanceSnapshot[];
  people?: CanonicalPerson[];
  personAccounts?: CanonicalPersonAccount[];
  openItems?: CanonicalOpenItem[];
  settlementAllocations?: CanonicalSettlementAllocation[];
}
