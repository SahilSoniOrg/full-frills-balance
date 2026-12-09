import { z } from 'zod';
import { parseCategoryDefaults } from '@/src/domain/transaction-intelligence/categoryDefaults';
import { hashLegacySmsFingerprint } from '@/src/domain/transaction-intelligence/smsFingerprintHash';
import {
  isPrivateMetadataKey,
  mapRecordTree,
  SCRUB_RECURSE,
  SCRUB_SKIP,
} from '@/src/domain/transaction-intelligence/smsPrivateMetadata';
import type { AutomaticTransactionCapturePreferences } from '@/src/types/syncedWorkplacePreferences';
import {
  AccountSubtype,
  AccountType,
  JournalDisplayType,
  JournalStatus,
  PlannedPaymentInterval,
  PlannedPaymentStatus,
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
import {
  isRecord,
  zBrandedId,
  zFiniteNumber,
  zNonEmptyString,
  zNonNegativeInt,
  zTimestamp,
} from './wire';
import type { SyncRecordEntityType } from './keys';

function scrubSyncValue(value: unknown): unknown {
  return mapRecordTree(value, (key, entry, normalizedKey) => {
    if (isPrivateMetadataKey(key)) return SCRUB_SKIP;
    if (normalizedKey === 'importsource' && entry === 'email') return null;
    if (normalizedKey === 'smsfingerprint' && typeof entry === 'string') {
      return hashLegacySmsFingerprint(entry);
    }
    if (
      (normalizedKey === 'metadatajson' || normalizedKey === 'capturemetadatajson') &&
      typeof entry === 'string'
    ) {
      return scrubMetadataJson(entry);
    }
    if (normalizedKey === 'transactioncapture' && isRecord(entry)) {
      const cleaned = scrubSyncValue(entry);
      if (isRecord(cleaned) && 'sources' in cleaned) {
        cleaned.sources = scrubCaptureSources(cleaned.sources);
      }
      return cleaned;
    }
    return SCRUB_RECURSE;
  });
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

function scrubMetadataJson(raw: string): string | null {
  try {
    return JSON.stringify(scrubSyncValue(JSON.parse(raw)));
  } catch {
    return null;
  }
}

function sanitizeSyncAuditChanges(raw: string): string {
  try {
    return JSON.stringify(scrubSyncValue(JSON.parse(raw)));
  } catch {
    return '{}';
  }
}

const zAccountId = zBrandedId(asAccountId);
const zBudgetId = zBrandedId(asBudgetId);
const zJournalId = zBrandedId(asJournalId);
const zOpenItemId = zBrandedId(asOpenItemId);
const zPersonAccountId = zBrandedId(asPersonAccountId);
const zPersonId = zBrandedId(asPersonId);
const zPlannedPaymentId = zBrandedId(asPlannedPaymentId);
const zSettlementAllocationId = zBrandedId(asSettlementAllocationId);
const zTransactionId = zBrandedId(asTransactionId);
const zWorkplaceIdRef = zBrandedId(asWorkplaceId);

const zMetadataJson = z
  .string()
  .nullable()
  .transform(value => (value == null || value === '' ? null : scrubMetadataJson(value)));

const zAccountMetadata = z.object({
  id: zNonEmptyString,
  statementDay: zFiniteNumber.nullable(),
  dueDay: zFiniteNumber.nullable(),
  minimumPaymentAmount: zFiniteNumber.nullable(),
  minimumBalanceAmount: zFiniteNumber.nullable(),
  creditLimitAmount: zFiniteNumber.nullable(),
  aprBps: zFiniteNumber.nullable(),
  emiDay: zFiniteNumber.nullable(),
  loanTenureMonths: zFiniteNumber.nullable(),
  autopayEnabled: z.boolean().nullable(),
  gracePeriodDays: zFiniteNumber.nullable(),
  payFromAccountId: zAccountId.nullable(),
  minPaymentOnly: z.boolean().nullable(),
  minimumPaymentPercent: zFiniteNumber.nullable(),
  notes: z.string().nullable(),
  createdAt: zTimestamp,
  updatedAt: zTimestamp,
});

const zBudgetScope = z.object({
  id: zNonEmptyString,
  accountId: zAccountId,
  createdAt: zTimestamp,
  updatedAt: zTimestamp,
});

const zTransaction = z.object({
  id: zTransactionId,
  accountId: zAccountId,
  amount: zFiniteNumber,
  transactionType: z.enum(TransactionType),
  currencyCode: z.string(),
  transactionDate: zTimestamp,
  notes: z.string().nullable(),
  exchangeRate: zFiniteNumber.nullable(),
  createdAt: zTimestamp,
  updatedAt: zTimestamp,
  deletedAt: zTimestamp.nullable(),
});

const zJournalMetadata = z.object({
  id: zNonEmptyString,
  importSource: z
    .string()
    .nullable()
    .transform(value => (value === 'email' ? null : value)),
  originalSmsId: z.string().nullable(),
  metadataJson: zMetadataJson,
  referenceNumber: z.string().nullable(),
  captureReviewState: z.string().nullable(),
  hasHistoricalSmsEvidence: z.boolean().nullable(),
  createdAt: zTimestamp,
  updatedAt: zTimestamp,
});

const zCapturePreferences = z
  .object({
    enabled: z.boolean(),
    enabledAt: zFiniteNumber.optional(),
    uncategorizedAccountIds: z.record(z.string(), zAccountId),
  })
  .transform(
    ({ enabled, enabledAt, uncategorizedAccountIds }): AutomaticTransactionCapturePreferences => ({
      enabled,
      ...(enabledAt === undefined ? {} : { enabledAt }),
      uncategorizedAccountIds,
    }),
  );

const zAccountMatcherSuppression = z.object({
  accountId: zAccountId,
  conditionsKey: z.string(),
  reason: z.enum(['dismissed', 'forgotten']),
});

export const SYNC_RECORD_PAYLOAD_SCHEMAS = {
  workplace: z.object({
    id: zWorkplaceIdRef,
    name: z.string(),
    icon: z.string(),
    defaultCurrencyCode: z.string(),
    createdAt: zTimestamp,
    updatedAt: zTimestamp,
  }),
  workplace_settings: z.object({
    workplaceId: zWorkplaceIdRef,
    autoSettlePeopleBalances: z.boolean(),
    automaticTransactionCapture: zCapturePreferences.nullable(),
    openCaptureMerchants: z.array(z.string()),
    captureDescriptionDefaults: z.record(z.string(), z.string()),
    captureCategoryDefaults: z.unknown().transform(parseCategoryDefaults),
    dismissedPatternIds: z.array(z.string()),
    accountMatcherSuppressions: z.array(zAccountMatcherSuppression),
    safeToSpendDays: zFiniteNumber,
  }),
  account: z.object({
    id: zAccountId,
    workplaceId: zWorkplaceIdRef,
    name: z.string(),
    accountType: z.enum(AccountType),
    accountSubtype: z.enum(AccountSubtype).nullable(),
    currencyCode: z.string(),
    parentAccountId: zAccountId.nullable(),
    description: z.string().nullable(),
    icon: z.string().nullable(),
    color: z.string().nullable(),
    orderNum: zFiniteNumber.nullable(),
    reconciledAt: zTimestamp.nullable(),
    archivedAt: zTimestamp.nullable(),
    createdAt: zTimestamp,
    updatedAt: zTimestamp,
    deletedAt: zTimestamp.nullable(),
    metadata: zAccountMetadata.nullable(),
  }),
  account_matcher: z.object({
    id: zNonEmptyString,
    workplaceId: zWorkplaceIdRef,
    accountId: zAccountId,
    definitionJson: z.string(),
    conditionsKey: z.string(),
    isEnabled: z.boolean(),
    provenance: z.string(),
    createdAt: zTimestamp,
    updatedAt: zTimestamp,
  }),
  budget: z.object({
    id: zBudgetId,
    workplaceId: zWorkplaceIdRef,
    name: z.string(),
    amount: zFiniteNumber,
    currencyCode: z.string(),
    startMonth: z.string(),
    intervalType: zNonEmptyString,
    intervalN: zNonNegativeInt,
    startDate: zTimestamp.nullable(),
    recurrenceDay: zFiniteNumber.nullable(),
    recurrenceMonth: zFiniteNumber.nullable(),
    active: z.boolean(),
    assetAccountIds: z.array(zAccountId),
    scopes: z.array(zBudgetScope),
    createdAt: zTimestamp,
    updatedAt: zTimestamp,
  }),
  planned_payment: z.object({
    id: zPlannedPaymentId,
    workplaceId: zWorkplaceIdRef,
    name: z.string(),
    description: z.string().nullable(),
    amount: zFiniteNumber,
    currencyCode: z.string(),
    fxMode: z.enum(['automatic', 'fixed', 'manual']).nullable(),
    destinationAmount: zFiniteNumber.nullable(),
    fromAccountId: zAccountId,
    toAccountId: zAccountId.nullable(),
    intervalN: zNonNegativeInt,
    intervalType: z.enum(PlannedPaymentInterval),
    startDate: zTimestamp,
    endDate: zTimestamp.nullable(),
    nextOccurrence: zTimestamp,
    status: z.enum(PlannedPaymentStatus),
    isAutoPost: z.boolean(),
    recurrenceDay: zFiniteNumber.nullable(),
    recurrenceMonth: zFiniteNumber.nullable(),
    createdAt: zTimestamp,
    updatedAt: zTimestamp,
    deletedAt: zTimestamp.nullable(),
  }),
  journal: z.object({
    id: zJournalId,
    workplaceId: zWorkplaceIdRef,
    journalDate: zTimestamp,
    description: z.string().nullable(),
    notes: z.string().nullable(),
    currencyCode: z.string(),
    status: z.enum(JournalStatus),
    originalJournalId: zJournalId.nullable(),
    reversingJournalId: zJournalId.nullable(),
    plannedPaymentId: zPlannedPaymentId.nullable(),
    totalAmount: zFiniteNumber,
    transactionCount: zNonNegativeInt,
    displayType: z.enum(JournalDisplayType),
    createdAt: zTimestamp,
    updatedAt: zTimestamp,
    deletedAt: zTimestamp.nullable(),
    transactions: z.array(zTransaction),
    metadata: zJournalMetadata.nullable(),
  }),
  person: z.object({
    id: zPersonId,
    workplaceId: zWorkplaceIdRef,
    name: z.string(),
    notes: z.string().nullable(),
    icon: z.string().nullable(),
    color: z.string().nullable(),
    defaultCurrencyCode: z.string().nullable(),
    paymentHandle: z.string().nullable(),
    phone: z.string().nullable(),
    email: z.string().nullable(),
    isPinned: z.boolean().nullable(),
    archivedAt: zTimestamp.nullable(),
    createdAt: zTimestamp,
    updatedAt: zTimestamp,
    deletedAt: zTimestamp.nullable(),
  }),
  person_account: z.object({
    id: zPersonAccountId,
    workplaceId: zWorkplaceIdRef,
    personId: zPersonId,
    accountId: zAccountId,
    createdAt: zTimestamp,
    updatedAt: zTimestamp,
    deletedAt: zTimestamp.nullable(),
  }),
  open_item: z.object({
    id: zOpenItemId,
    workplaceId: zWorkplaceIdRef,
    personId: zPersonId,
    originatingJournalId: zJournalId,
    accountId: zAccountId,
    direction: z.enum(['receivable', 'payable']),
    originalAmount: zFiniteNumber,
    currencyCode: z.string(),
    createdAt: zTimestamp,
    updatedAt: zTimestamp,
    deletedAt: zTimestamp.nullable(),
  }),
  settlement_allocation: z.object({
    id: zSettlementAllocationId,
    workplaceId: zWorkplaceIdRef,
    personId: zPersonId,
    openItemId: zOpenItemId,
    settlementJournalId: zJournalId,
    accountId: zAccountId,
    allocationKind: z.enum(['repayment', 'write_off', 'auto_settle']),
    amount: zFiniteNumber,
    isActive: z.boolean(),
    createdAt: zTimestamp,
    updatedAt: zTimestamp,
    deletedAt: zTimestamp.nullable(),
  }),
  audit_log: z.object({
    id: zNonEmptyString,
    workplaceId: zWorkplaceIdRef,
    entityType: z.string(),
    entityId: zNonEmptyString,
    action: z.string(),
    changes: z.string().transform(sanitizeSyncAuditChanges),
    timestamp: zFiniteNumber,
    createdAt: zTimestamp,
    source: z.string().nullable(),
    eventType: z.string().nullable(),
    correlationId: z.string().nullable(),
  }),
} satisfies Record<SyncRecordEntityType, z.ZodType>;

export type SyncAccountMetadataEmbedded = z.infer<typeof zAccountMetadata>;
export type SyncBudgetScopeEmbedded = z.infer<typeof zBudgetScope>;
export type SyncTransactionEmbedded = z.infer<typeof zTransaction>;
export type SyncJournalMetadataEmbedded = z.infer<typeof zJournalMetadata>;

export type SyncRecordPayloadMap = {
  [E in SyncRecordEntityType]: z.infer<(typeof SYNC_RECORD_PAYLOAD_SCHEMAS)[E]>;
};

export type SyncWorkplacePayload = SyncRecordPayloadMap['workplace'];
export type SyncWorkplaceSettingsPayload = SyncRecordPayloadMap['workplace_settings'];
export type SyncAccountPayload = SyncRecordPayloadMap['account'];
export type SyncAccountMatcherPayload = SyncRecordPayloadMap['account_matcher'];
export type SyncBudgetPayload = SyncRecordPayloadMap['budget'];
export type SyncPlannedPaymentPayload = SyncRecordPayloadMap['planned_payment'];
export type SyncJournalPayload = SyncRecordPayloadMap['journal'];
export type SyncPersonPayload = SyncRecordPayloadMap['person'];
export type SyncPersonAccountPayload = SyncRecordPayloadMap['person_account'];
export type SyncOpenItemPayload = SyncRecordPayloadMap['open_item'];
export type SyncSettlementAllocationPayload = SyncRecordPayloadMap['settlement_allocation'];
export type SyncAuditLogPayload = SyncRecordPayloadMap['audit_log'];

/** Privacy scrub for local journal payloads before push. */
export function scrubEncodedJournalPayload(payload: SyncJournalPayload): SyncJournalPayload {
  if (!payload.metadata) return payload;
  const importSource =
    payload.metadata.importSource === 'email' ? null : payload.metadata.importSource;
  const metadataJson =
    payload.metadata.metadataJson == null || payload.metadata.metadataJson === ''
      ? null
      : scrubMetadataJson(payload.metadata.metadataJson);
  return {
    ...payload,
    metadata: {
      ...payload.metadata,
      importSource,
      metadataJson,
    },
  };
}

/** Privacy scrub for audit log payloads before push. */
export function scrubEncodedAuditLogPayload(payload: SyncAuditLogPayload): SyncAuditLogPayload {
  return {
    ...payload,
    changes: sanitizeSyncAuditChanges(payload.changes),
  };
}
