import { isValidIconName } from '@/src/types/domainIcons';
import type { Model } from '@nozbe/watermelondb';
import { database } from '@/src/data/database/Database';
import Account from '@/src/data/models/Account';
import AccountMatcher from '@/src/data/models/AccountMatcher';
import AccountMetadata from '@/src/data/models/AccountMetadata';
import AuditLog from '@/src/data/models/AuditLog';
import Budget from '@/src/data/models/Budget';
import BudgetScope from '@/src/data/models/BudgetScope';
import Journal from '@/src/data/models/Journal';
import JournalMetadata from '@/src/data/models/JournalMetadata';
import OpenItem from '@/src/data/models/OpenItem';
import Person from '@/src/data/models/Person';
import PersonAccount from '@/src/data/models/PersonAccount';
import PlannedPayment from '@/src/data/models/PlannedPayment';
import SettlementAllocation from '@/src/data/models/SettlementAllocation';
import Transaction from '@/src/data/models/Transaction';
import TransactionInboxRecord from '@/src/data/models/TransactionInboxRecord';
import { applyJournalMetadataProjections } from '@/src/data/repositories/journal/journalMetadataProjections';
import { formatFundingAccountIds } from '@/src/domain/budget/fundingAccountIds';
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
import {
  AccountSubtype,
  AccountType,
  AuditAction,
  AuditEntityType,
  InboxParseStatus,
  InboxProcessingStatus,
  JournalDisplayType,
  JournalStatus,
  PlannedPaymentInterval,
  PlannedPaymentStatus,
  TransactionDirection,
  TransactionType,
} from '@/src/types/enums';
import type { WorkplaceId } from '@/src/types/ids';

type RawRecord = Record<string, unknown> & {
  id?: string;
  created_at?: number;
  updated_at?: number;
  deleted_at?: number | null;
  _status?: string;
};

export function rawOf(model: Model): RawRecord {
  return model._raw as RawRecord;
}

export function isRowSoftDeleted(row: Model | undefined): boolean {
  if (!row) return true;
  const raw = rawOf(row);
  return raw.deleted_at !== null && raw.deleted_at !== undefined;
}

export function setTimestamps(
  model: Model,
  timestamps: { createdAt?: number; updatedAt?: number; deletedAt?: number | null },
): void {
  const raw = rawOf(model);
  if (timestamps.createdAt !== undefined) raw.created_at = timestamps.createdAt;
  if (timestamps.updatedAt !== undefined) raw.updated_at = timestamps.updatedAt;
  if (timestamps.deletedAt !== undefined) raw.deleted_at = timestamps.deletedAt;
  raw._status = 'synced';
}

function upsertSyncedRow<T extends Model & { workplaceId: WorkplaceId }>(
  existing: T | undefined,
  table: string,
  id: string,
  workplaceId: WorkplaceId,
  timestamps: { createdAt: number; updatedAt: number; deletedAt?: number | null },
  assignCommon: (row: T) => void,
  assignCreateOnly?: (row: T) => void,
): T {
  if (existing) {
    return existing.prepareUpdate(row => {
      assignCommon(row);
      setTimestamps(row, {
        updatedAt: timestamps.updatedAt,
        ...(timestamps.deletedAt !== undefined ? { deletedAt: timestamps.deletedAt } : {}),
      });
    });
  }
  return database.get<T>(table).prepareCreate(row => {
    row._raw.id = id;
    row.workplaceId = workplaceId;
    assignCreateOnly?.(row);
    assignCommon(row);
    setTimestamps(row, timestamps);
  });
}

export function prepareSyncedAccount(
  existing: Account | undefined,
  workplaceId: WorkplaceId,
  acc: SyncAccountPayload,
): Account {
  return upsertSyncedRow(
    existing,
    'accounts',
    acc.id,
    workplaceId,
    { createdAt: acc.createdAt, updatedAt: acc.updatedAt, deletedAt: acc.deletedAt },
    row => {
      row.name = acc.name;
      row.accountType = acc.accountType as AccountType;
      row.accountSubtype = (acc.accountSubtype ?? undefined) as AccountSubtype | undefined;
      row.currencyCode = acc.currencyCode;
      row.parentAccountId = acc.parentAccountId ?? undefined;
      row.description = acc.description ?? undefined;
      row.icon = acc.icon ?? undefined;
      row.color = acc.color ?? undefined;
      row.orderNum = acc.orderNum ?? undefined;
      row.reconciledAt = acc.reconciledAt !== null ? new Date(acc.reconciledAt) : undefined;
      row.archivedAt = acc.archivedAt !== null ? new Date(acc.archivedAt) : undefined;
    },
  );
}

