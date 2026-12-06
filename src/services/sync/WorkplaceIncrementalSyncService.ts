import type { SupabaseClient } from '@supabase/supabase-js';
import { snapshotService } from '@/src/data/cache/SnapshotService';
import { syncConflictRepository } from '@/src/data/repositories/SyncConflictRepository';
import {
  findReleasableHeldActionIds,
  selectEligibleOutboxBatch,
} from '@/src/data/repositories/syncOutboxDependencyGraph';
import {
  syncOutboxRepository,
  type SyncOutboxBatchTransition,
} from '@/src/data/repositories/SyncOutboxRepository';
import { syncPullApplyRepository } from '@/src/data/repositories/SyncPullApplyRepository';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { logger } from '@/src/services/observability/logger';
import { preferences } from '@/src/services/preferences';
import { reactiveDataService } from '@/src/services/ReactiveDataService';
import { rebuildQueueService } from '@/src/services/RebuildQueueService';
import type { WorkplaceId } from '@/src/types/ids';
import { CloudAuthService, cloudAuthService } from './CloudAuthService';
import {
  classifySyncRpcError,
  parsePullChangesResponse,
  parsePushActionsResponse,
  parseWorkplaceLifecycleStatusResponse,
  SYNC_CONTRACT_VERSION,
  SyncAccessDeniedError,
  SyncAuthRequiredError,
  SyncContractValidationError,
  SyncDeviceNotEnrolledError,
  SyncWorkplaceDeletionExpiredError,
  SyncWorkplaceDeletionPendingError,
  type DeviceEnrollment,
  type SyncPushActionResult,
} from './contracts';
import type { SyncOutboxActionRecord } from './outboxContracts';
import { getSupabaseClient } from './supabaseClient';
import { isCloudWorkplaceUploadEnabled, isSupabaseConfigured } from './supabaseConfig';
import { applyWorkplaceLifecycleStatus } from './workplaceLifecycleStatus';
import { toProjectableSyncedSettings } from './workplaceSettingsSyncPayload';

const DEFAULT_PUSH_BATCH_SIZE = 25;
const DEFAULT_PULL_PAGE_SIZE = 100;
const BASE_RETRY_BACKOFF_MS = 2_000;
const MAX_RETRY_BACKOFF_MS = 60_000;

export interface IncrementalSyncOptions {
  enrollment?: DeviceEnrollment;
  /** Bypass backoff timers on ready actions. */
  forceRetry?: boolean;
  nowMs?: number;
}

export interface IncrementalSyncRunResult {
  workplaceId: WorkplaceId;
  skippedReason:
    | 'not_configured'
    | 'not_synced'
    | 'sync_off'
    | 'auth_required'
    | 'deletion_pending'
    | 'cloud_expired'
    | null;
  pushedAppliedCount: number;
  pushedDuplicateCount: number;
  pushedConvergedCount: number;
  pushedConflictCount: number;
  pushedHeldCount: number;
  pushedValidationFailureCount: number;
  pulledEntryCount: number;
  pullConflictCount: number;
  checkpoint: number;
  deletionExpiresAt?: number | null;
}

export function emptyIncrementalSyncRunResult(
  workplaceId: WorkplaceId,
  skippedReason: IncrementalSyncRunResult['skippedReason'],
  overrides?: { checkpoint?: number },
): IncrementalSyncRunResult {
  return {
    workplaceId,
    skippedReason,
    pushedAppliedCount: 0,
    pushedDuplicateCount: 0,
    pushedConvergedCount: 0,
    pushedConflictCount: 0,
    pushedHeldCount: 0,
    pushedValidationFailureCount: 0,
    pulledEntryCount: 0,
    pullConflictCount: 0,
    checkpoint: overrides?.checkpoint ?? 0,
  };
}

function computeRetryBackoffMs(attemptCount: number): number {
  const exponent = Math.max(0, Math.min(attemptCount, 6));
  return Math.min(MAX_RETRY_BACKOFF_MS, BASE_RETRY_BACKOFF_MS * Math.pow(2, exponent));
}

export class WorkplaceIncrementalSyncService {
  private readonly auth: CloudAuthService;
  private readonly inFlightByWorkplace = new Map<WorkplaceId, Promise<IncrementalSyncRunResult>>();
  private readonly queuedFollowUpByWorkplace = new Map<WorkplaceId, IncrementalSyncOptions>();

