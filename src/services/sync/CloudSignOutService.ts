import { syncConflictRepository } from '@/src/data/repositories/SyncConflictRepository';
import { syncOutboxRepository } from '@/src/data/repositories/SyncOutboxRepository';
import { workplaceSnapshotRepository } from '@/src/data/repositories/WorkplaceSnapshotRepository';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { summarizeSyncWorkload } from '@/src/domain/sync/outboxState';
import { logger } from '@/src/services/observability/logger';
import { preferences } from '@/src/services/preferences';
import { workplaceService } from '@/src/services/WorkplaceService';
import type { WorkplaceId } from '@/src/types/ids';
import { CloudAuthService, cloudAuthService } from './CloudAuthService';
import {
  clearCloudSyncIdentity,
  clearPlaintextUploadDisclosureAccepted,
} from './deviceEnrollmentStore';
import type { IncrementalSyncOptions } from './WorkplaceIncrementalSyncService';
import { WorkplaceSyncWorker, workplaceSyncWorker } from './WorkplaceSyncWorker';

export interface SignOutWorkSummary {
  localOnlyWorkplaceCount: number;
  localOnlyWorkplaceNames: string[];
  syncedWorkplaceCount: number;
  syncedWorkplaceNames: string[];
  pendingPublishCount: number;
  pendingEditCount: number;
  conflictCount: number;
  failedUploadCount: number;
  pausedWorkplaceCount: number;
  syncErrors: string[];
}

interface SyncBeforeSignOutResult {
  attemptedWorkplaceCount: number;
  failedWorkplaceCount: number;
  errors: string[];
  summary: SignOutWorkSummary;
}

export interface CloudSignOutResult {
  remoteSignOutSucceeded: boolean;
  remoteSignOutError: string | null;
  removedSyncedWorkplaceCount: number;
  remainingLocalWorkplaceCount: number;
  resetStatus: 'committed' | 'committed_with_warnings';
  resetWarnings: string[];
}

interface CloudSignOutDependencies {
  auth?: CloudAuthService;
  worker?: WorkplaceSyncWorker;
  deleteLocalWorkplace?: (
    id: WorkplaceId,
  ) => Promise<{ status: 'committed' | 'committed_with_warnings'; warnings: string[] }>;
}

/**
 * Coordinates explicit cloud-account sign-out:
 * 1. Inspects synced Workplaces, pending edits, open conflicts, and failed uploads.
 * 2. Offers Sync before signing out and returns refreshed post-sync counts.
 * 3. On explicit confirmation, stops background sync, attempts remote Supabase sign-out
 *    (never deleting cloud Workplaces), clears cached cloud identity, and removes ONLY
 *    cloud-synced Workplaces from this Device — keeping local-only Workplaces intact.
 */
export class CloudSignOutService {
  private readonly auth: CloudAuthService;
  private readonly worker: WorkplaceSyncWorker;
  private readonly deleteLocalWorkplace: (
    id: WorkplaceId,
  ) => Promise<{ status: 'committed' | 'committed_with_warnings'; warnings: string[] }>;

  constructor(deps: CloudSignOutDependencies = {}) {
    this.auth = deps.auth ?? cloudAuthService;
    this.worker = deps.worker ?? workplaceSyncWorker;
    this.deleteLocalWorkplace =
      deps.deleteLocalWorkplace ?? (id => workplaceService.deleteWorkplace(id));
  }

  async inspectPreSignOutState(): Promise<SignOutWorkSummary> {
    const [workplaces, outboxActions, openConflictCount] = await Promise.all([
      workplaceSnapshotRepository.listLocalWorkplacesWithSyncState(),
      syncOutboxRepository.listAllActions(),
      syncConflictRepository.countOpenConflicts(),
    ]);

    const syncedWorkplaceIds = new Set<WorkplaceId>();
    const syncedWorkplaceNames: string[] = [];
    const localOnlyWorkplaceNames: string[] = [];
    let pendingPublishCount = 0;
    let pausedWorkplaceCount = 0;
    const syncErrors: string[] = [];

    for (const wp of workplaces) {
      if (wp.hasPendingPublish) pendingPublishCount++;
      if (wp.cloudWorkplaceId) {
        syncedWorkplaceIds.add(wp.workplaceId);
        syncedWorkplaceNames.push(wp.name);
        if (wp.syncMode !== 'automatic' || wp.syncPausedReason != null) {
          pausedWorkplaceCount++;
        }
        if (wp.lastSyncError) {
          syncErrors.push(wp.lastSyncError);
        }
      } else {
        localOnlyWorkplaceNames.push(wp.name);
      }
    }

    const workload = summarizeSyncWorkload(
      outboxActions.filter(action => syncedWorkplaceIds.has(action.workplaceId)),
    );

    return {
      localOnlyWorkplaceCount: localOnlyWorkplaceNames.length,
      localOnlyWorkplaceNames,
      syncedWorkplaceCount: syncedWorkplaceIds.size,
      syncedWorkplaceNames,
      pendingPublishCount,
      pendingEditCount: workload.signOutPendingEditCount,
      conflictCount: openConflictCount,
      failedUploadCount: workload.failedUploadCount,
      pausedWorkplaceCount,
      syncErrors,
    };
  }

