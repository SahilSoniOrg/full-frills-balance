import { hashLegacySmsFingerprint } from '@/src/domain/transaction-intelligence/smsFingerprintHash';
import type { SyncAuditEventPayload } from '@/src/services/sync/outboxContracts';
import type {
  InboxParseStatus,
  InboxProcessingStatus,
  JournalDisplayType,
  JournalStatus,
  PlannedPaymentStatus,
  TransactionDirection,
  TransactionType,
} from '@/src/types/enums';
import type {
  AccountId,
  JournalId,
  OpenItemId,
  PersonId,
  PlannedPaymentId,
  SettlementAllocationId,
  TransactionId,
  WorkplaceId,
} from '@/src/types/ids';

export const EXCLUDED_RAW_SYNC_KEYS_NORMALIZED = new Set([
  'rawsmsbody',
  'rawsmssender',
  'originalsmsbody',
  'originalsmssender',
  'rawbody',
  'senderaddress',
  'emailsubject',
  'emailbody',
  'rawemail',
  'rawemailbody',
  'emailsender',
  'body',
  'message',
  'messagebody',
  'smsbody',
  'smssender',
  'sender',
  'gmailmessageid',
  'gmailthreadid',
  'gmailhistoryid',
  'internetmessageid',
  'emailrecognition',
]);