  constructor(
    private readonly providedClient?: SupabaseClient,
    providedAuth?: CloudAuthService,
  ) {
    this.auth =
      providedAuth ?? (providedClient ? new CloudAuthService(providedClient) : cloudAuthService);
  }

  private get client(): SupabaseClient {
    return this.providedClient ?? getSupabaseClient();
  }

  /**
   * Single-flight sync per Workplace. Concurrent calls coalesce into at most one
   * queued follow-up pass so out-of-order hints or reconnect bursts never race.
   */
  async syncWorkplace(
    workplaceId: WorkplaceId,
    options: IncrementalSyncOptions = {},
  ): Promise<IncrementalSyncRunResult> {
    const existing = this.inFlightByWorkplace.get(workplaceId);
    if (existing) {
      const prevQueued = this.queuedFollowUpByWorkplace.get(workplaceId);
      this.queuedFollowUpByWorkplace.set(workplaceId, {
        ...prevQueued,
        ...options,
        forceRetry: Boolean(prevQueued?.forceRetry || options.forceRetry),
      });
      return existing;
    }

    const promise = this.runSyncLoop(workplaceId, options).finally(() => {
      this.inFlightByWorkplace.delete(workplaceId);
    });
    this.inFlightByWorkplace.set(workplaceId, promise);
    return promise;
  }

  private async runSyncLoop(
    workplaceId: WorkplaceId,
    initialOptions: IncrementalSyncOptions,
  ): Promise<IncrementalSyncRunResult> {
    let result = await this.executeSinglePass(workplaceId, initialOptions);
    while (this.queuedFollowUpByWorkplace.has(workplaceId)) {
      const nextOptions = this.queuedFollowUpByWorkplace.get(workplaceId)!;
      this.queuedFollowUpByWorkplace.delete(workplaceId);
      if (result.skippedReason === 'deletion_pending' || result.skippedReason === 'cloud_expired') {
        break;
      }
      result = await this.executeSinglePass(workplaceId, nextOptions);
    }
    return result;
  }

  private async executeSinglePass(
    workplaceId: WorkplaceId,
    options: IncrementalSyncOptions,
  ): Promise<IncrementalSyncRunResult> {
    const nowMs = options.nowMs ?? Date.now();
    const emptyResult = (
      skippedReason: IncrementalSyncRunResult['skippedReason'],
      checkpoint = 0,
    ): IncrementalSyncRunResult =>
      emptyIncrementalSyncRunResult(workplaceId, skippedReason, { checkpoint });

    if (!this.providedClient && !isSupabaseConfigured()) {
      return emptyResult('not_configured');
    }

    const syncState = await workplaceSyncStateRepository.findState(workplaceId);
    if (!syncState?.cloudWorkplaceId) {
      return emptyResult('not_synced');
    }
    if (syncState.syncMode !== 'automatic') {
      return emptyResult('sync_off', syncState.lastAcceptedCheckpoint);
    }
    if (syncState.syncPausedReason === 'cloud_expired') {
      return emptyResult('cloud_expired', syncState.lastAcceptedCheckpoint);
    }

    let enrollment: DeviceEnrollment;
    try {
      enrollment = await this.auth.resolveEnrollment(options.enrollment);
    } catch (error) {
      if (error instanceof SyncAuthRequiredError || error instanceof SyncDeviceNotEnrolledError) {
        await workplaceSyncStateRepository.upsertState(workplaceId, {
          syncPausedReason: 'auth_required',
          lastSyncError: error.message,
        });
        return emptyResult('auth_required', syncState.lastAcceptedCheckpoint);
      }
      throw error;
    }

    const result = emptyResult(null, syncState.lastAcceptedCheckpoint);

    // When paused for pending cloud deletion, refresh server status on reconnect/sync
    // before attempting any push or pull.
    if (syncState.syncPausedReason === 'deletion_pending') {
      const stillPaused = await this.refreshLifecycleStatusBeforeSync(
        workplaceId,
        enrollment,
        syncState.cloudDeletionExpiresAt,
        result,
      );
      if (stillPaused) {
        return result;
      }
    }
    const canUpload = isCloudWorkplaceUploadEnabled();
    let pushErrorMessage: string | null = null;

    // 1. Drain eligible outbox actions (push) if upload is enabled.
    if (canUpload) {
      const pushOutcome = await this.drainOutbox(workplaceId, enrollment, options, nowMs, result);
      pushErrorMessage = pushOutcome.errorMessage;
      if (pushOutcome.paused) {
        return result;
      }
    }

    // 2. Pull changes strictly after local checkpoint until caught up.
    const pullPaused = await this.pullChanges(workplaceId, enrollment, nowMs, result);
    if (pullPaused) {
      return result;
    }

    // 3. Release held actions if dependencies may now be satisfied after pull, and drain once more.
    if (canUpload && result.pulledEntryCount > 0) {
      const releasedCount = await this.releaseUnblockedHeldActions(workplaceId);
      if (releasedCount > 0) {
        const followUpPush = await this.drainOutbox(
          workplaceId,
          enrollment,
          options,
          nowMs,
          result,
        );
        if (followUpPush.errorMessage) {
          pushErrorMessage = followUpPush.errorMessage;
        }
      }
    }

    if (pushErrorMessage) {
      await workplaceSyncStateRepository.upsertState(workplaceId, {
        lastSyncError: pushErrorMessage,
      });
    }

    return result;
  }

