import type { SupabaseClient } from '@supabase/supabase-js';
import { snapshotService } from '@/src/data/cache/SnapshotService';
import { syncConflictRepository } from '@/src/data/repositories/SyncConflictRepository';
import { syncOutboxRepository } from '@/src/data/repositories/SyncOutboxRepository';
import { syncPullApplyRepository } from '@/src/data/repositories/SyncPullApplyRepository';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { logger } from '@/src/services/observability/logger';
import { preferences } from '@/src/services/preferences';
import { reactiveDataService } from '@/src/services/ReactiveDataService';
import { rebuildQueueService } from '@/src/services/RebuildQueueService';
import type { WorkplaceId } from '@/src/types/ids';
import { CloudAuthService, cloudAuthService } from './CloudAuthService';
import {
  isUnsupportedSyncContractErrorMessage,
  parseDeletionErrorTimestamp,
  parsePullChangesResponse,
  parsePushActionsResponse,
  parseWorkplaceLifecycleStatusResponse,
  SYNC_CLIENT_SCHEMA_VERSION,
  SYNC_CONTRACT_VERSION,
  SyncAccessDeniedError,
  SyncAuthRequiredError,
  SyncContractValidationError,
  SyncContractVersionUnsupportedError,
  SyncDeviceNotEnrolledError,
  SyncWorkplaceDeletionExpiredError,
  SyncWorkplaceDeletionPendingError,
  type DeviceEnrollment,
  type SyncPushActionResult,
} from './contracts';
import { validateSyncActionEnvelope, validateSyncPushRequest } from './contractValidator';
import type { SyncOutboxActionRecord } from './outboxContracts';
import { getSupabaseClient } from './supabaseClient';
import { isSupabaseConfigured } from './supabaseConfig';
import { normalizeSyncedWorkplaceSettings } from './workplaceSettingsSyncPayload';
import { isCloudWorkplaceUploadEnabled } from './WorkplaceSnapshotSyncService';

const DEFAULT_PUSH_BATCH_SIZE = 25;
const DEFAULT_PULL_PAGE_SIZE = 100;
const BASE_RETRY_BACKOFF_MS = 2_000;
const MAX_RETRY_BACKOFF_MS = 60_000;

export interface IncrementalSyncOptions {
  enrollment?: DeviceEnrollment;
  /** Test/dev override only. Production uploads remain gated until PR 9 updates PRIVACY.MD. */
  allowGatedUpload?: boolean;
  /** Bypass backoff timers on ready actions (used by explicit "Sync now"). */
  forceRetry?: boolean;
  /** Test-only override to simulate an older or unsupported client schema version. */
  clientSchemaVersionOverride?: number;
  pushBatchSize?: number;
  pullPageSize?: number;
  nowMs?: number;
}

export interface IncrementalSyncRunResult {
  workplaceId: WorkplaceId;
  skippedReason:
    | 'not_configured'
    | 'not_synced'
    | 'sync_off'
    | 'update_required'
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
  pausedForUnsupportedContract: boolean;
  deletionExpiresAt?: number | null;
}

function classifyRpcError(error: { message: string }): Error {
  const msg = error.message;
  if (isUnsupportedSyncContractErrorMessage(msg)) {
    return new SyncContractVersionUnsupportedError(msg);
  }
  if (msg.includes('WORKPLACE_DELETION_EXPIRED')) {
    return new SyncWorkplaceDeletionExpiredError(msg, parseDeletionErrorTimestamp(msg));
  }
  if (msg.includes('WORKPLACE_DELETION_PENDING')) {
    return new SyncWorkplaceDeletionPendingError(msg, parseDeletionErrorTimestamp(msg));
  }
  if (msg.includes('WORKPLACE_ACCESS_DENIED')) {
    return new SyncAccessDeniedError(msg);
  }
  if (msg.includes('DEVICE_NOT_ENROLLED') || msg.includes('DEVICE_REVOKED')) {
    return new SyncDeviceNotEnrolledError(msg);
  }
  if (msg.includes('UNAUTHENTICATED')) {
    return new SyncAuthRequiredError(msg);
  }
  return new Error(msg);
}

function computeRetryBackoffMs(attemptCount: number): number {
  const exponent = Math.max(0, Math.min(attemptCount, 6));
  return Math.min(MAX_RETRY_BACKOFF_MS, BASE_RETRY_BACKOFF_MS * Math.pow(2, exponent));
}

/**
 * Selects eligible pending actions in sequence order while ensuring conflicted,
 * failed_validation, or held actions only block their own dependents and never
 * block unrelated independent actions.
 */
