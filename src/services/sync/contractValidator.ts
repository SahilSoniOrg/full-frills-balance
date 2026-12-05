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
} from '@/src/services/sync/outboxContracts';
import type {
  SyncPersonAccountPayload,
  SyncPersonPayload,
} from '@/src/services/sync/personSyncPayload';
import type { SyncWorkplaceSettingsPayload } from '@/src/services/sync/workplaceSettingsSyncPayload';
import type { SyncWorkplacePayload } from '@/src/services/sync/workplaceSyncPayload';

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

export function validateSyncContractVersion(value: unknown): typeof SYNC_CONTRACT_VERSION {
  if (value !== SYNC_CONTRACT_VERSION) {
    throw new SyncContractVersionUnsupportedError(
      `Unsupported sync contract version: ${String(value)}`,
    );
  }
  return SYNC_CONTRACT_VERSION;
}

export function validateSyncActionEnvelope(record: SyncActionEnvelope): SyncActionEnvelope {
  return {
    actionId: parseSyncActionId(record.actionId),
    kind: parseSyncActionKind(record.kind),
    clientEditedAt: record.clientEditedAt,
    baseRevisions: parseSyncBaseRevisions(record.baseRevisions),
    dependencies: (record.dependencies ?? []).map(item => parseSyncAggregateKey(item)),
    payload: record.payload,
    auditEvents: record.auditEvents ?? [],
  };
}
