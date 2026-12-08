import type { WorkplaceId } from '@/src/types/ids';
import type { SyncAuditEventWrite, SyncRecordWrite } from './actions';
import type { SyncRecordKey } from './keys';
import { integer, oneOf, SyncContractValidationError } from './wire';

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
export type SyncPausedReason =
  'auth_required' | 'deletion_pending' | 'cloud_expired' | 'incarnation_mismatch' | null;

export interface WorkplaceSyncStateRecord {
  workplaceId: WorkplaceId;
  cloudWorkplaceId: string | null;
  cloudIncarnationId: string | null;
  syncMode: SyncMode;
  lastAcceptedCheckpoint: number;
  lastSyncedAt: number | null;
  lastSyncError: string | null;
  syncPausedReason: SyncPausedReason;
  cloudDeletionExpiresAt: number | null;
  hasPendingPublish: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface SyncOutboxActionRecord {
  workplaceId: WorkplaceId;
  actionId: string;
  sequenceNum: number;
  status: SyncOutboxActionStatus;
  writes: SyncRecordWrite[];
  dependencies: SyncRecordKey[];
  auditEvents: SyncAuditEventWrite[];
  clientEditedAt: number;
  attemptCount: number;
  nextRetryAt: number | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  serverSeq: number | null;
  createdAt: number;
  updatedAt: number;
}

export function isSyncPausedReason(value: unknown): value is Exclude<SyncPausedReason, null> {
  return (
    value === 'auth_required' ||
    value === 'deletion_pending' ||
    value === 'cloud_expired' ||
    value === 'incarnation_mismatch'
  );
}

export function parseSyncPausedReason(value: unknown): SyncPausedReason {
  if (value == null) return null;
  if (isSyncPausedReason(value)) return value;
  throw new SyncContractValidationError('Invalid sync paused reason');
}

export function parseSyncOutboxActionStatus(value: unknown): SyncOutboxActionStatus {
  return oneOf(value, 'outbox action status', SYNC_OUTBOX_ACTION_STATUSES);
}

export function parseSyncMode(value: unknown): SyncMode {
  return oneOf(value, 'sync mode', ['automatic', 'off'] as const);
}

export function parseSyncCheckpoint(value: unknown): number {
  return integer(value, 'sync checkpoint');
}
