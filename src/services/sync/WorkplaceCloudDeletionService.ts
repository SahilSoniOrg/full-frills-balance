import type { SupabaseClient } from '@supabase/supabase-js';
import { database } from '@/src/data/database/Database';
import SyncConflict from '@/src/data/models/SyncConflict';
import SyncOutboxAction from '@/src/data/models/SyncOutboxAction';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { workplaceService } from '@/src/services/WorkplaceService';
import type { WorkplaceId } from '@/src/types/ids';
import { Q } from '@nozbe/watermelondb';
import { CloudAuthService, cloudAuthService } from './CloudAuthService';
import {
  CLOUD_WORKPLACE_DELETION_RETENTION_MS,
  isUnsupportedSyncContractErrorMessage,
  parseDeletionErrorTimestamp,
  parsePendingDeletionWorkplacesResponse,
  parseRequestWorkplaceDeletionResponse,
  parseRestoreWorkplaceResponse,
  parseWorkplaceLifecycleStatusResponse,
  SYNC_CONTRACT_VERSION,
  SyncAccessDeniedError,
  SyncAuthRequiredError,
  SyncContractValidationError,
  SyncContractVersionUnsupportedError,
  SyncDeviceNotEnrolledError,
  SyncWorkplaceDeletionExpiredError,
  SyncWorkplaceDeletionPendingError,
  type DeviceEnrollment,
  type PendingDeletionWorkplacesResponse,
  type RequestWorkplaceDeletionResponse,
  type RestoreWorkplaceResponse,
  type WorkplaceLifecycleStatusResponse,
} from './contracts';
import type { SyncPausedReason } from './outboxContracts';
import { getSupabaseClient } from './supabaseClient';
import { WorkplaceSyncWorker, workplaceSyncWorker } from './WorkplaceSyncWorker';

export interface WorkplaceRemovalImpact {
  workplaceId: WorkplaceId;
  isSynced: boolean;
  syncPausedReason: SyncPausedReason;
  pendingEditCount: number;
  conflictCount: number;
  estimatedDeletionExpiresAt: number;
  cloudDeletionExpiresAt: number | null;
}

export interface LocalDeleteWorkplaceResult {
  status: 'committed' | 'committed_with_warnings';
  warnings: string[];
}

export interface DeleteCloudAndDeviceResult {
  cloudDeletion: RequestWorkplaceDeletionResponse;
  localDeletion: LocalDeleteWorkplaceResult;
}

export interface CloudDeletionServiceOptions {
  enrollment?: DeviceEnrollment;
  deleteLocalWorkplace?: (id: WorkplaceId) => Promise<LocalDeleteWorkplaceResult>;
  nowMs?: number;
}

