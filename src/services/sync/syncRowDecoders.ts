import { parseCategoryDefaults } from '@/src/domain/transaction-intelligence/categoryDefaults';
import type {
  SyncAccountMatcherPayload,
  SyncAccountMetadataPayload,
  SyncAccountPayload,
  SyncBudgetPayload,
  SyncBudgetScopePayload,
  SyncPlannedPaymentPayload,
} from '@/src/services/sync/accountSyncPayload';
import type { SyncWorkplaceSnapshotPayload } from '@/src/services/sync/syncSnapshotTypes';
import { SyncContractValidationError } from '@/src/services/sync/contracts';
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
import { isRecord } from '@/src/services/sync/payloadUtils';
import type { SyncWorkplacePayload } from '@/src/services/sync/workplaceSyncPayload';
import type { SyncWorkplaceSettingsPayload } from '@/src/services/sync/workplaceSettingsSyncPayload';
import { isValidIconName } from '@/src/types/domainIcons';
import {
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
import {
  asAccountId,
  asBudgetId,
  asJournalId,
  asOpenItemId,
  asPersonAccountId,
  asPersonId,
  asPlannedPaymentId,
  asSettlementAllocationId,
  asTransactionId,
  asWorkplaceId,
} from '@/src/types/ids';

function record(value: unknown, label: string): Record<string, unknown> {
  if (!isRecord(value)) throw new SyncContractValidationError(`Expected object for ${label}`);
  return value;
}

function string(value: unknown, label: string): string {
  if (typeof value !== 'string')
    throw new SyncContractValidationError(`Expected string for ${label}`);
  return value;
}

function id(value: unknown, label: string): string {
  const result = string(value, label);
  if (!result.trim().length)
    throw new SyncContractValidationError(`Expected nonempty ID for ${label}`);
  return result;
}

function number(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new SyncContractValidationError(`Expected finite number for ${label}`);
  }
  return value;
}

function timestamp(value: unknown, label: string): number {
  const result = number(value, label);
  if (!Number.isSafeInteger(result) || result < 0) {
    throw new SyncContractValidationError(`Expected nonnegative integer for ${label}`);
  }
  return result;
}

function nullable<T>(
  value: unknown,
  label: string,
  parse: (value: unknown, label: string) => T,
): T | null {
  return value == null ? null : parse(value, label);
}

function oneOf<T extends string>(value: unknown, label: string, values: readonly T[]): T {
  const match = values.find(item => item === value);
  if (match === undefined) throw new SyncContractValidationError(`Invalid value for ${label}`);
  return match;
}

export function decodeSyncWorkplace(value: unknown): SyncWorkplacePayload {
  const r = record(value, 'workplace');
  return {
    id: asWorkplaceId(id(r.id, 'workplace.id')),
    name: string(r.name, 'workplace.name'),
    icon: string(r.icon, 'workplace.icon'),
    defaultCurrencyCode: string(r.defaultCurrencyCode, 'workplace.defaultCurrencyCode'),
    createdAt: timestamp(r.createdAt, 'workplace.createdAt'),
    updatedAt: timestamp(r.updatedAt, 'workplace.updatedAt'),
  };
}

export function decodeSyncAccount(value: unknown): SyncAccountPayload {
  const r = record(value, 'account');
  const parent = nullable(r.parentAccountId, 'account.parentAccountId', id);
  return {
    id: asAccountId(id(r.id, 'account.id')),
    workplaceId: asWorkplaceId(id(r.workplaceId, 'account.workplaceId')),
    name: string(r.name, 'account.name'),
    accountType: oneOf(r.accountType, 'account.accountType', Object.values(AccountType)),
    accountSubtype: nullable(r.accountSubtype, 'account.accountSubtype', (v, l) =>
      oneOf(v, l, Object.values(AccountSubtype)),
    ),
    currencyCode: string(r.currencyCode, 'account.currencyCode'),
    parentAccountId: parent === null ? null : asAccountId(parent),
    description: nullable(r.description, 'account.description', string),
    icon: nullable(r.icon, 'account.icon', string),
    color: nullable(r.color, 'account.color', string),
    orderNum: nullable(r.orderNum, 'account.orderNum', number),
    reconciledAt: nullable(r.reconciledAt, 'account.reconciledAt', timestamp),
    archivedAt: nullable(r.archivedAt, 'account.archivedAt', timestamp),
    createdAt: timestamp(r.createdAt, 'account.createdAt'),
    updatedAt: timestamp(r.updatedAt, 'account.updatedAt'),
    deletedAt: nullable(r.deletedAt, 'account.deletedAt', timestamp),
  };
}

