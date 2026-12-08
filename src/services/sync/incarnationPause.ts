import { syncOutboxRepository } from '@/src/data/repositories/SyncOutboxRepository';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import type { WorkplaceId } from '@/src/types/ids';

/** Local knows a generation id that does not match the cloud Workplace. */
export const INCARNATION_MISMATCH_SYNC_ERROR =
  'This cloud Workplace has a missing or different data identity. Sync is paused. Export this local copy before replacing it with the current cloud Workplace.';

/** Pause sync for an unknown or changed cloud generation without touching local books or queued edits. */
export async function pauseForIncarnationIdentity(
  workplaceId: WorkplaceId,
  lastSyncError: string,
): Promise<void> {
  await syncOutboxRepository.requeueInFlight(workplaceId);
  await workplaceSyncStateRepository.upsertState(workplaceId, {
    syncPausedReason: 'incarnation_mismatch',
    lastSyncError,
  });
}
