import { syncOutboxRepository } from '@/src/data/repositories/SyncOutboxRepository';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import type { WorkplaceId } from '@/src/types/ids';

export type AppliedWorkplaceLifecycle =
  'deletion_pending' | 'cloud_expired' | 'resumed' | 'unchanged';

interface LifecycleStatusInput {
  lifecycleStatus: 'active' | 'deletion_pending' | 'deletion_expired' | 'not_found';
  deletionRequestedAt?: number | null;
  deletionExpiresAt?: number | null;
}

function timestampPatch(
  status: LifecycleStatusInput,
  cachedExpiresAt?: number | null,
): {
  cloudDeletionRequestedAt?: number | null;
  cloudDeletionExpiresAt?: number | null;
} {
  const patch: {
    cloudDeletionRequestedAt?: number | null;
    cloudDeletionExpiresAt?: number | null;
  } = {};
  if (status.deletionRequestedAt !== undefined) {
    patch.cloudDeletionRequestedAt = status.deletionRequestedAt;
  }
  if (status.deletionExpiresAt != null) {
    patch.cloudDeletionExpiresAt = status.deletionExpiresAt;
  } else if (cachedExpiresAt != null) {
    patch.cloudDeletionExpiresAt = cachedExpiresAt;
  } else if (status.deletionExpiresAt === null && status.deletionRequestedAt !== undefined) {
    patch.cloudDeletionExpiresAt = null;
  }
  return patch;
}

/**
 * Writes the local pause, expiry, or resume that a server lifecycle status implies.
 * Callers still requeue, pause Realtime, or fill sync-run results.
 */
export async function applyWorkplaceLifecycleStatus(
  workplaceId: WorkplaceId,
  status: LifecycleStatusInput,
  options?: {
    cachedExpiresAt?: number | null;
    onlyClearIfDeletionPending?: boolean;
    requeueInFlight?: boolean;
  },
): Promise<AppliedWorkplaceLifecycle> {
  const timestamps = timestampPatch(status, options?.cachedExpiresAt);

  if (status.lifecycleStatus === 'deletion_pending') {
    if (options?.requeueInFlight) await syncOutboxRepository.requeueInFlight(workplaceId);
    await workplaceSyncStateRepository.upsertState(workplaceId, {
      syncPausedReason: 'deletion_pending',
      ...timestamps,
      lastSyncError: null,
    });
    return 'deletion_pending';
  }

  if (status.lifecycleStatus === 'deletion_expired' || status.lifecycleStatus === 'not_found') {
    if (options?.requeueInFlight) await syncOutboxRepository.requeueInFlight(workplaceId);
    await workplaceSyncStateRepository.upsertState(workplaceId, {
      cloudWorkplaceId: null,
      cloudDeviceEnrollmentId: null,
      syncMode: 'off',
      syncPausedReason: 'cloud_expired',
      ...timestamps,
      lastSyncError: null,
    });
    return 'cloud_expired';
  }

  if (options?.onlyClearIfDeletionPending) {
    const local = await workplaceSyncStateRepository.findState(workplaceId);
    if (local?.syncPausedReason !== 'deletion_pending') return 'unchanged';
  }

  await workplaceSyncStateRepository.upsertState(workplaceId, {
    syncPausedReason: null,
    cloudDeletionRequestedAt: null,
    cloudDeletionExpiresAt: null,
    lastSyncError: null,
  });
  return 'resumed';
}