export function decodeSyncJournal(value: unknown): SyncJournalPayload {
  const r = record(value, 'journal');
  const original = nullable(r.originalJournalId, 'journal.originalJournalId', id);
  const reversing = nullable(r.reversingJournalId, 'journal.reversingJournalId', id);
  const planned = nullable(r.plannedPaymentId, 'journal.plannedPaymentId', id);
  return {
    id: asJournalId(id(r.id, 'journal.id')),
    workplaceId: asWorkplaceId(id(r.workplaceId, 'journal.workplaceId')),
    journalDate: timestamp(r.journalDate, 'journal.journalDate'),
    description: nullable(r.description, 'journal.description', string),
    notes: nullable(r.notes, 'journal.notes', string),
    currencyCode: string(r.currencyCode, 'journal.currencyCode'),
    status: oneOf(r.status, 'journal.status', [
      JournalStatus.POSTED,
      JournalStatus.REVERSED,
      JournalStatus.PLANNED,
      JournalStatus.SKIPPED,
      JournalStatus.PAUSED,
    ]),
    originalJournalId: original === null ? null : asJournalId(original),
    reversingJournalId: reversing === null ? null : asJournalId(reversing),
    plannedPaymentId: planned === null ? null : asPlannedPaymentId(planned),
    totalAmount: number(r.totalAmount, 'journal.totalAmount'),
    transactionCount: timestamp(r.transactionCount, 'journal.transactionCount'),
    displayType: oneOf(r.displayType, 'journal.displayType', Object.values(JournalDisplayType)),
    createdAt: timestamp(r.createdAt, 'journal.createdAt'),
    updatedAt: timestamp(r.updatedAt, 'journal.updatedAt'),
    deletedAt: nullable(r.deletedAt, 'journal.deletedAt', timestamp),
  };
}

export function decodeSyncTransaction(value: unknown): SyncTransactionPayload {
  const r = record(value, 'transaction');
  return {
    id: asTransactionId(id(r.id, 'transaction.id')),
    workplaceId: asWorkplaceId(id(r.workplaceId, 'transaction.workplaceId')),
    journalId: asJournalId(id(r.journalId, 'transaction.journalId')),
    accountId: asAccountId(id(r.accountId, 'transaction.accountId')),
    amount: number(r.amount, 'transaction.amount'),
    transactionType: oneOf(
      r.transactionType,
      'transaction.transactionType',
      Object.values(TransactionType),
    ),
    currencyCode: string(r.currencyCode, 'transaction.currencyCode'),
    transactionDate: timestamp(r.transactionDate, 'transaction.transactionDate'),
    notes: nullable(r.notes, 'transaction.notes', string),
    exchangeRate: nullable(r.exchangeRate, 'transaction.exchangeRate', number),
    createdAt: timestamp(r.createdAt, 'transaction.createdAt'),
    updatedAt: timestamp(r.updatedAt, 'transaction.updatedAt'),
    deletedAt: nullable(r.deletedAt, 'transaction.deletedAt', timestamp),
  };
}

function boolean(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean')
    throw new SyncContractValidationError(`Expected boolean for ${label}`);
  return value;
}

function array<T>(
  value: unknown,
  label: string,
  decode: (value: unknown, label: string) => T,
): T[] {
  if (!Array.isArray(value)) throw new SyncContractValidationError(`Expected array for ${label}`);
  return value.map((entry, index) => decode(entry, `${label}[${index}]`));
}

function accountId(value: unknown, label: string) {
  return asAccountId(id(value, label));
}

function journalId(value: unknown, label: string) {
  return asJournalId(id(value, label));
}

