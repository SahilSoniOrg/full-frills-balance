import type { SupabaseClient } from '@supabase/supabase-js';
import { stableDigest } from '@/src/utils/stableDigest';
import { databaseRepository } from '@/src/data/repositories/DatabaseRepository';
import { WORKPLACE_SCOPED_TABLE_NAMES } from '@/src/services/workplace/workplaceDataTables';
import { syncConflictRepository } from '@/src/data/repositories/SyncConflictRepository';
import { syncOutboxRepository } from '@/src/data/repositories/SyncOutboxRepository';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { summarizeSyncWorkload, type SyncPausedReason } from '@/src/domain/sync/outboxState';
import { workplaceService } from '@/src/services/WorkplaceService';
import type { WorkplaceId } from '@/src/types/ids';
import { CloudAuthService, cloudAuthService } from './CloudAuthService';
import { withAccountTransitionLock } from './accountTransitionLock';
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
  reviewKey: string;
  accountId: string | null;
  removalFingerprint: string;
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
  deleteLocalWorkplace?: (
    id: WorkplaceId,
    expectedFingerprint?: string,
  ) => Promise<LocalDeleteWorkplaceResult>;
  nowMs?: number;
  reviewedImpact?: WorkplaceRemovalImpact;
}

function isNonRetryableError(error: unknown): boolean {
  return (
    error instanceof SyncContractValidationError ||
    isSyncError(
      error,
      'auth_required',
      'device_not_enrolled',
      'installation_revoked',
      'access_denied',
      'deletion_expired',
    )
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

    const [conflicts, session] = await Promise.all([
      syncConflictRepository.listOpenConflicts(workplaceId),
      this.auth.getSession(),
    ]);
    const removalFingerprint = await databaseRepository.captureWorkplaceRemovalFingerprint(
      workplaceId,
      WORKPLACE_SCOPED_TABLE_NAMES,
    );
    const accountId = session?.user.id ?? null;
    const reviewKey = stableDigest(
      JSON.stringify({ syncState, outboxActions, conflicts, accountId }),
    );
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
      reviewKey,
      accountId,
      removalFingerprint,
    };
  }

  /**
   * Removes the Workplace and its local sync state from THIS Device only.
   * Never requests cloud deletion or affects other Devices.
   */
  async removeFromThisDevice(
    workplaceId: WorkplaceId,
    options: Pick<CloudDeletionServiceOptions, 'deleteLocalWorkplace' | 'reviewedImpact'> = {},
  ): Promise<LocalDeleteWorkplaceResult> {
    await this.worker.stop();
    try {
      await this.validateImpact(workplaceId, options.reviewedImpact);
      const deleteLocal =
        options.deleteLocalWorkplace ??
        ((id, expectedFingerprint) => workplaceService.deleteWorkplace(id, expectedFingerprint));
      return await deleteLocal(workplaceId, options.reviewedImpact?.removalFingerprint);
    } finally {
      this.worker.start();
    }
  }

  private async validateImpact(workplaceId: WorkplaceId, reviewed?: WorkplaceRemovalImpact) {
    const state = await workplaceSyncStateRepository.findState(workplaceId);
    const ownerFailure = await this.auth.checkWorkplaceOwner(state?.cloudAccountUserId);
    if (ownerFailure) throw new Error(ownerFailure);
    const current = await this.inspectRemovalImpact(workplaceId);
    if (
      !reviewed?.accountId ||
      !current.isSynced ||
      current.reviewKey !== reviewed.reviewKey ||
      current.removalFingerprint !== reviewed.removalFingerprint
    ) {
      throw new Error('The account or Space changes have changed. Review removal again.');
    }
  }

  /**
   * Requests cloud deletion on the server first.
   * A lost response retries the same request once. Auth, access, and contract errors
   * are not retried, and the local copy is removed only after a confirmed response.
   */
  async requestCloudDeletion(
    workplaceId: WorkplaceId,
    options: Pick<CloudDeletionServiceOptions, 'enrollment'> & { expectedAccountId?: string } = {},
  ): Promise<RequestWorkplaceDeletionResponse> {
    const ownerState = await workplaceSyncStateRepository.findState(workplaceId);
    if (ownerState?.cloudWorkplaceId) {
      const ownerFailure = await this.auth.checkWorkplaceOwner(
        ownerState.cloudAccountUserId,
        options.enrollment,
      );
      if (ownerFailure) throw new SyncContractValidationError(ownerFailure);
    }
    const enrollment = await this.auth.resolveEnrollment(options.enrollment);
    if (
      options.expectedAccountId &&
      (enrollment.userId !== options.expectedAccountId ||
        (await this.auth.getSession())?.user.id !== options.expectedAccountId)
    ) {
      throw new Error('The signed-in account changed. Review deletion again.');
    }
    const localState = await workplaceSyncStateRepository.findState(workplaceId);
    const cloudWorkplaceId = localState?.cloudWorkplaceId ?? workplaceId;

    const invokeRequest = async (): Promise<RequestWorkplaceDeletionResponse> => {
      if (
        options.expectedAccountId &&
        (await this.auth.getSession())?.user.id !== options.expectedAccountId
      ) {
        throw new SyncContractValidationError(
          'The signed-in account changed. Review deletion again.',
        );
      }
      if (ownerState?.cloudWorkplaceId) {
        const failure = await this.auth.checkWorkplaceOwner(
          ownerState.cloudAccountUserId,
          enrollment,
        );
        if (failure) throw new SyncContractValidationError(failure);
      }
      const { data, error } = await this.client.rpc('request_workplace_deletion', {
        p_workplace_id: cloudWorkplaceId,
        p_origin_device_id: enrollment.deviceId,
      });
      if (error) throw classifySyncRpcError(error);
      const parsed = parseRequestWorkplaceDeletionResponse(data);
      if (parsed.workplaceId !== cloudWorkplaceId) {
        throw new SyncContractValidationError('Server returned mismatched workplaceId on delete');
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
    await this.worker.stop();
    try {
      await this.validateImpact(workplaceId, options.reviewedImpact);
      const cloudDeletion = await this.requestCloudDeletion(workplaceId, {
        enrollment: options.enrollment,
        expectedAccountId: options.reviewedImpact?.accountId ?? undefined,
      });
      try {
        await this.validateImpact(workplaceId, options.reviewedImpact);
        const deleteLocal =
          options.deleteLocalWorkplace ??
          ((id, expectedFingerprint) => workplaceService.deleteWorkplace(id, expectedFingerprint));
        const localDeletion = await deleteLocal(
          workplaceId,
          options.reviewedImpact?.removalFingerprint,
        );
        return { cloudDeletion, localDeletion };
      } catch {
        try {
          await workplaceSyncStateRepository.upsertState(workplaceId, {
            syncPausedReason: 'deletion_pending',
            cloudDeletionExpiresAt: cloudDeletion.deletionExpiresAt,
          });
        } catch {
          /* Cloud Account still lists the deletion and its deadline. */
        }
        const deadline = new Date(cloudDeletion.deletionExpiresAt).toLocaleString();
        throw new Error(
          `Cloud deletion was requested, but local removal did not finish. Restore the cloud Space from Cloud Account before ${deadline}, or review and retry removal on this device.`,
        );
      }
    } finally {
      this.worker.start();
    }
  }

  /**
   * Restores a pending-deletion cloud Workplace before its server-side deadline.
   * If this Device still holds a local copy paused for pending deletion, clears the pause
   * and resumes catch-up sync when in Automatic mode.
   */
  async restoreCloudWorkplace(
    workplaceId: WorkplaceId,
    options: Pick<CloudDeletionServiceOptions, 'enrollment'> & { expectedAccountId?: string } = {},
  ): Promise<RestoreWorkplaceResponse> {
    const assertAccount = async () => {
      if (
        options.expectedAccountId &&
        (await this.auth.getSession())?.user.id !== options.expectedAccountId
      ) {
        throw new Error('The signed-in account changed. Review restore again.');
      }
    };
    const ownerState =
      (await workplaceSyncStateRepository.findState(workplaceId)) ??
      (await workplaceSyncStateRepository.listSyncedStates()).find(
        state => state.cloudWorkplaceId === workplaceId,
      );
    if (ownerState?.cloudWorkplaceId) {
      const failure = await this.auth.checkWorkplaceOwner(
        ownerState.cloudAccountUserId,
        options.enrollment,
      );
      if (failure) throw new SyncContractValidationError(failure);
    }
    await assertAccount();
    const enrollment = await this.auth.resolveEnrollment(options.enrollment);
    if (options.expectedAccountId && enrollment.userId !== options.expectedAccountId) {
      throw new Error('The signed-in account changed. Review restore again.');
    }
    const localState =
      (await workplaceSyncStateRepository.findState(workplaceId)) ??
      (await workplaceSyncStateRepository.listSyncedStates()).find(
        state => state.cloudWorkplaceId === workplaceId,
      ) ??
      null;
    const cloudWorkplaceId = localState?.cloudWorkplaceId ?? workplaceId;
    await assertAccount();
    if (ownerState?.cloudWorkplaceId) {
      const failure = await this.auth.checkWorkplaceOwner(
        ownerState.cloudAccountUserId,
        enrollment,
      );
      if (failure) throw new SyncContractValidationError(failure);
    }
    const { data, error } = await this.client.rpc('restore_workplace', {
      p_workplace_id: cloudWorkplaceId,
      p_origin_device_id: enrollment.deviceId,
    });
    if (error) throw classifySyncRpcError(error);
    const parsed = parseRestoreWorkplaceResponse(data);
    if (parsed.workplaceId !== cloudWorkplaceId) {
      throw new SyncContractValidationError('Server returned mismatched workplaceId on restore');
    }

    await withAccountTransitionLock(async () => {
      if (
        options.expectedAccountId &&
        (await this.auth.getSession(false))?.user.id !== options.expectedAccountId
      ) {
        throw new Error(
          'Cloud Space was restored, but the account changed before this device was updated. Sign back in and refresh Cloud Account.',
        );
      }
      if (localState?.cloudWorkplaceId) {
        await workplaceSyncStateRepository.upsertState(localState.workplaceId, {
          syncPausedReason: null,
          cloudDeletionExpiresAt: null,
          lastSyncError: null,
        });
      }
    });
    if (localState?.cloudWorkplaceId && localState.syncMode === 'automatic') {
      await this.worker.syncNow(localState.workplaceId, { enrollment });
    }

    return parsed;
  }
}

export const workplaceCloudDeletionService = new WorkplaceCloudDeletionService();
