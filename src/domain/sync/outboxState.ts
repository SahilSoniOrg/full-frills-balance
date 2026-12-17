import type { WorkplaceId } from '@/src/types/ids';
import type { SyncRecordWrite } from './actions';

export type SyncOutboxActionStatus =
  'pending' | 'in_flight' | 'conflicted' | 'failed_validation' | 'applied';

export type SyncMode = 'automatic' | 'off';
export type SyncPausedReason =
  'auth_required' | 'installation_revoked' | 'deletion_pending' | 'cloud_expired' | null;

export interface WorkplaceSyncStateRecord {
  workplaceId: WorkplaceId;
  cloudWorkplaceId: string | null;
  cloudAccountUserId: string | null;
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
    value === 'installation_revoked' ||
    value === 'deletion_pending' ||
    value === 'cloud_expired'
  );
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