export function decodeSyncAccountMetadata(value: unknown): SyncAccountMetadataPayload {
  const r = record(value, 'accountMetadata');
  return {
    id: id(r.id, 'accountMetadata.id'),
    workplaceId: asWorkplaceId(id(r.workplaceId, 'accountMetadata.workplaceId')),
    accountId: accountId(r.accountId, 'accountMetadata.accountId'),
    statementDay: nullable(r.statementDay, 'accountMetadata.statementDay', number),
    dueDay: nullable(r.dueDay, 'accountMetadata.dueDay', number),
    minimumPaymentAmount: nullable(
      r.minimumPaymentAmount,
      'accountMetadata.minimumPaymentAmount',
      number,
    ),
    minimumBalanceAmount: nullable(
      r.minimumBalanceAmount,
      'accountMetadata.minimumBalanceAmount',
      number,
    ),
    creditLimitAmount: nullable(r.creditLimitAmount, 'accountMetadata.creditLimitAmount', number),
    aprBps: nullable(r.aprBps, 'accountMetadata.aprBps', number),
    emiDay: nullable(r.emiDay, 'accountMetadata.emiDay', number),
    loanTenureMonths: nullable(r.loanTenureMonths, 'accountMetadata.loanTenureMonths', number),
    autopayEnabled: nullable(r.autopayEnabled, 'accountMetadata.autopayEnabled', boolean),
    gracePeriodDays: nullable(r.gracePeriodDays, 'accountMetadata.gracePeriodDays', number),
    payFromAccountId: nullable(r.payFromAccountId, 'accountMetadata.payFromAccountId', accountId),
    minPaymentOnly: nullable(r.minPaymentOnly, 'accountMetadata.minPaymentOnly', boolean),
    minimumPaymentPercent: nullable(
      r.minimumPaymentPercent,
      'accountMetadata.minimumPaymentPercent',
      number,
    ),
    notes: nullable(r.notes, 'accountMetadata.notes', string),
    createdAt: timestamp(r.createdAt, 'accountMetadata.createdAt'),
    updatedAt: timestamp(r.updatedAt, 'accountMetadata.updatedAt'),
  };
}

export function decodeSyncAccountMatcher(value: unknown): SyncAccountMatcherPayload {
  const r = record(value, 'accountMatcher');
  return {
    id: id(r.id, 'accountMatcher.id'),
    workplaceId: asWorkplaceId(id(r.workplaceId, 'accountMatcher.workplaceId')),
    accountId: accountId(r.accountId, 'accountMatcher.accountId'),
    definitionJson: string(r.definitionJson, 'accountMatcher.definitionJson'),
    conditionsKey: string(r.conditionsKey, 'accountMatcher.conditionsKey'),
    isEnabled: boolean(r.isEnabled, 'accountMatcher.isEnabled'),
    provenance: string(r.provenance, 'accountMatcher.provenance'),
    createdAt: timestamp(r.createdAt, 'accountMatcher.createdAt'),
    updatedAt: timestamp(r.updatedAt, 'accountMatcher.updatedAt'),
  };
}

export function decodeSyncBudget(value: unknown): SyncBudgetPayload {
  const r = record(value, 'budget');
  return {
    id: asBudgetId(id(r.id, 'budget.id')),
    workplaceId: asWorkplaceId(id(r.workplaceId, 'budget.workplaceId')),
    name: string(r.name, 'budget.name'),
    amount: number(r.amount, 'budget.amount'),
    currencyCode: string(r.currencyCode, 'budget.currencyCode'),
    startMonth: string(r.startMonth, 'budget.startMonth'),
    intervalType: string(r.intervalType, 'budget.intervalType'),
    intervalN: number(r.intervalN, 'budget.intervalN'),
    startDate: nullable(r.startDate, 'budget.startDate', timestamp),
    recurrenceDay: nullable(r.recurrenceDay, 'budget.recurrenceDay', number),
    recurrenceMonth: nullable(r.recurrenceMonth, 'budget.recurrenceMonth', number),
    active: boolean(r.active, 'budget.active'),
    assetAccountIds: array(r.assetAccountIds, 'budget.assetAccountIds', accountId),
    createdAt: timestamp(r.createdAt, 'budget.createdAt'),
    updatedAt: timestamp(r.updatedAt, 'budget.updatedAt'),
  };
}

