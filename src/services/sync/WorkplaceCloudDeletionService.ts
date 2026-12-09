import type { SupabaseClient } from '@supabase/supabase-js';
import { syncConflictRepository } from '@/src/data/repositories/SyncConflictRepository';
import { syncOutboxRepository } from '@/src/data/repositories/SyncOutboxRepository';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { summarizeSyncWorkload, type SyncPausedReason } from '@/src/domain/sync/outboxState';
import { workplaceService } from '@/src/services/WorkplaceService';
import type { WorkplaceId } from '@/src/types/ids';
import { CloudAuthService, cloudAuthService } from './CloudAuthService';
import {
  classifySyncRpcError,
  CLOUD_WORKPLACE_DELETION_RETENTION_MS,
  isSyncError,
  parseRequestWorkplaceDeletionResponse,
  parseRestoreWorkplaceResponse,
  SyncContractValidationError,
  type DeviceEnrollment,
  type RequestWorkplaceDeletionResponse,
  type RestoreWorkplaceResponse,
} from './contracts';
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

  /** Inspects pending local edits, open conflicts, and the 30-day deadline before deletion. */
  async inspectRemovalImpact(
    workplaceId: WorkplaceId,
    nowMs = Date.now(),
  ): Promise<WorkplaceRemovalImpact> {
    const [syncState, outboxActions, conflictCount] = await Promise.all([
      workplaceSyncStateRepository.findState(workplaceId),
      syncOutboxRepository.listActions(workplaceId),
      syncConflictRepository.countOpenConflicts(workplaceId),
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
    const cloudWorkplaceId = localState?.cloudWorkplaceId ?? workplaceId;

    const invokeRequest = async (): Promise<RequestWorkplaceDeletionResponse> => {
      const { data, error } = await this.client.rpc('request_workplace_deletion', {
        p_workplace_id: cloudWorkplaceId,
        p_origin_device_id: enrollment.deviceId,
      });
      if (error) throw classifySyncRpcError(error);
      const parsed = parseRequestWorkplaceDeletionResponse(data);
      if (parsed.workplaceId !== cloudWorkplaceId) {
        throw new SyncContractValidationError(
          'Server returned mismatched workplaceId on delete',
        );
      }
      return parsed;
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
    const localState =
      (await workplaceSyncStateRepository.findState(workplaceId)) ??
      (await workplaceSyncStateRepository.listSyncedStates()).find(
        state => state.cloudWorkplaceId === workplaceId,
      ) ??
      null;
    const cloudWorkplaceId = localState?.cloudWorkplaceId ?? workplaceId;
    const { data, error } = await this.client.rpc('restore_workplace', {
      p_workplace_id: cloudWorkplaceId,
      p_origin_device_id: enrollment.deviceId,
    });
    if (error) throw classifySyncRpcError(error);
    const parsed = parseRestoreWorkplaceResponse(data);
    if (parsed.workplaceId !== cloudWorkplaceId) {
      throw new SyncContractValidationError('Server returned mismatched workplaceId on restore');
    }

    if (localState?.cloudWorkplaceId) {
      await workplaceSyncStateRepository.upsertState(localState.workplaceId, {
        syncPausedReason: null,
        cloudDeletionExpiresAt: null,
        lastSyncError: null,
      });
      if (localState.syncMode === 'automatic') {
        await this.worker.syncNow(localState.workplaceId, { enrollment });
      }
    }

    return parsed;
  }
}

export const workplaceCloudDeletionService = new WorkplaceCloudDeletionService();
