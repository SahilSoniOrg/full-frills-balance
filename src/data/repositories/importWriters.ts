import { database } from '@/src/data/database/Database';
import Account from '@/src/data/models/Account';
import AccountMetadata from '@/src/data/models/AccountMetadata';
import AccountMatcher from '@/src/data/models/AccountMatcher';
import AuditLog from '@/src/data/models/AuditLog';
import BalanceSnapshot from '@/src/data/models/BalanceSnapshot';
import Budget from '@/src/data/models/Budget';
import BudgetScope from '@/src/data/models/BudgetScope';
import Journal from '@/src/data/models/Journal';
import JournalMetadata from '@/src/data/models/JournalMetadata';
import PlannedPayment from '@/src/data/models/PlannedPayment';
import Transaction from '@/src/data/models/Transaction';
import TransactionInboxRecord from '@/src/data/models/TransactionInboxRecord';
import Person from '@/src/data/models/Person';
import PersonAccount from '@/src/data/models/PersonAccount';
import OpenItem from '@/src/data/models/OpenItem';
import SettlementAllocation from '@/src/data/models/SettlementAllocation';
import {
  pickImportedSubtype,
  toAccountType,
  toAuditAction,
  toInboxParseStatus,
  toInboxProcessingStatus,
  toJournalStatus,
  toTransactionDirection,
  toTransactionType,
} from '@/src/data/repositories/importValueParsers';
import { applyJournalMetadataProjections } from '@/src/data/repositories/journal/journalMetadataProjections';
import type {
  BatchImportData,
  CanonicalAccount,
  CanonicalJournal,
  CanonicalTransaction,
} from '@/src/types/importContracts';
import type { AuditEntityType } from '@/src/types/enums';
import { PlannedPaymentInterval, PlannedPaymentStatus } from '@/src/types/enums';
import { TransactionChannel } from '@/src/types/domainJournal';
import { WorkplaceId } from '@/src/types/ids';
import { Collection, Model } from '@nozbe/watermelondb';
import { hashLegacySmsFingerprint } from '@/src/domain/transaction-intelligence/smsFingerprintHash';
import {
  sanitizeSmsAuditChanges,
  hashSmsMetadataFingerprints,
} from '@/src/domain/transaction-intelligence/smsPrivateMetadata';
import {
  normalizeBudgetIntervalN,
  normalizeBudgetIntervalType,
} from '@/src/domain/budget/budgetInterval';

type ImportPersistenceRaw = Record<string, unknown> & {
  id?: string;
  created_at?: number;
  updated_at?: number;
  deleted_at?: number | null;
  _status?: string;
};

function getImportPersistenceRaw(record: Model): ImportPersistenceRaw {
  return record._raw as ImportPersistenceRaw;
}

function setRecordTimestamps(
  record: Model,
  timestamps: { createdAt?: number; updatedAt?: number; deletedAt?: number | null },
): void {
  const raw = getImportPersistenceRaw(record);
  if (timestamps.createdAt !== undefined) raw.created_at = timestamps.createdAt;
  if (timestamps.updatedAt !== undefined) raw.updated_at = timestamps.updatedAt;
  if (timestamps.deletedAt !== undefined) raw.deleted_at = timestamps.deletedAt;
}

function setImportPersistenceRawField(record: Model, field: string, value: unknown): void {
  getImportPersistenceRaw(record)[field] = value;
}