export function decodeSyncBudgetScope(value: unknown): SyncBudgetScopePayload {
  const r = record(value, 'budgetScope');
  return {
    id: id(r.id, 'budgetScope.id'),
    workplaceId: asWorkplaceId(id(r.workplaceId, 'budgetScope.workplaceId')),
    budgetId: asBudgetId(id(r.budgetId, 'budgetScope.budgetId')),
    accountId: accountId(r.accountId, 'budgetScope.accountId'),
    createdAt: timestamp(r.createdAt, 'budgetScope.createdAt'),
    updatedAt: timestamp(r.updatedAt, 'budgetScope.updatedAt'),
  };
}

export function decodeSyncPlannedPayment(value: unknown): SyncPlannedPaymentPayload {
  const r = record(value, 'plannedPayment');
  return {
    id: asPlannedPaymentId(id(r.id, 'plannedPayment.id')),
    workplaceId: asWorkplaceId(id(r.workplaceId, 'plannedPayment.workplaceId')),
    name: string(r.name, 'plannedPayment.name'),
    description: nullable(r.description, 'plannedPayment.description', string),
    amount: number(r.amount, 'plannedPayment.amount'),
    currencyCode: string(r.currencyCode, 'plannedPayment.currencyCode'),
    fxMode: nullable(r.fxMode, 'plannedPayment.fxMode', (v, l) =>
      oneOf(v, l, ['automatic', 'fixed', 'manual']),
    ),
    destinationAmount: nullable(r.destinationAmount, 'plannedPayment.destinationAmount', number),
    fromAccountId: accountId(r.fromAccountId, 'plannedPayment.fromAccountId'),
    toAccountId: nullable(r.toAccountId, 'plannedPayment.toAccountId', accountId),
    intervalN: number(r.intervalN, 'plannedPayment.intervalN'),
    intervalType: oneOf(
      r.intervalType,
      'plannedPayment.intervalType',
      Object.values(PlannedPaymentInterval),
    ),
    startDate: timestamp(r.startDate, 'plannedPayment.startDate'),
    endDate: nullable(r.endDate, 'plannedPayment.endDate', timestamp),
    nextOccurrence: timestamp(r.nextOccurrence, 'plannedPayment.nextOccurrence'),
    status: oneOf(r.status, 'plannedPayment.status', Object.values(PlannedPaymentStatus)),
    isAutoPost: boolean(r.isAutoPost, 'plannedPayment.isAutoPost'),
    recurrenceDay: nullable(r.recurrenceDay, 'plannedPayment.recurrenceDay', number),
    recurrenceMonth: nullable(r.recurrenceMonth, 'plannedPayment.recurrenceMonth', number),
    createdAt: timestamp(r.createdAt, 'plannedPayment.createdAt'),
    updatedAt: timestamp(r.updatedAt, 'plannedPayment.updatedAt'),
    deletedAt: nullable(r.deletedAt, 'plannedPayment.deletedAt', timestamp),
  };
}

export function decodeSyncJournalMetadata(value: unknown): SyncJournalMetadataPayload {
  const r = record(value, 'journalMetadata');
  return {
    id: id(r.id, 'journalMetadata.id'),
    workplaceId: asWorkplaceId(id(r.workplaceId, 'journalMetadata.workplaceId')),
    journalId: journalId(r.journalId, 'journalMetadata.journalId'),
    importSource: nullable(r.importSource, 'journalMetadata.importSource', string),
    originalSmsId: nullable(r.originalSmsId, 'journalMetadata.originalSmsId', string),
    metadataJson: nullable(r.metadataJson, 'journalMetadata.metadataJson', string),
    referenceNumber: nullable(r.referenceNumber, 'journalMetadata.referenceNumber', string),
    captureReviewState: nullable(
      r.captureReviewState,
      'journalMetadata.captureReviewState',
      string,
    ),
    hasHistoricalSmsEvidence: nullable(
      r.hasHistoricalSmsEvidence,
      'journalMetadata.hasHistoricalSmsEvidence',
      boolean,
    ),
    createdAt: timestamp(r.createdAt, 'journalMetadata.createdAt'),
    updatedAt: timestamp(r.updatedAt, 'journalMetadata.updatedAt'),
  };
}

