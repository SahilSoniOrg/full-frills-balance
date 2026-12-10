import { workplaceSnapshotRepository } from '@/src/data/repositories/WorkplaceSnapshotRepository';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import type { WorkplaceId } from '@/src/types/ids';

export { cloudAuthService } from './CloudAuthService';
export { cloudSignOutService, type SignOutWorkSummary } from './CloudSignOutService';
export type {
  ActiveCloudWorkplace,
  AuthUserId,
  DeviceEnrollment,
  DeviceEnrollmentId,
  PendingDeletionWorkplace,
  SyncErrorCode,
} from './contracts';
export { isSyncError } from './contracts';
export type {
  SyncMode,
  SyncPausedReason,
  WorkplaceSyncStateRecord,
} from '@/src/domain/sync/outboxState';
export { isSupabaseConfigured } from './supabaseClient';
export {
  workplaceCloudDeletionService,
  type WorkplaceRemovalImpact,
} from './WorkplaceCloudDeletionService';
export {
  workplaceConflictResolutionService,
  type SyncConflictRecord,
} from './WorkplaceConflictResolutionService';
export type { IncrementalSyncRunResult } from './WorkplaceIncrementalSyncService';
export {
  workplaceSnapshotSyncService,
  type LocalWorkplaceSummary,
} from './WorkplaceSnapshotSyncService';
export { workplaceSyncWorker } from './WorkplaceSyncWorker';

export function observeWorkplaceSyncState(workplaceId: WorkplaceId) {
  return workplaceSyncStateRepository.observeState(workplaceId);
}

export function listLocalWorkplacesWithSyncState() {
  return workplaceSnapshotRepository.listLocalWorkplacesWithSyncState();
}
