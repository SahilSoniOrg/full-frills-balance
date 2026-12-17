import type { SupabaseClient } from '@supabase/supabase-js';
import { AppConfig } from '@/src/constants/app-config';
import {
  workplaceSnapshotRepository,
  type LocalWorkplaceSummary,
} from '@/src/data/repositories/WorkplaceSnapshotRepository';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { beginWorkplacePublish } from '@/src/data/repositories/workplacePublishLock';
import type { SyncRecordKey } from '@/src/domain/sync/keys';
import type { SyncRecord } from '@/src/domain/sync/recordCodec';
import { currencyInitService } from '@/src/services/currency-init-service';
import { rebuildAllAccountBalancesAfterImport } from '@/src/services/import/importAccountBalanceRebuild';
import {
  validateSyncSnapshot,
  type SyncWorkplaceSnapshot,
} from '@/src/services/import/validateSyncSnapshot';
import { preferences } from '@/src/services/preferences';
import { generator } from '@/src/utils/idGenerator';
import type { WorkplaceId } from '@/src/types/ids';
import { CloudAuthService, cloudAuthService } from './CloudAuthService';
import { withAccountTransitionLock } from './accountTransitionLock';
import {
  classifySyncRpcError,
  isSyncError,
  parseGetWorkplaceSnapshotResponse,
  parsePublishWorkplaceResponse,
  parsePullChangesResponse,
  SyncContractValidationError,
  SyncError,
  throwSyncRpcError,
  type DeviceEnrollment,
  type GetWorkplaceSnapshotResponse,
} from './contracts';
import {
  clearDeviceEnrollment,
  hasAcceptedPlaintextUploadDisclosure,
  recordPlaintextUploadDisclosureAccepted,
} from './deviceEnrollmentStore';
import { getSupabaseClient } from './supabaseClient';
import { applySyncWorkplaceLocalEffects } from './syncWorkplaceLocalEffects';

const DOWNLOAD_PAGE_SIZE = 500;
const publishingWorkplaces = new Map<WorkplaceId, Promise<PublishWorkplaceResult>>();

interface PublishWorkplaceResult {
  workplaceId: WorkplaceId;
  currentCheckpoint: number;
  serverAcceptedAt: number;
  recordCount: number;
  alreadyPublished: boolean;
}

interface PublishLocalWorkplaceOptions {
  disclosureAccepted?: boolean;
  expectedAccountId?: string;
  enrollment?: DeviceEnrollment;
}

interface DownloadCloudWorkplaceOptions {
  enrollment?: DeviceEnrollment;
  activate?: boolean;
  expectedAccountId?: string;
}

interface DownloadCloudWorkplaceResult {
  workplaceId: WorkplaceId;
  checkpoint: number;
  serverSnapshotAt: number;
  rebuiltAccountCount: number;
}

export class WorkplaceSnapshotSyncService {
  private readonly auth: CloudAuthService;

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

  publishLocalWorkplace(
    workplaceId: WorkplaceId,
    options: PublishLocalWorkplaceOptions = {},
  ): Promise<PublishWorkplaceResult> {
    const current = publishingWorkplaces.get(workplaceId);
    if (current) return current;
    const releasePublishLock = beginWorkplacePublish(workplaceId);
    const publishing = this.publish(workplaceId, options).finally(() => {
      publishingWorkplaces.delete(workplaceId);
      releasePublishLock();
    });
    publishingWorkplaces.set(workplaceId, publishing);
    return publishing;
  }

