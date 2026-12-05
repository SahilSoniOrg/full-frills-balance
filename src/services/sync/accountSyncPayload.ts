import { parseFundingAccountIds } from '@/src/domain/budget/fundingAccountIds';
import type {
  SyncJournalMetadataPayload,
  SyncJournalPayload,
  SyncTransactionPayload,
} from '@/src/services/sync/journalSyncPayload';
import type { SyncHardDeleteTombstone } from '@/src/services/sync/outboxContracts';
import type {
  AccountSubtype,
  AccountType,
  PlannedPaymentInterval,
  PlannedPaymentStatus,
} from '@/src/types/enums';
import type { AccountId, BudgetId, PlannedPaymentId, WorkplaceId } from '@/src/types/ids';
import type { PlannedPaymentFxMode } from '@/src/types/plainDtos';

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

export interface SyncAccountUpsertPayload {
  account: SyncAccountPayload;
  metadata: SyncAccountMetadataPayload | null;
  openingBalancesAccount?: SyncAccountPayload | null;
  openingJournal?: SyncJournalPayload | null;
  openingTransactions?: SyncTransactionPayload[];
}

export interface SyncAccountTreeUpdatePayload {
  accounts: SyncAccountPayload[];
}

export interface SyncAccountDeletePayload {
  account: SyncAccountPayload;
}

export interface SyncAccountRecoverPayload {
  account: SyncAccountPayload;
}

export interface SyncAccountMergePayload {
  targetAccountId: AccountId;
  sourceAccounts: SyncAccountPayload[];
  movedChildren: SyncAccountPayload[];
  retargetedAccountMetadata: SyncAccountMetadataPayload[];
  removedSourceMetadataIds: string[];
  retargetedTransactions: SyncTransactionPayload[];
  retargetedJournalMetadata: SyncJournalMetadataPayload[];
  plannedPayments: SyncPlannedPaymentPayload[];
  budgets: SyncBudgetPayload[];
  budgetScopes: SyncBudgetScopePayload[];
  removedBudgetScopeIds: string[];
  accountMatchers: SyncAccountMatcherPayload[];
  deletedAccountMatcherTombstones: SyncHardDeleteTombstone[];
}

export interface SyncAccountMatcherUpsertPayload {
  accountMatcher: SyncAccountMatcherPayload;
}

export interface SyncAccountMatcherDeletePayload {
  tombstone: SyncHardDeleteTombstone;
}

export interface SyncBudgetUpsertPayload {
  budget: SyncBudgetPayload;
  budgetScopes: SyncBudgetScopePayload[];
}

export interface SyncBudgetDeletePayload {
  tombstone: SyncHardDeleteTombstone;
  budget: SyncBudgetPayload;
  budgetScopes: SyncBudgetScopePayload[];
}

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

export interface AccountRecordSource {
  id: AccountId;
  workplaceId: WorkplaceId;
  name: string;
  accountType: AccountType;
  accountSubtype?: AccountSubtype | null;
  currencyCode: string;
  parentAccountId?: AccountId | null;
  description?: string | null;
  icon?: string | null;
  color?: string | null;
  orderNum?: number | null;
  reconciledAt?: Date | number | null;
  archivedAt?: Date | number | null;
  createdAt: Date | number;
  updatedAt: Date | number;
  deletedAt?: Date | number | null;
}

export interface AccountMetadataRecordSource {
  id: string;
  workplaceId: WorkplaceId;
  accountId: AccountId;
  statementDay?: number | null;
  dueDay?: number | null;
  minimumPaymentAmount?: number | null;
  minimumBalanceAmount?: number | null;
  creditLimitAmount?: number | null;
  aprBps?: number | null;
  emiDay?: number | null;
  loanTenureMonths?: number | null;
  autopayEnabled?: boolean | null;
  gracePeriodDays?: number | null;
  payFromAccountId?: AccountId | null;
  minPaymentOnly?: boolean | null;
  minimumPaymentPercent?: number | null;
  notes?: string | null;
  createdAt: Date | number;
  updatedAt: Date | number;
}