  async syncBeforeSignOut(options: IncrementalSyncOptions = {}): Promise<SyncBeforeSignOutResult> {
    const syncStates = await workplaceSyncStateRepository.listSyncedStates();

    let attemptedWorkplaceCount = 0;
    let failedWorkplaceCount = 0;
    const errors: string[] = [];

    for (const state of syncStates) {
      if (state.syncMode !== 'automatic') {
        continue;
      }
      attemptedWorkplaceCount++;
      try {
        const res = await this.worker.syncNow(state.workplaceId, options);
        const refreshedState = await workplaceSyncStateRepository.findState(state.workplaceId);

        if (res.skippedReason === 'auth_required') {
          failedWorkplaceCount++;
          errors.push(refreshedState?.lastSyncError || 'Sign in required to sync');
        } else if (refreshedState?.lastSyncError) {
          failedWorkplaceCount++;
          errors.push(refreshedState.lastSyncError);
        }
      } catch (cause) {
        failedWorkplaceCount++;
        errors.push(cause instanceof Error ? cause.message : 'Sync failed before sign-out');
      }
    }

    const summary = await this.inspectPreSignOutState();
    return {
      attemptedWorkplaceCount,
      failedWorkplaceCount,
      errors,
      summary,
    };
  }

  /**
   * Executes confirmed explicit cloud sign-out:
   * - Never deletes cloud Workplaces.
   * - Removes only cloud-synced Workplaces (and their local sync state/outbox/conflicts)
   *   from this Device, keeping all local-only Workplaces intact.
   * - If the active Workplace was removed and a local-only Workplace remains, activates it.
   */
  async confirmSignOutAndReset(): Promise<CloudSignOutResult> {
    await this.worker.stop();

    let remoteSignOutSucceeded = true;
    let remoteSignOutError: string | null = null;
    try {
      await this.auth.signOut();
    } catch (cause) {
      remoteSignOutSucceeded = false;
      remoteSignOutError = cause instanceof Error ? cause.message : 'Remote cloud sign-out failed';
      logger.warn('[CloudSignOutService] Remote Supabase sign-out failed; continuing local sign-out', {
        error: cause,
      });
      await this.auth.signOutLocal();
    }

    clearPlaintextUploadDisclosureAccepted();
    clearCloudSyncIdentity();

    const workplaces = await workplaceSnapshotRepository.listLocalWorkplacesWithSyncState();
    const syncedWorkplaces = workplaces.filter(wp => wp.cloudWorkplaceId !== null);
    const localOnlyWorkplaces = workplaces.filter(wp => wp.cloudWorkplaceId === null);

    const warnings: string[] = [];
    for (const wp of syncedWorkplaces) {
      try {
        const res = await this.deleteLocalWorkplace(wp.workplaceId);
        if (res.warnings.length > 0) warnings.push(...res.warnings);
      } catch (cause) {
        logger.warn('[CloudSignOutService] Failed removing synced workplace on sign-out', {
          workplaceId: wp.workplaceId,
          error: cause,
        });
        warnings.push(`Could not remove "${wp.name}" cleanly`);
      }
    }

    // Clear any leftover pending_publish_id on local-only workplaces so they stay cleanly local.
    for (const wp of localOnlyWorkplaces) {
      if (wp.hasPendingPublish) {
        await workplaceSyncStateRepository
          .upsertState(wp.workplaceId, { lastSyncError: null, syncPausedReason: null })
          .catch(() => {});
      }
    }

    // If active workplace was removed and local-only spaces remain, switch to the first local one.
    if (!preferences.device.activeWorkplaceId && localOnlyWorkplaces.length > 0) {
      workplaceService.publishActiveWorkplace(localOnlyWorkplaces[0].workplaceId);
    }

    // Restart worker cleanly (idle when signed out, ready for next sign-in).
    this.worker.start();

    return {
      remoteSignOutSucceeded,
      remoteSignOutError,
      removedSyncedWorkplaceCount: syncedWorkplaces.length,
      remainingLocalWorkplaceCount: localOnlyWorkplaces.length,
      resetStatus: warnings.length > 0 ? 'committed_with_warnings' : 'committed',
      resetWarnings: warnings,
    };
  }
}

export const cloudSignOutService = new CloudSignOutService();