  private async publish(
    workplaceId: WorkplaceId,
    options: PublishLocalWorkplaceOptions,
  ): Promise<PublishWorkplaceResult> {
    if (options.disclosureAccepted) recordPlaintextUploadDisclosureAccepted();
    if (!hasAcceptedPlaintextUploadDisclosure()) {
      throw new SyncError(
        'disclosure_required',
        'Acknowledge the plaintext cloud upload disclosure before publishing.',
      );
    }
    let enrollment = await this.auth.resolveEnrollment(options.enrollment);
    let retriedEnrollment = false;
    const assertAccount = async () => {
      const session = await this.auth.getSession(false);
      if (
        !session ||
        session.user.id !== enrollment.userId ||
        (options.expectedAccountId && session.user.id !== options.expectedAccountId)
      ) {
        throw new Error('The cloud account changed. Try again.');
      }
    };
    const withEnrollmentRetry = async <T extends { error: { message: string } | null }>(
      request: () => PromiseLike<T>,
    ): Promise<T> => {
      const response = await request();
      if (
        !response.error ||
        retriedEnrollment ||
        !isSyncError(classifySyncRpcError(response.error), 'device_not_enrolled')
      ) {
        return response;
      }
      retriedEnrollment = true;
      clearDeviceEnrollment();
      const fresh = await this.auth.resolveEnrollment();
      if (fresh.userId !== enrollment.userId)
        throw new Error('The cloud account changed. Try again.');
      enrollment = fresh;
      return request();
    };
    const pending = await withAccountTransitionLock(async () => {
      await assertAccount();
      return workplaceSnapshotRepository.beginLocalPublishSnapshot(
        workplaceId,
        enrollment.userId,
        DOWNLOAD_PAGE_SIZE,
      );
    });
    const cloudWorkplaceId = pending.pendingPublishId as WorkplaceId;

    const allRecords = pending.snapshot.records;
    const chunkSize = DOWNLOAD_PAGE_SIZE;
    let finalRecords = allRecords;
    const expectedRecordKeys = allRecords.map(record => record.recordKey);
    const attemptId = generator();
    if (allRecords.length > chunkSize) {
      const stagedCount = allRecords.length - chunkSize;
      for (let offset = 0; offset < stagedCount; offset += chunkSize) {
        const chunk = allRecords.slice(offset, Math.min(offset + chunkSize, stagedCount));
        const stageRes = await withEnrollmentRetry(() =>
          withAccountTransitionLock(async () => {
            await assertAccount();
            return this.client.rpc('stage_workplace_publish_chunk', {
              p_workplace_id: cloudWorkplaceId,
              p_origin_device_id: enrollment.deviceId,
              p_records: chunk,
              p_attempt_id: attemptId,
            });
          }),
        );
        if (stageRes.error) {
          const error = classifySyncRpcError(stageRes.error);
          if (isSyncError(error, 'device_not_enrolled')) clearDeviceEnrollment();
          await workplaceSyncStateRepository.recordPendingPublishError(workplaceId, error.message, {
            pendingPublishId: pending.pendingPublishId,
          });
          throw error;
        }
      }
      finalRecords = allRecords.slice(stagedCount);
    }
    if (pending.phase === 'staging') {
      await withAccountTransitionLock(async () => {
        await assertAccount();
        await workplaceSnapshotRepository.freezeStagedPublish(workplaceId, pending);
      });
    }

    const publishRes = await withEnrollmentRetry(() =>
      withAccountTransitionLock(async () => {
        await assertAccount();
        return this.client.rpc('publish_workplace', {
          p_workplace_id: cloudWorkplaceId,
          p_origin_device_id: enrollment.deviceId,
          p_records: finalRecords,
          p_attempt_id: attemptId,
          p_expected_record_keys: expectedRecordKeys,
        });
      }),
    );
    if (publishRes.error) {
      const error = classifySyncRpcError(publishRes.error);
      if (isSyncError(error, 'device_not_enrolled')) clearDeviceEnrollment();
      if (isSyncError(error, 'access_denied', 'deletion_pending', 'deletion_expired')) {
        let sameOwnerSession = false;
        try {
          sameOwnerSession = (await this.auth.resolveEnrollment()).userId === enrollment.userId;
        } catch {
          // Auth may have changed or expired while the RPC was in flight. Keep the pending ID.
        }
        if (sameOwnerSession) {
          await withAccountTransitionLock(async () => {
            await assertAccount();
            await workplaceSnapshotRepository.abortPendingPublish(
              workplaceId,
              pending.pendingPublishId,
            );
          });
        } else {
          await workplaceSyncStateRepository.recordPendingPublishError(workplaceId, error.message, {
            pendingPublishId: pending.pendingPublishId,
          });
        }
      } else {
        await workplaceSyncStateRepository.recordPendingPublishError(workplaceId, error.message, {
          pendingPublishId: pending.pendingPublishId,
        });
      }
      throw error;
    }

    let published: ReturnType<typeof parsePublishWorkplaceResponse>;
    try {
      published = parsePublishWorkplaceResponse(publishRes.data);
      if (
        published.workplaceId !== cloudWorkplaceId ||
        published.ownerUserId !== enrollment.userId
      ) {
        throw new SyncContractValidationError('Server returned mismatched publish response');
      }

      if (!published.alreadyPublished) {
        if (
          published.currentCheckpoint !== 1 ||
          published.publishedByDeviceId !== enrollment.deviceId ||
          published.recordCount !== pending.snapshot.records.length
        ) {
          throw new SyncContractValidationError('Server returned mismatched publish response');
        }
      } else {
        const originatedOnThisDevice = published.publishedByDeviceId === enrollment.deviceId;
        if (!pending.isRetry || !originatedOnThisDevice) {
          await withAccountTransitionLock(async () => {
            await assertAccount();
            await workplaceSnapshotRepository.abortPendingPublish(
              workplaceId,
              pending.pendingPublishId,
            );
          });
          throw new SyncError(
            'already_published',
            `Workplace "${workplaceId}" is already published to cloud sync`,
          );
        }
      }
    } catch (error) {
      // A successful RPC may already have committed. Keep the pending ID for retry reconciliation.
      if (error instanceof SyncContractValidationError) {
        await workplaceSyncStateRepository.recordPendingPublishError(workplaceId, error.message, {
          pendingPublishId: pending.pendingPublishId,
        });
      }
      throw error;
    }

    const baselineRecords = pending.snapshot.records;
    const committed = await withAccountTransitionLock(async () => {
      await assertAccount();
      return workplaceSnapshotRepository.commitPublishedWorkplaceState(workplaceId, {
        cloudAccountUserId: enrollment.userId,
        pendingPublishId: pending.pendingPublishId,
        recordKeys: baselineRecords.map(record => record.recordKey),
        checkpoint: 1,
        serverAcceptedAt: published.serverAcceptedAt,
        recoveryBaseline: pending.isRetry ? baselineRecords : undefined,
      });
    });
    if (!committed) {
      throw new Error('Publish finished after its local Workplace was removed or changed');
    }
    return published;
  }

