import type { SupabaseClient } from '@supabase/supabase-js';
import { database } from '@/src/data/database/Database';
import SyncConflict from '@/src/data/models/SyncConflict';
import SyncOutboxAction from '@/src/data/models/SyncOutboxAction';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { workplaceService } from '@/src/services/WorkplaceService';
import type { WorkplaceId } from '@/src/types/ids';
import { Q } from '@nozbe/watermelondb';
import { CloudAuthService } from './CloudAuthService';
import {
  CLOUD_WORKPLACE_DELETION_RETENTION_MS,
  isSyncError,
  parseRequestWorkplaceDeletionResponse,
  parseRestoreWorkplaceResponse,
  SyncContractValidationError,
  SyncError,
  type DeviceEnrollment,
  type RequestWorkplaceDeletionResponse,
  type RestoreWorkplaceResponse,
} from './contracts';
import type { SyncPausedReason } from '@/src/domain/sync/outboxState';
import { syncConflictRepository } from '@/src/data/repositories/SyncConflictRepository';
import { syncOutboxRepository } from '@/src/data/repositories/SyncOutboxRepository';
import { invokeWorkplaceRpc, resolveSyncClientAndAuth, summarizeSyncWorkload } from './syncClient';
import { INCARNATION_MISMATCH_SYNC_ERROR, pauseForIncarnationIdentity } from './incarnationPause';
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

interface DeleteCloudAndDeviceResult {
  cloudDeletion: RequestWorkplaceDeletionResponse;
  localDeletion: LocalDeleteWorkplaceResult;
}

interface CloudDeletionServiceOptions {
  enrollment?: DeviceEnrollment;
  deleteLocalWorkplace?: (id: WorkplaceId) => Promise<LocalDeleteWorkplaceResult>;
  nowMs?: number;
}