export function prepareCoreImportRecords(
  workplaceId: WorkplaceId,
  collections: {
    accounts: Collection<Account>;
    journals: Collection<Journal>;
    transactions: Collection<Transaction>;
  },
  data: {
    accounts: CanonicalAccount[];
    journals: CanonicalJournal[];
    transactions: CanonicalTransaction[];
  },
): Model[] {
  const accountPrepares = data.accounts.map(account =>
    collections.accounts.prepareCreate(record => {
      record._raw.id = account.id;
      record.workplaceId = workplaceId;
      record.name = account.name;
      record.accountType = toAccountType(account.accountType);
      record.accountSubtype = pickImportedSubtype(account);
      record.currencyCode = account.currencyCode;
      record.parentAccountId = account.parentAccountId;
      record.description = account.description;
      record.icon = account.icon;
      record.color = account.color;
      record.orderNum = account.orderNum;
      if (account.reconciledAt !== undefined && account.reconciledAt !== null) {
        record.reconciledAt = new Date(account.reconciledAt);
      }
      if (account.archivedAt !== undefined && account.archivedAt !== null) {
        record.archivedAt = new Date(account.archivedAt);
      }
      record._raw._status = 'synced';
      setRecordTimestamps(record, {
        createdAt: account.createdAt,
        updatedAt: account.updatedAt,
        deletedAt: account.deletedAt,
      });
    }),
  );

  const journalPrepares = data.journals.map(journal =>
    collections.journals.prepareCreate(record => {
      record._raw.id = journal.id;
      record.workplaceId = workplaceId;
      record.journalDate = journal.journalDate;
      record.description = journal.description;
      record.notes = journal.notes;
      record.currencyCode = journal.currencyCode;
      record.status = toJournalStatus(journal.status);
      record.originalJournalId = journal.originalJournalId;
      record.reversingJournalId = journal.reversingJournalId;
      record.totalAmount = journal.totalAmount;
      record.transactionCount = journal.transactionCount;
      record.displayType = journal.displayType;
      if (journal.plannedPaymentId) record.plannedPaymentId = journal.plannedPaymentId;
      record._raw._status = 'synced';
      setRecordTimestamps(record, {
        createdAt: journal.createdAt,
        updatedAt: journal.updatedAt,
        deletedAt: journal.deletedAt,
      });
    }),
  );

  const transactionPrepares = data.transactions.map(transaction =>
    collections.transactions.prepareCreate(record => {
      record._raw.id = transaction.id;
      record.workplaceId = workplaceId;
      record.journalId = transaction.journalId;
      record.accountId = transaction.accountId;
      record.amount = transaction.amount;
      record.transactionType = toTransactionType(transaction.transactionType);
      record.currencyCode = transaction.currencyCode;
      record.transactionDate = transaction.transactionDate;
      record.notes = transaction.notes;
      record.exchangeRate = transaction.exchangeRate;
      record.runningBalance = transaction.runningBalance;
      record._raw._status = 'synced';
      setRecordTimestamps(record, {
        createdAt: transaction.createdAt,
        updatedAt: transaction.updatedAt,
        deletedAt: transaction.deletedAt,
      });
    }),
  );

  return [...accountPrepares, ...journalPrepares, ...transactionPrepares];
}

function readAuditPayloadFields(changes: string): {
  source?: string;
  eventType?: string;
  correlationId?: string;
} {
  try {
    const value: unknown = JSON.parse(changes);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
    const payload = value as Record<string, unknown>;
    const read = (key: string) => {
      const field = payload[key];
      return typeof field === 'string' ? field : undefined;
    };
    return {
      source: read('source'),
      eventType: read('eventType'),
      correlationId: read('correlationId'),
    };
  } catch {
    return {};
  }
}