  async downloadCloudWorkplace(
    workplaceId: WorkplaceId,
    options: DownloadCloudWorkplaceOptions = {},
  ): Promise<DownloadCloudWorkplaceResult> {
    const assertAccount = async () => {
      if (
        options.expectedAccountId &&
        (await this.auth.getSession())?.user.id !== options.expectedAccountId
      ) {
        throw new Error('The cloud account changed. Refresh the Space list and try again.');
      }
    };
    await assertAccount();
    const enrollment = await this.auth.resolveEnrollment(options.enrollment);
    if (options.expectedAccountId && enrollment.userId !== options.expectedAccountId) {
      throw new Error('The cloud account changed. Refresh the Space list and try again.');
    }
    await assertAccount();
    const linkedWorkplaces = await workplaceSnapshotRepository.listLocalWorkplacesWithSyncState();
    if (linkedWorkplaces.some(workplace => workplace.cloudWorkplaceId === workplaceId)) {
      throw new SyncError(
        'already_local',
        `Workplace "${workplaceId}" already exists on this device`,
      );
    }
    await assertAccount();
    let snapshot: Awaited<ReturnType<WorkplaceSnapshotSyncService['downloadSnapshotWithCatchUp']>>;
    try {
      snapshot = await this.downloadSnapshotWithCatchUp(workplaceId, enrollment.deviceId);
    } catch (error) {
      if (!isSyncError(error, 'device_not_enrolled')) throw error;
      clearDeviceEnrollment();
      const fresh = await this.auth.resolveEnrollment();
      if (fresh.userId !== enrollment.userId) {
        throw new Error('The cloud account changed. Refresh the Space list and try again.');
      }
      await assertAccount();
      try {
        snapshot = await this.downloadSnapshotWithCatchUp(workplaceId, fresh.deviceId);
      } catch (retryError) {
        if (isSyncError(retryError, 'device_not_enrolled')) clearDeviceEnrollment();
        throw retryError;
      }
    }
    await assertAccount();
    validateSyncSnapshot(snapshot.snapshot);
    const settings = snapshot.snapshot.records.find(
      record => record.entityType === 'workplace_settings',
    );
    return withAccountTransitionLock(async () => {
      const session = await this.auth.getSession(false);
      if (
        !session ||
        session.user.id !== enrollment.userId ||
        (options.expectedAccountId && session.user.id !== options.expectedAccountId)
      ) {
        throw new Error('The cloud account changed. Refresh the Space list and try again.');
      }
      const committed = await workplaceSnapshotRepository.commitDownloadedWorkplaceSnapshot(
        snapshot.snapshot,
        {
          cloudWorkplaceId: snapshot.cloudWorkplaceId,
          cloudAccountUserId: enrollment.userId,
          checkpoint: snapshot.checkpoint,
          serverAcceptedAt: Date.now(),
        },
      );
      applySyncWorkplaceLocalEffects(committed.workplaceId, {
        updatedSettings:
          settings?.entityType === 'workplace_settings' ? settings.payload : undefined,
        clearCaches: true,
        flushRebuilds: false,
        logLabel: 'Cloud download',
      });
      await currencyInitService.initialize();
      if (committed.accounts.length > 0) {
        await rebuildAllAccountBalancesAfterImport(
          committed.workplaceId,
          committed.accounts,
          AppConfig.performance.import.postImportAccountRebuildConcurrency,
        );
      }
      if (options.activate) {
        preferences.device.setActiveWorkplaceId(committed.workplaceId);
      }
      return {
        workplaceId: committed.workplaceId,
        checkpoint: snapshot.checkpoint,
        serverSnapshotAt: Date.now(),
        rebuiltAccountCount: committed.accounts.length,
      };
    });
  }