export function isExcludedRawSyncKey(key: string): boolean {
  return EXCLUDED_RAW_SYNC_KEYS_NORMALIZED.has(key.replace(/[_-]/g, '').toLowerCase());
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

export interface SyncJournalUpsertPayload {
  journal: SyncJournalPayload;
  transactions: SyncTransactionPayload[];
  journalMetadata: SyncJournalMetadataPayload | null;
  openItems: SyncOpenItemPayload[];
  settlementAllocations: SyncSettlementAllocationPayload[];
  inboxRecords: SyncInboxRecordPayload[];
}

export interface SyncJournalReversePayload {
  originalJournal: SyncJournalPayload;
  reversingJournal: SyncJournalPayload;
  transactions: SyncTransactionPayload[];
  journalMetadata: SyncJournalMetadataPayload | null;
  openItems: SyncOpenItemPayload[];
  settlementAllocations: SyncSettlementAllocationPayload[];
}

export interface SyncJournalMergePayload {
  journal: SyncJournalPayload;
  transactions: SyncTransactionPayload[];
  journalMetadata: SyncJournalMetadataPayload | null;
  sourceJournals: SyncJournalPayload[];
  retargetedMetadata: SyncJournalMetadataPayload[];
  inboxRecords: SyncInboxRecordPayload[];
  openItems: SyncOpenItemPayload[];
  settlementAllocations: SyncSettlementAllocationPayload[];
}

export interface SyncJournalPlanAttachPayload {
  captureJournal: SyncJournalPayload;
  transactions: SyncTransactionPayload[];
  journalMetadata: SyncJournalMetadataPayload | null;
  retiredPlannedJournal: SyncJournalPayload;
  openItems: SyncOpenItemPayload[];
  settlementAllocations: SyncSettlementAllocationPayload[];
}

export interface SyncJournalUndoPlanAttachPayload {
  captureJournal: SyncJournalPayload;
  transactions: SyncTransactionPayload[];
  journalMetadata: SyncJournalMetadataPayload | null;
  restoredPlannedJournal: SyncJournalPayload;
  openItems: SyncOpenItemPayload[];
  settlementAllocations: SyncSettlementAllocationPayload[];
}

export interface SyncJournalDeletePayload {
  journals: SyncJournalPayload[];
  transactions: SyncTransactionPayload[];
  openItems: SyncOpenItemPayload[];
  settlementAllocations: SyncSettlementAllocationPayload[];
}

export interface SyncJournalRecoverPayload {
  journals: SyncJournalPayload[];
  transactions: SyncTransactionPayload[];
  openItems: SyncOpenItemPayload[];
  settlementAllocations: SyncSettlementAllocationPayload[];
}

export interface SyncJournalStatusUpdatePayload {
  journals: SyncJournalPayload[];
}

export interface SyncPlannedPaymentCursorPayload {
  id: PlannedPaymentId;
  workplaceId: WorkplaceId;
  nextOccurrence: number;
  status: PlannedPaymentStatus;
  updatedAt: number;
}

export interface SyncPlannedPaymentOccurrenceSettlePayload {
  plannedPaymentId: PlannedPaymentId;
  occurrenceDay: number;
  journal: SyncJournalPayload | null;
  retiredPlannedJournal: SyncJournalPayload | null;
  additionalSkippedJournals?: SyncJournalPayload[];
  transactions: SyncTransactionPayload[];
  journalMetadata: SyncJournalMetadataPayload | null;
  openItems: SyncOpenItemPayload[];
  settlementAllocations: SyncSettlementAllocationPayload[];
  inboxRecords: SyncInboxRecordPayload[];
  plannedPayment: SyncPlannedPaymentCursorPayload | null;
}

export interface JournalRecordSource {
  id: JournalId;
  workplaceId: WorkplaceId;
  journalDate: number;
  description?: string | null;
  notes?: string | null;
  currencyCode: string;
  status: JournalStatus;
  originalJournalId?: JournalId | null;
  reversingJournalId?: JournalId | null;
  plannedPaymentId?: PlannedPaymentId | null;
  totalAmount: number;
  transactionCount: number;
  displayType: JournalDisplayType;
  createdAt: Date | number;
  updatedAt: Date | number;
  deletedAt?: Date | number | null;
}

export interface TransactionRecordSource {
  id: TransactionId;
  workplaceId: WorkplaceId;
  journalId: JournalId;
  accountId: AccountId;
  amount: number;
  transactionType: TransactionType;
  currencyCode: string;
  transactionDate: number;
  notes?: string | null;
  exchangeRate?: number | null;
  createdAt: Date | number;
  updatedAt: Date | number;
  deletedAt?: Date | number | null;
}

export interface JournalMetadataRecordSource {
  id: string;
  workplaceId: WorkplaceId;
  journalId: JournalId;
  importSource: string;
  originalSmsId?: string | null;
  metadataJson?: string | null;
  referenceNumber?: string | null;
  captureReviewState?: string | null;
  hasHistoricalSmsEvidence?: boolean | null;
  createdAt: Date | number;
  updatedAt: Date | number;
}

export interface OpenItemRecordSource {
  id: OpenItemId;
  workplaceId: WorkplaceId;
  personId: PersonId;
  originatingJournalId: JournalId;
  accountId: AccountId;
  direction: 'receivable' | 'payable';
  originalAmount: number;
  currencyCode: string;
  createdAt: Date | number;
  updatedAt: Date | number;
  deletedAt?: Date | number | null;
}

export interface SettlementAllocationRecordSource {
  id: SettlementAllocationId;
  workplaceId: WorkplaceId;
  personId: PersonId;
  openItemId: OpenItemId;
  settlementJournalId: JournalId;
  accountId: AccountId;
  allocationKind: 'repayment' | 'write_off' | 'auto_settle';
  amount: number;
  isActive: boolean;
  createdAt: Date | number;
  updatedAt: Date | number;
  deletedAt?: Date | number | null;
}

export interface InboxRecordSource {
  id: string;
  workplaceId: WorkplaceId;
  channel: string;
  deviceSourceId: string;
  inputDate: number;
  inputFingerprint: string;
  parseStatus: InboxParseStatus;
  parsedAmount?: number | null;
  parsedCurrencyCode?: string | null;
  parsedMerchant?: string | null;
  parsedAccountSource?: string | null;
  referenceNumber?: string | null;
  direction: TransactionDirection;
  processingStatus: InboxProcessingStatus;
  linkedJournalId?: JournalId | null;
  duplicateJournalId?: JournalId | null;
  duplicateConfidence?: number | null;
  parseConfidence?: number | null;
  parseReason?: string | null;
  metadataJson?: string | null;
  firstSeenAt: number;
  lastScannedAt: number;
  processedAt?: number | null;
  createdAt: Date | number;
  updatedAt: Date | number;
}

export interface AuditLogRecordSource {
  id: string;
  workplaceId: WorkplaceId;
  entityType: string;
  entityId: string;
  action: string;
  changes: string;
  timestamp: number;
  createdAt: Date | number;
  source?: string | null;
  eventType?: string | null;
  correlationId?: string | null;
}

export interface PlannedPaymentCursorRecordSource {
  id: PlannedPaymentId;
  workplaceId: WorkplaceId;
  nextOccurrence: number;
  status: PlannedPaymentStatus;
  updatedAt: Date | number;
}

function normalizedKey(key: string): string {
  return key.replace(/[_-]/g, '').toLowerCase();
}

function toEpochMs(value: Date | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  return typeof value === 'number' ? value : value.getTime();
}

function requiredEpochMs(value: Date | number | null | undefined, fallback: number): number {
  return toEpochMs(value) ?? fallback;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function scrubCaptureSources(sources: unknown): unknown {
  if (!Array.isArray(sources)) return scrubSyncValue(sources);
  const filtered: unknown[] = [];
  for (const item of sources) {
    if (isRecord(item) && item.channel === 'email') continue;
    const scrubbed = scrubSyncValue(item);
    if (isRecord(scrubbed) && typeof scrubbed.fingerprint === 'string') {
      scrubbed.fingerprint = hashLegacySmsFingerprint(scrubbed.fingerprint);
    }
    filtered.push(scrubbed);
  }
  return filtered;
}

function scrubSyncValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(scrubSyncValue);
  if (!isRecord(value)) return value;

  const cleaned: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    const norm = normalizedKey(key);
    if (EXCLUDED_RAW_SYNC_KEYS_NORMALIZED.has(norm)) continue;
    if (norm === 'importsource' && entry === 'email') {
      cleaned[key] = null;
    } else if (norm === 'smsfingerprint' && typeof entry === 'string') {
      cleaned[key] = hashLegacySmsFingerprint(entry);
    } else if (
      (norm === 'metadatajson' || norm === 'capturemetadatajson') &&
      typeof entry === 'string'
    ) {
      cleaned[key] = sanitizeSyncMetadataJson(entry);
    } else if (norm === 'transactioncapture' && isRecord(entry)) {
      const captureCleaned = scrubSyncValue(entry);
      if (isRecord(captureCleaned) && 'sources' in captureCleaned) {
        captureCleaned.sources = scrubCaptureSources(captureCleaned.sources);
      }
      cleaned[key] = captureCleaned;
    } else {
      cleaned[key] = scrubSyncValue(entry);
    }
  }
  return cleaned;
}

