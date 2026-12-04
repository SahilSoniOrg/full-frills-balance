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
  isUnsupportedSyncContractErrorMessage,
  parseBeginPublishResponse,
  parseDeletionErrorTimestamp,
  parseDownloadAuditPageResponse,
  parseDownloadSnapshotResponse,
  parsePublishWorkplaceResponse,
  parseUploadChunkResponse,
  SYNC_CLIENT_SCHEMA_VERSION,
  SYNC_CONTRACT_VERSION,
  SyncAccessDeniedError,
  SyncAuthRequiredError,
  SyncContractValidationError,
  SyncContractVersionUnsupportedError,
  SyncDeviceNotEnrolledError,
  SyncDisclosureRequiredError,
  SyncIncompleteSnapshotError,
  SyncUploadGatedError,
  SyncWorkplaceAlreadyLocalError,
  SyncWorkplaceAlreadyPublishedError,
  SyncWorkplaceDeletionExpiredError,
  SyncWorkplaceDeletionPendingError,
  type DeviceEnrollment,
  type SyncPublishWorkplaceResponse,
} from './contracts';
import {
  validateSyncPublishRequest,
  validateSyncWorkplaceSnapshot,
  type SyncWorkplaceSnapshotPayload,
} from './contractValidator';
import {
  clearPendingPublishIntent,
  getOrCreatePendingPublishIntent,
  hasAcceptedPlaintextUploadDisclosure,
  recordPlaintextUploadDisclosureAccepted,
} from './pendingPublishStore';
import { getSupabaseClient } from './supabaseClient';
import {
  chunkSyncWorkplaceSnapshot,
  DEFAULT_SYNC_SNAPSHOT_CHUNK_SIZE,
  validateSyncSnapshotIntegrity,
} from './workplaceSnapshotIntegrity';
import { normalizeSyncedWorkplaceSettings } from './workplaceSettingsSyncPayload';

function throwSnapshotRpcError(error: { message: string }): never {
  const msg = error.message;
  if (isUnsupportedSyncContractErrorMessage(msg)) {
    throw new SyncContractVersionUnsupportedError(msg);
  }
  if (msg.includes('WORKPLACE_DELETION_EXPIRED')) {
    throw new SyncWorkplaceDeletionExpiredError(msg, parseDeletionErrorTimestamp(msg));
  }
  if (msg.includes('WORKPLACE_DELETION_PENDING')) {
    throw new SyncWorkplaceDeletionPendingError(msg, parseDeletionErrorTimestamp(msg));
  }
  if (msg.includes('WORKPLACE_ACCESS_DENIED') || msg.includes('PUBLISH_SESSION_NOT_FOUND')) {
    throw new SyncAccessDeniedError(msg);
  }
  if (msg.includes('DEVICE_NOT_ENROLLED') || msg.includes('DEVICE_REVOKED')) {
    throw new SyncDeviceNotEnrolledError(msg);
  }
  if (msg.includes('UNAUTHENTICATED')) {
    throw new SyncAuthRequiredError(msg);
  }
  if (msg.includes('WORKPLACE_ALREADY_PUBLISHED') || msg.includes('PUBLISH_IDEMPOTENCY_CONFLICT')) {
    throw new SyncWorkplaceAlreadyPublishedError(msg);
  }
  if (msg.includes('INCOMPLETE_PUBLISH_SNAPSHOT')) {
    throw new SyncIncompleteSnapshotError(msg);
  }
  if (msg.includes('INVALID_SNAPSHOT_PAYLOAD')) {
    throw new SyncContractValidationError(msg);
  }
  throw new Error(msg);
}

export interface PublishLocalWorkplaceOptions {
  disclosureAccepted?: boolean;
  enrollment?: DeviceEnrollment;
  chunkSize?: number;
  /** Test/dev override only. Production upload remains gated until PR 9 updates PRIVACY.MD. */
  allowGatedUpload?: boolean;
}

export interface DownloadCloudWorkplaceOptions {
  enrollment?: DeviceEnrollment;
  auditPageSize?: number;
  activate?: boolean;
}

export interface DownloadCloudWorkplaceResult {
  workplaceId: WorkplaceId;
  checkpoint: number;
  serverSnapshotAt: number;
  rebuiltAccountCount: number;
}

