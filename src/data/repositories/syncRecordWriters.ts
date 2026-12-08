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
import Workplace from '@/src/data/models/Workplace';
import { applyJournalMetadataProjections } from '@/src/data/repositories/journal/journalMetadataProjections';
import { toProjectableSyncedSettings } from '@/src/data/repositories/syncedWorkplaceSettings';
import { prepareWorkplaceSettingsUpdate } from '@/src/data/repositories/workplaceSettingsRow';
import { formatFundingAccountIds } from '@/src/domain/budget/fundingAccountIds';
import type { SyncAuditEventPayload } from '@/src/domain/sync/keys';
import type {
  SyncAccountMatcherPayload,
  SyncAccountMetadataEmbedded,
  SyncAccountPayload,
  SyncBudgetPayload,
  SyncBudgetScopeEmbedded,
  SyncInboxRecordPayload,
  SyncJournalMetadataEmbedded,
  SyncJournalPayload,
  SyncOpenItemPayload,
  SyncPersonAccountPayload,
  SyncPersonPayload,
  SyncPlannedPaymentPayload,
  SyncSettlementAllocationPayload,
  SyncTransactionEmbedded,
  SyncWorkplaceSettingsPayload,
} from '@/src/domain/sync/records';
import { isValidIconName } from '@/src/types/domainIcons';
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
import type { AccountId, WorkplaceId } from '@/src/types/ids';
import type { Model } from '@nozbe/watermelondb';

type RawRecord = Record<string, unknown> & {
  id?: string;
  created_at?: number;
  updated_at?: number;
  deleted_at?: number | null;
  _status?: string;
};

function rawOf(model: Model): RawRecord {
  return model._raw as RawRecord;
}

function setTimestamps(
  model: Model,
  timestamps: { createdAt?: number; updatedAt?: number; deletedAt?: number | null },
): void {
  const raw = rawOf(model);
  if (timestamps.createdAt !== undefined) raw.created_at = timestamps.createdAt;
  if (timestamps.updatedAt !== undefined) raw.updated_at = timestamps.updatedAt;
  if (timestamps.deletedAt !== undefined) raw.deleted_at = timestamps.deletedAt;
  raw._status = 'synced';
}

