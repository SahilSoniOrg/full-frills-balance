import { syncConflictRepository } from '@/src/data/repositories/SyncConflictRepository';
import {
  summarizeWorkplaceOutbox,
  syncOutboxRepository,
  type OutboxWorkplaceSummary,
} from '@/src/data/repositories/SyncOutboxRepository';
import { workplaceSnapshotRepository } from '@/src/data/repositories/WorkplaceSnapshotRepository';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import type { WorkplaceId } from '@/src/types/ids';

export { cloudAuthService } from './CloudAuthService';
export { cloudBackupInsightService } from './cloudBackupInsightService';
export {
  cloudSignOutService,
  type CloudSignOutResult,
  type SignOutWorkSummary,
} from './CloudSignOutService';
export type {
  ActiveCloudWorkplace,
  AuthUserId,
  DeviceEnrollment,
  DeviceEnrollmentId,
  EnrolledDevice,
  RemovedDevice,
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
export { summarizeWorkplaceOutbox, type OutboxWorkplaceSummary };

export function observeWorkplaceSyncState(workplaceId: WorkplaceId) {
  return workplaceSyncStateRepository.observeState(workplaceId);
}

export function observeAllWorkplaceSyncStates() {
  return workplaceSyncStateRepository.observeAllStates();
}

export function observeAllOpenSyncConflicts() {
  return syncConflictRepository.observeAllOpenConflicts();
}

export function observeAllUnappliedSyncActions() {
  return syncOutboxRepository.observeAllUnappliedActions();
}

export function listLocalWorkplacesWithSyncState() {
  return workplaceSnapshotRepository.listLocalWorkplacesWithSyncState();
}

export function findWorkplaceSyncState(workplaceId: WorkplaceId) {
  return workplaceSyncStateRepository.findState(workplaceId);
}
