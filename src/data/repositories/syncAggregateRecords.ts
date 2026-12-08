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
import { parseFundingAccountIds } from '@/src/domain/budget/fundingAccountIds';
import { encodeSyncAuditEvent, encodeSyncRecordPayload } from '@/src/domain/sync/recordCodec';
import type { SyncRecordWrite } from '@/src/domain/sync/actions';
import {
  formatRecordKey,
  splitRecordKey,
  type SyncAuditEventPayload,
  type SyncRecordKey,
} from '@/src/domain/sync/keys';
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
  SyncPlannedPaymentPayload,
  SyncSettlementAllocationPayload,
  SyncTransactionEmbedded,
  SyncWorkplaceSettingsPayload,
} from '@/src/domain/sync/records';
import { hashLegacySmsFingerprint } from '@/src/domain/transaction-intelligence/smsFingerprintHash';
import type { WorkplaceId } from '@/src/types/ids';
import type { Model } from '@nozbe/watermelondb';
import {
  extractWorkplaceSettingsAccountDependencies,
  serializeSyncWorkplaceSettings,
  toProjectableSyncedSettings,
  type SyncedWorkplaceSettings,
} from './syncedWorkplaceSettings';

export function isRowSoftDeleted(row: { deletedAt?: Date | null } | undefined): boolean {
  return !row || row.deletedAt != null;
}

export function isHardDeleted(model: Model): boolean {
  return model._preparedState === 'destroyPermanently' || model._preparedState === 'markAsDeleted';
}

function epoch(value: Date | number | null | undefined): number | null {
  if (value == null) return null;
  const ms = value instanceof Date ? value.getTime() : value;
  return Number.isSafeInteger(ms) && ms >= 0 ? ms : null;
}

function requiredEpoch(value: Date | number, label: string): number {
  const ms = epoch(value);
  if (ms == null) throw new Error(`Missing ${label}`);
  return ms;
}

export function isEmailAuditChanges(raw: string): boolean {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return false;
    const row = parsed as { after?: { channel?: unknown }; before?: { channel?: unknown } };
    return row.after?.channel === 'email' || row.before?.channel === 'email';
  } catch {
    return false;
  }
}

export function serializeSyncAuditEvent(log: AuditLog): SyncAuditEventPayload {
  return encodeSyncAuditEvent({
    id: log.id,
    payload: {
      entityType: String(log.entityType),
      entityId: log.entityId,
      action: String(log.action),
      changes: log.changes,
      timestamp: log.timestamp,
      createdAt: requiredEpoch(log.createdAt, 'audit.createdAt'),
      source: log.source,
      eventType: log.eventType,
      correlationId: log.correlationId,
    },
    actingUserId: (log.actingUserId ?? null) as SyncAuditEventPayload['actingUserId'],
    originDeviceId: (log.originDeviceId ?? null) as SyncAuditEventPayload['originDeviceId'],
  });
}

function metadataEmbedded(metadata: AccountMetadata): SyncAccountMetadataEmbedded {
  return {
    id: metadata.id,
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
    createdAt: requiredEpoch(metadata.createdAt, 'accountMetadata.createdAt'),
    updatedAt: requiredEpoch(metadata.updatedAt, 'accountMetadata.updatedAt'),
  };
}

export function encodeWorkplaceRecord(workplace: Workplace) {
  return encodeSyncRecordPayload('workplace', {
    id: workplace.id,
    name: workplace.name,
    icon: workplace.icon,
    defaultCurrencyCode: workplace.defaultCurrencyCode,
    createdAt: requiredEpoch(workplace.createdAt, 'workplace.createdAt'),
    updatedAt: requiredEpoch(workplace.updatedAt, 'workplace.updatedAt'),
  });
}

export function encodeWorkplaceSettingsRecord(
  workplaceId: WorkplaceId,
  settings: SyncedWorkplaceSettings,
): SyncWorkplaceSettingsPayload {
  return encodeSyncRecordPayload(
    'workplace_settings',
    serializeSyncWorkplaceSettings(workplaceId, settings),
  );
}

