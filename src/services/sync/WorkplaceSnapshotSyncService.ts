import type { SupabaseClient } from '@supabase/supabase-js';
import { AppConfig } from '@/src/constants/app-config';
import {
  workplaceSnapshotRepository,
  type LocalWorkplaceSummary,
} from '@/src/data/repositories/WorkplaceSnapshotRepository';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { beginWorkplacePublish } from '@/src/data/repositories/workplacePublishLock';
import { currencyInitService } from '@/src/services/currency-init-service';
import { rebuildAllAccountBalancesAfterImport } from '@/src/services/import/importAccountBalanceRebuild';
import { preferences } from '@/src/services/preferences';
import { applySyncWorkplaceLocalEffects } from './syncWorkplaceLocalEffects';
import type { WorkplaceId } from '@/src/types/ids';
import { CloudAuthService } from './CloudAuthService';
import { resolveSyncClientAndAuth } from './syncClient';
import {
  classifySyncRpcError,
  isSyncError,
  parseGetWorkplaceAuditPageResponse,
  parseGetWorkplaceSnapshotResponse,
  parsePublishWorkplaceResponse,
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
import {
  validateSyncSnapshot,
  type SyncWorkplaceSnapshot,
} from '@/src/services/import/validateSyncSnapshot';
import type { SyncRecord } from '@/src/domain/sync/recordCodec';
import type { SyncAuditEventPayload } from '@/src/domain/sync/keys';

const DOWNLOAD_PAGE_SIZE = 500;
const publishingWorkplaces = new Map<WorkplaceId, Promise<PublishWorkplaceResult>>();

interface PublishWorkplaceResult {
  workplaceId: WorkplaceId;
  currentCheckpoint: number;
  serverAcceptedAt: number;
  recordCount: number;
  auditCount: number;
  alreadyPublished: boolean;
}

interface PublishLocalWorkplaceOptions {
  disclosureAccepted?: boolean;
  enrollment?: DeviceEnrollment;
}

interface DownloadCloudWorkplaceOptions {
  enrollment?: DeviceEnrollment;
  activate?: boolean;
}

interface DownloadCloudWorkplaceResult {
  workplaceId: WorkplaceId;
  checkpoint: number;
  serverSnapshotAt: number;
  rebuiltAccountCount: number;
}

export class WorkplaceSnapshotSyncService {
  private readonly connection: ReturnType<typeof resolveSyncClientAndAuth>;

  constructor(providedClient?: SupabaseClient, providedAuth?: CloudAuthService) {
    this.connection = resolveSyncClientAndAuth(providedClient, providedAuth);
  }

  private get client(): SupabaseClient {
    return this.connection.client;
  }

  private get auth(): CloudAuthService {
    return this.connection.auth;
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
    const enrollment = await this.auth.resolveEnrollment(options.enrollment);
    const pending = await workplaceSnapshotRepository.beginLocalPublishSnapshot(workplaceId);
    const cloudWorkplaceId = pending.pendingPublishId as WorkplaceId;

    const publishRes = await this.client.rpc('publish_workplace', {
      p_workplace_id: cloudWorkplaceId,
      p_origin_device_id: enrollment.deviceId,
      p_records: pending.snapshot.records,
      p_audit_events: pending.snapshot.auditEvents,
    });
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
          await workplaceSnapshotRepository.abortPendingPublish(
            workplaceId,
            pending.pendingPublishId,
          );
        } else {
          await workplaceSyncStateRepository.recordPendingPublishError(workplaceId, error.message);
        }
      } else {
        await workplaceSyncStateRepository.recordPendingPublishError(workplaceId, error.message);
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
          published.recordCount !== pending.snapshot.records.length ||
          published.auditCount !== pending.snapshot.auditEvents.length
        ) {
          throw new SyncContractValidationError('Server returned mismatched publish response');
        }
      } else {
        const originatedOnThisDevice = published.publishedByDeviceId === enrollment.deviceId;
        if (!pending.isRetry || !originatedOnThisDevice) {
          await workplaceSnapshotRepository.abortPendingPublish(
            workplaceId,
            pending.pendingPublishId,
          );
          throw new SyncError(
            'already_published',
            `Workplace "${workplaceId}" is already published to cloud sync`,
          );
        }
      }
    } catch (error) {
      // A successful RPC may already have committed. Keep the pending ID for retry reconciliation.
      if (error instanceof SyncContractValidationError) {
        await workplaceSyncStateRepository.recordPendingPublishError(workplaceId, error.message);
      }
      throw error;
    }

    const committed = await workplaceSnapshotRepository.commitPublishedWorkplaceState(workplaceId, {
      pendingPublishId: pending.pendingPublishId,
      checkpoint: 1,
      serverAcceptedAt: published.serverAcceptedAt,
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
    const enrollment = await this.auth.resolveEnrollment(options.enrollment);
    const linkedWorkplaces = await workplaceSnapshotRepository.listLocalWorkplacesWithSyncState();
    if (linkedWorkplaces.some(workplace => workplace.cloudWorkplaceId === workplaceId)) {
      throw new SyncError(
        'already_local',
        `Workplace "${workplaceId}" already exists on this device`,
      );
    }
    const snapshot = await this.downloadStableSnapshot(workplaceId, enrollment.deviceId);
    validateSyncSnapshot(snapshot.snapshot);
    const settings = snapshot.snapshot.records.find(
      record => record.entityType === 'workplace_settings',
    );
    const committed = await workplaceSnapshotRepository.commitDownloadedWorkplaceSnapshot(
      snapshot.snapshot,
      {
        cloudWorkplaceId: snapshot.cloudWorkplaceId,
        checkpoint: snapshot.checkpoint,
        serverAcceptedAt: Date.now(),
      },
    );
    applySyncWorkplaceLocalEffects(committed.workplaceId, {
      updatedSettings: settings?.entityType === 'workplace_settings' ? settings.payload : undefined,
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
    if (options.activate) preferences.device.setActiveWorkplaceId(committed.workplaceId);
    return {
      workplaceId: committed.workplaceId,
      checkpoint: snapshot.checkpoint,
      serverSnapshotAt: Date.now(),
      rebuiltAccountCount: committed.accounts.length,
    };
  }

  private async downloadStableSnapshot(
    workplaceId: WorkplaceId,
    deviceId: string,
  ): Promise<{
    snapshot: SyncWorkplaceSnapshot;
    checkpoint: number;
    cloudWorkplaceId: WorkplaceId;
  }> {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      try {
        return await this.downloadSnapshotAtCheckpoint(workplaceId, deviceId);
      } catch (error) {
        if (
          !(error instanceof SyncContractValidationError) ||
          !error.message.includes('SNAPSHOT_CHECKPOINT_CHANGED')
        ) {
          throw error;
        }
      }
    }
    throw new SyncContractValidationError('Snapshot checkpoint kept advancing during download');
  }

  private async downloadSnapshotAtCheckpoint(
    workplaceId: WorkplaceId,
    deviceId: string,
  ): Promise<{
    snapshot: SyncWorkplaceSnapshot;
    checkpoint: number;
    cloudWorkplaceId: WorkplaceId;
  }> {
    const first = await this.snapshotPage(workplaceId, deviceId, null);
    const records: SyncRecord[] = [...first.records];
    let cursor = first.nextAfterKey;
    while (first.hasMore || cursor) {
      if (!cursor) break;
      const page = await this.snapshotPage(workplaceId, deviceId, cursor);
      if (page.checkpoint !== first.checkpoint) {
        throw new SyncContractValidationError('SNAPSHOT_CHECKPOINT_CHANGED');
      }
      records.push(...page.records);
      if (!page.hasMore) break;
      cursor = page.nextAfterKey;
    }
    const auditEvents: SyncAuditEventPayload[] = [];
    let afterSeq = 0;
    let afterId: string | null = null;
    while (true) {
      const pageRes = await this.client.rpc('get_workplace_audit_page', {
        p_workplace_id: workplaceId,
        p_origin_device_id: deviceId,
        p_checkpoint: first.checkpoint,
        p_after_seq: afterSeq,
        p_after_id: afterId,
        p_limit: DOWNLOAD_PAGE_SIZE,
      });
      if (pageRes.error) throwSyncRpcError(pageRes.error);
      const page = parseGetWorkplaceAuditPageResponse(pageRes.data);
      if (page.workplaceId !== workplaceId || page.checkpoint !== first.checkpoint) {
        throw new SyncContractValidationError('SNAPSHOT_CHECKPOINT_CHANGED');
      }
      auditEvents.push(...page.auditEvents);
      if (!page.hasMore) break;
      if (page.nextAfterSeq === null || page.nextAfterId === null) {
        throw new SyncContractValidationError('Audit page is missing its cursor');
      }
      afterSeq = page.nextAfterSeq;
      afterId = page.nextAfterId;
    }
    return {
      snapshot: { records, auditEvents },
      checkpoint: first.checkpoint,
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
