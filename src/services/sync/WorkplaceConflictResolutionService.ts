import {
  syncConflictRepository,
  type DiscardConflictsPersistenceResult,
  type DiscardFailedActionPersistenceResult,
  type InvalidatedDependentAction,
  type KeepCloudPersistenceResult,
  type SyncConflictRecord,
  type SyncConflictRepository,
} from '@/src/data/repositories/SyncConflictRepository';
import { syncOutboxRepository } from '@/src/data/repositories/SyncOutboxRepository';
import type { WorkplaceId } from '@/src/types/ids';
import {
  workplaceSyncStateRepository,
  type WorkplaceSyncStateRepository,
} from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { map, type Observable } from 'rxjs';
import type { SyncRecordKey } from '@/src/domain/sync/keys';
import type { SyncRecordPayload } from '@/src/domain/sync/recordCodec';
import type { SyncWorkplaceSettingsPayload } from '@/src/domain/sync/records';
import {
  workplaceIncrementalSyncService,
  type IncrementalSyncRunResult,
  type WorkplaceIncrementalSyncService,
} from './WorkplaceIncrementalSyncService';
import { applySyncWorkplaceLocalEffects } from './syncWorkplaceLocalEffects';

export type { InvalidatedDependentAction, SyncConflictRecord };
type KeepCloudResolutionResult = KeepCloudPersistenceResult;

interface KeepMineResolutionOptions {
  nowMs?: number;
  /** Immediately runs the normal push/pull path after enqueueing the reviewed proposal. */
  syncImmediately?: boolean;
}

type KeepMineResolutionOutcome = 'queued' | 'applied' | 'reconflicted';

interface KeepMineResolutionResult {
  outcome: KeepMineResolutionOutcome;
  conflict: SyncConflictRecord;
  alreadyResolved: boolean;
  oldActionId: string;
  newActionId: string | null;
  rebasedBaseRevisions: Record<string, number | null>;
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

  observeIsWorkplaceSynced(workplaceId: WorkplaceId): Observable<boolean> {
    return this.syncStates
      .observeState(workplaceId)
      .pipe(map(state => state !== null && state.cloudWorkplaceId !== null));
  }

  listOpenConflicts(workplaceId: WorkplaceId): Promise<SyncConflictRecord[]> {
    return this.conflicts.listOpenConflicts(workplaceId);
  }

  observeFailedValidationActions(workplaceId: WorkplaceId) {
    return syncOutboxRepository.observeFailedValidationActions(workplaceId);
  }

  discardFailedValidationAction(
    workplaceId: WorkplaceId,
    actionId: string,
  ): Promise<DiscardFailedActionPersistenceResult> {
    return this.conflicts.discardFailedValidationAction(workplaceId, actionId);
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
    return this.conflicts.applyKeepCloud(workplaceId, conflictId);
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
      newerConflict: extra?.newerConflict ?? null,
      syncResult: extra?.syncResult ?? null,
    });

    if (res.alreadyResolved && res.conflict.replacementAcceptedSeq !== null)
      return result('applied');
    if (res.alreadyResolved && !res.newActionId) return result('queued');

    if (!res.alreadyResolved) {
      const recordKey = res.conflict.recordKey;
      applySyncWorkplaceLocalEffects(workplaceId, {
        updatedSettings: isSettingsKey(recordKey)
          ? settingsPayload(res.conflict.proposed?.payload)
          : null,
        flushRebuilds: true,
        clearCaches: true,
        logLabel: 'Post-resolution',
      });
    }

    if (!options.syncImmediately || !res.newActionId) return result('queued');

    let syncResult: IncrementalSyncRunResult | null = null;
    try {
      syncResult = await this.incrementalSync.syncWorkplace(workplaceId, { forceRetry: true });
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
    return res;
  }
}

function isSettingsKey(recordKey: SyncRecordKey): boolean {
  return recordKey.startsWith('workplace_settings:');
}

function settingsPayload(
  payload: SyncRecordPayload | null | undefined,
): SyncWorkplaceSettingsPayload | null {
  if (!payload || !('workplaceId' in payload)) return null;
  return payload as import('@/src/domain/sync/records').SyncWorkplaceSettingsPayload;
}

export const workplaceConflictResolutionService = new WorkplaceConflictResolutionService();