export interface PlannedPaymentRecordSource {
  id: PlannedPaymentId;
  workplaceId: WorkplaceId;
  name: string;
  description?: string | null;
  amount: number;
  currencyCode: string;
  fxMode?: PlannedPaymentFxMode | null;
  destinationAmount?: number | null;
  fromAccountId: AccountId;
  toAccountId?: AccountId | null;
  intervalN: number;
  intervalType: PlannedPaymentInterval;
  startDate: number;
  endDate?: number | null;
  nextOccurrence: number;
  status: PlannedPaymentStatus;
  isAutoPost: boolean;
  recurrenceDay?: number | null;
  recurrenceMonth?: number | null;
  createdAt: Date | number;
  updatedAt: Date | number;
  deletedAt?: Date | number | null;
}

export interface BudgetRecordSource {
  id: BudgetId;
  workplaceId: WorkplaceId;
  name: string;
  amount: number;
  currencyCode: string;
  startMonth: string;
  intervalType: string;
  intervalN: number;
  startDate?: number | null;
  recurrenceDay?: number | null;
  recurrenceMonth?: number | null;
  active: boolean;
  assetAccountIds?: string | null;
  createdAt: Date | number;
  updatedAt: Date | number;
}

export interface BudgetScopeRecordSource {
  id: string;
  workplaceId: WorkplaceId;
  budgetId: BudgetId;
  accountId: AccountId;
  createdAt: Date | number;
  updatedAt: Date | number;
}

export interface AccountMatcherRecordSource {
  id: string;
  workplaceId: WorkplaceId;
  accountId: AccountId;
  definitionJson: string;
  conditionsKey: string;
  isEnabled: boolean;
  provenance: string;
  createdAt: Date | number;
  updatedAt: Date | number;
}

function toEpochMs(value: Date | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  return typeof value === 'number' ? value : value.getTime();
}

function requiredEpochMs(value: Date | number | null | undefined, fallback: number): number {
  return toEpochMs(value) ?? fallback;
}

/** Serializes an Account row using only Phase 1 sync allowlisted fields. */
export function serializeSyncAccount(
  account: AccountRecordSource,
  fallbackNow = Date.now(),
): SyncAccountPayload {
  return {
    id: account.id,
    workplaceId: account.workplaceId,
    name: account.name,
    accountType: account.accountType,
    accountSubtype: account.accountSubtype ?? null,
    currencyCode: account.currencyCode,
    parentAccountId: account.parentAccountId || null,
    description: account.description ?? null,
    icon: account.icon || null,
    color: account.color || null,
    orderNum: account.orderNum ?? null,
    reconciledAt: toEpochMs(account.reconciledAt),
    archivedAt: toEpochMs(account.archivedAt),
    createdAt: requiredEpochMs(account.createdAt, fallbackNow),
    updatedAt: requiredEpochMs(account.updatedAt, fallbackNow),
    deletedAt: toEpochMs(account.deletedAt),
  };
}

/** Serializes an AccountMetadata row using only Phase 1 sync allowlisted fields. */
export function serializeSyncAccountMetadata(
  metadata: AccountMetadataRecordSource,
  fallbackNow = Date.now(),
): SyncAccountMetadataPayload {
  return {
    id: metadata.id,
    workplaceId: metadata.workplaceId,
    accountId: metadata.accountId,
    statementDay: metadata.statementDay ?? null,
    dueDay: metadata.dueDay ?? null,
    minimumPaymentAmount: metadata.minimumPaymentAmount ?? null,
    minimumBalanceAmount: metadata.minimumBalanceAmount ?? null,
    creditLimitAmount: metadata.creditLimitAmount ?? null,
    aprBps: metadata.aprBps ?? null,
    emiDay: metadata.emiDay ?? null,
    loanTenureMonths: metadata.loanTenureMonths ?? null,
    autopayEnabled: metadata.autopayEnabled ?? null,
    gracePeriodDays: metadata.gracePeriodDays ?? null,
    payFromAccountId: metadata.payFromAccountId || null,
    minPaymentOnly: metadata.minPaymentOnly ?? null,
    minimumPaymentPercent: metadata.minimumPaymentPercent ?? null,
    notes: metadata.notes ?? null,
    createdAt: requiredEpochMs(metadata.createdAt, fallbackNow),
    updatedAt: requiredEpochMs(metadata.updatedAt, fallbackNow),
  };
}

