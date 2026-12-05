import type {
  SyncAccountMatcherPayload,
  SyncAccountMetadataPayload,
  SyncAccountPayload,
  SyncBudgetPayload,
  SyncBudgetScopePayload,
  SyncPlannedPaymentPayload,
} from '@/src/services/sync/accountSyncPayload';
import {
  SYNC_CONTRACT_VERSION,
  SyncContractVersionUnsupportedError,
} from '@/src/services/sync/contracts';
import type {
  SyncInboxRecordPayload,
  SyncJournalMetadataPayload,
  SyncJournalPayload,
  SyncOpenItemPayload,
  SyncPlannedPaymentCursorPayload,
  SyncSettlementAllocationPayload,
  SyncTransactionPayload,
} from '@/src/services/sync/journalSyncPayload';
import {
  parseSyncActionId,
  parseSyncActionKind,
  parseSyncAggregateKey,
  parseSyncBaseRevisions,
  type SyncActionId,
  type SyncActionKind,
  type SyncAggregateKey,
  type SyncAuditEventPayload,
  type SyncBaseRevisions,
  type SyncEntityType,
} from '@/src/services/sync/outboxContracts';
import type {
  SyncPersonAccountPayload,
  SyncPersonPayload,
} from '@/src/services/sync/personSyncPayload';
import type { SyncWorkplaceSettingsPayload } from '@/src/services/sync/workplaceSettingsSyncPayload';
import type { SyncWorkplacePayload } from '@/src/services/sync/workplaceSyncPayload';
import type { InboxProcessingStatus } from '@/src/types/enums';

// ponytail: field shape checks live on the server (validate_publish_chunk_records /
// push rejected_validation). Client keeps types + contract-version gate only.

export const SYNC_SNAPSHOT_ENTITY_KEYS = [
  'workplace',
  'workplaceSettings',
  'accounts',
  'accountMetadata',
  'accountMatchers',
  'budgets',
  'budgetScopes',
  'plannedPayments',
  'journals',
  'transactions',
  'journalMetadata',
  'people',
  'personAccounts',
  'openItems',
  'settlementAllocations',
  'transactionInboxRecords',
  'auditLogs',
] as const;

export type SyncSnapshotEntityKey = (typeof SYNC_SNAPSHOT_ENTITY_KEYS)[number];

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

export interface SyncPublishRequestPayload {
  contractVersion: typeof SYNC_CONTRACT_VERSION;
  clientSchemaVersion: number;
  clientAppVersion: string;
  idempotencyKey: string;
  originDeviceId: string;
  clientPublishedAt: number;
  snapshot: SyncWorkplaceSnapshotPayload;
}

export interface SyncActionEnvelope {
  actionId: SyncActionId;
  kind: SyncActionKind;
  clientEditedAt: number;
  baseRevisions: SyncBaseRevisions;
  dependencies: SyncAggregateKey[];
  payload: unknown;
  auditEvents: SyncAuditEventPayload[];
}

export interface SyncPushRequestPayload {
  contractVersion: typeof SYNC_CONTRACT_VERSION;
  clientSchemaVersion: number;
  originDeviceId: string;
  actions: SyncActionEnvelope[];
}

export interface SyncInboxRecordUpsertPayload {
  inboxRecord: SyncInboxRecordPayload;
  journalMetadata?: SyncJournalMetadataPayload | null;
}

export interface SyncAuditAppendPayload {
  auditEvents?: SyncAuditEventPayload[];
}

function asTyped<T>(value: unknown): T {
  return value as T;
}

export function validateSyncContractVersion(value: unknown): typeof SYNC_CONTRACT_VERSION {
  if (value !== SYNC_CONTRACT_VERSION) {
    throw new SyncContractVersionUnsupportedError(
      `Unsupported sync contract version: ${String(value)}`,
    );
  }
  return SYNC_CONTRACT_VERSION;
}

export function validateSyncEntityType(value: unknown): SyncEntityType {
  return value as SyncEntityType;
}

export function validateSyncWorkplacePayload(value: unknown): SyncWorkplacePayload {
  return asTyped(value);
}

