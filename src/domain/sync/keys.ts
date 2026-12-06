import { asWorkplaceId, type Brand, type WorkplaceId } from '@/src/types/ids';

export type SyncActionId = Brand<string, 'SyncActionId'>;
export type SyncAggregateKey = Brand<string, 'SyncAggregateKey'>;

const SYNC_ENTITY_TYPES = [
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
export function parseSyncHardDeleteTombstone(value: unknown): SyncHardDeleteTombstone {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Error('Invalid tombstone');
  const record = value as Record<string, unknown>;
  // Additive wire evolution: validate known fields and skip unrecognized additions.
  if (
    (record.entityType !== 'budget' && record.entityType !== 'account_matcher') ||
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
    entityType: record.entityType,
    entityId: record.entityId,
    workplaceId: asWorkplaceId(record.workplaceId),
    deletedAt: record.deletedAt,
    ...(record.lastKnownSummary === undefined ? {} : { lastKnownSummary: record.lastKnownSummary }),
  };
}

export function tryFormatSyncAggregateKey(
  entityType: string,
  entityId: string,
): SyncAggregateKey | undefined {
  const key = `${entityType}:${entityId}`;
  return isAggregateKey(key) ? key : undefined;
}