function selectEligibleBatch(
  allActions: readonly SyncOutboxActionRecord[],
  nowMs: number,
  forceRetry: boolean,
  maxBatchSize: number,
): SyncOutboxActionRecord[] {
  const blockedActionIds = new Set<string>();
  const blockedAggregateKeys = new Set<string>();
  const pendingPrerequisiteIds = new Set<string>();
  const eligible: SyncOutboxActionRecord[] = [];

  for (const action of allActions) {
    if (
      action.status === 'conflicted' ||
      action.status === 'failed_validation' ||
      action.status === 'held'
    ) {
      blockedActionIds.add(action.actionId);
      for (const key of action.aggregateKeys) blockedAggregateKeys.add(key);
      continue;
    }
    if (action.status !== 'pending') continue;

    const dependsOnBlocked =
      action.prerequisiteActionIds.some(id => blockedActionIds.has(id)) ||
      action.dependencies.some(key => blockedAggregateKeys.has(key)) ||
      action.aggregateKeys.some(key => blockedAggregateKeys.has(key));

    if (dependsOnBlocked) {
      blockedActionIds.add(action.actionId);
      for (const key of action.aggregateKeys) blockedAggregateKeys.add(key);
      continue;
    }

    if (action.prerequisiteActionIds.some(id => pendingPrerequisiteIds.has(id))) {
      // Wait for the prerequisite action in this batch to finish before sending its dependent.
      pendingPrerequisiteIds.add(action.actionId);
      continue;
    }

    if (!forceRetry && action.nextRetryAt !== null && action.nextRetryAt > nowMs) {
      // Backed-off action blocks later actions on the same aggregate, not unrelated ones.
      blockedActionIds.add(action.actionId);
      for (const key of action.aggregateKeys) blockedAggregateKeys.add(key);
      continue;
    }

    eligible.push(action);
    pendingPrerequisiteIds.add(action.actionId);
    if (eligible.length >= maxBatchSize) break;
  }

  return eligible;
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
        allowGatedUpload: Boolean(prevQueued?.allowGatedUpload || options.allowGatedUpload),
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
      if (
        result.pausedForUnsupportedContract ||
        result.skippedReason === 'update_required' ||
        result.skippedReason === 'deletion_pending' ||
        result.skippedReason === 'cloud_expired'
      ) {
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
      pausedForUnsupportedContract = false,
    ): IncrementalSyncRunResult => ({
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
      checkpoint,
      pausedForUnsupportedContract,
    });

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
    if (syncState.syncPausedReason === 'update_required') {
      return emptyResult('update_required', syncState.lastAcceptedCheckpoint, true);
    }
    if (syncState.syncPausedReason === 'cloud_expired') {
      return emptyResult('cloud_expired', syncState.lastAcceptedCheckpoint);
    }

    const session = await this.auth.getSession();
    if (!session) {
      await workplaceSyncStateRepository.upsertState(workplaceId, {
        syncPausedReason: 'auth_required',
      });
      return emptyResult('auth_required', syncState.lastAcceptedCheckpoint);
    }

    let enrollment: DeviceEnrollment;
    try {
      enrollment = options.enrollment ?? (await this.auth.enrollCurrentDevice());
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
    const canUpload = Boolean(options.allowGatedUpload || isCloudWorkplaceUploadEnabled());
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
    const pullPaused = await this.pullChanges(workplaceId, enrollment, options, nowMs, result);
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

  private async pauseForUnsupportedContract(
    workplaceId: WorkplaceId,
    message: string,
    result: IncrementalSyncRunResult,
  ): Promise<void> {
    await syncOutboxRepository.requeueInFlight(workplaceId);
    await workplaceSyncStateRepository.upsertState(workplaceId, {
      syncPausedReason: 'update_required',
      lastSyncError: message,
    });
    result.pausedForUnsupportedContract = true;
    result.skippedReason = 'update_required';
  }

  private async pauseForPendingDeletion(
    workplaceId: WorkplaceId,
    deletionExpiresAt: number | null,
    result: IncrementalSyncRunResult,
    deletionRequestedAt?: number | null,
  ): Promise<void> {
    await syncOutboxRepository.requeueInFlight(workplaceId);
    await workplaceSyncStateRepository.upsertState(workplaceId, {
      syncPausedReason: 'deletion_pending',
      ...(deletionRequestedAt === undefined
        ? {}
        : { cloudDeletionRequestedAt: deletionRequestedAt }),
      ...(deletionExpiresAt === null ? {} : { cloudDeletionExpiresAt: deletionExpiresAt }),
      lastSyncError: null,
    });
    result.skippedReason = 'deletion_pending';
    result.deletionExpiresAt = deletionExpiresAt;
  }

  private async preserveAsLocalOnlyOnExpiry(
    workplaceId: WorkplaceId,
    deletionExpiresAt: number | null,
    result: IncrementalSyncRunResult,
  ): Promise<void> {
    await syncOutboxRepository.requeueInFlight(workplaceId);
    await workplaceSyncStateRepository.upsertState(workplaceId, {
      cloudWorkplaceId: null,
      cloudDeviceEnrollmentId: null,
      syncMode: 'off',
      syncPausedReason: 'cloud_expired',
      ...(deletionExpiresAt === null ? {} : { cloudDeletionExpiresAt: deletionExpiresAt }),
      lastSyncError: null,
    });
    result.skippedReason = 'cloud_expired';
    result.deletionExpiresAt = deletionExpiresAt;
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
      const err = classifyRpcError(rpcRes.error);
      if (err instanceof SyncContractVersionUnsupportedError) {
        await this.pauseForUnsupportedContract(workplaceId, err.message, result);
        return true;
      }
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
    if (status.lifecycleStatus === 'deletion_pending') {
      await this.pauseForPendingDeletion(
        workplaceId,
        status.deletionExpiresAt ?? cachedExpiresAt,
        result,
        status.deletionRequestedAt,
      );
      return true;
    }
    if (status.lifecycleStatus === 'deletion_expired' || status.lifecycleStatus === 'not_found') {
      await this.preserveAsLocalOnlyOnExpiry(
        workplaceId,
        status.deletionExpiresAt ?? cachedExpiresAt,
        result,
      );
      return true;
    }
    // Restored to active: clear pending-deletion pause and resume catch-up.
    await workplaceSyncStateRepository.upsertState(workplaceId, {
      syncPausedReason: null,
      cloudDeletionRequestedAt: null,
      cloudDeletionExpiresAt: null,
      lastSyncError: null,
    });
    return false;
  }

  private async handleDeletionOrAccessError(
    workplaceId: WorkplaceId,
    enrollment: DeviceEnrollment,
    err: Error,
    result: IncrementalSyncRunResult,
  ): Promise<boolean> {
    if (err instanceof SyncWorkplaceDeletionPendingError) {
      await this.pauseForPendingDeletion(workplaceId, err.deletionExpiresAt, result);
      return true;
    }
    if (err instanceof SyncWorkplaceDeletionExpiredError) {
      await this.preserveAsLocalOnlyOnExpiry(workplaceId, err.deletionExpiresAt, result);
      return true;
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
          if (status.lifecycleStatus === 'deletion_pending') {
            await this.pauseForPendingDeletion(
              workplaceId,
              status.deletionExpiresAt,
              result,
              status.deletionRequestedAt,
            );
            return true;
          }
          if (
            status.lifecycleStatus === 'deletion_expired' ||
            status.lifecycleStatus === 'not_found'
          ) {
            await this.preserveAsLocalOnlyOnExpiry(workplaceId, status.deletionExpiresAt, result);
            return true;
          }
        } catch {
          // Fall through to standard error handling if status payload is malformed.
        }
      }
    }
    return false;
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

    const batchSize = options.pushBatchSize ?? DEFAULT_PUSH_BATCH_SIZE;
    const forceRetry = Boolean(options.forceRetry);

    while (true) {
      const allActions = await syncOutboxRepository.listActions(workplaceId);
      const batch = selectEligibleBatch(allActions, nowMs, forceRetry, batchSize);
      if (batch.length === 0) break;

      // Validate envelopes locally first so one malformed action is quarantined without
      // blocking valid independent actions in the same batch.
      const validActions: SyncOutboxActionRecord[] = [];
      const envelopes = [];
      for (const action of batch) {
        const envelope = {
          actionId: action.actionId,
          kind: action.kind,
          clientEditedAt: action.clientEditedAt,
          baseRevisions: action.baseRevisions,
          dependencies: action.dependencies,
          payload: action.payload,
          auditEvents: action.auditEvents,
        };
        try {
          envelopes.push(validateSyncActionEnvelope(envelope));
          validActions.push(action);
        } catch (error) {
          await syncOutboxRepository.acknowledgeValidationFailure(workplaceId, action.actionId, {
            code: 'INVALID_ACTION_PAYLOAD',
            message: error instanceof Error ? error.message : 'Invalid sync action payload',
          });
          result.pushedValidationFailureCount++;
        }
      }

      if (validActions.length === 0) continue;

      const claimed: SyncOutboxActionRecord[] = [];
      for (const action of validActions) {
        const claim = await syncOutboxRepository.markInFlight(workplaceId, action.actionId, nowMs);
        if (claim.claimed && claim.action) {
          claimed.push(claim.action);
        }
      }
      if (claimed.length === 0) break;

      const pushPayload = validateSyncPushRequest({
        contractVersion: SYNC_CONTRACT_VERSION,
        clientSchemaVersion: options.clientSchemaVersionOverride ?? SYNC_CLIENT_SCHEMA_VERSION,
        originDeviceId: enrollment.deviceId,
        actions: claimed.map(action => ({
          actionId: action.actionId,
          kind: action.kind,
          clientEditedAt: action.clientEditedAt,
          baseRevisions: action.baseRevisions,
          dependencies: action.dependencies,
          payload: action.payload,
          auditEvents: action.auditEvents,
        })),
      });

      const rpcRes = await this.client.rpc('push_workplace_actions', {
        p_contract_version: pushPayload.contractVersion,
        p_workplace_id: workplaceId,
        p_origin_device_id: pushPayload.originDeviceId,
        p_client_schema_version: pushPayload.clientSchemaVersion,
        p_actions: pushPayload.actions,
      });

      if (rpcRes.error) {
        const err = classifyRpcError(rpcRes.error);
        if (err instanceof SyncContractVersionUnsupportedError) {
          await this.pauseForUnsupportedContract(workplaceId, err.message, result);
          return { paused: true, errorMessage: err.message };
        }
        if (err instanceof SyncAuthRequiredError || err instanceof SyncDeviceNotEnrolledError) {
          await syncOutboxRepository.requeueInFlight(workplaceId);
          await workplaceSyncStateRepository.upsertState(workplaceId, {
            syncPausedReason: 'auth_required',
            lastSyncError: err.message,
          });
          result.skippedReason = 'auth_required';
          return { paused: true, errorMessage: err.message };
        }
        if (await this.handleDeletionOrAccessError(workplaceId, enrollment, err, result)) {
          return { paused: true, errorMessage: null };
        }
        // Retryable network/server error: requeue claimed actions with exponential backoff.
        for (const action of claimed) {
          const nextRetryAt = nowMs + computeRetryBackoffMs(action.attemptCount);
          await syncOutboxRepository.markRetryableFailure(workplaceId, action.actionId, {
            code: 'PUSH_FAILED',
            message: err.message,
            nextRetryAt,
          });
        }
        await workplaceSyncStateRepository.upsertState(workplaceId, {
          lastSyncError: err.message,
        });
        return { paused: false, errorMessage: err.message };
      }

      let parsed;
      try {
        parsed = parsePushActionsResponse(rpcRes.data);
      } catch (error) {
        if (error instanceof SyncContractVersionUnsupportedError) {
          await this.pauseForUnsupportedContract(workplaceId, error.message, result);
          return { paused: true, errorMessage: error.message };
        }
        throw error;
      }

      const claimedById = new Map(claimed.map(a => [a.actionId as string, a]));
      const resultById = new Map<string, SyncPushActionResult>(
        parsed.results.map(r => [r.actionId, r]),
      );

      let madeProgress = false;
      for (const action of claimed) {
        const outcome = resultById.get(action.actionId);
        if (!outcome) {
          await syncOutboxRepository.markRetryableFailure(workplaceId, action.actionId, {
            code: 'MISSING_PUSH_RESULT',
            message: 'Server response omitted action result',
            nextRetryAt: nowMs + computeRetryBackoffMs(action.attemptCount),
          });
          continue;
        }

        if (outcome.status === 'applied' || outcome.status === 'duplicate_idempotent') {
          if (outcome.serverSeq === undefined) {
            await syncOutboxRepository.markRetryableFailure(workplaceId, action.actionId, {
              code: 'MISSING_SERVER_SEQ',
              message: 'Successful push result omitted serverSeq',
              nextRetryAt: nowMs + computeRetryBackoffMs(action.attemptCount),
            });
            continue;
          }
          await syncOutboxRepository.acknowledgeApplied(workplaceId, {
            actionId: action.actionId,
            serverSeq: outcome.serverSeq,
            serverAcceptedAt: outcome.serverAcceptedAt,
            newRevisions: outcome.newRevisions,
          });
          if (outcome.status === 'applied') result.pushedAppliedCount++;
          else result.pushedDuplicateCount++;
          madeProgress = true;
        } else if (outcome.status === 'planned_occurrence_converged') {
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
          if (convergedRes.retiredDuplicateJournal) {
            reactiveDataService.clearCache(workplaceId);
            snapshotService.clearSnapshotsForWorkplace(workplaceId);
          }
          if (convergedRes.rebuildAccountIds.length > 0) {
            void rebuildQueueService.flush().catch(error => {
              logger.warn('[IncrementalSync] Post-convergence balance rebuild flush failed', {
                workplaceId,
                error,
              });
            });
          }
          result.pushedConvergedCount++;
          madeProgress = true;
        } else if (outcome.status === 'conflict' && outcome.conflict) {
          const proposed = claimedById.get(action.actionId) ?? action;
          await syncConflictRepository.recordPushConflict(workplaceId, outcome.conflict, proposed);
          result.pushedConflictCount++;
          madeProgress = true;
        } else if (outcome.status === 'rejected_dependency') {
          await syncOutboxRepository.markHeld(workplaceId, action.actionId, {
            code: outcome.errorCode ?? 'MISSING_DEPENDENCY',
            message:
              outcome.errorMessage ?? `Missing dependency ${outcome.missingDependency ?? ''}`,
          });
          result.pushedHeldCount++;
          madeProgress = true;
        } else if (outcome.status === 'rejected_validation') {
          await syncOutboxRepository.acknowledgeValidationFailure(workplaceId, action.actionId, {
            code: outcome.errorCode ?? 'INVALID_ACTION_PAYLOAD',
            message: outcome.errorMessage ?? 'Action rejected by server validation',
          });
          result.pushedValidationFailureCount++;
          madeProgress = true;
        }
      }

      if (!madeProgress) break;
    }

    return { paused: false, errorMessage: null };
  }

  private async pullChanges(
    workplaceId: WorkplaceId,
    enrollment: DeviceEnrollment,
    options: IncrementalSyncOptions,
    nowMs: number,
    result: IncrementalSyncRunResult,
  ): Promise<boolean> {
    const pageSize = options.pullPageSize ?? DEFAULT_PULL_PAGE_SIZE;
    let state = await workplaceSyncStateRepository.findState(workplaceId);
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
        const err = classifyRpcError(rpcRes.error);
        if (err instanceof SyncContractVersionUnsupportedError) {
          await this.pauseForUnsupportedContract(workplaceId, err.message, result);
          return true;
        }
        if (err instanceof SyncAuthRequiredError || err instanceof SyncDeviceNotEnrolledError) {
          await workplaceSyncStateRepository.upsertState(workplaceId, {
            syncPausedReason: 'auth_required',
            lastSyncError: err.message,
          });
          result.skippedReason = 'auth_required';
          return true;
        }
        if (await this.handleDeletionOrAccessError(workplaceId, enrollment, err, result)) {
          return true;
        }
        await workplaceSyncStateRepository.upsertState(workplaceId, {
          lastSyncError: err.message,
        });
        return false;
      }

      let parsed;
      try {
        parsed = parsePullChangesResponse(rpcRes.data);
      } catch (error) {
        if (error instanceof SyncContractVersionUnsupportedError) {
          await this.pauseForUnsupportedContract(workplaceId, error.message, result);
          return true;
        }
        throw error;
      }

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
          normalizeSyncedWorkplaceSettings({
            ...applied.updatedSettings,
            automaticTransactionCapture:
              applied.updatedSettings.automaticTransactionCapture ?? undefined,
          }),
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

    if (anyEntriesApplied) {
      reactiveDataService.clearCache(workplaceId);
      snapshotService.clearSnapshotsForWorkplace(workplaceId);
    }
    if (needsRebuildFlush) {
      void rebuildQueueService.flush().catch(error => {
        logger.warn('[IncrementalSync] Post-pull balance rebuild flush failed', {
          workplaceId,
          error,
        });
      });
    }

    return false;
  }

  private async releaseUnblockedHeldActions(workplaceId: WorkplaceId): Promise<number> {
    const allActions = await syncOutboxRepository.listActions(workplaceId);
    const blockedActionIds = new Set<string>();
    const blockedKeys = new Set<string>();
    for (const action of allActions) {
      if (action.status === 'conflicted' || action.status === 'failed_validation') {
        blockedActionIds.add(action.actionId);
        for (const k of action.aggregateKeys) blockedKeys.add(k);
      }
    }
    const releasable = allActions.filter(action => {
      if (action.status !== 'held') return false;
      const blocked =
        action.prerequisiteActionIds.some(id => blockedActionIds.has(id)) ||
        action.dependencies.some(k => blockedKeys.has(k)) ||
        action.aggregateKeys.some(k => blockedKeys.has(k));
      return !blocked;
    });
    if (releasable.length === 0) return 0;
    const released = await syncOutboxRepository.releaseHeld(
      workplaceId,
      releasable.map(a => a.actionId),
    );
    return released.length;
  }
}

export const workplaceIncrementalSyncService = new WorkplaceIncrementalSyncService();
