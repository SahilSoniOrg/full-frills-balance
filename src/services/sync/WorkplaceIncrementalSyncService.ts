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
import { applySyncWorkplaceLocalEffects } from './syncWorkplaceLocalEffects';
import { withAccountTransitionLock } from './accountTransitionLock';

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
    | 'owner_unknown'
    | 'account_mismatch'
    | 'auth_required'
    | 'installation_revoked'
    | 'deletion_pending'
    | 'cloud_expired'
    | null;
  pushedConflictCount: number;
  pushedValidationFailureCount: number;
  pulledEntryCount: number;
  pullConflictCount: number;
  checkpoint: number;
  deletionExpiresAt?: number | null;
  retryRequested?: boolean;
  /** A pass can fail without throwing, after persisting retry state. */
  errorMessage?: string;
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
    pushedValidationFailureCount: 0,
    pulledEntryCount: 0,
    pullConflictCount: 0,
    checkpoint: overrides?.checkpoint ?? 0,
  };
}

export function computeRetryBackoffMs(attemptCount: number): number {
  const exponent = Math.max(0, Math.min(attemptCount, 6));
  return Math.min(MAX_RETRY_BACKOFF_MS, BASE_RETRY_BACKOFF_MS * Math.pow(2, exponent));
}

function isDeletionSkippedReason(reason: IncrementalSyncRunResult['skippedReason']): boolean {
  return reason === 'deletion_pending' || reason === 'cloud_expired';
}