export function decodeSyncPerson(value: unknown): SyncPersonPayload {
  const r = record(value, 'person');
  const icon = nullable(r.icon, 'person.icon', string);
  return {
    id: asPersonId(id(r.id, 'person.id')),
    workplaceId: asWorkplaceId(id(r.workplaceId, 'person.workplaceId')),
    name: string(r.name, 'person.name'),
    notes: nullable(r.notes, 'person.notes', string),
    icon: isValidIconName(icon) ? icon : null,
    color: nullable(r.color, 'person.color', string),
    defaultCurrencyCode: nullable(r.defaultCurrencyCode, 'person.defaultCurrencyCode', string),
    paymentHandle: nullable(r.paymentHandle, 'person.paymentHandle', string),
    phone: nullable(r.phone, 'person.phone', string),
    email: nullable(r.email, 'person.email', string),
    isPinned: nullable(r.isPinned, 'person.isPinned', boolean),
    archivedAt: nullable(r.archivedAt, 'person.archivedAt', timestamp),
    createdAt: timestamp(r.createdAt, 'person.createdAt'),
    updatedAt: timestamp(r.updatedAt, 'person.updatedAt'),
    deletedAt: nullable(r.deletedAt, 'person.deletedAt', timestamp),
  };
}

export function decodeSyncPersonAccount(value: unknown): SyncPersonAccountPayload {
  const r = record(value, 'personAccount');
  return {
    id: asPersonAccountId(id(r.id, 'personAccount.id')),
    workplaceId: asWorkplaceId(id(r.workplaceId, 'personAccount.workplaceId')),
    personId: asPersonId(id(r.personId, 'personAccount.personId')),
    accountId: accountId(r.accountId, 'personAccount.accountId'),
    createdAt: timestamp(r.createdAt, 'personAccount.createdAt'),
    updatedAt: timestamp(r.updatedAt, 'personAccount.updatedAt'),
    deletedAt: nullable(r.deletedAt, 'personAccount.deletedAt', timestamp),
  };
}

export function decodeSyncOpenItem(value: unknown): SyncOpenItemPayload {
  const r = record(value, 'openItem');
  return {
    id: asOpenItemId(id(r.id, 'openItem.id')),
    workplaceId: asWorkplaceId(id(r.workplaceId, 'openItem.workplaceId')),
    personId: asPersonId(id(r.personId, 'openItem.personId')),
    originatingJournalId: journalId(r.originatingJournalId, 'openItem.originatingJournalId'),
    accountId: accountId(r.accountId, 'openItem.accountId'),
    direction: oneOf(r.direction, 'openItem.direction', ['receivable', 'payable']),
    originalAmount: number(r.originalAmount, 'openItem.originalAmount'),
    currencyCode: string(r.currencyCode, 'openItem.currencyCode'),
    createdAt: timestamp(r.createdAt, 'openItem.createdAt'),
    updatedAt: timestamp(r.updatedAt, 'openItem.updatedAt'),
    deletedAt: nullable(r.deletedAt, 'openItem.deletedAt', timestamp),
  };
}

export function decodeSyncSettlementAllocation(value: unknown): SyncSettlementAllocationPayload {
  const r = record(value, 'settlementAllocation');
  return {
    id: asSettlementAllocationId(id(r.id, 'settlementAllocation.id')),
    workplaceId: asWorkplaceId(id(r.workplaceId, 'settlementAllocation.workplaceId')),
    personId: asPersonId(id(r.personId, 'settlementAllocation.personId')),
    openItemId: asOpenItemId(id(r.openItemId, 'settlementAllocation.openItemId')),
    settlementJournalId: journalId(
      r.settlementJournalId,
      'settlementAllocation.settlementJournalId',
    ),
    accountId: accountId(r.accountId, 'settlementAllocation.accountId'),
    allocationKind: oneOf(r.allocationKind, 'settlementAllocation.allocationKind', [
      'repayment',
      'write_off',
      'auto_settle',
    ]),
    amount: number(r.amount, 'settlementAllocation.amount'),
    isActive: boolean(r.isActive, 'settlementAllocation.isActive'),
    createdAt: timestamp(r.createdAt, 'settlementAllocation.createdAt'),
    updatedAt: timestamp(r.updatedAt, 'settlementAllocation.updatedAt'),
    deletedAt: nullable(r.deletedAt, 'settlementAllocation.deletedAt', timestamp),
  };
}