export function encodeAccountRecord(
  account: Account,
  metadata: AccountMetadata | null,
): SyncAccountPayload {
  return encodeSyncRecordPayload('account', {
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
    reconciledAt: epoch(account.reconciledAt),
    archivedAt: epoch(account.archivedAt),
    createdAt: requiredEpoch(account.createdAt, 'account.createdAt'),
    updatedAt: requiredEpoch(account.updatedAt, 'account.updatedAt'),
    deletedAt: epoch(account.deletedAt),
    metadata: metadata ? metadataEmbedded(metadata) : null,
  });
}

export function encodeAccountMatcherRecord(matcher: AccountMatcher) {
  return encodeSyncRecordPayload('account_matcher', {
    id: matcher.id,
    workplaceId: matcher.workplaceId,
    accountId: matcher.accountId,
    definitionJson: matcher.definitionJson,
    conditionsKey: matcher.conditionsKey,
    isEnabled: matcher.isEnabled,
    provenance: matcher.provenance,
    createdAt: requiredEpoch(matcher.createdAt, 'accountMatcher.createdAt'),
    updatedAt: requiredEpoch(matcher.updatedAt, 'accountMatcher.updatedAt'),
  });
}

export function encodeBudgetRecord(
  budget: Budget,
  scopes: readonly BudgetScope[],
): SyncBudgetPayload {
  return encodeSyncRecordPayload('budget', {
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
    assetAccountIds: parseFundingAccountIds(budget.assetAccountIds),
    scopes: scopes.map((scope): SyncBudgetScopeEmbedded => ({
      id: scope.id,
      accountId: scope.accountId,
      createdAt: requiredEpoch(scope.createdAt, 'budgetScope.createdAt'),
      updatedAt: requiredEpoch(scope.updatedAt, 'budgetScope.updatedAt'),
    })),
    createdAt: requiredEpoch(budget.createdAt, 'budget.createdAt'),
    updatedAt: requiredEpoch(budget.updatedAt, 'budget.updatedAt'),
  });
}

export function encodePlannedPaymentRecord(
  payment: PlannedPayment,
  nextOccurrence = payment.nextOccurrence,
): SyncPlannedPaymentPayload {
  return encodeSyncRecordPayload('planned_payment', {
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
    nextOccurrence,
    status: payment.status,
    isAutoPost: payment.isAutoPost,
    recurrenceDay: payment.recurrenceDay ?? null,
    recurrenceMonth: payment.recurrenceMonth ?? null,
    createdAt: requiredEpoch(payment.createdAt, 'plannedPayment.createdAt'),
    updatedAt: requiredEpoch(payment.updatedAt, 'plannedPayment.updatedAt'),
    deletedAt: epoch(payment.deletedAt),
  });
}

function journalMetadataEmbedded(metadata: JournalMetadata): SyncJournalMetadataEmbedded {
  return {
    id: metadata.id,
    importSource: metadata.importSource === 'email' ? null : metadata.importSource,
    originalSmsId: metadata.originalSmsId ?? null,
    metadataJson: metadata.metadataJson ?? null,
    referenceNumber: metadata.referenceNumber ?? null,
    captureReviewState: metadata.captureReviewState ?? null,
    hasHistoricalSmsEvidence: metadata.hasHistoricalSmsEvidence ?? null,
    createdAt: requiredEpoch(metadata.createdAt, 'journalMetadata.createdAt'),
    updatedAt: requiredEpoch(metadata.updatedAt, 'journalMetadata.updatedAt'),
  };
}

function transactionEmbedded(transaction: Transaction): SyncTransactionEmbedded {
  return {
    id: transaction.id,
    accountId: transaction.accountId,
    amount: transaction.amount,
    transactionType: transaction.transactionType,
    currencyCode: transaction.currencyCode,
    transactionDate: transaction.transactionDate,
    notes: transaction.notes ?? null,
    exchangeRate: transaction.exchangeRate ?? null,
    createdAt: requiredEpoch(transaction.createdAt, 'transaction.createdAt'),
    updatedAt: requiredEpoch(transaction.updatedAt, 'transaction.updatedAt'),
    deletedAt: epoch(transaction.deletedAt),
  };
}