  private async applyLifecycleToResult(
    workplaceId: WorkplaceId,
    status: {
      lifecycleStatus: 'active' | 'deletion_pending' | 'deletion_expired' | 'not_found';
      deletionRequestedAt?: number | null;
      deletionExpiresAt?: number | null;
    },
    result: IncrementalSyncRunResult,
    cachedExpiresAt?: number | null,
  ): Promise<boolean> {
    const applied = await applyWorkplaceLifecycleStatus(workplaceId, status, {
      cachedExpiresAt,
      requeueInFlight: true,
    });
    if (applied === 'deletion_pending') {
      result.skippedReason = 'deletion_pending';
      result.deletionExpiresAt = status.deletionExpiresAt ?? cachedExpiresAt ?? null;
      return true;
    }
    if (applied === 'cloud_expired') {
      result.skippedReason = 'cloud_expired';
      result.deletionExpiresAt = status.deletionExpiresAt ?? cachedExpiresAt ?? null;
      return true;
    }
    return false;
  }

  private async refreshLifecycleStatusBeforeSync(
    workplaceId: WorkplaceId,
    enrollment: DeviceEnrollment,
    cachedExpiresAt: number | null,
    result: IncrementalSyncRunResult,
  ): Promise<boolean> {
    const rpcRes = await this.client.rpc('get_workplace_lifecycle_status', {
      p_contract_version: SYNC_CONTRACT_VERSION,
      p_workplace_id: workplaceId,
      p_origin_device_id: enrollment.deviceId,
    });
    if (rpcRes.error) {
      const err = classifySyncRpcError(rpcRes.error);
      if (err instanceof SyncAuthRequiredError || err instanceof SyncDeviceNotEnrolledError) {
        await workplaceSyncStateRepository.upsertState(workplaceId, {
          syncPausedReason: 'auth_required',
          lastSyncError: err.message,
        });
        result.skippedReason = 'auth_required';
        return true;
      }
      // Still offline or server unreachable: keep pending-deletion pause intact.
      result.skippedReason = 'deletion_pending';
      result.deletionExpiresAt = cachedExpiresAt;
      return true;
    }
    const status = parseWorkplaceLifecycleStatusResponse(rpcRes.data);
    return this.applyLifecycleToResult(workplaceId, status, result, cachedExpiresAt);
  }

  private async handleDeletionOrAccessError(
    workplaceId: WorkplaceId,
    enrollment: DeviceEnrollment,
    err: Error,
    result: IncrementalSyncRunResult,
  ): Promise<boolean> {
    if (err instanceof SyncWorkplaceDeletionPendingError) {
      return this.applyLifecycleToResult(
        workplaceId,
        { lifecycleStatus: 'deletion_pending', deletionExpiresAt: err.deletionExpiresAt },
        result,
      );
    }
    if (err instanceof SyncWorkplaceDeletionExpiredError) {
      return this.applyLifecycleToResult(
        workplaceId,
        { lifecycleStatus: 'deletion_expired', deletionExpiresAt: err.deletionExpiresAt },
        result,
      );
    }
    if (err instanceof SyncAccessDeniedError) {
      // Verify whether the cloud Workplace was permanently purged after the 30-day window.
      const statusRpc = await this.client.rpc('get_workplace_lifecycle_status', {
        p_contract_version: SYNC_CONTRACT_VERSION,
        p_workplace_id: workplaceId,
        p_origin_device_id: enrollment.deviceId,
      });
      if (!statusRpc.error && statusRpc.data) {
        try {
          const status = parseWorkplaceLifecycleStatusResponse(statusRpc.data);
          if (
            status.lifecycleStatus === 'deletion_pending' ||
            status.lifecycleStatus === 'deletion_expired' ||
            status.lifecycleStatus === 'not_found'
          ) {
            return this.applyLifecycleToResult(workplaceId, status, result);
          }
        } catch {
          // Fall through to standard error handling if status payload is malformed.
        }
      }
    }
    return false;
  }