  /**
   * Single-pass snapshot scan followed by a trailing `pull_workplace_changes` catch-up
   * from `startCheckpoint` whenever concurrent writes advanced the checkpoint mid-download.
   */
  private async downloadSnapshotWithCatchUp(
    workplaceId: WorkplaceId,
    deviceId: string,
  ): Promise<{
    snapshot: SyncWorkplaceSnapshot;
    checkpoint: number;
    cloudWorkplaceId: WorkplaceId;
  }> {
    const recordsByKey = new Map<SyncRecordKey, SyncRecord>();
    const first = await this.snapshotPage(workplaceId, deviceId, null);
    for (const record of first.records) recordsByKey.set(record.recordKey, record);

    const startCheckpoint = first.checkpoint;
    let latestCheckpoint = first.checkpoint;
    let cursor = first.hasMore ? first.nextAfterKey : null;
    while (cursor) {
      const page = await this.snapshotPage(workplaceId, deviceId, cursor);
      latestCheckpoint = Math.max(latestCheckpoint, page.checkpoint);
      for (const record of page.records) recordsByKey.set(record.recordKey, record);
      if (!page.hasMore) break;
      cursor = page.nextAfterKey;
    }

    if (latestCheckpoint > startCheckpoint) {
      let afterSeq = startCheckpoint;
      while (true) {
        const pullRes = await this.client.rpc('pull_workplace_changes', {
          p_workplace_id: workplaceId,
          p_origin_device_id: deviceId,
          p_after_seq: afterSeq,
          p_limit: DOWNLOAD_PAGE_SIZE,
        });
        if (pullRes.error) throwSyncRpcError(pullRes.error);
        const page = parsePullChangesResponse(pullRes.data);
        if (page.workplaceId !== workplaceId) {
          throw new SyncContractValidationError('Pull catch-up workplaceId mismatch');
        }
        for (const record of page.records) {
          const existing = recordsByKey.get(record.recordKey);
          if (!existing || record.serverSeq >= existing.serverSeq) {
            recordsByKey.set(record.recordKey, record);
          }
        }
        latestCheckpoint = Math.max(latestCheckpoint, page.checkpoint);
        if (!page.hasMore || page.nextAfterSeq === null || page.nextAfterSeq <= afterSeq) break;
        afterSeq = page.nextAfterSeq;
      }
    }

    return {
      snapshot: { records: [...recordsByKey.values()] },
      checkpoint: latestCheckpoint,
      cloudWorkplaceId: first.workplaceId,
    };
  }

  private async snapshotPage(
    workplaceId: WorkplaceId,
    deviceId: string,
    afterKey: string | null,
  ): Promise<GetWorkplaceSnapshotResponse> {
    const response = await this.client.rpc('get_workplace_snapshot', {
      p_workplace_id: workplaceId,
      p_origin_device_id: deviceId,
      p_after_key: afterKey,
      p_limit: DOWNLOAD_PAGE_SIZE,
    });
    if (response.error) throwSyncRpcError(response.error);
    const page = parseGetWorkplaceSnapshotResponse(response.data);
    if (page.workplaceId !== workplaceId) {
      throw new SyncContractValidationError('Server returned mismatched workplaceId on download');
    }
    return page;
  }
}

export type { LocalWorkplaceSummary };
export const workplaceSnapshotSyncService = new WorkplaceSnapshotSyncService();