/** Strips excluded raw SMS/email fields and email capture sources from metadata JSON. */
export function sanitizeSyncMetadataJson(raw?: string | null): string | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return JSON.stringify(scrubSyncValue(parsed));
  } catch {
    return null;
  }
}

/** Strips excluded raw SMS/email fields from audit changes while preserving actor provenance. */
export function sanitizeSyncAuditChanges(raw: string): string {
  try {
    const parsed: unknown = JSON.parse(raw);
    return JSON.stringify(scrubSyncValue(parsed));
  } catch {
    return '{}';
  }
}

export function isEmailAuditChanges(raw: string): boolean {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return false;
    const after = isRecord(parsed.after) ? parsed.after : null;
    const before = isRecord(parsed.before) ? parsed.before : null;
    return after?.channel === 'email' || before?.channel === 'email';
  } catch {
    return false;
  }
}

export function serializeSyncJournal(
  journal: JournalRecordSource,
  fallbackNow = Date.now(),
): SyncJournalPayload {
  return {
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
    createdAt: requiredEpochMs(journal.createdAt, fallbackNow),
    updatedAt: requiredEpochMs(journal.updatedAt, fallbackNow),
    deletedAt: toEpochMs(journal.deletedAt),
  };
}

export function serializeSyncTransaction(
  tx: TransactionRecordSource,
  fallbackNow = Date.now(),
): SyncTransactionPayload {
  return {
    id: tx.id,
    workplaceId: tx.workplaceId,
    journalId: tx.journalId,
    accountId: tx.accountId,
    amount: tx.amount,
    transactionType: tx.transactionType,
    currencyCode: tx.currencyCode,
    transactionDate: tx.transactionDate,
    notes: tx.notes ?? null,
    exchangeRate: tx.exchangeRate ?? null,
    createdAt: requiredEpochMs(tx.createdAt, fallbackNow),
    updatedAt: requiredEpochMs(tx.updatedAt, fallbackNow),
    deletedAt: toEpochMs(tx.deletedAt),
  };
}