function isNonRetryableError(error: unknown): boolean {
  return (
    error instanceof SyncContractValidationError ||
    isSyncError(error, 'auth_required', 'device_not_enrolled', 'access_denied', 'deletion_expired')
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
  private readonly connection: ReturnType<typeof resolveSyncClientAndAuth>;
  private readonly worker: WorkplaceSyncWorker;

  constructor(
    providedClient?: SupabaseClient,
    providedAuth?: CloudAuthService,
    providedWorker?: WorkplaceSyncWorker,
  ) {
    this.connection = resolveSyncClientAndAuth(providedClient, providedAuth);
    this.worker = providedWorker ?? workplaceSyncWorker;
  }

  private get client(): SupabaseClient {
    return this.connection.client;
  }

  private get auth(): CloudAuthService {
    return this.connection.auth;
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

    const pendingEditCount = summarizeSyncWorkload(outboxActions).pendingEditCount;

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
   * Clears the cloud link after an unknown/changed generation pause while keeping the
   * local Workplace, books, and queued edits on this device as local-only.
   * Retires open generation conflicts without applying accepted cloud payloads.
   */
  async keepLocalOnlyAfterGenerationPause(workplaceId: WorkplaceId): Promise<void> {
    this.worker.pauseWorkplace(workplaceId);
    await syncOutboxRepository.requeueInFlight(workplaceId);
    await syncConflictRepository.retireOpenGenerationConflicts(workplaceId);
    await workplaceSyncStateRepository.upsertState(workplaceId, {
      cloudWorkplaceId: null,
      cloudIncarnationId: null,
      syncMode: 'off',
      syncPausedReason: null,
      cloudDeletionExpiresAt: null,
      lastSyncError: null,
    });
  }

  /**
   * Requests cloud deletion on the server first.
   * A lost response retries the same request once. Auth, access, and contract errors
   * are not retried, and the local copy is removed only after a confirmed response.
   */
  async requestCloudDeletion(
    workplaceId: WorkplaceId,
    options: Pick<CloudDeletionServiceOptions, 'enrollment'> = {},
  ): Promise<RequestWorkplaceDeletionResponse> {
    const enrollment = await this.auth.resolveEnrollment(options.enrollment);
    const localState = await workplaceSyncStateRepository.findState(workplaceId);
    const expectedIncarnation = localState?.cloudWorkplaceId
      ? localState.cloudIncarnationId
      : (await this.auth.listCloudWorkplaces(enrollment)).workplaces.find(
          workplace => workplace.workplaceId === workplaceId,
        )?.incarnationId;
    if (!expectedIncarnation) {
      throw new SyncError('incarnation_mismatch', 'Cloud Workplace identity is unavailable');
    }

    const invokeRequest = async (): Promise<RequestWorkplaceDeletionResponse> => {
      const response = await invokeWorkplaceRpc(
        this.client,
        'request_workplace_deletion',
        {
          p_workplace_id: workplaceId,
          p_origin_device_id: enrollment.deviceId,
          p_expected_incarnation_id: expectedIncarnation,
        },
        parseRequestWorkplaceDeletionResponse,
        {
          workplaceId,
          mismatch: 'Server returned mismatched workplaceId on delete',
        },
      );
      if (response.incarnationId !== expectedIncarnation) {
        throw new SyncContractValidationError('Server returned mismatched incarnation on delete');
      }
      return response;
    };

    try {
      return await invokeRequest();
    } catch (firstError) {
      if (isNonRetryableError(firstError)) throw firstError;
      try {
        return await invokeRequest();
      } catch (retryError) {
        if (isNonRetryableError(retryError)) throw retryError;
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

  /**
   * Restores a pending-deletion cloud Workplace before its server-side deadline.
   * If this Device still holds a local copy paused for pending deletion, clears the pause
   * and resumes catch-up sync when in Automatic mode.
   */
  async restoreCloudWorkplace(
    workplaceId: WorkplaceId,
    options: Pick<CloudDeletionServiceOptions, 'enrollment'> = {},
  ): Promise<RestoreWorkplaceResponse> {
    const enrollment = await this.auth.resolveEnrollment(options.enrollment);
    const localState = await workplaceSyncStateRepository.findState(workplaceId);
    const expectedIncarnation = localState?.cloudWorkplaceId
      ? localState.cloudIncarnationId
      : (await this.auth.listCloudWorkplaces(enrollment)).workplaces.find(
          workplace => workplace.workplaceId === workplaceId,
        )?.incarnationId;
    if (!expectedIncarnation) {
      throw new SyncError('incarnation_mismatch', 'Cloud Workplace identity is unavailable');
    }
    const parsed = await invokeWorkplaceRpc(
      this.client,
      'restore_workplace',
      {
        p_workplace_id: workplaceId,
        p_origin_device_id: enrollment.deviceId,
        p_expected_incarnation_id: expectedIncarnation,
      },
      parseRestoreWorkplaceResponse,
      {
        workplaceId,
        mismatch: 'Server returned mismatched workplaceId on restore',
      },
    );
    if (parsed.incarnationId !== expectedIncarnation) {
      throw new SyncContractValidationError('Server returned mismatched incarnation on restore');
    }

    const committedLocalState = await workplaceSyncStateRepository.findState(workplaceId);
    if (committedLocalState?.cloudWorkplaceId) {
      if (committedLocalState.cloudIncarnationId == null) {
        await pauseForIncarnationIdentity(workplaceId, INCARNATION_MISMATCH_SYNC_ERROR);
        return parsed;
      }
      if (committedLocalState.cloudIncarnationId !== parsed.incarnationId) {
        await pauseForIncarnationIdentity(workplaceId, INCARNATION_MISMATCH_SYNC_ERROR);
        return parsed;
      }
      await workplaceSyncStateRepository.upsertState(workplaceId, {
        syncPausedReason: null,
        cloudDeletionExpiresAt: null,
        lastSyncError: null,
      });
      if (committedLocalState.syncMode === 'automatic') {
        await this.worker.syncNow(workplaceId, { enrollment });
      }
    }

    return parsed;
  }
}

export const workplaceCloudDeletionService = new WorkplaceCloudDeletionService();