export function prepareSyncedAccountMetadata(
  existing: AccountMetadata | undefined,
  workplaceId: WorkplaceId,
  meta: SyncAccountMetadataPayload,
): AccountMetadata {
  return upsertSyncedRow(
    existing,
    'account_metadata',
    meta.id,
    workplaceId,
    { createdAt: meta.createdAt, updatedAt: meta.updatedAt },
    row => {
      rawOf(row).account_id = meta.accountId;
      row.statementDay = meta.statementDay ?? undefined;
      row.dueDay = meta.dueDay ?? undefined;
      row.minimumPaymentAmount = meta.minimumPaymentAmount ?? undefined;
      row.minimumBalanceAmount = meta.minimumBalanceAmount ?? undefined;
      row.creditLimitAmount = meta.creditLimitAmount ?? undefined;
      row.aprBps = meta.aprBps ?? undefined;
      row.emiDay = meta.emiDay ?? undefined;
      row.loanTenureMonths = meta.loanTenureMonths ?? undefined;
      row.autopayEnabled = meta.autopayEnabled ?? undefined;
      row.gracePeriodDays = meta.gracePeriodDays ?? undefined;
      row.payFromAccountId = meta.payFromAccountId ?? undefined;
      row.minPaymentOnly = meta.minPaymentOnly ?? undefined;
      row.minimumPaymentPercent = meta.minimumPaymentPercent ?? undefined;
      row.notes = meta.notes ?? undefined;
    },
  );
}

export function prepareSyncedAccountMatcher(
  existing: AccountMatcher | undefined,
  workplaceId: WorkplaceId,
  matcher: SyncAccountMatcherPayload,
): AccountMatcher {
  return upsertSyncedRow(
    existing,
    'account_matchers',
    matcher.id,
    workplaceId,
    { createdAt: matcher.createdAt, updatedAt: matcher.updatedAt },
    row => {
      row.accountId = matcher.accountId;
      row.definitionJson = matcher.definitionJson;
      row.conditionsKey = matcher.conditionsKey;
      row.isEnabled = matcher.isEnabled;
      row.provenance = matcher.provenance;
    },
  );
}

export function prepareSyncedBudget(
  existing: Budget | undefined,
  workplaceId: WorkplaceId,
  budget: SyncBudgetPayload,
): Budget {
  return upsertSyncedRow(
    existing,
    'budgets',
    budget.id,
    workplaceId,
    { createdAt: budget.createdAt, updatedAt: budget.updatedAt },
    row => {
      row.name = budget.name;
      row.amount = budget.amount;
      row.currencyCode = budget.currencyCode;
      row.startMonth = budget.startMonth;
      row.intervalType = budget.intervalType;
      row.intervalN = budget.intervalN;
      row.startDate = budget.startDate ?? undefined;
      row.recurrenceDay = budget.recurrenceDay ?? undefined;
      row.recurrenceMonth = budget.recurrenceMonth ?? undefined;
      row.active = budget.active;
      row.assetAccountIds =
        budget.assetAccountIds.length > 0
          ? formatFundingAccountIds(budget.assetAccountIds)
          : undefined;
    },
  );
}

export function prepareSyncedBudgetScope(
  existing: BudgetScope | undefined,
  workplaceId: WorkplaceId,
  scope: SyncBudgetScopePayload,
): BudgetScope {
  return upsertSyncedRow(
    existing,
    'budget_scopes',
    scope.id,
    workplaceId,
    { createdAt: scope.createdAt, updatedAt: scope.updatedAt },
    row => {
      rawOf(row).budget_id = scope.budgetId;
      rawOf(row).account_id = scope.accountId;
    },
  );
}

export function prepareSyncedPlannedPayment(
  existing: PlannedPayment | undefined,
  workplaceId: WorkplaceId,
  plan: SyncPlannedPaymentPayload,
): PlannedPayment {
  return upsertSyncedRow(
    existing,
    'planned_payments',
    plan.id,
    workplaceId,
    { createdAt: plan.createdAt, updatedAt: plan.updatedAt, deletedAt: plan.deletedAt },
    row => {
      row.name = plan.name;
      row.description = plan.description ?? undefined;
      row.amount = plan.amount;
      row.currencyCode = plan.currencyCode;
      row.fxMode = plan.fxMode ?? undefined;
      row.destinationAmount = plan.destinationAmount ?? undefined;
      row.fromAccountId = plan.fromAccountId;
      if (plan.toAccountId !== null) row.toAccountId = plan.toAccountId;
      row.intervalN = plan.intervalN;
      row.intervalType = plan.intervalType as PlannedPaymentInterval;
      row.startDate = plan.startDate;
      row.endDate = plan.endDate ?? undefined;
      row.nextOccurrence = plan.nextOccurrence;
      row.status = plan.status as PlannedPaymentStatus;
      row.isAutoPost = plan.isAutoPost;
      row.recurrenceDay = plan.recurrenceDay ?? undefined;
      row.recurrenceMonth = plan.recurrenceMonth ?? undefined;
    },
  );
}

