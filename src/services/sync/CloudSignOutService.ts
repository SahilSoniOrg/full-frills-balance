import { syncConflictRepository } from '@/src/data/repositories/SyncConflictRepository';
import { syncOutboxRepository } from '@/src/data/repositories/SyncOutboxRepository';
import { workplaceSnapshotRepository } from '@/src/data/repositories/WorkplaceSnapshotRepository';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { summarizeSyncWorkload } from '@/src/domain/sync/outboxState';
import { logger } from '@/src/services/observability/logger';
import { preferences } from '@/src/services/preferences';
import { workplaceService } from '@/src/services/WorkplaceService';
import { evictWorkplaceReactiveCaches } from '@/src/services/reactive/evictWorkplaceReactiveCaches';
import type { WorkplaceId } from '@/src/types/ids';
import { CloudAuthService, cloudAuthService } from './CloudAuthService';
import { clearPlaintextUploadDisclosureAccepted } from './deviceEnrollmentStore';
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
 * 3. On explicit confirmation, stops background sync, removes ONLY cloud-synced
 *    Workplaces from this Device while the current session is still intact, verifies
 *    those rows are gone, then signs this Device out of Supabase with local scope.
 *    Cloud Workplaces are never deleted. Local-only Workplaces stay on the Device.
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
   * - Verifies those database rows are gone before dropping auth, so a failed removal
   *   stays recoverable on the same account instead of exposing leftover books later.
   * - Distinguishes post-commit cleanup warnings from a failed deletion.
   * - If the active Workplace was removed and a local-only Workplace remains, activates it.
   */
  async confirmSignOutAndReset(): Promise<CloudSignOutResult> {
    try {
      await this.worker.stop();
      const workplaces = await workplaceSnapshotRepository.listLocalWorkplacesWithSyncState();
      const syncedWorkplaces = workplaces.filter(wp => wp.cloudWorkplaceId !== null);

      const warnings: string[] = [];
      const syncedIds = new Set(syncedWorkplaces.map(wp => wp.workplaceId));
      const activeBeforeCleanup = preferences.device.activeWorkplaceId;
      for (const wp of syncedWorkplaces) {
        try {
          const result = await this.deleteLocalWorkplace(wp.workplaceId);
          warnings.push(...result.warnings);
        } catch (cause) {
          logger.warn('[CloudSignOutService] Workplace removal failed', { error: cause });
          throw new Error(`Could not remove synced workplaces from this device: ${wp.name}`);
        }
      }
      for (const wp of workplaces) {
        if (wp.cloudWorkplaceId !== null || !wp.hasPendingPublish) continue;
        await workplaceSyncStateRepository.upsertState(wp.workplaceId, {
          pendingPublishId: null,
          lastSyncError: null,
          syncPausedReason: null,
        });
      }
      const remainingAfterCleanup =
        await workplaceSnapshotRepository.listLocalWorkplacesWithSyncState();
      if (
        remainingAfterCleanup.some(
          wp => wp.cloudWorkplaceId !== null || syncedIds.has(wp.workplaceId),
        )
      ) {
        throw new Error('Could not remove synced workplaces from this device');
      }
      if (remainingAfterCleanup.some(wp => wp.hasPendingPublish)) {
        throw new Error('Could not clear pending publication on this device');
      }

      for (const wp of syncedWorkplaces) {
        try {
          if (remainingAfterCleanup.length > 0) {
            evictWorkplaceReactiveCaches({
              from: wp.workplaceId,
              to: remainingAfterCleanup[0].workplaceId,
            });
          } else {
            evictWorkplaceReactiveCaches();
            break;
          }
        } catch (error) {
          logger.warn('[CloudSignOutService] Reactive cache cleanup failed', { error });
          warnings.push('Reactive cache cleanup failed');
        }
      }

      if (
        (!preferences.device.activeWorkplaceId ||
          (activeBeforeCleanup && syncedIds.has(activeBeforeCleanup))) &&
        remainingAfterCleanup.length > 0
      ) {
        workplaceService.publishActiveWorkplace(remainingAfterCleanup[0].workplaceId);
      }

      let remoteSignOutSucceeded = true;
      let remoteSignOutError: string | null = null;
      try {
        await this.auth.signOutLocal();
      } catch (cause) {
        if (await this.auth.getSession()) throw cause;
        remoteSignOutSucceeded = false;
        remoteSignOutError =
          cause instanceof Error ? cause.message : 'Device cloud sign-out failed';
        logger.warn(
          '[CloudSignOutService] Device Supabase sign-out failed; local identity was still cleared',
          { error: cause },
        );
      }

      clearPlaintextUploadDisclosureAccepted();

      return {
        remoteSignOutSucceeded,
        remoteSignOutError,
        removedSyncedWorkplaceCount: syncedWorkplaces.length,
        remainingLocalWorkplaceCount: remainingAfterCleanup.length,
        resetStatus: warnings.length > 0 ? 'committed_with_warnings' : 'committed',
        resetWarnings: warnings,
      };
    } finally {
      this.worker.start();
    }
  }
}

export const cloudSignOutService = new CloudSignOutService();