export function encodeJournalRecord(
  journal: Journal,
  transactions: readonly Transaction[],
  metadata: JournalMetadata | null,
): SyncJournalPayload {
  return encodeSyncRecordPayload('journal', {
    id: journal.id,
    workplaceId: journal.workplaceId,
    journalDate: journal.journalDate,
    description: journal.description ?? null,
    notes: journal.notes ?? null,
    currencyCode: journal.currencyCode,
    status: journal.status,
    originalJournalId: journal.originalJournalId ?? null,
    reversingJournalId: journal.reversingJournalId ?? null,
    plannedPaymentId: journal.plannedPaymentId ?? null,
    totalAmount: journal.totalAmount,
    transactionCount: journal.transactionCount,
    displayType: journal.displayType,
    createdAt: requiredEpoch(journal.createdAt, 'journal.createdAt'),
    updatedAt: requiredEpoch(journal.updatedAt, 'journal.updatedAt'),
    deletedAt: epoch(journal.deletedAt),
    transactions: transactions.map(transactionEmbedded),
    metadata: metadata ? journalMetadataEmbedded(metadata) : null,
  });
}

export function encodePersonRecord(person: Person) {
  return encodeSyncRecordPayload('person', {
    id: person.id,
    workplaceId: person.workplaceId,
    name: person.name,
    notes: person.notes ?? null,
    icon: person.icon ?? null,
    color: person.color ?? null,
    defaultCurrencyCode: person.defaultCurrencyCode ?? null,
    paymentHandle: person.paymentHandle ?? null,
    phone: person.phone ?? null,
    email: person.email ?? null,
    isPinned: person.isPinned ?? null,
    archivedAt: epoch(person.archivedAt),
    createdAt: requiredEpoch(person.createdAt, 'person.createdAt'),
    updatedAt: requiredEpoch(person.updatedAt, 'person.updatedAt'),
    deletedAt: epoch(person.deletedAt),
  });
}

export function encodePersonAccountRecord(link: PersonAccount) {
  return encodeSyncRecordPayload('person_account', {
    id: link.id,
    workplaceId: link.workplaceId,
    personId: link.personId,
    accountId: link.accountId,
    createdAt: requiredEpoch(link.createdAt, 'personAccount.createdAt'),
    updatedAt: requiredEpoch(link.updatedAt, 'personAccount.updatedAt'),
    deletedAt: epoch(link.deletedAt),
  });
}

export function encodeOpenItemRecord(item: OpenItem) {
  return encodeSyncRecordPayload('open_item', {
    id: item.id,
    workplaceId: item.workplaceId,
    personId: item.personId,
    originatingJournalId: item.originatingJournalId,
    accountId: item.accountId,
    direction: item.direction,
    originalAmount: item.originalAmount,
    currencyCode: item.currencyCode,
    createdAt: requiredEpoch(item.createdAt, 'openItem.createdAt'),
    updatedAt: requiredEpoch(item.updatedAt, 'openItem.updatedAt'),
    deletedAt: epoch(item.deletedAt),
  });
}

export function encodeSettlementRecord(allocation: SettlementAllocation) {
  return encodeSyncRecordPayload('settlement_allocation', {
    id: allocation.id,
    workplaceId: allocation.workplaceId,
    personId: allocation.personId,
    openItemId: allocation.openItemId,
    settlementJournalId: allocation.settlementJournalId,
    accountId: allocation.accountId,
    allocationKind: allocation.allocationKind,
    amount: allocation.amount,
    isActive: allocation.isActive,
    createdAt: requiredEpoch(allocation.createdAt, 'settlement.createdAt'),
    updatedAt: requiredEpoch(allocation.updatedAt, 'settlement.updatedAt'),
    deletedAt: epoch(allocation.deletedAt),
  });
}