export function prepareSyncedJournal(
  existing: Journal | undefined,
  workplaceId: WorkplaceId,
  jrn: SyncJournalPayload,
): Journal {
  return upsertSyncedRow(
    existing,
    'journals',
    jrn.id,
    workplaceId,
    { createdAt: jrn.createdAt, updatedAt: jrn.updatedAt, deletedAt: jrn.deletedAt },
    row => {
      row.journalDate = jrn.journalDate;
      row.description = jrn.description ?? undefined;
      row.notes = jrn.notes ?? undefined;
      row.currencyCode = jrn.currencyCode;
      row.status = jrn.status as JournalStatus;
      row.originalJournalId = jrn.originalJournalId ?? undefined;
      row.reversingJournalId = jrn.reversingJournalId ?? undefined;
      row.plannedPaymentId = jrn.plannedPaymentId ?? undefined;
      row.totalAmount = jrn.totalAmount;
      row.transactionCount = jrn.transactionCount;
      row.displayType = jrn.displayType as JournalDisplayType;
    },
  );
}

export function prepareSyncedTransaction(
  existing: Transaction | undefined,
  workplaceId: WorkplaceId,
  tx: SyncTransactionPayload,
): Transaction {
  return upsertSyncedRow(
    existing,
    'transactions',
    tx.id,
    workplaceId,
    { createdAt: tx.createdAt, updatedAt: tx.updatedAt, deletedAt: tx.deletedAt },
    row => {
      row.journalId = tx.journalId;
      row.accountId = tx.accountId;
      row.amount = tx.amount;
      row.transactionType = tx.transactionType as TransactionType;
      row.currencyCode = tx.currencyCode;
      row.transactionDate = tx.transactionDate;
      row.notes = tx.notes ?? undefined;
      row.exchangeRate = tx.exchangeRate ?? undefined;
    },
  );
}

export function prepareSyncedJournalMetadata(
  existing: JournalMetadata | undefined,
  workplaceId: WorkplaceId,
  meta: SyncJournalMetadataPayload,
): JournalMetadata {
  return upsertSyncedRow(
    existing,
    'journal_metadata',
    meta.id,
    workplaceId,
    { createdAt: meta.createdAt, updatedAt: meta.updatedAt },
    row => {
      rawOf(row).journal_id = meta.journalId;
      if (meta.importSource !== null) row.importSource = meta.importSource;
      row.originalSmsId = meta.originalSmsId ?? undefined;
      row.metadataJson = meta.metadataJson ?? undefined;
      row.referenceNumber = meta.referenceNumber ?? undefined;
      row.captureReviewState = meta.captureReviewState ?? undefined;
      row.hasHistoricalSmsEvidence = meta.hasHistoricalSmsEvidence ?? undefined;
      applyJournalMetadataProjections(row);
    },
  );
}

export function prepareSyncedPerson(
  existing: Person | undefined,
  workplaceId: WorkplaceId,
  person: SyncPersonPayload,
): Person {
  return upsertSyncedRow(
    existing,
    'people',
    person.id,
    workplaceId,
    { createdAt: person.createdAt, updatedAt: person.updatedAt, deletedAt: person.deletedAt },
    row => {
      row.name = person.name;
      row.notes = person.notes ?? undefined;
      row.icon = isValidIconName(person.icon) ? person.icon : undefined;
      row.color = person.color ?? undefined;
      row.defaultCurrencyCode = person.defaultCurrencyCode ?? undefined;
      row.paymentHandle = person.paymentHandle ?? undefined;
      row.phone = person.phone ?? undefined;
      row.email = person.email ?? undefined;
      row.isPinned = person.isPinned ?? undefined;
      row.archivedAt = person.archivedAt !== null ? new Date(person.archivedAt) : undefined;
    },
  );
}

