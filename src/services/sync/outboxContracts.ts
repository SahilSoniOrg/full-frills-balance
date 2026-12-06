import type { WorkplaceId } from '@/src/types/ids';
import type {
  SyncActionId,
  SyncAggregateKey,
  SyncAuditEventPayload,
  SyncBaseRevisions,
  SyncBeforeImages,
  SyncOccurrenceClaim,
  SyncWriteBundle,
} from '@/src/domain/sync/writeBundle';
export * from '@/src/domain/sync/keys';
const SYNC_OUTBOX_ACTION_STATUSES = [
  'pending',
  'in_flight',
  'held',
  'conflicted',
  'failed_validation',
  'applied',
] as const;
export type SyncOutboxActionStatus = (typeof SYNC_OUTBOX_ACTION_STATUSES)[number];
export type SyncMode = 'automatic' | 'off';
export type SyncPausedReason = 'auth_required' | 'deletion_pending' | 'cloud_expired' | null;
export function isSyncPausedReason(value: unknown): value is Exclude<SyncPausedReason, null> {
  return value === 'auth_required' || value === 'deletion_pending' || value === 'cloud_expired';
}
export function parseSyncPausedReason(value: unknown): SyncPausedReason {
  if (value == null) return null;
  if (isSyncPausedReason(value)) return value;
  throw new Error('Invalid sync paused reason');
}
export interface WorkplaceSyncStateRecord {
  workplaceId: WorkplaceId;
  cloudWorkplaceId: string | null;
  cloudDeviceEnrollmentId: string | null;
  syncMode: SyncMode;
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
  status: SyncOutboxActionStatus;
  primaryAggregateKey: SyncAggregateKey;
  aggregateKeys: SyncAggregateKey[];
  baseRevisions: SyncBaseRevisions;
  dependencies: SyncAggregateKey[];
  bundle: SyncWriteBundle;
  beforeImages: SyncBeforeImages;
  occurrenceClaims?: SyncOccurrenceClaim[];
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
