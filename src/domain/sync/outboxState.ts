import { z } from 'zod';
import type { WorkplaceId } from '@/src/types/ids';
import type { SyncRecordWrite } from './actions';
import { parseWithSchema, SyncContractValidationError, zNonNegativeInt } from './wire';

const SYNC_OUTBOX_ACTION_STATUSES = [
  'pending',
  'in_flight',
  'conflicted',
  'failed_validation',
  'applied',
] as const;

export type SyncOutboxActionStatus = (typeof SYNC_OUTBOX_ACTION_STATUSES)[number];
export type SyncMode = 'automatic' | 'off';
export type SyncPausedReason = 'auth_required' | 'deletion_pending' | 'cloud_expired' | null;

export interface WorkplaceSyncStateRecord {
  workplaceId: WorkplaceId;
  cloudWorkplaceId: string | null;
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
  clientEditedAt: number;
  attemptCount: number;
  nextRetryAt: number | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  serverSeq: number | null;
  createdAt: number;
  updatedAt: number;
}

const zOutboxStatus = z.enum(SYNC_OUTBOX_ACTION_STATUSES);
const zSyncMode = z.enum(['automatic', 'off']);

export function isSyncPausedReason(value: unknown): value is Exclude<SyncPausedReason, null> {
  return value === 'auth_required' || value === 'deletion_pending' || value === 'cloud_expired';
}

export function parseSyncPausedReason(value: unknown): SyncPausedReason {
  if (value == null) return null;
  if (isSyncPausedReason(value)) return value;
  throw new SyncContractValidationError('Invalid sync paused reason');
}

export function parseSyncOutboxActionStatus(value: unknown): SyncOutboxActionStatus {
  return parseWithSchema(zOutboxStatus, value, 'outbox action status');
}

export function parseSyncMode(value: unknown): SyncMode {
  return parseWithSchema(zSyncMode, value, 'sync mode');
}

export function parseSyncCheckpoint(value: unknown): number {
  return parseWithSchema(zNonNegativeInt, value, 'sync checkpoint');
}

interface SyncWorkloadAction {
  status: string;
  lastErrorCode?: string | null;
  lastErrorMessage?: string | null;
}

/** Shared pending-edit and failed-upload counts for sign-out and cloud deletion. */
export function summarizeSyncWorkload(actions: readonly SyncWorkloadAction[]): {
  pendingEditCount: number;
  signOutPendingEditCount: number;
  failedUploadCount: number;
} {
  let queuedEditCount = 0;
  let failedValidationCount = 0;
  let failedUploadCount = 0;
  for (const action of actions) {
    if (action.status === 'pending' || action.status === 'in_flight') {
      queuedEditCount += 1;
    } else if (action.status === 'failed_validation') {
      failedValidationCount += 1;
    }
    if (
      action.status === 'failed_validation' ||
      (action.status === 'pending' && Boolean(action.lastErrorCode || action.lastErrorMessage))
    ) {
      failedUploadCount += 1;
    }
  }
  return {
    pendingEditCount: queuedEditCount + failedValidationCount,
    signOutPendingEditCount: queuedEditCount,
    failedUploadCount,
  };
}