export function decodeSyncInboxRecord(value: unknown): SyncInboxRecordPayload {
  const r = record(value, 'inboxRecord');
  return {
    id: id(r.id, 'inboxRecord.id'),
    workplaceId: asWorkplaceId(id(r.workplaceId, 'inboxRecord.workplaceId')),
    channel: oneOf(r.channel, 'inboxRecord.channel', ['sms', 'voice']),
    deviceSourceId: string(r.deviceSourceId, 'inboxRecord.deviceSourceId'),
    inputDate: timestamp(r.inputDate, 'inboxRecord.inputDate'),
    inputFingerprint: string(r.inputFingerprint, 'inboxRecord.inputFingerprint'),
    parseStatus: oneOf(r.parseStatus, 'inboxRecord.parseStatus', Object.values(InboxParseStatus)),
    parsedAmount: nullable(r.parsedAmount, 'inboxRecord.parsedAmount', number),
    parsedCurrencyCode: nullable(r.parsedCurrencyCode, 'inboxRecord.parsedCurrencyCode', string),
    parsedMerchant: nullable(r.parsedMerchant, 'inboxRecord.parsedMerchant', string),
    parsedAccountSource: nullable(r.parsedAccountSource, 'inboxRecord.parsedAccountSource', string),
    referenceNumber: nullable(r.referenceNumber, 'inboxRecord.referenceNumber', string),
    direction: oneOf(r.direction, 'inboxRecord.direction', Object.values(TransactionDirection)),
    processingStatus: oneOf(
      r.processingStatus,
      'inboxRecord.processingStatus',
      Object.values(InboxProcessingStatus),
    ),
    linkedJournalId: nullable(r.linkedJournalId, 'inboxRecord.linkedJournalId', journalId),
    duplicateJournalId: nullable(r.duplicateJournalId, 'inboxRecord.duplicateJournalId', journalId),
    duplicateConfidence: nullable(r.duplicateConfidence, 'inboxRecord.duplicateConfidence', number),
    parseConfidence: nullable(r.parseConfidence, 'inboxRecord.parseConfidence', number),
    parseReason: nullable(r.parseReason, 'inboxRecord.parseReason', string),
    metadataJson: nullable(r.metadataJson, 'inboxRecord.metadataJson', string),
    firstSeenAt: timestamp(r.firstSeenAt, 'inboxRecord.firstSeenAt'),
    lastScannedAt: timestamp(r.lastScannedAt, 'inboxRecord.lastScannedAt'),
    processedAt: nullable(r.processedAt, 'inboxRecord.processedAt', timestamp),
    createdAt: timestamp(r.createdAt, 'inboxRecord.createdAt'),
    updatedAt: timestamp(r.updatedAt, 'inboxRecord.updatedAt'),
  };
}

export function decodeSyncAuditEvent(value: unknown): SyncAuditEventPayload {
  const r = record(value, 'auditEvent');
  return {
    id: id(r.id, 'auditEvent.id'),
    workplaceId: asWorkplaceId(id(r.workplaceId, 'auditEvent.workplaceId')),
    entityType: string(r.entityType, 'auditEvent.entityType'),
    entityId: id(r.entityId, 'auditEvent.entityId'),
    action: string(r.action, 'auditEvent.action'),
    changes: string(r.changes, 'auditEvent.changes'),
    timestamp: timestamp(r.timestamp, 'auditEvent.timestamp'),
    createdAt: timestamp(r.createdAt, 'auditEvent.createdAt'),
    source: nullable(r.source, 'auditEvent.source', string),
    eventType: nullable(r.eventType, 'auditEvent.eventType', string),
    correlationId: nullable(r.correlationId, 'auditEvent.correlationId', string),
  };
}

export function decodeSyncJournalPatch(value: unknown) {
  const r = record(value, 'journal patch');
  return {
    id: journalId(r.id, 'journal.id'),
    status:
      r.status === undefined
        ? undefined
        : oneOf(r.status, 'journal.status', Object.values(JournalStatus)),
    deletedAt:
      r.deletedAt === undefined ? undefined : nullable(r.deletedAt, 'journal.deletedAt', timestamp),
    updatedAt: r.updatedAt === undefined ? undefined : timestamp(r.updatedAt, 'journal.updatedAt'),
  };
}

export function decodeSyncInboxPatch(value: unknown) {
  const r = record(value, 'inbox patch');
  return {
    id: id(r.id, 'inboxRecord.id'),
    processingStatus: oneOf(
      r.processingStatus,
      'inboxRecord.processingStatus',
      Object.values(InboxProcessingStatus),
    ),
    linkedJournalId: nullable(r.linkedJournalId, 'inboxRecord.linkedJournalId', journalId),
    updatedAt: timestamp(r.updatedAt, 'inboxRecord.updatedAt'),
  };
}