function classifyLifecycleRpcError(error: { message: string }): Error {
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

function isNonRetryableError(error: unknown): boolean {
  return (
    error instanceof SyncAuthRequiredError ||
    error instanceof SyncDeviceNotEnrolledError ||
    error instanceof SyncAccessDeniedError ||
    error instanceof SyncContractVersionUnsupportedError ||
    error instanceof SyncContractValidationError ||
    error instanceof SyncWorkplaceDeletionExpiredError
  );
}

/**
 * Coordinates Phase 1 cloud Workplace removal, 30-day deletion requests,
 * lost-response recovery, Owner restore, and other-Device lifecycle refresh.
 *
 * Distinct from explicit sign-out (which runs local Factory Reset and never
 * requests cloud deletion).
 */
export class WorkplaceCloudDeletionService {
  private readonly auth: CloudAuthService;
  private readonly worker: WorkplaceSyncWorker;

  constructor(
    private readonly providedClient?: SupabaseClient,
    providedAuth?: CloudAuthService,
    providedWorker?: WorkplaceSyncWorker,
  ) {
    this.auth =
      providedAuth ?? (providedClient ? new CloudAuthService(providedClient) : cloudAuthService);
    this.worker = providedWorker ?? workplaceSyncWorker;
  }

  private get client(): SupabaseClient {
    return this.providedClient ?? getSupabaseClient();
  }

  private async resolveEnrollment(
    providedEnrollment?: DeviceEnrollment,
  ): Promise<DeviceEnrollment> {
    const session = await this.auth.getSession();
    if (!session) {
      throw new SyncAuthRequiredError('Sign in to manage cloud Workplaces');
    }
    return providedEnrollment ?? (await this.auth.enrollCurrentDevice());
  }

  /** Inspects pending local edits, open conflicts, and the 30-day deadline before deletion. */
  async inspectRemovalImpact(
    workplaceId: WorkplaceId,
    nowMs = Date.now(),
  ): Promise<WorkplaceRemovalImpact> {
    const [syncState, outboxActions, conflictCount] = await Promise.all([
      workplaceSyncStateRepository.findState(workplaceId),
      database
        .get<SyncOutboxAction>('sync_outbox_actions')
        .query(Q.where('workplace_id', workplaceId))
        .fetch(),
      database
        .get<SyncConflict>('sync_conflicts')
        .query(Q.where('workplace_id', workplaceId), Q.where('status', 'open'))
        .fetchCount(),
    ]);

    const pendingEditCount = outboxActions.filter(
      action =>
        action.status === 'pending' ||
        action.status === 'in_flight' ||
        action.status === 'held' ||
        action.status === 'failed_validation',
    ).length;

    const isSynced = Boolean(syncState?.cloudWorkplaceId);
    const cloudDeletionExpiresAt = syncState?.cloudDeletionExpiresAt ?? null;
    const estimatedDeletionExpiresAt =
      cloudDeletionExpiresAt ?? nowMs + CLOUD_WORKPLACE_DELETION_RETENTION_MS;

    return {
      workplaceId,
      isSynced,
      syncPausedReason: syncState?.syncPausedReason ?? null,
      pendingEditCount,
      conflictCount,
      estimatedDeletionExpiresAt,
      cloudDeletionExpiresAt,
    };
  }

  /**
   * Removes the Workplace and its local sync state from THIS Device only.
   * Never requests cloud deletion or affects other Devices.
   */
  async removeFromThisDevice(
    workplaceId: WorkplaceId,
    options: Pick<CloudDeletionServiceOptions, 'deleteLocalWorkplace'> = {},
  ): Promise<LocalDeleteWorkplaceResult> {
    this.worker.pauseWorkplace(workplaceId);
    const deleteLocal =
      options.deleteLocalWorkplace ?? (id => workplaceService.deleteWorkplace(id));
    return deleteLocal(workplaceId);
  }

  /**
   * Requests cloud deletion on the server first.
   * If the response is lost due to a transient transport error, queries server lifecycle
   * state and retries idempotently so local deletion never happens before server confirmation.
   */
  async requestCloudDeletion(
    workplaceId: WorkplaceId,
    options: Pick<CloudDeletionServiceOptions, 'enrollment'> = {},
  ): Promise<RequestWorkplaceDeletionResponse> {
    const enrollment = await this.resolveEnrollment(options.enrollment);

    const invokeRequest = async (): Promise<RequestWorkplaceDeletionResponse> => {
      const { data, error } = await this.client.rpc('request_workplace_deletion', {
        p_contract_version: SYNC_CONTRACT_VERSION,
        p_workplace_id: workplaceId,
        p_origin_device_id: enrollment.deviceId,
      });
      if (error) throw classifyLifecycleRpcError(error);
      const parsed = parseRequestWorkplaceDeletionResponse(data);
      if (parsed.workplaceId !== workplaceId) {
        throw new SyncContractValidationError('Server returned mismatched workplaceId on delete');
      }
      return parsed;
    };

    try {
      return await invokeRequest();
    } catch (firstError) {
      if (isNonRetryableError(firstError)) {
        throw firstError;
      }

      // Response may have been lost after server committed. Query server state first,
      // and retry idempotently if still active.
      try {
        const status = await this.getWorkplaceLifecycleStatus(workplaceId, { enrollment });
        if (
          status.lifecycleStatus === 'deletion_pending' &&
          status.deletionRequestedAt !== null &&
          status.deletionExpiresAt !== null
        ) {
          return {
            contractVersion: SYNC_CONTRACT_VERSION,
            workplaceId,
            lifecycleStatus: 'deletion_pending',
            deletionRequestedAt: status.deletionRequestedAt,
            deletionExpiresAt: status.deletionExpiresAt,
            alreadyPending: true,
          };
        }
        if (status.lifecycleStatus === 'deletion_expired') {
          throw new SyncWorkplaceDeletionExpiredError(
            'Cloud Workplace deletion window has already expired.',
            status.deletionExpiresAt,
          );
        }
        if (status.lifecycleStatus === 'active') {
          return await invokeRequest();
        }
      } catch (recoveryError) {
        if (isNonRetryableError(recoveryError)) {
          throw recoveryError;
        }
      }

      throw firstError;
    }
  }

  /**
   * Requests and confirms cloud deletion on the server FIRST, and only on server
   * confirmation removes the local copy and local sync state from this Device.
   */
  async deleteFromCloudAndThisDevice(
    workplaceId: WorkplaceId,
    options: CloudDeletionServiceOptions = {},
  ): Promise<DeleteCloudAndDeviceResult> {
    const cloudDeletion = await this.requestCloudDeletion(workplaceId, {
      enrollment: options.enrollment,
    });
    const localDeletion = await this.removeFromThisDevice(workplaceId, {
      deleteLocalWorkplace: options.deleteLocalWorkplace,
    });
    return { cloudDeletion, localDeletion };
  }

  /** Lists all cloud Workplaces owned by the signed-in User currently pending deletion. */
  async listPendingDeletionWorkplaces(
    options: Pick<CloudDeletionServiceOptions, 'enrollment'> = {},
  ): Promise<PendingDeletionWorkplacesResponse> {
    const enrollment = await this.resolveEnrollment(options.enrollment);
    const { data, error } = await this.client.rpc('list_pending_deletion_workplaces', {
      p_contract_version: SYNC_CONTRACT_VERSION,
      p_origin_device_id: enrollment.deviceId,
    });
    if (error) throw classifyLifecycleRpcError(error);
    return parsePendingDeletionWorkplacesResponse(data);
  }

  /** Checks server-side lifecycle status for one Workplace on an enrolled Device. */
  async getWorkplaceLifecycleStatus(
    workplaceId: WorkplaceId,
    options: Pick<CloudDeletionServiceOptions, 'enrollment'> = {},
  ): Promise<WorkplaceLifecycleStatusResponse> {
    const enrollment = await this.resolveEnrollment(options.enrollment);
    const { data, error } = await this.client.rpc('get_workplace_lifecycle_status', {
      p_contract_version: SYNC_CONTRACT_VERSION,
      p_workplace_id: workplaceId,
      p_origin_device_id: enrollment.deviceId,
    });
    if (error) throw classifyLifecycleRpcError(error);
    const parsed = parseWorkplaceLifecycleStatusResponse(data);
    if (parsed.workplaceId !== workplaceId) {
      throw new SyncContractValidationError(
        'Server returned mismatched workplaceId on lifecycle status',
      );
    }
    return parsed;
  }

  /**
   * Restores a pending-deletion cloud Workplace before its server-side deadline.
   * If this Device still holds a local copy paused for pending deletion, clears the pause
   * and resumes catch-up sync when in Automatic mode.
   */
  async restoreCloudWorkplace(
    workplaceId: WorkplaceId,
    options: Pick<CloudDeletionServiceOptions, 'enrollment'> = {},
  ): Promise<RestoreWorkplaceResponse> {
    const enrollment = await this.resolveEnrollment(options.enrollment);
    const { data, error } = await this.client.rpc('restore_workplace', {
      p_contract_version: SYNC_CONTRACT_VERSION,
      p_workplace_id: workplaceId,
      p_origin_device_id: enrollment.deviceId,
    });
    if (error) throw classifyLifecycleRpcError(error);
    const parsed = parseRestoreWorkplaceResponse(data);
    if (parsed.workplaceId !== workplaceId) {
      throw new SyncContractValidationError('Server returned mismatched workplaceId on restore');
    }

    const localState = await workplaceSyncStateRepository.findState(workplaceId);
    if (localState?.cloudWorkplaceId) {
      await workplaceSyncStateRepository.upsertState(workplaceId, {
        syncPausedReason: null,
        cloudDeletionRequestedAt: null,
        cloudDeletionExpiresAt: null,
        lastSyncError: null,
      });
      if (localState.syncMode === 'automatic') {
        await this.worker.syncNow(workplaceId, { enrollment });
      }
    }

    return parsed;
  }

  /**
   * Refreshes server-side lifecycle status for a locally synced Workplace.
   * - deletion_pending: pauses sync & Realtime while preserving local records, outbox, and checkpoint.
   * - deletion_expired / not_found: preserves the local Workplace as local-only without auto-publishing,
   *   merging, or erasing local books.
   * - active: clears deletion_pending pause if previously paused.
   */
  async refreshWorkplaceDeletionStatus(
    workplaceId: WorkplaceId,
    options: Pick<CloudDeletionServiceOptions, 'enrollment'> = {},
  ): Promise<WorkplaceLifecycleStatusResponse> {
    const status = await this.getWorkplaceLifecycleStatus(workplaceId, options);
    const localState = await workplaceSyncStateRepository.findState(workplaceId);
    if (!localState?.cloudWorkplaceId) {
      return status;
    }

    if (status.lifecycleStatus === 'deletion_pending') {
      this.worker.pauseWorkplace(workplaceId);
      await workplaceSyncStateRepository.upsertState(workplaceId, {
        syncPausedReason: 'deletion_pending',
        cloudDeletionRequestedAt: status.deletionRequestedAt,
        cloudDeletionExpiresAt: status.deletionExpiresAt,
        lastSyncError: null,
      });
    } else if (
      status.lifecycleStatus === 'deletion_expired' ||
      status.lifecycleStatus === 'not_found'
    ) {
      this.worker.pauseWorkplace(workplaceId);
      await workplaceSyncStateRepository.upsertState(workplaceId, {
        cloudWorkplaceId: null,
        cloudDeviceEnrollmentId: null,
        syncMode: 'off',
        syncPausedReason: 'cloud_expired',
        cloudDeletionRequestedAt: status.deletionRequestedAt,
        cloudDeletionExpiresAt: status.deletionExpiresAt ?? localState.cloudDeletionExpiresAt,
        lastSyncError: null,
      });
    } else if (
      status.lifecycleStatus === 'active' &&
      localState.syncPausedReason === 'deletion_pending'
    ) {
      await workplaceSyncStateRepository.upsertState(workplaceId, {
        syncPausedReason: null,
        cloudDeletionRequestedAt: null,
        cloudDeletionExpiresAt: null,
        lastSyncError: null,
      });
    }

    return status;
  }
}

export const workplaceCloudDeletionService = new WorkplaceCloudDeletionService();