  private async handleSyncRpcError(
    workplaceId: WorkplaceId,
    enrollment: DeviceEnrollment,
    rawError: { message: string },
    result: IncrementalSyncRunResult,
    options?: { requeueInFlightOnAuth?: boolean },
  ): Promise<{ paused: boolean; error: Error }> {
    const err = classifySyncRpcError(rawError);
    if (err instanceof SyncAuthRequiredError || err instanceof SyncDeviceNotEnrolledError) {
      if (options?.requeueInFlightOnAuth) {
        await syncOutboxRepository.requeueInFlight(workplaceId);
      }
      await workplaceSyncStateRepository.upsertState(workplaceId, {
        syncPausedReason: 'auth_required',
        lastSyncError: err.message,
      });
      result.skippedReason = 'auth_required';
      return { paused: true, error: err };
    }
    if (await this.handleDeletionOrAccessError(workplaceId, enrollment, err, result)) {
      return { paused: true, error: err };
    }
    return { paused: false, error: err };
  }

  private finalizeLocalEffects(
    workplaceId: WorkplaceId,
    options: { clearCache: boolean; flushRebuilds: boolean; label: string },
  ): void {
    if (options.clearCache) {
      reactiveDataService.clearCache(workplaceId);
      snapshotService.clearSnapshotsForWorkplace(workplaceId);
    }
    if (options.flushRebuilds) {
      void rebuildQueueService.flush().catch(error => {
        logger.warn(`[IncrementalSync] ${options.label} balance rebuild flush failed`, {
          workplaceId,
          error,
        });
      });
    }
  }

