import { syncOutboxRepository } from '@/src/data/repositories/SyncOutboxRepository';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import type { WorkplaceId } from '@/src/types/ids';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  classifySyncRpcError,
  parseWorkplaceLifecycleStatusResponse,
  SyncContractValidationError,
  type DeviceEnrollmentId,
  type WorkplaceLifecycleStatusResponse,
} from './contracts';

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
  const state = await workplaceSyncStateRepository.findState(workplaceId);
  const cloudWorkplaceId = state?.cloudWorkplaceId ?? workplaceId;
  const { data, error } = await client.rpc('get_workplace_lifecycle_status', {
    p_workplace_id: cloudWorkplaceId,
    p_origin_device_id: deviceId,
  });
  if (error) throw classifySyncRpcError(error);
  const parsed = parseWorkplaceLifecycleStatusResponse(data);
  if (parsed.workplaceId !== cloudWorkplaceId) {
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
      syncMode: 'off',
      syncPausedReason: 'cloud_expired',
      ...timestamps,
      lastSyncError: null,
    });
    return 'cloud_expired';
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