/** Serializes a PlannedPayment row using only Phase 1 sync allowlisted fields. */
export function serializeSyncPlannedPayment(
  payment: PlannedPaymentRecordSource,
  fallbackNow = Date.now(),
): SyncPlannedPaymentPayload {
  return {
    id: payment.id,
    workplaceId: payment.workplaceId,
    name: payment.name,
    description: payment.description ?? null,
    amount: payment.amount,
    currencyCode: payment.currencyCode,
    fxMode: payment.fxMode ?? null,
    destinationAmount: payment.destinationAmount ?? null,
    fromAccountId: payment.fromAccountId,
    toAccountId: payment.toAccountId || null,
    intervalN: payment.intervalN,
    intervalType: payment.intervalType,
    startDate: payment.startDate,
    endDate: payment.endDate ?? null,
    nextOccurrence: payment.nextOccurrence,
    status: payment.status,
    isAutoPost: payment.isAutoPost,
    recurrenceDay: payment.recurrenceDay ?? null,
    recurrenceMonth: payment.recurrenceMonth ?? null,
    createdAt: requiredEpochMs(payment.createdAt, fallbackNow),
    updatedAt: requiredEpochMs(payment.updatedAt, fallbackNow),
    deletedAt: toEpochMs(payment.deletedAt),
  };
}

/** Serializes a Budget row using only Phase 1 sync allowlisted fields. */
export function serializeSyncBudget(
  budget: BudgetRecordSource,
  fallbackNow = Date.now(),
): SyncBudgetPayload {
  return {
    id: budget.id,
    workplaceId: budget.workplaceId,
    name: budget.name,
    amount: budget.amount,
    currencyCode: budget.currencyCode,
    startMonth: budget.startMonth,
    intervalType: budget.intervalType,
    intervalN: budget.intervalN,
    startDate: budget.startDate ?? null,
    recurrenceDay: budget.recurrenceDay ?? null,
    recurrenceMonth: budget.recurrenceMonth ?? null,
    active: budget.active,
    assetAccountIds: parseFundingAccountIds(budget.assetAccountIds) as AccountId[],
    createdAt: requiredEpochMs(budget.createdAt, fallbackNow),
    updatedAt: requiredEpochMs(budget.updatedAt, fallbackNow),
  };
}

/** Serializes a BudgetScope row using only Phase 1 sync allowlisted fields. */
export function serializeSyncBudgetScope(
  scope: BudgetScopeRecordSource,
  fallbackNow = Date.now(),
): SyncBudgetScopePayload {
  return {
    id: scope.id,
    workplaceId: scope.workplaceId,
    budgetId: scope.budgetId,
    accountId: scope.accountId,
    createdAt: requiredEpochMs(scope.createdAt, fallbackNow),
    updatedAt: requiredEpochMs(scope.updatedAt, fallbackNow),
  };
}

/** Serializes an AccountMatcher row using only Phase 1 sync allowlisted fields. */
export function serializeSyncAccountMatcher(
  matcher: AccountMatcherRecordSource,
  fallbackNow = Date.now(),
): SyncAccountMatcherPayload {
  return {
    id: matcher.id,
    workplaceId: matcher.workplaceId,
    accountId: matcher.accountId,
    definitionJson: matcher.definitionJson,
    conditionsKey: matcher.conditionsKey,
    isEnabled: matcher.isEnabled,
    provenance: matcher.provenance,
    createdAt: requiredEpochMs(matcher.createdAt, fallbackNow),
    updatedAt: requiredEpochMs(matcher.updatedAt, fallbackNow),
  };
}
