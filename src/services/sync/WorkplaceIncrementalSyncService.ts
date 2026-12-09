import type { SupabaseClient } from '@supabase/supabase-js';
import { syncConflictRepository } from '@/src/data/repositories/SyncConflictRepository';
import type { SyncPushAction, SyncPushActionResult } from '@/src/domain/sync/actions';
import { parseSyncActionId } from '@/src/domain/sync/keys';
import {
  selectEligibleOutboxBatch,
  syncOutboxRepository,
  type SyncOutboxBatchTransition,
  unappliedStatuses,
} from '@/src/data/repositories/SyncOutboxRepository';
import type { SyncOutboxActionRecord } from '@/src/domain/sync/outboxState';
import { syncPullApplyRepository } from '@/src/data/repositories/SyncPullApplyRepository';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import type { WorkplaceId } from '@/src/types/ids';
import { CloudAuthService, cloudAuthService } from './CloudAuthService';
import {
  classifySyncRpcError,
  isSyncError,
  parsePullChangesResponse,
  parsePushActionsResponse,
  SyncContractValidationError,
  type DeviceEnrollment,
} from './contracts';
import { clearDeviceEnrollment } from './deviceEnrollmentStore';
import { getSupabaseClient, isSupabaseConfigured } from './supabaseClient';
import {
  applyWorkplaceLifecycleStatus,
  fetchWorkplaceLifecycleStatus,
} from './workplaceLifecycleStatus';
import { applySyncWorkplaceLocalEffects } from './syncWorkplaceLocalEffects';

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
  pushedConflictCount: number;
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
    pushedConflictCount: 0,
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

  /** Waits until no Workplace sync pass is in flight (used during worker shutdown). */
  async waitForIdle(): Promise<void> {
    while (this.inFlightByWorkplace.size > 0) {
      await Promise.allSettled([...this.inFlightByWorkplace.values()]);
    }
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
      if (isSyncError(error, 'auth_required', 'device_not_enrolled')) {
        await workplaceSyncStateRepository.upsertState(workplaceId, {
          syncPausedReason: 'auth_required',
          lastSyncError: error.message,
        });
        return emptyResult('auth_required', syncState.lastAcceptedCheckpoint);
      }
      // Transient network/RPC failures during enrollment must not abort the pass unhandled —
      // outbox retry and Keep-mine UX depend on a normal result shape.
      const message = error instanceof Error ? error.message : String(error);
      await workplaceSyncStateRepository.upsertState(workplaceId, {
        lastSyncError: message,
      });
      return emptyResult(null, syncState.lastAcceptedCheckpoint);
    }

    const result = emptyResult(null, syncState.lastAcceptedCheckpoint);

    const activeState = syncState;

    // When paused for pending cloud deletion, refresh server status on reconnect/sync
    // before attempting any push or pull.
    if (activeState.syncPausedReason === 'deletion_pending') {
      const stillPaused = await this.refreshLifecycleStatusBeforeSync(
        workplaceId,
        enrollment,
        activeState.cloudDeletionExpiresAt,
        result,
      );
      if (stillPaused) {
        return result;
      }
    }
    const cloudWorkplaceId = activeState.cloudWorkplaceId as WorkplaceId;
    const pushed = await this.drainOutbox(
      workplaceId,
      enrollment,
      cloudWorkplaceId,
      options,
      nowMs,
      result,
    );
    if (pushed.paused) return result;
    const pushErrorMessage = pushed.errorMessage;

    if (await this.pullChanges(workplaceId, enrollment, nowMs, result)) return result;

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
    let status;
    try {
      status = await fetchWorkplaceLifecycleStatus(this.client, workplaceId, enrollment.deviceId);
    } catch (error) {
      if (isSyncError(error, 'auth_required', 'device_not_enrolled', 'access_denied')) {
        await workplaceSyncStateRepository.upsertState(workplaceId, {
          syncPausedReason: 'auth_required',
          lastSyncError: error.message,
        });
        result.skippedReason = 'auth_required';
        return true;
      }
      // Still offline or server unreachable: keep pending-deletion pause intact.
      result.skippedReason = 'deletion_pending';
      result.deletionExpiresAt = cachedExpiresAt;
      return true;
    }
    return this.applyLifecycleToResult(workplaceId, status, result, cachedExpiresAt);
  }

  private async handleDeletionOrAccessError(
    workplaceId: WorkplaceId,
    enrollment: DeviceEnrollment,
    err: Error,
    result: IncrementalSyncRunResult,
  ): Promise<boolean> {
    if (isSyncError(err, 'deletion_pending')) {
      return this.applyLifecycleToResult(
        workplaceId,
        { lifecycleStatus: 'deletion_pending', deletionExpiresAt: err.deletionExpiresAt },
        result,
      );
    }
    if (isSyncError(err, 'deletion_expired')) {
      return this.applyLifecycleToResult(
        workplaceId,
        { lifecycleStatus: 'deletion_expired', deletionExpiresAt: err.deletionExpiresAt },
        result,
      );
    }
    if (isSyncError(err, 'access_denied')) {
      // Verify whether the cloud Workplace was permanently purged after the 30-day window.
      // Foreign-account access must pause without unlinking Account A's local Workplace.
      try {
        const status = await fetchWorkplaceLifecycleStatus(
          this.client,
          workplaceId,
          enrollment.deviceId,
        );
        if (
          status.lifecycleStatus === 'deletion_pending' ||
          status.lifecycleStatus === 'deletion_expired' ||
          status.lifecycleStatus === 'not_found'
        ) {
          return this.applyLifecycleToResult(workplaceId, status, result);
        }
      } catch (lifecycleError) {
        if (isSyncError(lifecycleError, 'access_denied')) {
          await syncOutboxRepository.requeueInFlight(workplaceId);
          await workplaceSyncStateRepository.upsertState(workplaceId, {
            syncPausedReason: 'auth_required',
            lastSyncError: lifecycleError.message,
          });
          result.skippedReason = 'auth_required';
          return true;
        }
        // Fall through to standard error handling if status refresh fails for other reasons.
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
    if (isSyncError(err, 'auth_required', 'device_not_enrolled')) {
      if (isSyncError(err, 'device_not_enrolled')) clearDeviceEnrollment();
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

  private async drainOutbox(
    workplaceId: WorkplaceId,
    enrollment: DeviceEnrollment,
    cloudWorkplaceId: WorkplaceId,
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
      const allActions = await syncOutboxRepository.listActions(workplaceId, {
        statuses: unappliedStatuses,
      });
      const batch = selectEligibleOutboxBatch(allActions, nowMs, forceRetry, batchSize);
      if (batch.length === 0) break;

      const claimed = await syncOutboxRepository.markBatchInFlight(
        workplaceId,
        batch.map(action => action.actionId),
      );
      if (claimed.length === 0) break;

      const envelopes: SyncPushAction[] = claimed.map(envelopeFor);

      const rpcRes = await this.client.rpc('push_workplace_actions', {
        p_workplace_id: cloudWorkplaceId,
        p_origin_device_id: enrollment.deviceId,
        p_actions: envelopes,
      });

      if (rpcRes.error) {
        const classified = classifySyncRpcError(rpcRes.error);
        if (classified instanceof SyncContractValidationError) {
          const transitions: SyncOutboxBatchTransition[] = [];
          let isolatedErrorMessage: string | null = null;
          let isolatedMadeProgress = false;
          for (const action of claimed) {
            const isolated = await this.client.rpc('push_workplace_actions', {
              p_workplace_id: cloudWorkplaceId,
              p_origin_device_id: enrollment.deviceId,
              p_actions: [envelopeFor(action)],
            });
            if (isolated.error) {
              const handled = await this.handleSyncRpcError(
                workplaceId,
                enrollment,
                isolated.error,
                result,
                { requeueInFlightOnAuth: true },
              );
              if (handled.paused) {
                const isDeletionPause =
                  result.skippedReason === 'deletion_pending' ||
                  result.skippedReason === 'cloud_expired';
                return {
                  paused: true,
                  errorMessage: isDeletionPause ? null : handled.error.message,
                };
              }
              if (handled.error instanceof SyncContractValidationError) {
                isolatedMadeProgress = true;
                transitions.push({
                  kind: 'validation_failure',
                  actionId: action.actionId,
                  code: 'INVALID_ACTION',
                  message: handled.error.message,
                });
              } else {
                isolatedErrorMessage = handled.error.message;
                transitions.push({
                  kind: 'retryable_failure',
                  actionId: action.actionId,
                  code: 'PUSH_FAILED',
                  message: handled.error.message,
                  nextRetryAt: nowMs + computeRetryBackoffMs(action.attemptCount),
                });
              }
              continue;
            }

            const parsed = parsePushActionsResponse(isolated.data);
            if (parsed.workplaceId !== cloudWorkplaceId) {
              throw new SyncContractValidationError('Push response workplaceId mismatch');
            }
            isolatedMadeProgress =
              (await this.applyPushResults(
                workplaceId,
                [action],
                parsed.results,
                nowMs,
                result,
                transitions,
              )) || isolatedMadeProgress;
          }
          await syncOutboxRepository.applyBatchTransitions(workplaceId, transitions);
          if (isolatedErrorMessage) {
            await workplaceSyncStateRepository.upsertState(workplaceId, {
              lastSyncError: isolatedErrorMessage,
            });
            return { paused: false, errorMessage: isolatedErrorMessage };
          }
          if (!isolatedMadeProgress) break;
          continue;
        }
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
          claimed.map(action => ({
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
      if (parsed.workplaceId !== cloudWorkplaceId) {
        throw new SyncContractValidationError('Push response workplaceId mismatch');
      }
      const transitions: SyncOutboxBatchTransition[] = [];
      const madeProgress = await this.applyPushResults(
        workplaceId,
        claimed,
        parsed.results,
        nowMs,
        result,
        transitions,
      );
      await syncOutboxRepository.applyBatchTransitions(workplaceId, transitions);
      if (!madeProgress) break;
    }

    return { paused: false, errorMessage: null };
  }

  private async applyPushResults(
    workplaceId: WorkplaceId,
    claimed: readonly SyncOutboxActionRecord[],
    outcomes: readonly SyncPushActionResult[],
    nowMs: number,
    result: IncrementalSyncRunResult,
    transitions: SyncOutboxBatchTransition[],
  ): Promise<boolean> {
    const resultById = new Map(outcomes.map(item => [item.actionId, item]));
    let madeProgress = false;
    for (const action of claimed) {
      const outcome = resultById.get(parseSyncActionId(action.actionId));
      if (!outcome) {
        transitions.push({
          kind: 'retryable_failure',
          actionId: action.actionId,
          code: 'MISSING_PUSH_RESULT',
          message: 'Server response omitted action result',
          nextRetryAt: nowMs + computeRetryBackoffMs(action.attemptCount),
        });
        continue;
      }
      madeProgress = true;
      if (isAppliedPushResult(outcome)) {
        transitions.push({
          kind: 'applied',
          actionId: action.actionId,
          serverSeq: outcome.serverSeq,
          newRevisions: outcome.newRevisions,
        });
      } else if (isConflictPushResult(outcome)) {
        const recorded = await syncConflictRepository.recordPushConflicts(
          workplaceId,
          outcome.conflicts,
          action,
        );
        if (recorded.userConflict) result.pushedConflictCount += outcome.conflicts.length;
      }
    }
    return madeProgress;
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
    let lastUpdatedSettings:
      | Awaited<ReturnType<typeof syncPullApplyRepository.applyPulledPage>>['updatedSettings']
      | undefined;

    if (!state?.cloudWorkplaceId) return true;

    while (true) {
      const rpcRes = await this.client.rpc('pull_workplace_changes', {
        p_workplace_id: state.cloudWorkplaceId,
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

      if (parsed.workplaceId !== state.cloudWorkplaceId) {
        throw new SyncContractValidationError('Pull response workplaceId mismatch');
      }

      const pageCheckpoint = parsed.hasMore ? (parsed.nextAfterSeq ?? afterSeq) : parsed.checkpoint;
      const applied = await syncPullApplyRepository.applyPulledPage({
        workplaceId,
        records: parsed.records,
        auditEvents: parsed.auditEvents,
        checkpoint: pageCheckpoint,
        syncedAt: nowMs,
      });

      result.pulledEntryCount += applied.appliedRecordCount + applied.appliedAuditCount;
      result.pullConflictCount += applied.conflictCount;
      result.checkpoint = applied.nextCheckpoint;

      if (applied.appliedRecordCount > 0 || applied.appliedAuditCount > 0) {
        anyEntriesApplied = true;
      }
      if (applied.updatedSettings) {
        lastUpdatedSettings = applied.updatedSettings;
      }
      if (applied.rebuildAccountIds.length > 0) {
        needsRebuildFlush = true;
      }

      if (!parsed.hasMore || parsed.nextAfterSeq === null) break;
      const lastSeq = parsed.nextAfterSeq;
      if (lastSeq <= afterSeq) break;
      afterSeq = lastSeq;
    }

    applySyncWorkplaceLocalEffects(workplaceId, {
      updatedSettings: lastUpdatedSettings,
      clearCaches: anyEntriesApplied,
      flushRebuilds: needsRebuildFlush,
      logLabel: 'Post-pull',
    });

    return false;
  }
}

function envelopeFor(action: SyncOutboxActionRecord): SyncPushAction {
  return {
    actionId: parseSyncActionId(action.actionId),
    clientEditedAt: action.clientEditedAt,
    writes: action.writes,
    auditEvents: action.auditEvents,
  };
}

function isConflictPushResult(
  outcome: SyncPushActionResult,
): outcome is Extract<SyncPushActionResult, { conflicts: unknown }> {
  return (
    outcome.status === 'conflict' ||
    (outcome.status === 'duplicate_idempotent' && 'conflicts' in outcome)
  );
}

function isAppliedPushResult(
  outcome: SyncPushActionResult,
): outcome is Extract<
  SyncPushActionResult,
  { serverSeq: number; newRevisions: Record<string, number> }
> {
  return (
    outcome.status === 'applied' ||
    (outcome.status === 'duplicate_idempotent' && !('conflicts' in outcome))
  );
}

export const workplaceIncrementalSyncService = new WorkplaceIncrementalSyncService();