export function encodeInboxRecord(record: TransactionInboxRecord): SyncInboxRecordPayload | null {
  if (record.channel !== 'sms' && record.channel !== 'voice') return null;
  return encodeSyncRecordPayload('inbox_record', {
    id: record.id,
    workplaceId: record.workplaceId,
    channel: record.channel,
    deviceSourceId: record.deviceSourceId,
    inputDate: record.inputDate,
    inputFingerprint:
      record.channel === 'sms'
        ? hashLegacySmsFingerprint(record.inputFingerprint)
        : record.inputFingerprint,
    parseStatus: record.parseStatus,
    parsedAmount: record.parsedAmount ?? null,
    parsedCurrencyCode: record.parsedCurrencyCode ?? null,
    parsedMerchant: record.parsedMerchant ?? null,
    parsedAccountSource: record.parsedAccountSource ?? null,
    referenceNumber: record.referenceNumber ?? null,
    direction: record.direction,
    processingStatus: record.processingStatus,
    linkedJournalId: record.linkedJournalId ?? null,
    duplicateJournalId: record.duplicateJournalId ?? null,
    duplicateConfidence: record.duplicateConfidence ?? null,
    parseConfidence: record.parseConfidence ?? null,
    parseReason: record.parseReason ?? null,
    metadataJson: record.metadataJson ?? null,
    firstSeenAt: record.firstSeenAt,
    lastScannedAt: record.lastScannedAt,
    processedAt: record.processedAt ?? null,
    createdAt: requiredEpoch(record.createdAt, 'inbox.createdAt'),
    updatedAt: requiredEpoch(record.updatedAt, 'inbox.updatedAt'),
  });
}

export function recordWrite(
  recordKey: SyncRecordKey,
  deleted: boolean,
  payload: SyncRecordWrite['payload'] | null,
  baseRevision: number | null = null,
): SyncRecordWrite {
  return { recordKey, baseRevision, deleted, payload } as SyncRecordWrite;
}

function keyFor(entityType: Parameters<typeof formatRecordKey>[0], id: string | null | undefined) {
  return id ? [formatRecordKey(entityType, id)] : [];
}

export function dependencyKeysForWrite(write: SyncRecordWrite): SyncRecordKey[] {
  const { entityType } = splitRecordKey(write.recordKey);
  switch (entityType) {
    case 'workplace':
    case 'person':
      return [];
    case 'workplace_settings':
      return extractWorkplaceSettingsAccountDependencies(
        toProjectableSyncedSettings(write.payload as SyncWorkplaceSettingsPayload),
      );
    case 'account': {
      const account = write.payload as SyncAccountPayload;
      return [
        ...keyFor('account', account.parentAccountId),
        ...keyFor('account', account.metadata?.payFromAccountId),
      ];
    }
    case 'account_matcher': {
      if (write.deleted) return [];
      return keyFor('account', (write.payload as SyncAccountMatcherPayload).accountId);
    }
    case 'budget': {
      const budget = write.payload as SyncBudgetPayload;
      return [
        ...budget.assetAccountIds.flatMap(id => keyFor('account', id)),
        ...budget.scopes.flatMap(scope => keyFor('account', scope.accountId)),
      ];
    }
    case 'planned_payment': {
      const plan = write.payload as SyncPlannedPaymentPayload;
      return [...keyFor('account', plan.fromAccountId), ...keyFor('account', plan.toAccountId)];
    }
    case 'journal': {
      const journal = write.payload as SyncJournalPayload;
      return [
        ...keyFor('journal', journal.originalJournalId),
        ...keyFor('journal', journal.reversingJournalId),
        ...keyFor('planned_payment', journal.plannedPaymentId),
        ...journal.transactions.flatMap(transaction => keyFor('account', transaction.accountId)),
      ];
    }
    case 'person_account': {
      const link = write.payload as SyncPersonAccountPayload;
      return [...keyFor('person', link.personId), ...keyFor('account', link.accountId)];
    }
    case 'open_item': {
      const item = write.payload as SyncOpenItemPayload;
      return [
        ...keyFor('person', item.personId),
        ...keyFor('journal', item.originatingJournalId),
        ...keyFor('account', item.accountId),
      ];
    }
    case 'settlement_allocation': {
      const allocation = write.payload as SyncSettlementAllocationPayload;
      return [
        ...keyFor('person', allocation.personId),
        ...keyFor('open_item', allocation.openItemId),
        ...keyFor('journal', allocation.settlementJournalId),
        ...keyFor('account', allocation.accountId),
      ];
    }
    case 'inbox_record': {
      const inbox = write.payload as SyncInboxRecordPayload;
      return [
        ...keyFor('journal', inbox.linkedJournalId),
        ...keyFor('journal', inbox.duplicateJournalId),
      ];
    }
    default: {
      const exhaustive: never = entityType;
      return exhaustive;
    }
  }
}
