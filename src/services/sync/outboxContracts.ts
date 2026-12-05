import { asWorkplaceId, type Brand, type WorkplaceId } from '@/src/types/ids';

export type SyncActionId = Brand<string, 'SyncActionId'>;
export type SyncAggregateKey = Brand<string, 'SyncAggregateKey'>;

export const SYNC_ENTITY_TYPES = [
  'workplace',
  'workplace_settings',
  'account',
  'account_matcher',
  'budget',
  'planned_payment',
  'journal',
  'person',
  'person_account',
  'inbox_record',
  'audit',
  'transaction',
  'open_item',
  'settlement_allocation',
] as const;
export type SyncEntityType = (typeof SYNC_ENTITY_TYPES)[number];
export const SYNC_ACTION_KINDS = [
  'workplace.publish',
  'workplace.update',
  'workplace_settings.update',
  'account.upsert',
  'account.tree_update',
  'account.delete',
  'account.recover',
  'account.merge',
  'account_matcher.upsert',
  'account_matcher.delete',
  'budget.upsert',
  'budget.delete',
  'planned_payment.upsert',
  'planned_payment.delete',
  'planned_payment.occurrence_settle',
  'journal.upsert',
  'journal.reverse',
  'journal.merge',
  'journal.plan_attach',
  'journal.undo_plan_attach',
  'journal.delete',
  'journal.recover',
  'journal.status_update',
  'person.upsert',
  'person.create_linked',
  'person_account.link',
  'person_account.unlink',
  'inbox_record.upsert',
  'audit.append',
] as const;
export type SyncActionKind = (typeof SYNC_ACTION_KINDS)[number];
export const SYNC_OUTBOX_ACTION_STATUSES = [
  'pending',
  'in_flight',
  'held',
  'conflicted',
  'failed_validation',
  'applied',
] as const;
export type SyncOutboxActionStatus = (typeof SYNC_OUTBOX_ACTION_STATUSES)[number];
export type SyncMode = 'automatic' | 'off';
export type SyncPausedReason =
  'update_required' | 'auth_required' | 'deletion_pending' | 'cloud_expired' | null;
export function isSyncPausedReason(value: unknown): value is Exclude<SyncPausedReason, null> {
  return (
    value === 'update_required' ||
    value === 'auth_required' ||
    value === 'deletion_pending' ||
    value === 'cloud_expired'
  );
}
export function parseSyncPausedReason(value: unknown): SyncPausedReason {
  if (value == null) return null;
  if (isSyncPausedReason(value)) return value;
  throw new Error('Invalid sync paused reason');
}
export type SyncBaseRevisions = Record<SyncAggregateKey, number | null>;

export interface SyncHardDeleteTombstone {
  entityType: 'budget' | 'account_matcher';
  entityId: string;
  workplaceId: WorkplaceId;
  deletedAt: number;
  lastKnownSummary?: string;
}
export interface SyncAuditEventPayload {
  id: string;
  workplaceId: WorkplaceId;
  entityType: string;
  entityId: string;
  action: string;
  changes: string;
  timestamp: number;
  createdAt: number;
  source: string | null;
  eventType: string | null;
  correlationId: string | null;
}
export interface WorkplaceSyncStateRecord {
  workplaceId: WorkplaceId;
  cloudWorkplaceId: string | null;
  cloudDeviceEnrollmentId: string | null;
  syncMode: SyncMode;
  contractVersion: string | null;
  lastAcceptedCheckpoint: number;
  lastSyncedAt: number | null;
  lastSyncError: string | null;
  syncPausedReason: SyncPausedReason;
  cloudDeletionRequestedAt: number | null;
  cloudDeletionExpiresAt: number | null;
  createdAt: number;
  updatedAt: number;
}
export interface SyncOutboxActionRecord {
  workplaceId: WorkplaceId;
  actionId: SyncActionId;
  sequenceNum: number;
  kind: SyncActionKind;
  status: SyncOutboxActionStatus;
  primaryAggregateKey: SyncAggregateKey;
  aggregateKeys: SyncAggregateKey[];
  baseRevisions: SyncBaseRevisions;
  dependencies: SyncAggregateKey[];
  prerequisiteActionIds: SyncActionId[];
  payload: unknown;
  auditEvents: SyncAuditEventPayload[];
  clientEditedAt: number;
  attemptCount: number;
  lastAttemptAt: number | null;
  nextRetryAt: number | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  serverSeq: number | null;
  serverAcceptedAt: number | null;
  createdAt: number;
  updatedAt: number;
}
export interface SyncEntityRevisionRecord {
  workplaceId: WorkplaceId;
  aggregateKey: SyncAggregateKey;
  entityType: SyncEntityType;
  entityId: string;
  revision: number;
  serverSeq: number | null;
  createdAt: number;
  updatedAt: number;
}