export function decodeSyncWorkplaceSettings(value: unknown): SyncWorkplaceSettingsPayload {
  const r = record(value, 'workplace settings');
  const capture =
    r.automaticTransactionCapture == null
      ? null
      : record(r.automaticTransactionCapture, 'automaticTransactionCapture');
  return {
    workplaceId: asWorkplaceId(id(r.workplaceId, 'workplaceSettings.workplaceId')),
    autoSettlePeopleBalances: boolean(r.autoSettlePeopleBalances, 'autoSettlePeopleBalances'),
    automaticTransactionCapture: capture && {
      enabled: boolean(capture.enabled, 'automaticTransactionCapture.enabled'),
      ...(capture.enabledAt !== undefined
        ? { enabledAt: timestamp(capture.enabledAt, 'automaticTransactionCapture.enabledAt') }
        : {}),
      uncategorizedAccountIds: Object.fromEntries(
        Object.entries(record(capture.uncategorizedAccountIds, 'uncategorizedAccountIds')).map(
          ([key, value]) => [key, accountId(value, `uncategorizedAccountIds.${key}`)],
        ),
      ),
    },
    openCaptureMerchants: array(r.openCaptureMerchants, 'openCaptureMerchants', string),
    captureDescriptionDefaults: Object.fromEntries(
      Object.entries(record(r.captureDescriptionDefaults, 'captureDescriptionDefaults')).map(
        ([key, value]) => [key, string(value, `captureDescriptionDefaults.${key}`)],
      ),
    ),
    captureCategoryDefaults: parseCategoryDefaults(r.captureCategoryDefaults),
    dismissedPatternIds: array(r.dismissedPatternIds, 'dismissedPatternIds', string),
    accountMatcherSuppressions: array(
      r.accountMatcherSuppressions,
      'accountMatcherSuppressions',
      (value, label) => {
        const row = record(value, label);
        return {
          accountId: accountId(row.accountId, `${label}.accountId`),
          conditionsKey: string(row.conditionsKey, `${label}.conditionsKey`),
          reason: oneOf(row.reason, `${label}.reason`, ['dismissed', 'forgotten']),
        };
      },
    ),
    safeToSpendDays: number(r.safeToSpendDays, 'safeToSpendDays'),
  };
}

export function decodeSyncSnapshot(value: unknown): SyncWorkplaceSnapshotPayload {
  const r = record(value, 'snapshot');
  return {
    workplace: decodeSyncWorkplace(r.workplace),
    workplaceSettings: decodeSyncWorkplaceSettings(r.workplaceSettings),
    accounts: array(r.accounts, 'accounts', decodeSyncAccount),
    accountMetadata: array(r.accountMetadata, 'accountMetadata', decodeSyncAccountMetadata),
    accountMatchers: array(r.accountMatchers, 'accountMatchers', decodeSyncAccountMatcher),
    budgets: array(r.budgets, 'budgets', decodeSyncBudget),
    budgetScopes: array(r.budgetScopes, 'budgetScopes', decodeSyncBudgetScope),
    plannedPayments: array(r.plannedPayments, 'plannedPayments', decodeSyncPlannedPayment),
    journals: array(r.journals, 'journals', decodeSyncJournal),
    transactions: array(r.transactions, 'transactions', decodeSyncTransaction),
    journalMetadata: array(r.journalMetadata, 'journalMetadata', decodeSyncJournalMetadata),
    people: array(r.people, 'people', decodeSyncPerson),
    personAccounts: array(r.personAccounts, 'personAccounts', decodeSyncPersonAccount),
    openItems: array(r.openItems, 'openItems', decodeSyncOpenItem),
    settlementAllocations: array(
      r.settlementAllocations,
      'settlementAllocations',
      decodeSyncSettlementAllocation,
    ),
    transactionInboxRecords: array(
      r.transactionInboxRecords,
      'transactionInboxRecords',
      decodeSyncInboxRecord,
    ),
    auditLogs: array(r.auditLogs, 'auditLogs', decodeSyncAuditEvent),
  };
}