export function serializeSyncJournalMetadata(
  metadata: JournalMetadataRecordSource,
  fallbackNow = Date.now(),
): SyncJournalMetadataPayload {
  return {
    id: metadata.id,
    workplaceId: metadata.workplaceId,
    journalId: metadata.journalId,
    importSource: metadata.importSource === 'email' ? null : metadata.importSource,
    originalSmsId: metadata.originalSmsId ?? null,
    metadataJson: sanitizeSyncMetadataJson(metadata.metadataJson),
    referenceNumber: metadata.referenceNumber ?? null,
    captureReviewState: metadata.captureReviewState ?? null,
    hasHistoricalSmsEvidence: metadata.hasHistoricalSmsEvidence ?? null,
    createdAt: requiredEpochMs(metadata.createdAt, fallbackNow),
    updatedAt: requiredEpochMs(metadata.updatedAt, fallbackNow),
  };
}

export function serializeSyncPlannedPaymentCursor(
  payment: PlannedPaymentCursorRecordSource,
  fallbackNow = Date.now(),
): SyncPlannedPaymentCursorPayload {
  return {
    id: payment.id,
    workplaceId: payment.workplaceId,
    nextOccurrence: payment.nextOccurrence,
    status: payment.status,
    updatedAt: requiredEpochMs(payment.updatedAt, fallbackNow),
  };
}

export function serializeSyncOpenItem(
  item: OpenItemRecordSource,
  fallbackNow = Date.now(),
): SyncOpenItemPayload {
  return {
    id: item.id,
    workplaceId: item.workplaceId,
    personId: item.personId,
    originatingJournalId: item.originatingJournalId,
    accountId: item.accountId,
    direction: item.direction,
    originalAmount: item.originalAmount,
    currencyCode: item.currencyCode,
    createdAt: requiredEpochMs(item.createdAt, fallbackNow),
    updatedAt: requiredEpochMs(item.updatedAt, fallbackNow),
    deletedAt: toEpochMs(item.deletedAt),
  };
}

export function serializeSyncSettlementAllocation(
  allocation: SettlementAllocationRecordSource,
  fallbackNow = Date.now(),
): SyncSettlementAllocationPayload {
  return {
    id: allocation.id,
    workplaceId: allocation.workplaceId,
    personId: allocation.personId,
    openItemId: allocation.openItemId,
    settlementJournalId: allocation.settlementJournalId,
    accountId: allocation.accountId,
    allocationKind: allocation.allocationKind,
    amount: allocation.amount,
    isActive: allocation.isActive,
    createdAt: requiredEpochMs(allocation.createdAt, fallbackNow),
    updatedAt: requiredEpochMs(allocation.updatedAt, fallbackNow),
    deletedAt: toEpochMs(allocation.deletedAt),
  };
}

/** Serializes an SMS or voice inbox row without raw content; excludes email rows completely. */
export function serializeSyncInboxRecord(
  record: InboxRecordSource,
  fallbackNow = Date.now(),
): SyncInboxRecordPayload | null {
  if (record.channel !== 'sms' && record.channel !== 'voice') return null;
  return {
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
    metadataJson: sanitizeSyncMetadataJson(record.metadataJson),
    firstSeenAt: record.firstSeenAt,
    lastScannedAt: record.lastScannedAt,
    processedAt: record.processedAt ?? null,
    createdAt: requiredEpochMs(record.createdAt, fallbackNow),
    updatedAt: requiredEpochMs(record.updatedAt, fallbackNow),
  };
}

export function serializeSyncAuditEvent(
  log: AuditLogRecordSource,
  fallbackNow = Date.now(),
): SyncAuditEventPayload {
  return {
    id: log.id,
    workplaceId: log.workplaceId,
    entityType: log.entityType,
    entityId: log.entityId,
    action: log.action,
    changes: sanitizeSyncAuditChanges(log.changes),
    timestamp: log.timestamp,
    createdAt: requiredEpochMs(log.createdAt, fallbackNow),
    source: log.source ?? null,
    eventType: log.eventType ?? null,
    correlationId: log.correlationId ?? null,
  };
}