  private async drainOutbox(
    workplaceId: WorkplaceId,
    enrollment: DeviceEnrollment,
    options: IncrementalSyncOptions,
    nowMs: number,
    result: IncrementalSyncRunResult,
  ): Promise<{ paused: boolean; errorMessage: string | null }> {
    // Requeue any stale in_flight actions from a prior crash/lost response so they retry
    // with the exact same actionId.
    await syncOutboxRepository.requeueInFlight(workplaceId);

    const batchSize = DEFAULT_PUSH_BATCH_SIZE;
    const forceRetry = Boolean(options.forceRetry);

    while (true) {
      const allActions = await syncOutboxRepository.listActions(workplaceId);
      const batch = selectEligibleOutboxBatch(allActions, nowMs, forceRetry, batchSize);
      if (batch.length === 0) break;

      const claimed = await syncOutboxRepository.markBatchInFlight(
        workplaceId,
        batch.map(action => action.actionId),
        nowMs,
      );
      if (claimed.length === 0) break;

      const validActions: SyncOutboxActionRecord[] = claimed;
      const envelopes = claimed.map(action => ({
        actionId: action.actionId,
        kind: action.kind,
        clientEditedAt: action.clientEditedAt,
        baseRevisions: action.baseRevisions,
        dependencies: action.dependencies,
        payload: action.payload,
        auditEvents: action.auditEvents,
      }));

      const rpcRes = await this.client.rpc('push_workplace_actions', {
        p_contract_version: SYNC_CONTRACT_VERSION,
        p_workplace_id: workplaceId,
        p_origin_device_id: enrollment.deviceId,
        p_actions: envelopes,
      });

      if (rpcRes.error) {
        const handled = await this.handleSyncRpcError(
          workplaceId,
          enrollment,
          rpcRes.error,
          result,
          {
            requeueInFlightOnAuth: true,
          },
        );
        if (handled.paused) {
          const isDeletionPause =
            result.skippedReason === 'deletion_pending' || result.skippedReason === 'cloud_expired';
          return { paused: true, errorMessage: isDeletionPause ? null : handled.error.message };
        }
        await syncOutboxRepository.applyBatchTransitions(
          workplaceId,
          validActions.map(action => ({
            kind: 'retryable_failure' as const,
            actionId: action.actionId,
            code: 'PUSH_FAILED',
            message: handled.error.message,
            nextRetryAt: nowMs + computeRetryBackoffMs(action.attemptCount),
          })),
        );
        await workplaceSyncStateRepository.upsertState(workplaceId, {
          lastSyncError: handled.error.message,
        });
        return { paused: false, errorMessage: handled.error.message };
      }

      const parsed = parsePushActionsResponse(rpcRes.data);

      const resultById = new Map<string, SyncPushActionResult>(
        parsed.results.map(r => [r.actionId, r]),
      );

      let madeProgress = false;
      const batchTransitions: SyncOutboxBatchTransition[] = [];
      const complexOutcomes: { action: SyncOutboxActionRecord; outcome: SyncPushActionResult }[] =
        [];

      for (const action of validActions) {
        const outcome = resultById.get(action.actionId);
        if (!outcome) {
          batchTransitions.push({
            kind: 'retryable_failure',
            actionId: action.actionId,
            code: 'MISSING_PUSH_RESULT',
            message: 'Server response omitted action result',
            nextRetryAt: nowMs + computeRetryBackoffMs(action.attemptCount),
          });
          continue;
        }

        if (outcome.status === 'applied' || outcome.status === 'duplicate_idempotent') {
          if (outcome.serverSeq === undefined) {
            batchTransitions.push({
              kind: 'retryable_failure',
              actionId: action.actionId,
              code: 'MISSING_SERVER_SEQ',
              message: 'Successful push result omitted serverSeq',
              nextRetryAt: nowMs + computeRetryBackoffMs(action.attemptCount),
            });
            continue;
          }
          batchTransitions.push({
            kind: 'applied',
            actionId: action.actionId,
            serverSeq: outcome.serverSeq,
            serverAcceptedAt: outcome.serverAcceptedAt,
            newRevisions: outcome.newRevisions,
          });
          if (outcome.status === 'applied') result.pushedAppliedCount++;
          else result.pushedDuplicateCount++;
          madeProgress = true;
        } else if (
          outcome.status === 'planned_occurrence_converged' ||
          (outcome.status === 'conflict' && outcome.conflict)
        ) {
          complexOutcomes.push({ action, outcome });
          madeProgress = true;
        } else if (outcome.status === 'rejected_dependency') {
          batchTransitions.push({
            kind: 'held',
            actionId: action.actionId,
            code: outcome.errorCode ?? 'MISSING_DEPENDENCY',
            message:
              outcome.errorMessage ?? `Missing dependency ${outcome.missingDependency ?? ''}`,
          });
          result.pushedHeldCount++;
          madeProgress = true;
        } else if (outcome.status === 'rejected_validation') {
          batchTransitions.push({
            kind: 'validation_failure',
            actionId: action.actionId,
            code: outcome.errorCode ?? 'INVALID_ACTION_PAYLOAD',
            message: outcome.errorMessage ?? 'Action rejected by server validation',
          });
          result.pushedValidationFailureCount++;
          madeProgress = true;
        }
      }

      if (batchTransitions.length > 0) {
        await syncOutboxRepository.applyBatchTransitions(workplaceId, batchTransitions);
      }

      for (const { action, outcome } of complexOutcomes) {
        if (outcome.status === 'planned_occurrence_converged') {
          const payloadObj =
            action.payload && typeof action.payload === 'object'
              ? (action.payload as Record<string, unknown>)
              : {};
          const jrnObj =
            payloadObj.journal && typeof payloadObj.journal === 'object'
              ? (payloadObj.journal as { id?: string; plannedPaymentId?: string | null })
              : payloadObj.captureJournal && typeof payloadObj.captureJournal === 'object'
                ? (payloadObj.captureJournal as { id?: string; plannedPaymentId?: string | null })
                : null;
          const duplicateJournalId = typeof jrnObj?.id === 'string' ? jrnObj.id : null;
          const plannedPaymentId =
            typeof payloadObj.plannedPaymentId === 'string'
              ? payloadObj.plannedPaymentId
              : typeof jrnObj?.plannedPaymentId === 'string'
                ? jrnObj.plannedPaymentId
                : null;
          const convergedRes = await syncPullApplyRepository.applyPushOccurrenceConvergence({
            workplaceId,
            actionId: action.actionId,
            canonicalJournalId: outcome.canonicalJournalId ?? duplicateJournalId,
            duplicateJournalId,
            plannedPaymentId,
            nextOccurrence: outcome.nextOccurrence,
            plannedPaymentStatus: outcome.plannedPaymentStatus,
            serverSeq: outcome.serverSeq,
            serverAcceptedAt: outcome.serverAcceptedAt,
            newRevisions: outcome.newRevisions,
            syncedAt: nowMs,
          });
          this.finalizeLocalEffects(workplaceId, {
            clearCache: convergedRes.retiredDuplicateJournal,
            flushRebuilds: convergedRes.rebuildAccountIds.length > 0,
            label: 'Post-convergence',
          });
          result.pushedConvergedCount++;
        } else if (outcome.status === 'conflict' && outcome.conflict) {
          await syncConflictRepository.recordPushConflict(workplaceId, outcome.conflict, action);
          result.pushedConflictCount++;
        }
      }

      if (!madeProgress) break;
    }

    return { paused: false, errorMessage: null };
  }