function upsertRow<T extends Model & { workplaceId: WorkplaceId }>(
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

export function prepareSyncedWorkplaceUpdate(
  workplace: Workplace,
  name: string,
  icon: string,
  currency: string,
  updatedAt: number,
  settingsJson?: string | null,
): Model {
  return workplace.prepareUpdate(row => {
    row.name = name;
    row.icon = icon;
    row.defaultCurrencyCode = currency;
    if (settingsJson !== undefined) row.settingsJson = settingsJson ?? undefined;
    setTimestamps(row, { updatedAt });
  });
}

export function prepareSyncedWorkplaceCreate(
  id: string,
  name: string,
  icon: string,
  currency: string,
  createdAt: number,
  updatedAt: number,
  settingsJson?: string | null,
): Model {
  return database.get<Workplace>('workplaces').prepareCreate(row => {
    row._raw.id = id;
    row.name = name;
    row.icon = icon;
    row.defaultCurrencyCode = currency;
    if (settingsJson !== undefined) row.settingsJson = settingsJson ?? undefined;
    setTimestamps(row, { createdAt, updatedAt });
  });
}

export function prepareSyncedAccount(
  existing: Account | undefined,
  workplaceId: WorkplaceId,
  account: SyncAccountPayload,
): Account {
  return upsertRow(
    existing,
    'accounts',
    account.id,
    workplaceId,
    { createdAt: account.createdAt, updatedAt: account.updatedAt, deletedAt: account.deletedAt },
    row => {
      row.name = account.name;
      row.accountType = account.accountType as AccountType;
      row.accountSubtype = (account.accountSubtype ?? undefined) as AccountSubtype | undefined;
      row.currencyCode = account.currencyCode;
      row.parentAccountId = account.parentAccountId ?? undefined;
      row.description = account.description ?? undefined;
      row.icon = account.icon ?? undefined;
      row.color = account.color ?? undefined;
      row.orderNum = account.orderNum ?? undefined;
      row.reconciledAt = account.reconciledAt !== null ? new Date(account.reconciledAt) : undefined;
      row.archivedAt = account.archivedAt !== null ? new Date(account.archivedAt) : undefined;
    },
  );
}

export function prepareSyncedAccountMetadata(
  existing: AccountMetadata | undefined,
  workplaceId: WorkplaceId,
  accountId: AccountId,
  meta: SyncAccountMetadataEmbedded,
): AccountMetadata {
  return upsertRow(
    existing,
    'account_metadata',
    meta.id,
    workplaceId,
    { createdAt: meta.createdAt, updatedAt: meta.updatedAt },
    row => {
      rawOf(row).account_id = accountId;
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
  return upsertRow(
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
  return upsertRow(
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
  budgetId: string,
  scope: SyncBudgetScopeEmbedded,
): BudgetScope {
  return upsertRow(
    existing,
    'budget_scopes',
    scope.id,
    workplaceId,
    { createdAt: scope.createdAt, updatedAt: scope.updatedAt },
    row => {
      rawOf(row).budget_id = budgetId;
      rawOf(row).account_id = scope.accountId;
    },
  );
}

export function prepareSyncedPlannedPayment(
  existing: PlannedPayment | undefined,
  workplaceId: WorkplaceId,
  plan: SyncPlannedPaymentPayload,
): PlannedPayment {
  return upsertRow(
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
      row.toAccountId = (plan.toAccountId ?? undefined) as AccountId;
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
  journal: SyncJournalPayload,
): Journal {
  return upsertRow(
    existing,
    'journals',
    journal.id,
    workplaceId,
    { createdAt: journal.createdAt, updatedAt: journal.updatedAt, deletedAt: journal.deletedAt },
    row => {
      row.journalDate = journal.journalDate;
      row.description = journal.description ?? undefined;
      row.notes = journal.notes ?? undefined;
      row.currencyCode = journal.currencyCode;
      row.status = journal.status as JournalStatus;
      row.originalJournalId = journal.originalJournalId ?? undefined;
      row.reversingJournalId = journal.reversingJournalId ?? undefined;
      row.plannedPaymentId = journal.plannedPaymentId ?? undefined;
      row.totalAmount = journal.totalAmount;
      row.transactionCount = journal.transactionCount;
      row.displayType = journal.displayType as JournalDisplayType;
    },
  );
}

export function prepareSyncedTransaction(
  existing: Transaction | undefined,
  workplaceId: WorkplaceId,
  journalId: string,
  transaction: SyncTransactionEmbedded,
): Transaction {
  return upsertRow(
    existing,
    'transactions',
    transaction.id,
    workplaceId,
    {
      createdAt: transaction.createdAt,
      updatedAt: transaction.updatedAt,
      deletedAt: transaction.deletedAt,
    },
    row => {
      rawOf(row).journal_id = journalId;
      row.accountId = transaction.accountId;
      row.amount = transaction.amount;
      row.transactionType = transaction.transactionType as TransactionType;
      row.currencyCode = transaction.currencyCode;
      row.transactionDate = transaction.transactionDate;
      row.notes = transaction.notes ?? undefined;
      row.exchangeRate = transaction.exchangeRate ?? undefined;
    },
  );
}

export function prepareSyncedJournalMetadata(
  existing: JournalMetadata | undefined,
  workplaceId: WorkplaceId,
  journalId: string,
  meta: SyncJournalMetadataEmbedded,
): JournalMetadata {
  return upsertRow(
    existing,
    'journal_metadata',
    meta.id,
    workplaceId,
    { createdAt: meta.createdAt, updatedAt: meta.updatedAt },
    row => {
      rawOf(row).journal_id = journalId;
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
  return upsertRow(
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
  return upsertRow(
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
  return upsertRow(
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

export function prepareSyncedSettlement(
  existing: SettlementAllocation | undefined,
  workplaceId: WorkplaceId,
  allocation: SyncSettlementAllocationPayload,
): SettlementAllocation {
  return upsertRow(
    existing,
    'settlement_allocations',
    allocation.id,
    workplaceId,
    {
      createdAt: allocation.createdAt,
      updatedAt: allocation.updatedAt,
      deletedAt: allocation.deletedAt,
    },
    row => {
      rawOf(row).person_id = allocation.personId;
      rawOf(row).open_item_id = allocation.openItemId;
      rawOf(row).settlement_journal_id = allocation.settlementJournalId;
      rawOf(row).account_id = allocation.accountId;
      row.allocationKind = allocation.allocationKind;
      row.amount = allocation.amount;
      row.isActive = allocation.isActive;
    },
  );
}

export function prepareSyncedInboxRecord(
  existing: TransactionInboxRecord | undefined,
  workplaceId: WorkplaceId,
  inbox: SyncInboxRecordPayload,
): TransactionInboxRecord {
  return upsertRow(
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
    row.entityType = audit.payload.entityType as AuditEntityType;
    row.entityId = audit.payload.entityId;
    row.action = audit.payload.action as AuditAction;
    row.changes = audit.payload.changes;
    row.timestamp = audit.payload.timestamp;
    row.source = audit.payload.source;
    row.eventType = audit.payload.eventType;
    row.correlationId = audit.payload.correlationId;
    row.actingUserId = audit.actingUserId ?? null;
    row.originDeviceId = audit.originDeviceId ?? null;
    setTimestamps(row, { createdAt: audit.payload.createdAt });
  });
}

export function prepareSettingsFromPayload(
  existing: Workplace,
  payload: SyncWorkplaceSettingsPayload,
): Model {
  return prepareWorkplaceSettingsUpdate(existing, toProjectableSyncedSettings(payload));
}