export function prepareSyncedPersonAccount(
  existing: PersonAccount | undefined,
  workplaceId: WorkplaceId,
  link: SyncPersonAccountPayload,
): PersonAccount {
  return upsertSyncedRow(
    existing,
    'person_accounts',
    link.id,
    workplaceId,
    { createdAt: link.createdAt, updatedAt: link.updatedAt, deletedAt: link.deletedAt },
    row => {
      rawOf(row).person_id = link.personId;
      rawOf(row).account_id = link.accountId;
    },
  );
}

export function prepareSyncedOpenItem(
  existing: OpenItem | undefined,
  workplaceId: WorkplaceId,
  item: SyncOpenItemPayload,
): OpenItem {
  return upsertSyncedRow(
    existing,
    'open_items',
    item.id,
    workplaceId,
    { createdAt: item.createdAt, updatedAt: item.updatedAt, deletedAt: item.deletedAt },
    row => {
      rawOf(row).person_id = item.personId;
      rawOf(row).originating_journal_id = item.originatingJournalId;
      rawOf(row).account_id = item.accountId;
      row.direction = item.direction;
      row.originalAmount = item.originalAmount;
      row.currencyCode = item.currencyCode;
    },
  );
}

export function prepareSyncedSettlementAllocation(
  existing: SettlementAllocation | undefined,
  workplaceId: WorkplaceId,
  alloc: SyncSettlementAllocationPayload,
): SettlementAllocation {
  return upsertSyncedRow(
    existing,
    'settlement_allocations',
    alloc.id,
    workplaceId,
    { createdAt: alloc.createdAt, updatedAt: alloc.updatedAt, deletedAt: alloc.deletedAt },
    row => {
      rawOf(row).person_id = alloc.personId;
      rawOf(row).open_item_id = alloc.openItemId;
      rawOf(row).settlement_journal_id = alloc.settlementJournalId;
      rawOf(row).account_id = alloc.accountId;
      row.allocationKind = alloc.allocationKind;
      row.amount = alloc.amount;
      row.isActive = alloc.isActive;
    },
  );
}

export function prepareSyncedInboxRecord(
  existing: TransactionInboxRecord | undefined,
  workplaceId: WorkplaceId,
  inbox: SyncInboxRecordPayload,
): TransactionInboxRecord {
  return upsertSyncedRow(
    existing,
    'transaction_inbox_records',
    inbox.id,
    workplaceId,
    { createdAt: inbox.createdAt, updatedAt: inbox.updatedAt },
    row => {
      row.parseStatus = inbox.parseStatus as InboxParseStatus;
      row.parsedAmount = inbox.parsedAmount ?? undefined;
      row.parsedCurrencyCode = inbox.parsedCurrencyCode ?? undefined;
      row.parsedMerchant = inbox.parsedMerchant ?? undefined;
      row.parsedAccountSource = inbox.parsedAccountSource ?? undefined;
      row.referenceNumber = inbox.referenceNumber ?? undefined;
      row.direction = inbox.direction as TransactionDirection;
      row.processingStatus = inbox.processingStatus as InboxProcessingStatus;
      row.linkedJournalId = inbox.linkedJournalId ?? undefined;
      row.duplicateJournalId = inbox.duplicateJournalId ?? undefined;
      row.duplicateConfidence = inbox.duplicateConfidence ?? undefined;
      row.parseConfidence = inbox.parseConfidence ?? undefined;
      row.parseReason = inbox.parseReason ?? undefined;
      row.metadataJson = inbox.metadataJson ?? undefined;
      row.lastScannedAt = inbox.lastScannedAt;
      row.processedAt = inbox.processedAt ?? undefined;
    },
    row => {
      row.channel = inbox.channel as TransactionInboxRecord['channel'];
      row.deviceSourceId = inbox.deviceSourceId;
      row.inputDate = inbox.inputDate;
      row.inputFingerprint = inbox.inputFingerprint;
      row.firstSeenAt = inbox.firstSeenAt;
    },
  );
}

export function prepareSyncedAuditLog(
  workplaceId: WorkplaceId,
  audit: SyncAuditEventPayload,
): AuditLog {
  return database.get<AuditLog>('audit_logs').prepareCreate(row => {
    row._raw.id = audit.id;
    row.workplaceId = workplaceId;
    row.entityType = audit.entityType as AuditEntityType;
    row.entityId = audit.entityId;
    row.action = audit.action as AuditAction;
    row.changes = audit.changes;
    row.timestamp = audit.timestamp;
    row.source = audit.source;
    row.eventType = audit.eventType;
    row.correlationId = audit.correlationId;
    setTimestamps(row, { createdAt: audit.createdAt });
  });
}