export function isCloudWorkplaceUploadEnabled(): boolean {
  return AppConfig.features.cloudWorkplaceUploadEnabled;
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
  async publishLocalWorkplace(
    workplaceId: WorkplaceId,
    options: PublishLocalWorkplaceOptions = {},
  ): Promise<SyncPublishWorkplaceResponse> {
    if (!options.allowGatedUpload && !isCloudWorkplaceUploadEnabled()) {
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

    const session = await this.auth.getSession();
    if (!session) {
      throw new SyncAuthRequiredError('Sign in to publish a Workplace');
    }

    const enrollment = options.enrollment ?? (await this.auth.enrollCurrentDevice());

    const existingState = await workplaceSyncStateRepository.findState(workplaceId);
    if (existingState?.cloudWorkplaceId) {
      throw new SyncWorkplaceAlreadyPublishedError(
        `Workplace "${workplaceId}" is already published to cloud sync`,
      );
    }

    const pendingIntent = getOrCreatePendingPublishIntent(workplaceId);
    const { snapshot, maxOutboxSequenceNum } =
      await workplaceSnapshotRepository.readLocalWorkplaceSnapshot(workplaceId);

    const publishRequest = validateSyncPublishRequest({
      contractVersion: SYNC_CONTRACT_VERSION,
      clientSchemaVersion: SYNC_CLIENT_SCHEMA_VERSION,
      clientAppVersion: AppConfig.appVersion,
      idempotencyKey: pendingIntent.idempotencyKey,
      originDeviceId: enrollment.deviceId,
      clientPublishedAt: pendingIntent.clientPublishedAt,
      snapshot,
    });
    validateSyncSnapshotIntegrity(publishRequest.snapshot);

    const chunks = chunkSyncWorkplaceSnapshot(
      publishRequest.snapshot,
      options.chunkSize ?? DEFAULT_SYNC_SNAPSHOT_CHUNK_SIZE,
    );

    const beginRes = await this.client.rpc('begin_workplace_publish', {
      p_contract_version: SYNC_CONTRACT_VERSION,
      p_origin_device_id: enrollment.deviceId,
      p_idempotency_key: publishRequest.idempotencyKey,
      p_client_schema_version: publishRequest.clientSchemaVersion,
      p_client_app_version: publishRequest.clientAppVersion,
      p_client_published_at_ms: publishRequest.clientPublishedAt,
      p_workplace: publishRequest.snapshot.workplace,
      p_workplace_settings: publishRequest.snapshot.workplaceSettings,
      p_expected_chunk_count: chunks.length,
    });
    if (beginRes.error) throwSnapshotRpcError(beginRes.error);
    const began = parseBeginPublishResponse(beginRes.data);

    let publishResult: SyncPublishWorkplaceResponse;
    if (began.status === 'completed' && began.result) {
      publishResult = began.result;
    } else {
      for (const chunk of chunks) {
        const chunkRes = await this.client.rpc('upload_workplace_publish_chunk', {
          p_contract_version: SYNC_CONTRACT_VERSION,
          p_origin_device_id: enrollment.deviceId,
          p_session_id: began.sessionId,
          p_chunk_index: chunk.chunkIndex,
          p_entity_type: chunk.entityType,
          p_records: chunk.records,
        });
        if (chunkRes.error) throwSnapshotRpcError(chunkRes.error);
        parseUploadChunkResponse(chunkRes.data);
      }

      const finalRes = await this.client.rpc('finalize_workplace_publish', {
        p_contract_version: SYNC_CONTRACT_VERSION,
        p_origin_device_id: enrollment.deviceId,
        p_session_id: began.sessionId,
      });
      if (finalRes.error) throwSnapshotRpcError(finalRes.error);
      publishResult = parsePublishWorkplaceResponse(finalRes.data);
    }

    if (publishResult.workplaceId !== workplaceId) {
      throw new SyncContractValidationError('Server returned mismatched workplaceId on publish');
    }

    await workplaceSnapshotRepository.commitPublishedWorkplaceState(workplaceId, {
      cloudWorkplaceId: publishResult.workplaceId,
      cloudDeviceEnrollmentId: enrollment.deviceId,
      checkpoint: publishResult.checkpoint,
      serverAcceptedAt: publishResult.serverAcceptedAt,
      revisions: publishResult.revisions,
      maxIncludedOutboxSeq: maxOutboxSequenceNum,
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
    const session = await this.auth.getSession();
    if (!session) {
      throw new SyncAuthRequiredError('Sign in to download a cloud Workplace');
    }

    const enrollment = options.enrollment ?? (await this.auth.enrollCurrentDevice());

    if (await workplaceSnapshotRepository.existsLocally(workplaceId)) {
      throw new SyncWorkplaceAlreadyLocalError(
        `Workplace "${workplaceId}" already exists on this device`,
      );
    }

    const auditLimit = options.auditPageSize ?? 500;
    const firstRes = await this.client.rpc('get_workplace_snapshot', {
      p_contract_version: SYNC_CONTRACT_VERSION,
      p_workplace_id: workplaceId,
      p_origin_device_id: enrollment.deviceId,
      p_audit_limit: auditLimit,
      p_audit_cursor: null,
      p_expected_checkpoint: null,
    });
    if (firstRes.error) throwSnapshotRpcError(firstRes.error);
    const parsed = parseDownloadSnapshotResponse(firstRes.data);
    if (parsed.workplaceId !== workplaceId) {
      throw new SyncContractValidationError('Server returned mismatched workplaceId on download');
    }

    if (
      typeof parsed.snapshot !== 'object' ||
      parsed.snapshot === null ||
      Array.isArray(parsed.snapshot)
    ) {
      throw new SyncContractValidationError('Invalid snapshot payload in download response');
    }
    const rawSnapshot = parsed.snapshot as Record<string, unknown>;
    const assembledAuditLogs: unknown[] = Array.isArray(rawSnapshot.auditLogs)
      ? [...rawSnapshot.auditLogs]
      : [];

    let hasMore = parsed.hasMoreAuditLogs;
    let cursor = parsed.nextAuditCursor;
    while (hasMore) {
      if (!cursor) {
        throw new SyncContractValidationError(
          'Missing nextAuditCursor while hasMoreAuditLogs is true',
        );
      }
      const pageRes = await this.client.rpc('get_workplace_snapshot', {
        p_contract_version: SYNC_CONTRACT_VERSION,
        p_workplace_id: workplaceId,
        p_origin_device_id: enrollment.deviceId,
        p_audit_limit: auditLimit,
        p_audit_cursor: cursor,
        p_expected_checkpoint: parsed.checkpoint,
      });
      if (pageRes.error) throwSnapshotRpcError(pageRes.error);
      const page = parseDownloadAuditPageResponse(pageRes.data);
      if (page.workplaceId !== workplaceId || page.checkpoint !== parsed.checkpoint) {
        throw new SyncContractValidationError('Downloaded audit page checkpoint mismatch');
      }
      assembledAuditLogs.push(...page.auditLogs);
      hasMore = page.hasMoreAuditLogs;
      cursor = page.nextAuditCursor;
    }

    const validatedSnapshot: SyncWorkplaceSnapshotPayload = validateSyncWorkplaceSnapshot({
      ...rawSnapshot,
      auditLogs: assembledAuditLogs,
    });
    if (validatedSnapshot.workplace.id !== workplaceId) {
      throw new SyncContractValidationError('Downloaded snapshot workplace.id mismatch');
    }
    validateSyncSnapshotIntegrity(validatedSnapshot);

    const committed = await workplaceSnapshotRepository.commitDownloadedWorkplaceSnapshot(
      validatedSnapshot,
      {
        checkpoint: parsed.checkpoint,
        serverSnapshotAt: parsed.serverSnapshotAt,
        revisions: parsed.revisions,
        cloudDeviceEnrollmentId: enrollment.deviceId,
      },
    );

    preferences.workplace.projectSyncedSettings(
      workplaceId,
      normalizeSyncedWorkplaceSettings({
        ...validatedSnapshot.workplaceSettings,
        automaticTransactionCapture:
          validatedSnapshot.workplaceSettings.automaticTransactionCapture ?? undefined,
      }),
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
