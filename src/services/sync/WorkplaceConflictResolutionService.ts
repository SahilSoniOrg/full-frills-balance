import { snapshotService } from '@/src/data/cache/SnapshotService';
import {
  syncConflictRepository,
  type DiscardConflictsPersistenceResult,
  type InvalidatedDependentAction,
  type KeepCloudPersistenceResult,
  type SyncConflictRecord,
  type SyncConflictRepository,
  type SyncConflictStatus,
} from '@/src/data/repositories/SyncConflictRepository';
import { logger } from '@/src/services/observability/logger';
import { preferences } from '@/src/services/preferences';
import { reactiveDataService } from '@/src/services/ReactiveDataService';
import { rebuildQueueService } from '@/src/services/RebuildQueueService';
import type { WorkplaceId } from '@/src/types/ids';
import {
  workplaceSyncStateRepository,
  type WorkplaceSyncStateRepository,
} from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { map, type Observable } from 'rxjs';
import type { SyncActionId } from './outboxContracts';
import {
  workplaceIncrementalSyncService,
  type IncrementalSyncOptions,
  type IncrementalSyncRunResult,
  type WorkplaceIncrementalSyncService,
} from './WorkplaceIncrementalSyncService';
import { normalizeSyncedWorkplaceSettings } from './workplaceSettingsSyncPayload';

export type { InvalidatedDependentAction, SyncConflictRecord, SyncConflictStatus };
export type KeepCloudResolutionResult = KeepCloudPersistenceResult;

export interface KeepMineResolutionOptions {
  /** Override generated actionId (primarily for deterministic tests). Must differ from conflicted actionId. */
  newActionId?: SyncActionId;
  nowMs?: number;
  /**
   * When true (or when `syncOptions` is provided), immediately runs the normal push/pull
   * sync path after enqueueing the rebased action so stale cloud revisions surface right away.
   */
  syncImmediately?: boolean;
  syncOptions?: IncrementalSyncOptions;
}

export type KeepMineResolutionOutcome = 'queued' | 'applied' | 'reconflicted';

export interface KeepMineResolutionResult {
  outcome: KeepMineResolutionOutcome;
  conflict: SyncConflictRecord;
  alreadyResolved: boolean;
  oldActionId: SyncActionId;
  newActionId: SyncActionId | null;
  rebasedBaseRevisions: Record<string, number | null>;
  releasedActionIds: SyncActionId[];
  invalidatedActions: InvalidatedDependentAction[];
  createdAuditIds: string[];
  newerConflict: SyncConflictRecord | null;
  syncResult: IncrementalSyncRunResult | null;
}

export type DiscardConflictsResolutionResult = DiscardConflictsPersistenceResult;

/**
 * UI-independent domain service for resolving Workplace sync conflicts.
 * Delegates durable atomic persistence to `SyncConflictRepository` and reuses
 * `WorkplaceIncrementalSyncService`'s normal push/pull path for **Keep mine**.
 */
export class WorkplaceConflictResolutionService {
  constructor(
    private readonly conflicts: SyncConflictRepository = syncConflictRepository,
    private readonly incrementalSync: WorkplaceIncrementalSyncService = workplaceIncrementalSyncService,
    private readonly syncStates: WorkplaceSyncStateRepository = workplaceSyncStateRepository,
  ) {}

  async isWorkplaceSynced(workplaceId: WorkplaceId): Promise<boolean> {
    const state = await this.syncStates.findState(workplaceId);
    return state !== null && state.cloudWorkplaceId !== null;
  }

  observeIsWorkplaceSynced(workplaceId: WorkplaceId): Observable<boolean> {
    return this.syncStates
      .observeState(workplaceId)
      .pipe(map(state => state !== null && state.cloudWorkplaceId !== null));
  }

  listOpenConflicts(workplaceId: WorkplaceId): Promise<SyncConflictRecord[]> {
    return this.conflicts.listOpenConflicts(workplaceId);
  }

  listConflicts(
    workplaceId: WorkplaceId,
    options?: { statuses?: readonly SyncConflictStatus[] },
  ): Promise<SyncConflictRecord[]> {
    return this.conflicts.listConflicts(workplaceId, options);
  }

  countOpenConflicts(workplaceId: WorkplaceId): Promise<number> {
    return this.conflicts.countOpenConflicts(workplaceId);
  }

  observeOpenConflictCount(workplaceId: WorkplaceId): Observable<number> {
    return this.conflicts.observeOpenConflictCount(workplaceId);
  }

  /**
   * **Keep cloud:** Closes the conflict, discards its conflicted local proposal,
   * keeps the newest accepted cloud state (never overwriting a newer cloud revision
   * with an older `acceptedState`), and revalidates dependent held actions atomically.
   */
  async keepCloud(
    workplaceId: WorkplaceId,
    conflictId: string,
  ): Promise<KeepCloudResolutionResult> {
    const res = await this.conflicts.applyKeepCloud(workplaceId, conflictId);
    if (!res.alreadyResolved) {
      this.applySideEffects(
        workplaceId,
        res.updatedSettings,
        res.rebuildAccountIds.length > 0,
        res.appliedAcceptedState,
      );
    }
    return res;
  }

