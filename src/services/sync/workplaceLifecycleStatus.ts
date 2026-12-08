import { syncConflictRepository } from '@/src/data/repositories/SyncConflictRepository';
import { syncOutboxRepository } from '@/src/data/repositories/SyncOutboxRepository';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import type { WorkplaceId } from '@/src/types/ids';
import type { CloudIncarnationId } from '@/src/domain/sync/keys';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  classifySyncRpcError,
  parseWorkplaceLifecycleStatusResponse,
  SyncContractValidationError,
  type DeviceEnrollmentId,
  type WorkplaceLifecycleStatusResponse,
} from './contracts';
import { INCARNATION_MISMATCH_SYNC_ERROR, pauseForIncarnationIdentity } from './incarnationPause';

export type AppliedWorkplaceLifecycle =
  'deletion_pending' | 'cloud_expired' | 'resumed' | 'incarnation_mismatch' | 'unchanged';

interface LifecycleStatusInput {
  incarnationId?: CloudIncarnationId | null;
  lifecycleStatus: 'active' | 'deletion_pending' | 'deletion_expired' | 'not_found';
  deletionRequestedAt?: number | null;
  deletionExpiresAt?: number | null;
}

function timestampPatch(
  status: LifecycleStatusInput,
  cachedExpiresAt?: number | null,
): {
  cloudDeletionExpiresAt?: number | null;
} {
  const patch: {
    cloudDeletionExpiresAt?: number | null;
  } = {};
  if (status.deletionExpiresAt != null) {
    patch.cloudDeletionExpiresAt = status.deletionExpiresAt;
  } else if (cachedExpiresAt != null) {
    patch.cloudDeletionExpiresAt = cachedExpiresAt;
  } else if (status.deletionExpiresAt === null && status.deletionRequestedAt !== undefined) {
    patch.cloudDeletionExpiresAt = null;
  }
  return patch;
}

export async function fetchWorkplaceLifecycleStatus(
  client: SupabaseClient,
  workplaceId: WorkplaceId,
  deviceId: DeviceEnrollmentId,
): Promise<WorkplaceLifecycleStatusResponse> {
  const { data, error } = await client.rpc('get_workplace_lifecycle_status', {
    p_workplace_id: workplaceId,
    p_origin_device_id: deviceId,
  });
  if (error) throw classifySyncRpcError(error);
  const parsed = parseWorkplaceLifecycleStatusResponse(data);
  if (parsed.workplaceId !== workplaceId) {
    throw new SyncContractValidationError(
      'Server returned mismatched workplaceId on lifecycle status',
    );
  }
  return parsed;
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
  const local = await workplaceSyncStateRepository.findState(workplaceId);
  if (
    status.lifecycleStatus !== 'not_found' &&
    status.incarnationId != null &&
    local?.cloudIncarnationId != null &&
    local.cloudIncarnationId !== status.incarnationId
  ) {
    await pauseForIncarnationIdentity(workplaceId, INCARNATION_MISMATCH_SYNC_ERROR);
    return 'incarnation_mismatch';
  }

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
    // Detach prior-generation conflicts without applying accepted cloud payloads so a
    // later keep-cloud cannot rewrite local-only books after the cloud link is cleared.
    await syncConflictRepository.retireOpenGenerationConflicts(workplaceId);
    await workplaceSyncStateRepository.upsertState(workplaceId, {
      cloudWorkplaceId: null,
      cloudIncarnationId: null,
      syncMode: 'off',
      syncPausedReason: 'cloud_expired',
      ...timestamps,
      lastSyncError: null,
    });
    return 'cloud_expired';
  }

  if (local?.cloudWorkplaceId && local.cloudIncarnationId == null) {
    await pauseForIncarnationIdentity(workplaceId, INCARNATION_MISMATCH_SYNC_ERROR);
    return 'incarnation_mismatch';
  }

  if (options?.onlyClearIfDeletionPending) {
    const latest = await workplaceSyncStateRepository.findState(workplaceId);
    if (latest?.syncPausedReason !== 'deletion_pending') return 'unchanged';
  }

  await workplaceSyncStateRepository.upsertState(workplaceId, {
    syncPausedReason: null,
    cloudDeletionExpiresAt: null,
    lastSyncError: null,
  });
  return 'resumed';
}
