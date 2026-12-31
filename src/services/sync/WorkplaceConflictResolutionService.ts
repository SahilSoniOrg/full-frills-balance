import {
  syncConflictRepository,
  type DiscardConflictsPersistenceResult,
  type KeepCloudPersistenceResult,
  type SyncConflictRecord,
  type SyncConflictRepository,
} from '@/src/data/repositories/SyncConflictRepository';
import { syncOutboxRepository } from '@/src/data/repositories/SyncOutboxRepository';
import {
  workplaceSyncStateRepository,
  type WorkplaceSyncStateRepository,
} from '@/src/data/repositories/WorkplaceSyncStateRepository';
import type { SyncRecordKey } from '@/src/domain/sync/keys';
import type { SyncRecordPayload } from '@/src/domain/sync/recordCodec';
import type { SyncWorkplaceSettingsPayload } from '@/src/domain/sync/records';
import type { WorkplaceId } from '@/src/types/ids';
import { map, type Observable } from 'rxjs';
import {
  workplaceIncrementalSyncService,
  type IncrementalSyncRunResult,
  type WorkplaceIncrementalSyncService,
} from './WorkplaceIncrementalSyncService';
import { cloudAuthService } from './CloudAuthService';
import { withAccountTransitionLock } from './accountTransitionLock';
import { applySyncWorkplaceLocalEffects } from './syncWorkplaceLocalEffects';

export type { SyncConflictRecord };

interface KeepMineResolutionOptions {
  /** Immediately runs the normal push/pull path after enqueueing the reviewed proposal. */
  syncImmediately?: boolean;
  reviewedScope: string;
}

export type KeepMineResolutionOutcome = 'queued' | 'reconflicted';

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

  observeOpenConflicts(workplaceId: WorkplaceId): Observable<SyncConflictRecord[]> {
    return this.conflicts.observeOpenConflicts(workplaceId);
  }

  observeFailedValidationActions(workplaceId: WorkplaceId) {
    return syncOutboxRepository.observeFailedValidationActions(workplaceId);
  }

  observeUnappliedActions(workplaceId: WorkplaceId) {
    return syncOutboxRepository.observeUnappliedActions(workplaceId);
  }

  observeOpenConflictCount(workplaceId: WorkplaceId): Observable<number> {
    return this.conflicts.observeOpenConflictCount(workplaceId);
  }

  keepCloud(
    workplaceId: WorkplaceId,
    conflictId: string,
    reviewedScope: string,
  ): Promise<KeepCloudPersistenceResult> {
    return withAccountTransitionLock(async () => {
      const state = await this.syncStates.findState(workplaceId);
      const failure = await cloudAuthService.checkWorkplaceOwner(state?.cloudAccountUserId);
      if (failure) throw new Error(failure);
      return this.conflicts.applyKeepCloud(workplaceId, conflictId, reviewedScope);
    });
  }

  async keepMine(
    workplaceId: WorkplaceId,
    conflictId: string,
    options: KeepMineResolutionOptions,
  ): Promise<KeepMineResolutionResult> {
    const res = await this.conflicts.applyKeepMine(workplaceId, conflictId, options.reviewedScope);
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

    if (res.alreadyResolved && !res.newActionId) return result('queued');

    if (!res.alreadyResolved) {
      applySyncWorkplaceLocalEffects(workplaceId, {
        updatedSettings:
          res.updatedSettings ??
          (isSettingsKey(res.conflict.recordKey)
            ? settingsPayload(res.conflict.proposed?.payload)
            : null),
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
      return result('queued');
    }

    const newerConflict = await this.conflicts.findOpenByActionId(workplaceId, res.newActionId);
    if (newerConflict) return result('reconflicted', { newerConflict, syncResult });

    return result('queued', { syncResult });
  }

  discardMyConflicts(
    workplaceId: WorkplaceId,
    reviewedScope: string,
  ): Promise<DiscardConflictsPersistenceResult> {
    return withAccountTransitionLock(async () => {
      const state = await this.syncStates.findState(workplaceId);
      const failure = await cloudAuthService.checkWorkplaceOwner(state?.cloudAccountUserId);
      if (failure) throw new Error(failure);
      return this.conflicts.applyDiscardAllConflicts(workplaceId, reviewedScope);
    });
  }
}

function isSettingsKey(recordKey: SyncRecordKey): boolean {
  return recordKey.startsWith('workplace_settings:');
}

function settingsPayload(
  payload: SyncRecordPayload | null | undefined,
): SyncWorkplaceSettingsPayload | null {
  if (!payload || !('workplaceId' in payload)) return null;
  return payload as SyncWorkplaceSettingsPayload;
}

export const workplaceConflictResolutionService = new WorkplaceConflictResolutionService();

export { conflictScopeFingerprint } from '@/src/data/repositories/SyncConflictRepository';
