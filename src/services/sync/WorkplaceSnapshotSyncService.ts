import { generator } from '@/src/utils/idGenerator';
import type { SupabaseClient } from '@supabase/supabase-js';
import { AppConfig } from '@/src/constants/app-config';
import { snapshotService } from '@/src/data/cache/SnapshotService';
import {
  workplaceSnapshotRepository,
  type LocalWorkplaceSummary,
} from '@/src/data/repositories/WorkplaceSnapshotRepository';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { currencyInitService } from '@/src/services/currency-init-service';
import { rebuildAllAccountBalancesAfterImport } from '@/src/services/import/importAccountBalanceRebuild';
import { preferences } from '@/src/services/preferences';
import { reactiveDataService } from '@/src/services/ReactiveDataService';
import type { WorkplaceId } from '@/src/types/ids';
import { CloudAuthService, cloudAuthService } from './CloudAuthService';
import {
  parseBeginPublishResponse,
  parseDownloadAuditPageResponse,
  parseDownloadSnapshotResponse,
  parsePublishWorkplaceResponse,
  parseUploadChunkResponse,
  SyncContractValidationError,
  SyncDisclosureRequiredError,
  SyncUploadGatedError,
  SyncWorkplaceAlreadyLocalError,
  SyncWorkplaceAlreadyPublishedError,
  throwSyncRpcError,
  type DeviceEnrollment,
  type SyncPublishWorkplaceResponse,
} from './contracts';
import {
  clearPendingPublishIntent,
  getOrCreatePendingPublishIntent,
  hasAcceptedPlaintextUploadDisclosure,
  recordPlaintextUploadDisclosureAccepted,
  recordStagedPublishAttempt,
} from './pendingPublishStore';
import { decodeSyncAuditEvent, decodeSyncSnapshot } from '@/src/domain/sync/rowDecoders';
import { getSupabaseClient } from './supabaseClient';
import {
  chunkSyncWorkplaceSnapshot,
  DEFAULT_SYNC_SNAPSHOT_CHUNK_SIZE,
  validateSyncSnapshotIntegrity,
} from '@/src/domain/sync/workplaceSnapshotIntegrity';
import { isCloudWorkplaceUploadEnabled } from './supabaseConfig';
import { toProjectableSyncedSettings } from '@/src/domain/sync/workplaceSettingsSyncPayload';

