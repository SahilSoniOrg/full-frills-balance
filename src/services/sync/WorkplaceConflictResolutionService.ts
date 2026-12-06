import {
  syncConflictRepository,
  type DiscardConflictsPersistenceResult,
  type InvalidatedDependentAction,
  type KeepCloudPersistenceResult,
  type SyncConflictRecord,
  type SyncConflictRepository,
} from '@/src/data/repositories/SyncConflictRepository';
import type { WorkplaceId } from '@/src/types/ids';
import {
  workplaceSyncStateRepository,
  type WorkplaceSyncStateRepository,
} from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { map, type Observable } from 'rxjs';
import type { SyncActionId } from '@/src/domain/sync/keys';
import {
  workplaceIncrementalSyncService,
  type IncrementalSyncOptions,
  type IncrementalSyncRunResult,
  type WorkplaceIncrementalSyncService,
} from './WorkplaceIncrementalSyncService';
import { applySyncWorkplaceLocalEffects } from './syncWorkplaceLocalEffects';

export type { InvalidatedDependentAction, SyncConflictRecord };
type KeepCloudResolutionResult = KeepCloudPersistenceResult;

interface KeepMineResolutionOptions {
  nowMs?: number;
  /**
   * When true (or when `syncOptions` is provided), immediately runs the normal push/pull
   * sync path after enqueueing the rebased action so stale cloud revisions surface right away.
   */
  syncImmediately?: boolean;
  syncOptions?: IncrementalSyncOptions;
}

type KeepMineResolutionOutcome = 'queued' | 'applied' | 'reconflicted';

interface KeepMineResolutionResult {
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

type DiscardConflictsResolutionResult = DiscardConflictsPersistenceResult;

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
      applySyncWorkplaceLocalEffects(workplaceId, {
        updatedSettings: res.updatedSettings,
        flushRebuilds: res.rebuildAccountIds.length > 0,
        clearCaches: res.appliedAcceptedState,
        logLabel: 'Post-resolution',
      });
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
      nowMs: options.nowMs,
    });
    const result = (
      outcome: KeepMineResolutionOutcome,
      extra?: {
        newerConflict?: SyncConflictRecord | null;
        syncResult?: IncrementalSyncRunResult | null;
      },
    ): KeepMineResolutionResult => ({
      outcome,
      conflict: res.conflict,
      alreadyResolved: res.alreadyResolved,
      oldActionId: res.oldActionId,
      newActionId: res.newActionId,
      rebasedBaseRevisions: res.rebasedBaseRevisions,
      releasedActionIds: res.releasedActionIds,
      invalidatedActions: res.invalidatedActions,
      createdAuditIds: res.createdAuditIds,
      newerConflict: extra?.newerConflict ?? null,
      syncResult: extra?.syncResult ?? null,
    });

    if (res.alreadyResolved && res.conflict.replacementAcceptedSeq !== null)
      return result('applied');
    if (res.alreadyResolved && !res.newActionId) return result('queued');

    if (!res.alreadyResolved)
      applySyncWorkplaceLocalEffects(workplaceId, {
        updatedSettings: res.updatedSettings,
        flushRebuilds: res.rebuildAccountIds.length > 0,
        clearCaches: true,
        logLabel: 'Post-resolution',
      });

    const shouldSync = Boolean(options.syncImmediately || options.syncOptions);
    if (!shouldSync || !res.newActionId) return result('queued');

    let syncResult: IncrementalSyncRunResult | null = null;
    try {
      syncResult = await this.incrementalSync.syncWorkplace(workplaceId, {
        forceRetry: true,
        ...options.syncOptions,
      });
    } catch {
      // Local keep-mine persistence already succeeded; treat sync-phase failures as queued.
      return result('queued');
    }

    const newerConflict = await this.conflicts.findOpenByActionId(workplaceId, res.newActionId);
    if (newerConflict) return result('reconflicted', { newerConflict, syncResult });

    const persisted = await this.conflicts.findByConflictId(workplaceId, conflictId);
    const accepted =
      persisted?.replacementActionId === res.newActionId &&
      persisted.replacementAcceptedSeq !== null;
    return result(accepted ? 'applied' : 'queued', { syncResult });
  }

  /**
   * **Discard my conflicts:** Atomically closes all open conflicts, removes ONLY their
   * conflicted proposal actions, preserves unrelated conflict-free outbox actions, and
   * revalidates held actions (surfacing any whose required records no longer exist).
   */
  async discardMyConflicts(workplaceId: WorkplaceId): Promise<DiscardConflictsResolutionResult> {
    const res = await this.conflicts.applyDiscardAllConflicts(workplaceId);
    if (res.discardedConflictIds.length > 0) {
      applySyncWorkplaceLocalEffects(workplaceId, {
        updatedSettings: res.updatedSettings,
        flushRebuilds: res.rebuildAccountIds.length > 0,
        clearCaches: res.rebuildAccountIds.length > 0 || res.updatedSettings !== null,
        logLabel: 'Post-resolution',
      });
    }
    return res;
  }
}

export const workplaceConflictResolutionService = new WorkplaceConflictResolutionService();