  /**
   * **Keep mine:** Creates a brand-new `actionId` rebased against `conflict.acceptedRevision`,
   * closes the conflict, removes the old conflicted action, applies local state + any required
   * reinstatement audit event, and revalidates dependent held actions atomically.
   *
   * When `syncImmediately` (or `syncOptions`) is provided, reuses the normal push/pull path.
   * If the cloud revision changed again, preserves the proposal and returns the newer conflict.
   */
  async keepMine(
    workplaceId: WorkplaceId,
    conflictId: string,
    options: KeepMineResolutionOptions = {},
  ): Promise<KeepMineResolutionResult> {
    const res = await this.conflicts.applyKeepMine(workplaceId, conflictId, {
      newActionId: options.newActionId,
      nowMs: options.nowMs,
    });

    if (res.alreadyResolved) {
      return {
        outcome: 'queued',
        conflict: res.conflict,
        alreadyResolved: true,
        oldActionId: res.oldActionId,
        newActionId: res.newActionId,
        rebasedBaseRevisions: res.rebasedBaseRevisions,
        releasedActionIds: res.releasedActionIds,
        invalidatedActions: res.invalidatedActions,
        createdAuditIds: res.createdAuditIds,
        newerConflict: null,
        syncResult: null,
      };
    }

    this.applySideEffects(workplaceId, res.updatedSettings, res.rebuildAccountIds.length > 0, true);

    const shouldSync = Boolean(options.syncImmediately || options.syncOptions);
    if (!shouldSync || !res.newActionId) {
      return {
        outcome: 'queued',
        conflict: res.conflict,
        alreadyResolved: false,
        oldActionId: res.oldActionId,
        newActionId: res.newActionId,
        rebasedBaseRevisions: res.rebasedBaseRevisions,
        releasedActionIds: res.releasedActionIds,
        invalidatedActions: res.invalidatedActions,
        createdAuditIds: res.createdAuditIds,
        newerConflict: null,
        syncResult: null,
      };
    }

    const syncResult = await this.incrementalSync.syncWorkplace(workplaceId, {
      forceRetry: true,
      ...options.syncOptions,
    });

    const newerConflict = await this.conflicts.findOpenByActionId(workplaceId, res.newActionId);
    if (newerConflict) {
      return {
        outcome: 'reconflicted',
        conflict: res.conflict,
        alreadyResolved: false,
        oldActionId: res.oldActionId,
        newActionId: res.newActionId,
        rebasedBaseRevisions: res.rebasedBaseRevisions,
        releasedActionIds: res.releasedActionIds,
        invalidatedActions: res.invalidatedActions,
        createdAuditIds: res.createdAuditIds,
        newerConflict,
        syncResult,
      };
    }

    const outcome: KeepMineResolutionOutcome =
      syncResult.skippedReason === null &&
      syncResult.pushedAppliedCount + syncResult.pushedDuplicateCount > 0
        ? 'applied'
        : 'queued';

    return {
      outcome,
      conflict: res.conflict,
      alreadyResolved: false,
      oldActionId: res.oldActionId,
      newActionId: res.newActionId,
      rebasedBaseRevisions: res.rebasedBaseRevisions,
      releasedActionIds: res.releasedActionIds,
      invalidatedActions: res.invalidatedActions,
      createdAuditIds: res.createdAuditIds,
      newerConflict: null,
      syncResult,
    };
  }

  /**
   * **Discard my conflicts:** Atomically closes all open conflicts, removes ONLY their
   * conflicted proposal actions, preserves unrelated conflict-free outbox actions, and
   * revalidates held actions (surfacing any whose required records no longer exist).
   */
  async discardMyConflicts(workplaceId: WorkplaceId): Promise<DiscardConflictsResolutionResult> {
    const res = await this.conflicts.applyDiscardAllConflicts(workplaceId);
    if (res.discardedConflictIds.length > 0) {
      this.applySideEffects(
        workplaceId,
        res.updatedSettings,
        res.rebuildAccountIds.length > 0,
        res.rebuildAccountIds.length > 0 || res.updatedSettings !== null,
      );
    }
    return res;
  }

  private applySideEffects(
    workplaceId: WorkplaceId,
    updatedSettings: KeepCloudPersistenceResult['updatedSettings'],
    needsRebuildFlush: boolean,
    clearCaches: boolean,
  ): void {
    if (updatedSettings) {
      preferences.workplace.projectSyncedSettings(
        workplaceId,
        normalizeSyncedWorkplaceSettings({
          ...updatedSettings,
          automaticTransactionCapture: updatedSettings.automaticTransactionCapture ?? undefined,
        }),
      );
    }
    if (clearCaches) {
      reactiveDataService.clearCache(workplaceId);
      snapshotService.clearSnapshotsForWorkplace(workplaceId);
    }
    if (needsRebuildFlush) {
      void rebuildQueueService.flush().catch(error => {
        logger.warn('[ConflictResolution] Post-resolution balance rebuild flush failed', {
          workplaceId,
          error,
        });
      });
    }
  }
}

export const workplaceConflictResolutionService = new WorkplaceConflictResolutionService();