export function validateSyncWorkplaceSettingsPayload(value: unknown): SyncWorkplaceSettingsPayload {
  return asTyped(value);
}

export function validateSyncAccountPayload(value: unknown): SyncAccountPayload {
  return asTyped(value);
}

export function validateSyncAccountMetadataPayload(value: unknown): SyncAccountMetadataPayload {
  return asTyped(value);
}

export function validateSyncAccountMatcherPayload(value: unknown): SyncAccountMatcherPayload {
  return asTyped(value);
}

export function validateSyncBudgetPayload(value: unknown): SyncBudgetPayload {
  return asTyped(value);
}

export function validateSyncBudgetScopePayload(value: unknown): SyncBudgetScopePayload {
  return asTyped(value);
}

export function validateSyncPlannedPaymentPayload(value: unknown): SyncPlannedPaymentPayload {
  return asTyped(value);
}

export function validateSyncPlannedPaymentCursorPayload(
  value: unknown,
): SyncPlannedPaymentCursorPayload {
  return asTyped(value);
}

export function validatePartialSyncJournal(value: unknown): {
  id: string;
  status?: SyncJournalPayload['status'];
  deletedAt?: number | null;
  updatedAt?: number;
} {
  return asTyped(value);
}

export function validatePartialSyncInboxRecord(value: unknown): {
  id: string;
  processingStatus: InboxProcessingStatus;
  linkedJournalId: SyncInboxRecordPayload['linkedJournalId'];
  updatedAt: number;
} {
  return asTyped(value);
}

export function validateSyncJournalPayload(value: unknown): SyncJournalPayload {
  return asTyped(value);
}

export function validateSyncTransactionPayload(value: unknown): SyncTransactionPayload {
  return asTyped(value);
}

export function validateSyncJournalMetadataPayload(value: unknown): SyncJournalMetadataPayload {
  return asTyped(value);
}

export function validateSyncPersonPayload(value: unknown): SyncPersonPayload {
  return asTyped(value);
}

export function validateSyncPersonAccountPayload(value: unknown): SyncPersonAccountPayload {
  return asTyped(value);
}

export function validateSyncOpenItemPayload(value: unknown): SyncOpenItemPayload {
  return asTyped(value);
}

export function validateSyncSettlementAllocationPayload(
  value: unknown,
): SyncSettlementAllocationPayload {
  return asTyped(value);
}

export function validateSyncInboxRecordPayload(value: unknown): SyncInboxRecordPayload {
  return asTyped(value);
}

export function validateSyncAuditEventPayload(value: unknown): SyncAuditEventPayload {
  return asTyped(value);
}

export function validateSyncWorkplaceSnapshot(value: unknown): SyncWorkplaceSnapshotPayload {
  return asTyped(value);
}

export function validateSyncActionPayload(_kind: SyncActionKind, payload: unknown): unknown {
  return payload;
}

export function validateSyncActionEnvelope(value: unknown): SyncActionEnvelope {
  const record = value as SyncActionEnvelope;
  return {
    actionId: parseSyncActionId(record.actionId),
    kind: parseSyncActionKind(record.kind),
    clientEditedAt: record.clientEditedAt,
    baseRevisions: parseSyncBaseRevisions(record.baseRevisions),
    dependencies: (record.dependencies ?? []).map(item => parseSyncAggregateKey(item)),
    payload: record.payload,
    auditEvents: (record.auditEvents ?? []) as SyncAuditEventPayload[],
  };
}

export function validateSyncPublishRequest(value: unknown): SyncPublishRequestPayload {
  const record = value as SyncPublishRequestPayload;
  validateSyncContractVersion(record.contractVersion);
  return {
    ...record,
    snapshot: validateSyncWorkplaceSnapshot(record.snapshot),
  };
}

export function validateSyncPushRequest(value: unknown): SyncPushRequestPayload {
  const record = value as SyncPushRequestPayload;
  validateSyncContractVersion(record.contractVersion);
  return {
    contractVersion: record.contractVersion,
    clientSchemaVersion: record.clientSchemaVersion,
    originDeviceId: record.originDeviceId,
    actions: (record.actions ?? []).map(action => validateSyncActionEnvelope(action)),
  };
}
