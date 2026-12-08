export { cloudAuthService } from './CloudAuthService';
export { cloudSignOutService, type SignOutWorkSummary } from './CloudSignOutService';
export type {
  AuthUserId,
  CloudWorkplace,
  CloudWorkplacesResponse,
  DeviceEnrollment,
  DeviceEnrollmentId,
  OwnedWorkplace,
  ActiveCloudWorkplace,
  PendingDeletionWorkplace,
  SyncErrorCode,
} from './contracts';
export { isSyncError, SyncError } from './contracts';
export type {
  SyncMode,
  SyncPausedReason,
  WorkplaceSyncStateRecord,
} from '@/src/domain/sync/outboxState';
export { isSupabaseConfigured } from './supabaseClient';
export {
  workplaceCloudDeletionService,
  type LocalDeleteWorkplaceResult,
  type WorkplaceRemovalImpact,
} from './WorkplaceCloudDeletionService';
export {
  workplaceConflictResolutionService,
  type InvalidatedDependentAction,
  type SyncConflictRecord,
} from './WorkplaceConflictResolutionService';
export {
  isLocalOnlyDivergenceOutboxRow,
  LOCAL_ONLY_DIVERGENCE_ERROR_CODE,
} from '@/src/data/repositories/SyncConflictRepository';
export type { IncrementalSyncRunResult } from './WorkplaceIncrementalSyncService';
export {
  workplaceSnapshotSyncService,
  type LocalWorkplaceSummary,
} from './WorkplaceSnapshotSyncService';
export { workplaceSyncWorker } from './WorkplaceSyncWorker';
export { listLocalWorkplacesWithSyncState, observeWorkplaceSyncState } from './syncClient';