export function prepareAuxiliaryImportRecords(
  workplaceId: WorkplaceId,
  data: BatchImportData,
): Model[] {
  const auditLogs = database.collections.get<AuditLog>('audit_logs');
  const budgets = database.collections.get<Budget>('budgets');
  const budgetScopes = database.collections.get<BudgetScope>('budget_scopes');
  const accountMetadata = database.collections.get<AccountMetadata>('account_metadata');
  const plannedPayments = database.collections.get<PlannedPayment>('planned_payments');
  const journalMetadata = database.collections.get<JournalMetadata>('journal_metadata');
  const accountMatchers = database.collections.get<AccountMatcher>('account_matchers');
  const inboxRecords = database.collections.get<TransactionInboxRecord>(
    'transaction_inbox_records',
  );
  const balanceSnapshots = database.collections.get<BalanceSnapshot>('balance_snapshots');
  const people = database.collections.get<Person>('people');
  const personAccounts = database.collections.get<PersonAccount>('person_accounts');
  const openItems = database.collections.get<OpenItem>('open_items');
  const settlementAllocations =
    database.collections.get<SettlementAllocation>('settlement_allocations');

  const peoplePrepares = (data.people ?? []).map(x =>
    people.prepareCreate(r => {
      r._raw.id = x.id;
      r.workplaceId = workplaceId;
      r.name = x.name;
      r.icon = x.icon as Person['icon'];
      r.notes = x.notes;
      r.color = x.color;
      r.defaultCurrencyCode = x.defaultCurrencyCode;
      r.paymentHandle = x.paymentHandle;
      r.phone = x.phone;
      r.email = x.email;
      r.isPinned = x.isPinned;
      r.archivedAt = x.archivedAt == null ? undefined : new Date(x.archivedAt);
      r._raw._status = 'synced';
      setRecordTimestamps(r, {
        createdAt: x.createdAt,
        updatedAt: x.updatedAt,
        deletedAt: x.deletedAt,
      });
    }),
  );
  const personAccountPrepares = (data.personAccounts ?? []).map(x =>
    personAccounts.prepareCreate(r => {
      r._raw.id = x.id;
      r.workplaceId = workplaceId;
      setImportPersistenceRawField(r, 'person_id', x.personId);
      setImportPersistenceRawField(r, 'account_id', x.accountId);
      r._raw._status = 'synced';
      setRecordTimestamps(r, {
        createdAt: x.createdAt,
        updatedAt: x.updatedAt,
        deletedAt: x.deletedAt,
      });
    }),
  );
  const openItemPrepares = (data.openItems ?? []).map(x =>
    openItems.prepareCreate(r => {
      r._raw.id = x.id;
      r.workplaceId = workplaceId;
      setImportPersistenceRawField(r, 'person_id', x.personId);
      setImportPersistenceRawField(r, 'originating_journal_id', x.originatingJournalId);
      setImportPersistenceRawField(r, 'account_id', x.accountId);
      r.direction = x.direction;
      r.originalAmount = x.originalAmount;
      r.currencyCode = x.currencyCode;
      r._raw._status = 'synced';
      setRecordTimestamps(r, {
        createdAt: x.createdAt,
        updatedAt: x.updatedAt,
        deletedAt: x.deletedAt,
      });
    }),
  );
  const settlementAllocationPrepares = (data.settlementAllocations ?? []).map(x =>
    settlementAllocations.prepareCreate(r => {
      r._raw.id = x.id;
      r.workplaceId = workplaceId;
      setImportPersistenceRawField(r, 'person_id', x.personId);
      setImportPersistenceRawField(r, 'open_item_id', x.openItemId);
      setImportPersistenceRawField(r, 'settlement_journal_id', x.settlementJournalId);
      setImportPersistenceRawField(r, 'account_id', x.accountId);
      r.allocationKind = x.allocationKind;
      r.amount = x.amount;
      r.isActive = x.isActive;
      r._raw._status = 'synced';
      setRecordTimestamps(r, {
        createdAt: x.createdAt,
        updatedAt: x.updatedAt,
        deletedAt: x.deletedAt,
      });
    }),
  );

  const auditLogPrepares = (data.auditLogs || []).map(log =>
    auditLogs.prepareCreate(record => {
      const entityType = String(log.entityType).toLowerCase() as AuditEntityType;
      record._raw.id = log.id;
      record.workplaceId = workplaceId;
      record.entityType = entityType;
      record.entityId =
        entityType === 'workplace' || entityType === 'workplace_settings'
          ? workplaceId
          : log.entityId;
      record.action = toAuditAction(log.action);
      record.changes = sanitizeSmsAuditChanges(log.changes) ?? log.changes;
      record.timestamp = log.timestamp;
      const auditPayload = readAuditPayloadFields(log.changes);
      record.source = auditPayload.source ?? 'app';
      record.eventType = auditPayload.eventType ?? `${entityType}.${log.action.toLowerCase()}`;
      record.correlationId = auditPayload.correlationId ?? null;
      record.actingUserId = log.actingUserId ?? null;
      record.originDeviceId = log.originDeviceId ?? null;
      record._raw._status = 'synced';
      setRecordTimestamps(record, { createdAt: log.createdAt });
    }),
  );

  const budgetPrepares = (data.budgets || []).map(budget =>
    budgets.prepareCreate(record => {
      record._raw.id = budget.id;
      record.workplaceId = workplaceId;
      record.name = budget.name;
      record.amount = budget.amount;
      record.currencyCode = budget.currencyCode;
      record.startMonth = budget.startMonth;
      record.intervalType = normalizeBudgetIntervalType(budget.intervalType);
      record.intervalN = normalizeBudgetIntervalN(budget.intervalN);
      if (budget.startDate !== undefined && budget.startDate !== null)
        record.startDate = budget.startDate;
      if (budget.recurrenceDay !== undefined) record.recurrenceDay = budget.recurrenceDay;
      if (budget.recurrenceMonth !== undefined) record.recurrenceMonth = budget.recurrenceMonth;
      if (budget.assetAccountIds) record.assetAccountIds = budget.assetAccountIds;
      record.active = budget.active;
      record._raw._status = 'synced';
      setRecordTimestamps(record, { createdAt: budget.createdAt, updatedAt: budget.updatedAt });
    }),
  );

  const budgetScopePrepares = (data.budgetScopes || []).map(scope =>
    budgetScopes.prepareCreate(record => {
      record._raw.id = scope.id;
      record.workplaceId = workplaceId;
      setImportPersistenceRawField(record, 'budget_id', scope.budgetId);
      setImportPersistenceRawField(record, 'account_id', scope.accountId);
      record._raw._status = 'synced';
      setRecordTimestamps(record, { createdAt: scope.createdAt, updatedAt: scope.updatedAt });
    }),
  );

  const accountMetadataPrepares = (data.accountMetadata || []).map(metadata =>
    accountMetadata.prepareCreate(record => {
      record._raw.id = metadata.id;
      record.workplaceId = workplaceId;
      setImportPersistenceRawField(record, 'account_id', metadata.accountId);
      record.statementDay = metadata.statementDay;
      record.dueDay = metadata.dueDay;
      record.minimumPaymentAmount = metadata.minimumPaymentAmount;
      record.minimumBalanceAmount = metadata.minimumBalanceAmount;
      record.creditLimitAmount = metadata.creditLimitAmount;
      record.aprBps = metadata.aprBps;
      record.emiDay = metadata.emiDay;
      record.loanTenureMonths = metadata.loanTenureMonths;
      record.autopayEnabled = metadata.autopayEnabled;
      record.gracePeriodDays = metadata.gracePeriodDays;
      if (metadata.payFromAccountId) record.payFromAccountId = metadata.payFromAccountId;
      if (metadata.minPaymentOnly !== undefined) record.minPaymentOnly = metadata.minPaymentOnly;
      if (metadata.minimumPaymentPercent !== undefined) {
        record.minimumPaymentPercent = metadata.minimumPaymentPercent;
      }
      record.notes = metadata.notes;
      record._raw._status = 'synced';
      setRecordTimestamps(record, { createdAt: metadata.createdAt, updatedAt: metadata.updatedAt });
    }),
  );

  const plannedPaymentPrepares = (data.plannedPayments || []).map(payment =>
    plannedPayments.prepareCreate(record => {
      record._raw.id = payment.id;
      record.workplaceId = workplaceId;
      record.name = payment.name;
      record.description = payment.description;
      record.amount = payment.amount;
      record.currencyCode = payment.currencyCode;
      record.fxMode = payment.fxMode;
      record.destinationAmount = payment.destinationAmount;
      record.fromAccountId = payment.fromAccountId;
      record.toAccountId = payment.toAccountId;
      record.intervalN = payment.intervalN;
      record.intervalType = payment.intervalType as PlannedPaymentInterval;
      record.startDate = payment.startDate;
      record.endDate = payment.endDate;
      record.nextOccurrence = payment.nextOccurrence;
      record.status = payment.status as PlannedPaymentStatus;
      record.isAutoPost = payment.isAutoPost;
      record.recurrenceDay = payment.recurrenceDay;
      record.recurrenceMonth = payment.recurrenceMonth;
      record._raw._status = 'synced';
      setRecordTimestamps(record, {
        createdAt: payment.createdAt,
        updatedAt: payment.updatedAt,
        deletedAt: payment.deletedAt,
      });
    }),
  );

  const journalMetadataPrepares = (data.journalMetadata || []).map(metadata =>
    journalMetadata.prepareCreate(record => {
      record._raw.id = metadata.id;
      record.workplaceId = workplaceId;
      setImportPersistenceRawField(record, 'journal_id', metadata.journalId);
      record.importSource = metadata.importSource;
      record.originalSmsId = metadata.originalSmsId;
      record.originalSmsSender = metadata.originalSmsSender;
      record.originalSmsBody = metadata.originalSmsBody;
      record.metadataJson = hashSmsMetadataFingerprints(metadata.metadataJson);
      applyJournalMetadataProjections(record);
      record._raw._status = 'synced';
      setRecordTimestamps(record, { createdAt: metadata.createdAt, updatedAt: metadata.updatedAt });
    }),
  );

  // Retired automation rows in old canonical payloads are intentionally ignored.

  const inboxPrepares = (data.transactionInboxRecords || []).map(inbox =>
    inboxRecords.prepareCreate(record => {
      record._raw.id = inbox.id;
      record.workplaceId = workplaceId;
      record.channel = inbox.channel as TransactionChannel;
      record.deviceSourceId = inbox.deviceSourceId;
      const isSms = inbox.channel === 'sms';
      const processingStatus = toInboxProcessingStatus(inbox.processingStatus);
      record.senderAddress = inbox.senderAddress;
      record.rawBody = inbox.rawBody;
      record.inputDate = inbox.inputDate;
      record.inputFingerprint = isSms
        ? hashLegacySmsFingerprint(inbox.inputFingerprint)
        : inbox.inputFingerprint;
      record.parseStatus = toInboxParseStatus(inbox.parseStatus);
      record.parsedAmount = inbox.parsedAmount;
      record.parsedCurrencyCode = inbox.parsedCurrencyCode;
      record.parsedMerchant = inbox.parsedMerchant;
      record.parsedAccountSource = inbox.parsedAccountSource;
      record.referenceNumber = inbox.referenceNumber;
      record.direction = toTransactionDirection(inbox.direction);
      record.processingStatus = processingStatus;
      record.linkedJournalId = inbox.linkedJournalId;
      record.duplicateJournalId = inbox.duplicateJournalId;
      record.duplicateConfidence = inbox.duplicateConfidence;
      record.parseConfidence = inbox.parseConfidence;
      record.parseReason = inbox.parseReason;
      record.metadataJson = hashSmsMetadataFingerprints(inbox.metadataJson);
      record.firstSeenAt = inbox.firstSeenAt;
      record.lastScannedAt = inbox.lastScannedAt;
      record.processedAt = inbox.processedAt;
      record._raw._status = 'synced';
      setRecordTimestamps(record, { createdAt: inbox.createdAt, updatedAt: inbox.updatedAt });
    }),
  );

  const balanceSnapshotPrepares = (data.balanceSnapshots || []).map(snapshot =>
    balanceSnapshots.prepareCreate(record => {
      record._raw.id = snapshot.id;
      record.workplaceId = workplaceId;
      setImportPersistenceRawField(record, 'account_id', snapshot.accountId);
      setImportPersistenceRawField(record, 'transaction_id', snapshot.transactionId);
      record.transactionDate = snapshot.transactionDate;
      record.absoluteBalance = snapshot.absoluteBalance;
      record.transactionCount = snapshot.transactionCount;
      record._raw._status = 'synced';
      setRecordTimestamps(record, { createdAt: snapshot.createdAt, updatedAt: snapshot.updatedAt });
    }),
  );

  const accountMatcherPrepares = (data.accountMatchers || []).map(matcher =>
    accountMatchers.prepareCreate(record => {
      record._raw.id = matcher.id;
      record.workplaceId = workplaceId;
      record.accountId = matcher.accountId;
      record.definitionJson = matcher.definitionJson;
      record.conditionsKey = matcher.conditionsKey;
      record.isEnabled = matcher.isEnabled;
      record.provenance = matcher.provenance;
      record._raw._status = 'synced';
      setRecordTimestamps(record, { createdAt: matcher.createdAt, updatedAt: matcher.updatedAt });
    }),
  );

  return [
    ...peoplePrepares,
    ...personAccountPrepares,
    ...openItemPrepares,
    ...settlementAllocationPrepares,
    ...auditLogPrepares,
    ...budgetPrepares,
    ...budgetScopePrepares,
    ...accountMetadataPrepares,
    ...plannedPaymentPrepares,
    ...journalMetadataPrepares,
    ...accountMatcherPrepares,
    ...inboxPrepares,
    ...balanceSnapshotPrepares,
  ];
}