  private async pullChanges(
    workplaceId: WorkplaceId,
    enrollment: DeviceEnrollment,
    nowMs: number,
    result: IncrementalSyncRunResult,
  ): Promise<boolean> {
    const pageSize = DEFAULT_PULL_PAGE_SIZE;
    const state = await workplaceSyncStateRepository.findState(workplaceId);
    let afterSeq = state?.lastAcceptedCheckpoint ?? 0;
    let anyEntriesApplied = false;
    let needsRebuildFlush = false;

    while (true) {
      const rpcRes = await this.client.rpc('pull_workplace_changes', {
        p_contract_version: SYNC_CONTRACT_VERSION,
        p_workplace_id: workplaceId,
        p_origin_device_id: enrollment.deviceId,
        p_after_seq: afterSeq,
        p_limit: pageSize,
      });

      if (rpcRes.error) {
        const handled = await this.handleSyncRpcError(
          workplaceId,
          enrollment,
          rpcRes.error,
          result,
        );
        if (handled.paused) return true;
        await workplaceSyncStateRepository.upsertState(workplaceId, {
          lastSyncError: handled.error.message,
        });
        return false;
      }

      const parsed = parsePullChangesResponse(rpcRes.data);

      if (parsed.workplaceId !== workplaceId) {
        throw new SyncContractValidationError('Pull response workplaceId mismatch');
      }

      const applied = await syncPullApplyRepository.applyPulledPage({
        workplaceId,
        entries: parsed.entries,
        nextSeq: parsed.nextSeq,
        syncedAt: nowMs,
      });

      result.pulledEntryCount += applied.appliedEntryCount;
      result.pullConflictCount += applied.createdConflictCount;
      result.checkpoint = applied.nextCheckpoint;

      if (applied.updatedSettings) {
        preferences.workplace.projectSyncedSettings(
          workplaceId,
          toProjectableSyncedSettings(applied.updatedSettings),
        );
      }

      if (applied.appliedEntryCount > 0) {
        anyEntriesApplied = true;
      }
      if (applied.rebuildAccountIds.length > 0) {
        needsRebuildFlush = true;
      }

      if (!parsed.hasMore || parsed.nextSeq <= afterSeq) {
        break;
      }
      afterSeq = parsed.nextSeq;
    }

    this.finalizeLocalEffects(workplaceId, {
      clearCache: anyEntriesApplied,
      flushRebuilds: needsRebuildFlush,
      label: 'Post-pull',
    });

    return false;
  }

  private async releaseUnblockedHeldActions(workplaceId: WorkplaceId): Promise<number> {
    const allActions = await syncOutboxRepository.listActions(workplaceId);
    const releasableIds = findReleasableHeldActionIds(allActions);
    if (releasableIds.length === 0) return 0;
    const released = await syncOutboxRepository.releaseHeld(workplaceId, releasableIds);
    return released.length;
  }
}

export const workplaceIncrementalSyncService = new WorkplaceIncrementalSyncService();