const DEFAULT_SYNC_AUDIT_PAGE_SIZE = 500;
const publishingWorkplaces = new Map<WorkplaceId, Promise<SyncPublishWorkplaceResponse>>();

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

  listLocalWorkplaces(): Promise<LocalWorkplaceSummary[]> {
    return workplaceSnapshotRepository.listLocalWorkplacesWithSyncState();
  }

  /**
   * Explicitly publishes one local-only Workplace to Supabase as a new cloud Workplace
   * using staged chunks and an atomic finalize step.
   */
  publishLocalWorkplace(
    workplaceId: WorkplaceId,
    options: PublishLocalWorkplaceOptions = {},
  ): Promise<SyncPublishWorkplaceResponse> {
    const current = publishingWorkplaces.get(workplaceId);
    if (current) return current;
    const publishing = this.publish(workplaceId, options).finally(() =>
      publishingWorkplaces.delete(workplaceId),
    );
    publishingWorkplaces.set(workplaceId, publishing);
    return publishing;
  }

  private async publish(
    workplaceId: WorkplaceId,
    options: PublishLocalWorkplaceOptions,
  ): Promise<SyncPublishWorkplaceResponse> {
    if (!isCloudWorkplaceUploadEnabled()) {
      throw new SyncUploadGatedError(
        'Cloud upload is paused until the privacy policy update is complete.',
      );
    }

    if (options.disclosureAccepted) {
      recordPlaintextUploadDisclosureAccepted();
    }
    if (!hasAcceptedPlaintextUploadDisclosure()) {
      throw new SyncDisclosureRequiredError(
        'Acknowledge the plaintext cloud upload disclosure before publishing.',
      );
    }

    const enrollment = await this.auth.resolveEnrollment(options.enrollment);

    const existingState = await workplaceSyncStateRepository.findState(workplaceId);
    if (existingState?.cloudWorkplaceId) {
      throw new SyncWorkplaceAlreadyPublishedError(
        `Workplace "${workplaceId}" is already published to cloud sync`,
      );
    }

    const pendingIntent = getOrCreatePendingPublishIntent(workplaceId);
    const { snapshot, maxOutboxSequenceNum } =
      await workplaceSnapshotRepository.readLocalWorkplaceSnapshot(workplaceId);

    validateSyncSnapshotIntegrity(snapshot);

    const chunks = chunkSyncWorkplaceSnapshot(snapshot, DEFAULT_SYNC_SNAPSHOT_CHUNK_SIZE);

    const attempt = { attemptId: generator(), maxIncludedOutboxSeq: maxOutboxSequenceNum };
    const beginRes = await this.client.rpc('begin_workplace_publish', {
      p_attempt_id: attempt.attemptId,
      p_origin_device_id: enrollment.deviceId,
      p_idempotency_key: pendingIntent.idempotencyKey,
      p_workplace: snapshot.workplace,
      p_workplace_settings: snapshot.workplaceSettings,
      p_expected_chunk_count: chunks.length,
    });
    if (beginRes.error) throwSyncRpcError(beginRes.error);
    const began = parseBeginPublishResponse(beginRes.data);

    if (began.workplaceId !== workplaceId) {
      throw new SyncContractValidationError('Server returned mismatched workplaceId on publish');
    }
    let publishResult: SyncPublishWorkplaceResponse;
    let includedAttempt = pendingIntent.stagedAttempt;
    if (began.status === 'completed') {
      publishResult = began.result;
    } else {
      if (began.attemptId !== attempt.attemptId) {
        throw new SyncContractValidationError('Server returned mismatched publish attempt');
      }
      recordStagedPublishAttempt(pendingIntent, attempt);
      includedAttempt = attempt;
      for (const chunk of chunks) {
        const chunkRes = await this.client.rpc('upload_workplace_publish_chunk', {
          p_origin_device_id: enrollment.deviceId,
          p_session_id: began.sessionId,
          p_attempt_id: attempt.attemptId,
          p_chunk_index: chunk.chunkIndex,
          p_entity_type: chunk.entityType,
          p_records: chunk.records,
        });
        if (chunkRes.error) throwSyncRpcError(chunkRes.error);
        const uploaded = parseUploadChunkResponse(chunkRes.data);
        if (
          uploaded.sessionId !== began.sessionId ||
          uploaded.attemptId !== attempt.attemptId ||
          uploaded.chunkIndex !== chunk.chunkIndex ||
          uploaded.recordCount !== chunk.records.length
        ) {
          throw new SyncContractValidationError('Server returned mismatched publish chunk receipt');
        }
      }

      const finalRes = await this.client.rpc('finalize_workplace_publish', {
        p_origin_device_id: enrollment.deviceId,
        p_session_id: began.sessionId,
        p_attempt_id: attempt.attemptId,
      });
      if (finalRes.error) throwSyncRpcError(finalRes.error);
      publishResult = parsePublishWorkplaceResponse(finalRes.data);
    }

    if (publishResult.workplaceId !== workplaceId) {
      throw new SyncContractValidationError('Server returned mismatched workplaceId on publish');
    }

    if (!includedAttempt || publishResult.attemptId !== includedAttempt.attemptId) {
      throw new SyncContractValidationError(
        'Missing local cutoff for the completed publish attempt',
      );
    }
    await workplaceSnapshotRepository.commitPublishedWorkplaceState(workplaceId, {
      cloudWorkplaceId: publishResult.workplaceId,
      cloudDeviceEnrollmentId: enrollment.deviceId,
      checkpoint: publishResult.checkpoint,
      serverAcceptedAt: publishResult.serverAcceptedAt,
      revisions: publishResult.revisions,
      maxIncludedOutboxSeq: includedAttempt.maxIncludedOutboxSeq,
    });
    clearPendingPublishIntent(workplaceId);

    return publishResult;
  }

  /**
   * Downloads an owned cloud Workplace snapshot, validates the complete payload
   * against the Phase 1 contract and integrity rules, commits it atomically to
   * WatermelonDB, and rebuilds derived balances locally.
   */
  async downloadCloudWorkplace(
    workplaceId: WorkplaceId,
    options: DownloadCloudWorkplaceOptions = {},
  ): Promise<DownloadCloudWorkplaceResult> {
    const enrollment = await this.auth.resolveEnrollment(options.enrollment);

    if (await workplaceSnapshotRepository.existsLocally(workplaceId)) {
      throw new SyncWorkplaceAlreadyLocalError(
        `Workplace "${workplaceId}" already exists on this device`,
      );
    }

    const auditLimit = DEFAULT_SYNC_AUDIT_PAGE_SIZE;
    const firstRes = await this.client.rpc('get_workplace_snapshot', {
      p_workplace_id: workplaceId,
      p_origin_device_id: enrollment.deviceId,
      p_audit_limit: auditLimit,
      p_audit_cursor: null,
      p_expected_checkpoint: null,
    });
    if (firstRes.error) throwSyncRpcError(firstRes.error);
    const parsed = parseDownloadSnapshotResponse(firstRes.data);
    if (parsed.workplaceId !== workplaceId) {
      throw new SyncContractValidationError('Server returned mismatched workplaceId on download');
    }

    const snapshot = decodeSyncSnapshot(parsed.snapshot);
    if (snapshot.workplace.id !== workplaceId) {
      throw new SyncContractValidationError('Downloaded snapshot workplace.id mismatch');
    }

    let hasMore = parsed.hasMoreAuditLogs;
    let cursor = parsed.nextAuditCursor;
    while (hasMore) {
      if (!cursor) {
        throw new SyncContractValidationError(
          'Missing nextAuditCursor while hasMoreAuditLogs is true',
        );
      }
      const pageRes = await this.client.rpc('get_workplace_snapshot', {
        p_workplace_id: workplaceId,
        p_origin_device_id: enrollment.deviceId,
        p_audit_limit: auditLimit,
        p_audit_cursor: cursor,
        p_expected_checkpoint: parsed.checkpoint,
      });
      if (pageRes.error) throwSyncRpcError(pageRes.error);
      const page = parseDownloadAuditPageResponse(pageRes.data);
      if (page.workplaceId !== workplaceId || page.checkpoint !== parsed.checkpoint) {
        throw new SyncContractValidationError('Downloaded audit page checkpoint mismatch');
      }
      snapshot.auditLogs.push(...page.auditLogs.map(decodeSyncAuditEvent));
      hasMore = page.hasMoreAuditLogs;
      cursor = page.nextAuditCursor;
    }

    validateSyncSnapshotIntegrity(snapshot);

    const committed = await workplaceSnapshotRepository.commitDownloadedWorkplaceSnapshot(
      snapshot,
      {
        checkpoint: parsed.checkpoint,
        serverSnapshotAt: parsed.serverSnapshotAt,
        revisions: parsed.revisions,
        cloudDeviceEnrollmentId: enrollment.deviceId,
      },
    );

    preferences.workplace.projectSyncedSettings(
      workplaceId,
      toProjectableSyncedSettings(snapshot.workplaceSettings),
    );
    await currencyInitService.initialize();
    reactiveDataService.clearCache(workplaceId);
    snapshotService.clearSnapshotsForWorkplace(workplaceId);

    if (committed.accounts.length > 0) {
      await rebuildAllAccountBalancesAfterImport(
        workplaceId,
        committed.accounts,
        AppConfig.performance.import.postImportAccountRebuildConcurrency,
      );
    }

    if (options.activate) {
      preferences.device.setActiveWorkplaceId(workplaceId);
    }

    return {
      workplaceId,
      checkpoint: parsed.checkpoint,
      serverSnapshotAt: parsed.serverSnapshotAt,
      rebuiltAccountCount: committed.accounts.length,
    };
  }
}

export type { LocalWorkplaceSummary };
export const workplaceSnapshotSyncService = new WorkplaceSnapshotSyncService();