type PushBatchOutcome =
  | { status: 'ok'; madeProgress: boolean }
  | { status: 'validation_error' }
  | { status: 'paused'; errorMessage: string | null }
  | { status: 'retryable_error'; errorMessage: string };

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

  async checkOwner(
    workplaceId: WorkplaceId,
    enrollment?: DeviceEnrollment,
  ): Promise<IncrementalSyncRunResult['skippedReason']> {
    const state = await workplaceSyncStateRepository.findState(workplaceId);
    if (!state?.cloudWorkplaceId) return 'not_synced';
    const failure = await this.auth.checkWorkplaceOwner(state.cloudAccountUserId, enrollment);
    if (failure) return failure;
    const latest = await workplaceSyncStateRepository.findState(workplaceId);
    if (
      !latest?.cloudWorkplaceId ||
      latest.cloudWorkplaceId !== state.cloudWorkplaceId ||
      latest.cloudAccountUserId !== state.cloudAccountUserId
    )
      return 'account_mismatch';
    return null;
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
      if (result.skippedReason !== null) break;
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
    if (syncState.syncPausedReason === 'installation_revoked') {
      return emptyResult('installation_revoked', syncState.lastAcceptedCheckpoint);
    }
    const ownerFailure = await this.checkOwner(workplaceId, options.enrollment);
    if (ownerFailure) return emptyResult(ownerFailure, syncState.lastAcceptedCheckpoint);
    if (syncState.syncMode !== 'automatic') {
      return emptyResult('sync_off', syncState.lastAcceptedCheckpoint);
    }
    if (syncState.syncPausedReason === 'cloud_expired') {
      return emptyResult('cloud_expired', syncState.lastAcceptedCheckpoint);
    }

    const result = emptyResult(null, syncState.lastAcceptedCheckpoint);
    let enrollment: DeviceEnrollment;
    try {
      enrollment = await this.auth.resolveEnrollment(options.enrollment);
    } catch (error) {
      if (isSyncError(error, 'installation_revoked')) {
        await this.pauseForRevocation(workplaceId, result);
        return result;
      }
      if (isSyncError(error, 'auth_required', 'device_not_enrolled')) {
        await this.pauseForAuthRequired(workplaceId, error.message, result);
        return result;
      }
      // Transient network/RPC failures during enrollment must not abort the pass unhandled —
      // outbox retry and Keep-mine UX depend on a normal result shape.
      result.retryRequested = !(error instanceof SyncContractValidationError);
      const message = error instanceof Error ? error.message : String(error);
      result.errorMessage = message;
      await workplaceSyncStateRepository.upsertState(workplaceId, { lastSyncError: message });
      return result;
    }

    const enrolledOwnerFailure = await this.checkOwner(workplaceId, enrollment);
    if (enrolledOwnerFailure) {
      result.skippedReason = enrolledOwnerFailure;
      return result;
    }

    const cloudWorkplaceId = syncState.cloudWorkplaceId as WorkplaceId;
    const pushed = await this.drainOutbox(
      workplaceId,
      enrollment,
      cloudWorkplaceId,
      options,
      nowMs,
      result,
    );
    if (pushed.paused) return result;

    if (
      await this.pullChanges(
        workplaceId,
        cloudWorkplaceId,
        syncState.lastAcceptedCheckpoint,
        enrollment,
        nowMs,
        result,
      )
    ) {
      return result;
    }

    if (pushed.errorMessage) {
      result.errorMessage = pushed.errorMessage;
      result.retryRequested = true;
    }
    if (result.errorMessage) {
      await workplaceSyncStateRepository.upsertState(workplaceId, {
        lastSyncError: result.errorMessage,
      });
    }

    return result;
  }

  private async pauseForRevocation(
    workplaceId: WorkplaceId,
    result: IncrementalSyncRunResult,
  ): Promise<void> {
    clearDeviceEnrollment();
    await syncOutboxRepository.requeueInFlight(workplaceId);
    await workplaceSyncStateRepository.upsertState(workplaceId, {
      syncPausedReason: 'installation_revoked',
      lastSyncError: null,
    });
    result.skippedReason = 'installation_revoked';
  }

  private async pauseForAuthRequired(
    workplaceId: WorkplaceId,
    message: string,
    result: IncrementalSyncRunResult,
    options?: { requeueInFlight?: boolean },
  ): Promise<void> {
    if (options?.requeueInFlight) await syncOutboxRepository.requeueInFlight(workplaceId);
    await workplaceSyncStateRepository.upsertState(workplaceId, {
      syncPausedReason: 'auth_required',
      lastSyncError: message,
    });
    result.skippedReason = 'auth_required';
  }

  private async handleDeletionOrAccessError(
    workplaceId: WorkplaceId,
    _enrollment: DeviceEnrollment,
    err: Error,
    result: IncrementalSyncRunResult,
  ): Promise<boolean> {
    if (isSyncError(err, 'deletion_pending')) {
      await syncOutboxRepository.requeueInFlight(workplaceId);
      await workplaceSyncStateRepository.upsertState(workplaceId, {
        syncPausedReason: 'deletion_pending',
        ...(err.deletionExpiresAt != null ? { cloudDeletionExpiresAt: err.deletionExpiresAt } : {}),
        lastSyncError: null,
      });
      result.skippedReason = 'deletion_pending';
      result.deletionExpiresAt = err.deletionExpiresAt ?? null;
      return true;
    }
    if (isSyncError(err, 'deletion_expired', 'access_denied')) {
      await syncOutboxRepository.requeueInFlight(workplaceId);
      await workplaceSyncStateRepository.upsertState(workplaceId, {
        cloudWorkplaceId: null,
        syncMode: 'off',
        syncPausedReason: 'cloud_expired',
        ...(err.deletionExpiresAt != null ? { cloudDeletionExpiresAt: err.deletionExpiresAt } : {}),
        lastSyncError: null,
      });
      result.skippedReason = 'cloud_expired';
      result.deletionExpiresAt = err.deletionExpiresAt ?? null;
      return true;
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
    if (isSyncError(err, 'installation_revoked')) {
      await this.pauseForRevocation(workplaceId, result);
      return { paused: true, error: err };
    }
    if (isSyncError(err, 'device_not_enrolled')) {
      clearDeviceEnrollment();
      try {
        await this.auth.resolveEnrollment();
      } catch (enrollmentError) {
        if (isSyncError(enrollmentError, 'installation_revoked')) {
          await this.pauseForRevocation(workplaceId, result);
          return { paused: true, error: enrollmentError };
        }
        if (isSyncError(enrollmentError, 'auth_required')) {
          await this.pauseForAuthRequired(workplaceId, enrollmentError.message, result, {
            requeueInFlight: options?.requeueInFlightOnAuth,
          });
          return { paused: true, error: enrollmentError };
        }
        const error =
          enrollmentError instanceof Error ? enrollmentError : new Error(String(enrollmentError));
        await syncOutboxRepository.requeueInFlight(workplaceId);
        result.retryRequested = !(error instanceof SyncContractValidationError);
        result.errorMessage = error.message;
        await workplaceSyncStateRepository.upsertState(workplaceId, {
          lastSyncError: error.message,
        });
        return { paused: true, error };
      }
      await syncOutboxRepository.requeueInFlight(workplaceId);
      result.retryRequested = true;
      return { paused: true, error: err };
    }
    if (isSyncError(err, 'auth_required')) {
      await this.pauseForAuthRequired(workplaceId, err.message, result, {
        requeueInFlight: options?.requeueInFlightOnAuth,
      });
      return { paused: true, error: err };
    }
    if (await this.handleDeletionOrAccessError(workplaceId, enrollment, err, result)) {
      return { paused: true, error: err };
    }
    return { paused: false, error: err };
  }

  private async pushBatch(
    workplaceId: WorkplaceId,
    cloudWorkplaceId: WorkplaceId,
    enrollment: DeviceEnrollment,
    actions: readonly SyncOutboxActionRecord[],
    nowMs: number,
    result: IncrementalSyncRunResult,
    transitions: SyncOutboxBatchTransition[],
    isolateValidationFailures: boolean,
  ): Promise<PushBatchOutcome> {
    const ownerFailure = await this.checkOwner(workplaceId, enrollment);
    if (ownerFailure) {
      result.skippedReason = ownerFailure;
      await syncOutboxRepository.requeueInFlight(workplaceId);
      return { status: 'paused', errorMessage: null };
    }
    const rpcRes = await this.client.rpc('push_workplace_actions', {
      p_workplace_id: cloudWorkplaceId,
      p_origin_device_id: enrollment.deviceId,
      p_actions: actions.map(envelopeFor),
    });

    const ownerAfterPush = await this.checkOwner(workplaceId, enrollment);
    if (ownerAfterPush) {
      result.skippedReason = ownerAfterPush;
      await syncOutboxRepository.requeueInFlight(workplaceId);
      return { status: 'paused', errorMessage: null };
    }
    if (rpcRes.error) {
      if (
        !isolateValidationFailures &&
        classifySyncRpcError(rpcRes.error) instanceof SyncContractValidationError
      ) {
        return { status: 'validation_error' };
      }
      const handled = await this.handleSyncRpcError(workplaceId, enrollment, rpcRes.error, result, {
        requeueInFlightOnAuth: true,
      });
      if (handled.paused) {
        return {
          status: 'paused',
          errorMessage: isDeletionSkippedReason(result.skippedReason)
            ? null
            : handled.error.message,
        };
      }
      if (isolateValidationFailures && handled.error instanceof SyncContractValidationError) {
        transitions.push({
          kind: 'validation_failure',
          actionId: actions[0].actionId,
          code: 'INVALID_ACTION',
          message: handled.error.message,
        });
        result.pushedValidationFailureCount += 1;
        return { status: 'ok', madeProgress: true };
      }
      for (const action of actions) {
        transitions.push({
          kind: 'retryable_failure',
          actionId: action.actionId,
          code: 'PUSH_FAILED',
          message: handled.error.message,
          nextRetryAt: nowMs + computeRetryBackoffMs(action.attemptCount),
        });
      }
      return { status: 'retryable_error', errorMessage: handled.error.message };
    }

    const parsed = parsePushActionsResponse(rpcRes.data);
    if (parsed.workplaceId !== cloudWorkplaceId) {
      throw new SyncContractValidationError('Push response workplaceId mismatch');
    }
    const applied = await withAccountTransitionLock(async () => {
      const ownerFailure = await this.checkOwner(workplaceId, enrollment);
      if (ownerFailure) {
        result.skippedReason = ownerFailure;
        await syncOutboxRepository.requeueInFlight(workplaceId);
        return { allowed: false, madeProgress: false };
      }
      return {
        allowed: true,
        madeProgress: await this.applyPushResults(
          workplaceId,
          actions,
          parsed.results,
          nowMs,
          result,
          transitions,
        ),
      };
    });
    if (!applied.allowed) return { status: 'paused', errorMessage: null };
    const madeProgress = applied.madeProgress;
    return { status: 'ok', madeProgress };
  }

  private async drainOutbox(
    workplaceId: WorkplaceId,
    enrollment: DeviceEnrollment,
    cloudWorkplaceId: WorkplaceId,
    options: IncrementalSyncOptions,
    nowMs: number,
    result: IncrementalSyncRunResult,
  ): Promise<{ paused: boolean; errorMessage: string | null }> {
    // Requeue stale actions only while the owner still matches. This prevents an
    // account transition between the initial preflight and queue mutation.
    const prepared = await withAccountTransitionLock(async () => {
      const ownerFailure = await this.checkOwner(workplaceId, enrollment);
      if (ownerFailure) return ownerFailure;
      await syncOutboxRepository.requeueInFlight(workplaceId);
      return null;
    });
    if (prepared) {
      result.skippedReason = prepared;
      return { paused: true, errorMessage: null };
    }

    const forceRetry = Boolean(options.forceRetry);

    while (true) {
      const claim = await withAccountTransitionLock(async () => {
        const ownerFailure = await this.checkOwner(workplaceId, enrollment);
        if (ownerFailure) return { ownerFailure, claimed: [] as SyncOutboxActionRecord[] };
        const allActions = await syncOutboxRepository.listActions(workplaceId, {
          statuses: unappliedStatuses,
        });
        const batch = selectEligibleOutboxBatch(
          allActions,
          nowMs,
          forceRetry,
          DEFAULT_PUSH_BATCH_SIZE,
        );
        const claimed =
          batch.length === 0
            ? []
            : await syncOutboxRepository.markBatchInFlight(
                workplaceId,
                batch.map(action => action.actionId),
              );
        return { ownerFailure: null, claimed };
      });
      if (claim.ownerFailure) {
        result.skippedReason = claim.ownerFailure;
        return { paused: true, errorMessage: null };
      }
      const claimed = claim.claimed;
      if (claimed.length === 0) break;

      const transitions: SyncOutboxBatchTransition[] = [];
      const outcome = await this.pushBatch(
        workplaceId,
        cloudWorkplaceId,
        enrollment,
        claimed,
        nowMs,
        result,
        transitions,
        false,
      );

      if (outcome.status === 'paused') {
        return { paused: true, errorMessage: outcome.errorMessage };
      }
      if (outcome.status === 'retryable_error') {
        const committed = await this.commitOutboxTransitions(
          workplaceId,
          enrollment,
          transitions,
          () =>
            workplaceSyncStateRepository
              .upsertState(workplaceId, {
                lastSyncError: outcome.errorMessage,
              })
              .then(() => undefined),
          result,
        );
        if (!committed) return { paused: true, errorMessage: null };
        return { paused: false, errorMessage: outcome.errorMessage };
      }

      let madeProgress = outcome.status === 'ok' ? outcome.madeProgress : false;
      if (outcome.status === 'validation_error') {
        let isolatedErrorMessage: string | null = null;
        for (const action of claimed) {
          const isolated = await this.pushBatch(
            workplaceId,
            cloudWorkplaceId,
            enrollment,
            [action],
            nowMs,
            result,
            transitions,
            true,
          );
          if (isolated.status === 'paused') {
            return { paused: true, errorMessage: isolated.errorMessage };
          }
          if (isolated.status === 'retryable_error') {
            isolatedErrorMessage = isolated.errorMessage;
          } else if (isolated.status === 'ok' && isolated.madeProgress) {
            madeProgress = true;
          }
        }
        if (
          !(await this.commitOutboxTransitions(
            workplaceId,
            enrollment,
            transitions,
            undefined,
            result,
          ))
        ) {
          return { paused: true, errorMessage: null };
        }
        if (isolatedErrorMessage) {
          const committed = await this.commitOutboxTransitions(
            workplaceId,
            enrollment,
            [],
            () =>
              workplaceSyncStateRepository
                .upsertState(workplaceId, {
                  lastSyncError: isolatedErrorMessage,
                })
                .then(() => undefined),
            result,
          );
          if (!committed) return { paused: true, errorMessage: null };
          return { paused: false, errorMessage: isolatedErrorMessage };
        }
        if (!madeProgress) break;
        continue;
      }

      if (
        !(await this.commitOutboxTransitions(
          workplaceId,
          enrollment,
          transitions,
          undefined,
          result,
        ))
      ) {
        return { paused: true, errorMessage: null };
      }
      if (!madeProgress) break;
    }

    return { paused: false, errorMessage: null };
  }

  private async commitOutboxTransitions(
    workplaceId: WorkplaceId,
    enrollment: DeviceEnrollment,
    transitions: SyncOutboxBatchTransition[],
    afterCommit: (() => Promise<void>) | undefined,
    result: IncrementalSyncRunResult,
  ): Promise<boolean> {
    return withAccountTransitionLock(async () => {
      const ownerFailure = await this.checkOwner(workplaceId, enrollment);
      if (ownerFailure) {
        result.skippedReason = ownerFailure;
        await syncOutboxRepository.requeueInFlight(workplaceId);
        return false;
      }
      if (transitions.length > 0) {
        await syncOutboxRepository.applyBatchTransitions(workplaceId, transitions);
      }
      await afterCommit?.();
      return true;
    });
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
        result.errorMessage = 'Server response omitted action result';
        result.retryRequested = true;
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
    cloudWorkplaceId: WorkplaceId,
    initialAfterSeq: number,
    enrollment: DeviceEnrollment,
    nowMs: number,
    result: IncrementalSyncRunResult,
  ): Promise<boolean> {
    let afterSeq = initialAfterSeq;
    let anyEntriesApplied = false;
    let needsRebuildFlush = false;
    let lastUpdatedSettings:
      | Awaited<ReturnType<typeof syncPullApplyRepository.applyPulledPage>>['updatedSettings']
      | undefined;
    try {
      while (true) {
        const ownerFailure = await this.checkOwner(workplaceId, enrollment);
        if (ownerFailure) {
          result.skippedReason = ownerFailure;
          return true;
        }
        const rpcRes = await this.client.rpc('pull_workplace_changes', {
          p_workplace_id: cloudWorkplaceId,
          p_origin_device_id: enrollment.deviceId,
          p_after_seq: afterSeq,
          p_limit: DEFAULT_PULL_PAGE_SIZE,
        });

        const ownerAfterPull = await this.checkOwner(workplaceId, enrollment);
        if (ownerAfterPull) {
          result.skippedReason = ownerAfterPull;
          return true;
        }
        if (rpcRes.error) {
          const handled = await this.handleSyncRpcError(
            workplaceId,
            enrollment,
            rpcRes.error,
            result,
          );
          if (handled.paused) return true;
          result.retryRequested = !(handled.error instanceof SyncContractValidationError);
          result.errorMessage = handled.error.message;
          await workplaceSyncStateRepository.upsertState(workplaceId, {
            lastSyncError: handled.error.message,
          });
          return false;
        }

        const parsed = parsePullChangesResponse(rpcRes.data);

        if (parsed.workplaceId !== cloudWorkplaceId) {
          throw new SyncContractValidationError('Pull response workplaceId mismatch');
        }

        const pageCheckpoint = parsed.hasMore
          ? (parsed.nextAfterSeq ?? afterSeq)
          : parsed.checkpoint;
        const applied = await withAccountTransitionLock(async () => {
          const ownerBeforeApply = await this.checkOwner(workplaceId, enrollment);
          if (ownerBeforeApply) return { ownerFailure: ownerBeforeApply, applied: null };
          return {
            ownerFailure: null,
            applied: await syncPullApplyRepository.applyPulledPage({
              workplaceId,
              records: parsed.records,
              checkpoint: pageCheckpoint,
              syncedAt: nowMs,
            }),
          };
        });
        if (!applied.applied) {
          result.skippedReason = applied.ownerFailure;
          return true;
        }

        result.pulledEntryCount += applied.applied.appliedRecordCount;
        result.pullConflictCount += applied.applied.conflictCount;
        result.checkpoint = applied.applied.nextCheckpoint;

        if (applied.applied.appliedRecordCount > 0) anyEntriesApplied = true;
        if (applied.applied.updatedSettings) lastUpdatedSettings = applied.applied.updatedSettings;
        if (applied.applied.rebuildAccountIds.length > 0) needsRebuildFlush = true;

        if (!parsed.hasMore || parsed.nextAfterSeq === null) break;
        const lastSeq = parsed.nextAfterSeq;
        if (lastSeq <= afterSeq) break;
        afterSeq = lastSeq;
      }
    } finally {
      applySyncWorkplaceLocalEffects(workplaceId, {
        updatedSettings: lastUpdatedSettings,
        clearCaches: anyEntriesApplied,
        flushRebuilds: needsRebuildFlush,
        logLabel: 'Post-pull',
      });
    }

    return false;
  }
}

function envelopeFor(action: SyncOutboxActionRecord): SyncPushAction {
  return {
    actionId: parseSyncActionId(action.actionId),
    writes: action.writes,
  };
}

function isConflictPushResult(
  outcome: SyncPushActionResult,
): outcome is Extract<SyncPushActionResult, { status: 'conflict' }> {
  return outcome.status === 'conflict';
}

function isAppliedPushResult(
  outcome: SyncPushActionResult,
): outcome is Extract<
  SyncPushActionResult,
  { serverSeq: number; newRevisions: Record<string, number> }
> {
  return outcome.status === 'applied' || outcome.status === 'duplicate_idempotent';
}

export const workplaceIncrementalSyncService = new WorkplaceIncrementalSyncService();
