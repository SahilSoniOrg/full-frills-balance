export { cloudAuthService } from './CloudAuthService';
export { cloudSignOutService, type SignOutWorkSummary } from './CloudSignOutService';
export type {
  AuthUserId,
  DeviceEnrollment,
  DeviceEnrollmentId,
  OwnedWorkplace,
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
export { isLocalOnlyDivergenceOutboxRow } from '@/src/data/repositories/SyncConflictRepository';
export type { IncrementalSyncRunResult } from './WorkplaceIncrementalSyncService';
export {
  workplaceSnapshotSyncService,
  type LocalWorkplaceSummary,
} from './WorkplaceSnapshotSyncService';
export { workplaceSyncWorker } from './WorkplaceSyncWorker';
export { listLocalWorkplacesWithSyncState, observeWorkplaceSyncState } from './syncClient';