function isActionId(value: unknown): value is SyncActionId {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  );
}
export function parseSyncActionId(value: unknown): SyncActionId {
  if (!isActionId(value)) throw new Error('Invalid sync action ID');
  return value;
}
function isAggregateKey(value: unknown): value is SyncAggregateKey {
  if (typeof value !== 'string') return false;
  const separator = value.indexOf(':');
  const entity = value.slice(0, separator);
  return (
    separator > 0 && separator < value.length - 1 && SYNC_ENTITY_TYPES.some(type => type === entity)
  );
}
export function parseSyncAggregateKey(value: unknown): SyncAggregateKey {
  if (!isAggregateKey(value)) throw new Error('Invalid sync aggregate key');
  return value;
}
export function formatSyncAggregateKey(
  entityType: SyncEntityType,
  entityId: string,
): SyncAggregateKey {
  return parseSyncAggregateKey(`${entityType}:${entityId}`);
}
export function splitSyncAggregateKey(key: SyncAggregateKey): {
  entityType: SyncEntityType;
  entityId: string;
} {
  const parsed = parseSyncAggregateKey(key);
  const separator = parsed.indexOf(':');
  const entityType = SYNC_ENTITY_TYPES.find(type => type === parsed.slice(0, separator));
  if (!entityType) throw new Error('Invalid sync aggregate key');
  return { entityType, entityId: parsed.slice(separator + 1) };
}
export function parseSyncActionKind(value: unknown): SyncActionKind {
  const kind = SYNC_ACTION_KINDS.find(item => item === value);
  if (!kind) throw new Error('Invalid sync action kind');
  return kind;
}
export function parseSyncOutboxActionStatus(value: unknown): SyncOutboxActionStatus {
  const status = SYNC_OUTBOX_ACTION_STATUSES.find(item => item === value);
  if (!status) throw new Error('Invalid sync outbox action status');
  return status;
}
export function parseSyncMode(value: unknown): SyncMode {
  if (value !== 'automatic' && value !== 'off') throw new Error('Invalid sync mode');
  return value;
}
export function parseSyncCheckpoint(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
    throw new Error('Invalid sync checkpoint');
  return value;
}
export function parseSyncBaseRevisions(value: unknown): SyncBaseRevisions {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Error('Invalid sync base revisions');
  const revisions: SyncBaseRevisions = {};
  for (const [rawKey, revision] of Object.entries(value)) {
    const key = parseSyncAggregateKey(rawKey);
    if (
      revision !== null &&
      (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1)
    )
      throw new Error('Invalid sync base revision');
    revisions[key] = revision;
  }
  return revisions;
}
export function parseSyncHardDeleteTombstone(
  kind: 'budget.delete' | 'account_matcher.delete',
  value: unknown,
): SyncHardDeleteTombstone {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Error('Invalid tombstone');
  const record = value as Record<string, unknown>;
  const allowedKeys = new Set([
    'entityType',
    'entityId',
    'workplaceId',
    'deletedAt',
    'lastKnownSummary',
  ]);
  for (const key of Object.keys(record)) {
    if (!allowedKeys.has(key)) throw new Error(`Invalid tombstone field: ${key}`);
  }
  const expected = kind === 'budget.delete' ? 'budget' : 'account_matcher';
  if (
    record.entityType !== expected ||
    typeof record.entityId !== 'string' ||
    !record.entityId.trim() ||
    typeof record.workplaceId !== 'string' ||
    !record.workplaceId.trim() ||
    typeof record.deletedAt !== 'number' ||
    !Number.isSafeInteger(record.deletedAt) ||
    record.deletedAt < 0 ||
    (record.lastKnownSummary !== undefined && typeof record.lastKnownSummary !== 'string')
  )
    throw new Error('Invalid tombstone');
  return {
    entityType: expected,
    entityId: record.entityId,
    workplaceId: asWorkplaceId(record.workplaceId),
    deletedAt: record.deletedAt,
    ...(record.lastKnownSummary === undefined ? {} : { lastKnownSummary: record.lastKnownSummary }),
  };
}
