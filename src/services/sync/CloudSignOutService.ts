import { database } from '@/src/data/database/Database';
import SyncConflict from '@/src/data/models/SyncConflict';
import SyncOutboxAction from '@/src/data/models/SyncOutboxAction';
import Workplace from '@/src/data/models/Workplace';
import WorkplaceSyncState from '@/src/data/models/WorkplaceSyncState';
import { resetDatabase } from '@/src/services/integrity/integrityMaintenance';
import { logger } from '@/src/services/observability/logger';
import type { WorkplaceId } from '@/src/types/ids';
import { Q } from '@nozbe/watermelondb';
import { CloudAuthService, cloudAuthService } from './CloudAuthService';
import {
  clearCloudSyncIdentity,
  clearPlaintextUploadDisclosureAccepted,
} from './deviceEnrollmentStore';
import type { IncrementalSyncOptions } from './WorkplaceIncrementalSyncService';
import { summarizeSyncWorkload } from './syncClient';
import { WorkplaceSyncWorker, workplaceSyncWorker } from './WorkplaceSyncWorker';

export interface SignOutWorkSummary {
  localOnlyWorkplaceCount: number;
  localOnlyWorkplaceNames: string[];
  syncedWorkplaceCount: number;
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

interface CloudSignOutResetResult {
  remoteSignOutSucceeded: boolean;
  remoteSignOutError: string | null;
  resetStatus: 'committed' | 'committed_with_warnings';
  resetWarnings: string[];
}

interface CloudSignOutDependencies {
  auth?: CloudAuthService;
  worker?: WorkplaceSyncWorker;
  runFactoryReset?: typeof resetDatabase;
}

/**
 * Coordinates the Phase 1 explicit cloud-account sign-out lifecycle:
 * 1. Inspects local-only Workplaces, pending edits, open conflicts, and failed uploads.
 * 2. Offers Sync before signing out and returns refreshed post-sync counts.
 * 3. On explicit confirmation, stops background sync, attempts remote Supabase sign-out
 *    (never deleting cloud Workplaces even if remote sign-out fails), clears cached cloud
 *    identity, and runs the existing full local Factory Reset path.
 */
export class CloudSignOutService {
  private readonly auth: CloudAuthService;
  private readonly worker: WorkplaceSyncWorker;
  private readonly runFactoryReset: typeof resetDatabase;

  constructor(deps: CloudSignOutDependencies = {}) {
    this.auth = deps.auth ?? cloudAuthService;
    this.worker = deps.worker ?? workplaceSyncWorker;
    this.runFactoryReset = deps.runFactoryReset ?? resetDatabase;
  }

  async inspectPreSignOutState(): Promise<SignOutWorkSummary> {
    const [workplaces, syncStates, outboxActions, openConflictCount] = await Promise.all([
      database.get<Workplace>('workplaces').query().fetch(),
      database.get<WorkplaceSyncState>('workplace_sync_states').query().fetch(),
      database.get<SyncOutboxAction>('sync_outbox_actions').query().fetch(),
      database.get<SyncConflict>('sync_conflicts').query(Q.where('status', 'open')).fetchCount(),
    ]);

    const stateByWorkplace = new Map(syncStates.map(row => [row.workplaceId, row]));
    const syncedWorkplaceIds = new Set<WorkplaceId>();
    const localOnlyWorkplaceNames: string[] = [];
    let pausedWorkplaceCount = 0;
    const syncErrors: string[] = [];

    for (const wp of workplaces) {
      const state = stateByWorkplace.get(wp.id);
      if (state?.cloudWorkplaceId) {
        syncedWorkplaceIds.add(wp.id);
        if (state.syncMode !== 'automatic' || state.syncPausedReason != null) {
          pausedWorkplaceCount++;
        }
        if (state.lastSyncError) {
          syncErrors.push(state.lastSyncError);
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
      pendingPublishCount: syncStates.filter(state => Boolean(state.pendingPublishJson)).length,
      pendingEditCount: workload.signOutPendingEditCount,
      conflictCount: openConflictCount,
      failedUploadCount: workload.failedUploadCount,
      pausedWorkplaceCount,
      syncErrors,
    };
  }

  async syncBeforeSignOut(options: IncrementalSyncOptions = {}): Promise<SyncBeforeSignOutResult> {
    const syncStates = await database
      .get<WorkplaceSyncState>('workplace_sync_states')
      .query(Q.where('cloud_workplace_id', Q.notEq(null)))
      .fetch();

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
        const refreshedState = (
          await database
            .get<WorkplaceSyncState>('workplace_sync_states')
            .query(Q.where('workplace_id', state.workplaceId))
            .fetch()
        )[0];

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
   * - Always clears local books, downloaded cloud Workplaces, sync state, and cached cloud
   *   identity via the full Factory Reset path, even if remote Supabase sign-out fails.
   */
  async confirmSignOutAndReset(): Promise<CloudSignOutResetResult> {
    await this.worker.stop();

    let remoteSignOutSucceeded = true;
    let remoteSignOutError: string | null = null;
    try {
      await this.auth.signOut();
    } catch (cause) {
      remoteSignOutSucceeded = false;
      remoteSignOutError = cause instanceof Error ? cause.message : 'Remote cloud sign-out failed';
      logger.warn('[CloudSignOutService] Remote Supabase sign-out failed; continuing local reset', {
        error: cause,
      });
      await this.auth.signOutLocal();
    }

    clearPlaintextUploadDisclosureAccepted();
    clearCloudSyncIdentity();

    const resetResult = await this.runFactoryReset();
    return {
      remoteSignOutSucceeded,
      remoteSignOutError,
      resetStatus: resetResult.status,
      resetWarnings: resetResult.warnings,
    };
  }
}

export const cloudSignOutService = new CloudSignOutService();
