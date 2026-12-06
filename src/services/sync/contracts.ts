import type { WorkplaceId } from '@/src/types/ids';
import type {
  CloudUserId,
  DeviceEnrollmentId,
  SyncConflictProposal,
  SyncConflictReason,
  SyncPullEntry,
  SyncPushActionResult,
} from '@/src/domain/sync/writeBundle';
import { SyncContractValidationError } from '@/src/domain/sync/validation';
export { parsePushActionsResponse, parsePullChangesResponse } from '@/src/domain/sync/writeBundle';
export { SyncContractValidationError };
export type {
  CloudUserId,
  DeviceEnrollmentId,
  SyncConflictProposal,
  SyncConflictReason,
  SyncPullEntry,
  SyncPushActionResult,
};

const CLOUD_WORKPLACE_DELETION_RETENTION_DAYS = 30;
export const CLOUD_WORKPLACE_DELETION_RETENTION_MS =
  CLOUD_WORKPLACE_DELETION_RETENTION_DAYS * 24 * 60 * 60 * 1000;

type DevicePlatform = 'ios' | 'android' | 'web' | 'unknown';
interface CloudIdentity {
  userId: CloudUserId;
}
export interface DeviceEnrollment extends CloudIdentity {
  deviceId: DeviceEnrollmentId;
  installationKey: string;
  platform: DevicePlatform;
  enrolledAt: string;
  isNew: boolean;
}
export interface OwnedWorkplace {
  workplaceId: WorkplaceId;
  name: string;
  icon: string;
  defaultCurrencyCode: string;
  updatedAt: number;
  currentCheckpoint: number;
  publishedAt: number;
}
interface OwnedWorkplacesResponse {
  workplaces: OwnedWorkplace[];
}
interface SupabaseConfig {
  url: string;
  anonKey: string;
}
export class SyncNotConfiguredError extends Error {}
export class SyncAuthRequiredError extends Error {}
export class SyncDeviceNotEnrolledError extends Error {}
export class SyncAccessDeniedError extends Error {}
export class SyncUploadGatedError extends Error {}
export class SyncDisclosureRequiredError extends Error {}
export class SyncWorkplaceAlreadyPublishedError extends Error {}
export class SyncWorkplaceAlreadyLocalError extends Error {}
export class SyncIncompleteSnapshotError extends Error {}
export class SyncWorkplaceDeletionPendingError extends Error {
  readonly deletionExpiresAt: number | null;
  constructor(message: string, deletionExpiresAt: number | null = null) {
    super(message);
    this.name = 'SyncWorkplaceDeletionPendingError';
    this.deletionExpiresAt = deletionExpiresAt;
  }
}
export class SyncWorkplaceDeletionExpiredError extends Error {
  readonly deletionExpiresAt: number | null;
  constructor(message: string, deletionExpiresAt: number | null = null) {
    super(message);
    this.name = 'SyncWorkplaceDeletionExpiredError';
    this.deletionExpiresAt = deletionExpiresAt;
  }
}

function parseDeletionErrorTimestamp(message: string): number | null {
  const match = message.match(/WORKPLACE_DELETION_(?:PENDING|EXPIRED):(\d+)/);
  if (!match) return null;
  const parsed = Number(match[1]);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

export function classifySyncRpcError(error: { message: string }): Error {
  const msg = error.message;
  if (msg.includes('WORKPLACE_DELETION_EXPIRED')) {
    return new SyncWorkplaceDeletionExpiredError(msg, parseDeletionErrorTimestamp(msg));
  }
  if (msg.includes('WORKPLACE_DELETION_PENDING')) {
    return new SyncWorkplaceDeletionPendingError(msg, parseDeletionErrorTimestamp(msg));
  }
  if (msg.includes('WORKPLACE_ACCESS_DENIED') || msg.includes('PUBLISH_SESSION_NOT_FOUND')) {
    return new SyncAccessDeniedError(msg);
  }
  if (msg.includes('DEVICE_NOT_ENROLLED') || msg.includes('DEVICE_REVOKED')) {
    return new SyncDeviceNotEnrolledError(msg);
  }
  if (msg.includes('UNAUTHENTICATED')) {
    return new SyncAuthRequiredError(msg);
  }
  if (msg.includes('WORKPLACE_ALREADY_PUBLISHED') || msg.includes('PUBLISH_IDEMPOTENCY_CONFLICT')) {
    return new SyncWorkplaceAlreadyPublishedError(msg);
  }
  if (msg.includes('INCOMPLETE_PUBLISH_SNAPSHOT')) {
    return new SyncIncompleteSnapshotError(msg);
  }
  if (msg.includes('INVALID_SNAPSHOT_PAYLOAD')) {
    return new SyncContractValidationError(msg);
  }
  return new Error(msg);
}

export function throwSyncRpcError(error: { message: string }): never {
  throw classifySyncRpcError(error);
}

type CloudWorkplaceLifecycleStatus =
  'active' | 'deletion_pending' | 'deletion_expired' | 'not_found';

export interface PendingDeletionWorkplace extends OwnedWorkplace {
  lifecycleStatus: 'deletion_pending' | 'deletion_expired';
  deletionRequestedAt: number;
  deletionExpiresAt: number;
  canRestore: boolean;
}

export interface PendingDeletionWorkplacesResponse {
  workplaces: PendingDeletionWorkplace[];
}

export interface RequestWorkplaceDeletionResponse {
  workplaceId: WorkplaceId;
  lifecycleStatus: 'deletion_pending';
  deletionRequestedAt: number;
  deletionExpiresAt: number;
  alreadyPending: boolean;
}

export interface RestoreWorkplaceResponse {
  workplaceId: WorkplaceId;
  lifecycleStatus: 'active';
  restored: boolean;
  alreadyActive: boolean;
}

export interface WorkplaceLifecycleStatusResponse {
  workplaceId: WorkplaceId;
  lifecycleStatus: CloudWorkplaceLifecycleStatus;
  deletionRequestedAt: number | null;
  deletionExpiresAt: number | null;
  canRestore: boolean;
}

export interface SyncPublishWorkplaceResponse {
  workplaceId: WorkplaceId;
  ownerUserId: CloudUserId;
  publishedByDeviceId: DeviceEnrollmentId;
  serverAcceptedAt: number;
  checkpoint: number;
  revisions: Record<string, number>;
  acceptedAuditIds: string[];
  attemptId: string;
}

type SyncBeginPublishResponse =
  | { sessionId: string; workplaceId: WorkplaceId; status: 'staging'; attemptId: string }
  | {
      sessionId: string;
      workplaceId: WorkplaceId;
      status: 'completed';
      result: SyncPublishWorkplaceResponse;
    };

interface SyncUploadChunkResponse {
  sessionId: string;
  attemptId: string;
  chunkIndex: number;
  recordCount: number;
}

interface SyncDownloadAuditPageResponse {
  workplaceId: WorkplaceId;
  checkpoint: number;
  auditLogs: unknown[];
  hasMoreAuditLogs: boolean;
  nextAuditCursor: string | null;
}

interface SyncDownloadSnapshotResponse {
  workplaceId: WorkplaceId;
  checkpoint: number;
  serverSnapshotAt: number;
  revisions: Record<string, number>;
  snapshot: unknown;
  hasMoreAuditLogs: boolean;
  nextAuditCursor: string | null;
}

function object(value: unknown, allowedKeys?: readonly string[]): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new SyncContractValidationError('Invalid sync response');
  const record = value as Record<string, unknown>;
  if (!allowedKeys) return record;
  // Additive wire evolution: keep known fields, skip unrecognized additions.
  const picked: Record<string, unknown> = {};
  for (const key of allowedKeys) {
    if (Object.prototype.hasOwnProperty.call(record, key)) {
      picked[key] = record[key];
    }
  }
  return picked;
}
function string(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0)
    throw new SyncContractValidationError('Invalid sync response');
  return value;
}
function uuid(value: unknown): string {
  const result = string(value);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(result))
    throw new SyncContractValidationError('Invalid sync UUID');
  return result;
}
function integer(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
    throw new SyncContractValidationError('Invalid sync response');
  return value;
}
export function parseDeviceEnrollmentResponse(value: unknown): DeviceEnrollment {
  const data = object(value, [
    'userId',
    'deviceId',
    'installationKey',
    'platform',
    'enrolledAt',
    'isNew',
  ]);
  const platform = data.platform;
  if (platform !== 'ios' && platform !== 'android' && platform !== 'web' && platform !== 'unknown')
    throw new SyncContractValidationError('Invalid device platform');
  if (typeof data.isNew !== 'boolean')
    throw new SyncContractValidationError('Invalid device enrollment');
  const userId = uuid(data.userId) as CloudUserId;
  const deviceId = uuid(data.deviceId) as DeviceEnrollmentId;
  if (userId === (deviceId as string))
    throw new SyncContractValidationError('Device and user IDs must differ');
  const enrolledAt = string(data.enrolledAt);
  if (!Number.isFinite(Date.parse(enrolledAt)))
    throw new SyncContractValidationError('Invalid enrollment date');
  return {
    userId,
    deviceId,
    installationKey: uuid(data.installationKey),
    platform,
    enrolledAt,
    isNew: data.isNew,
  };
}
export function parseOwnedWorkplacesResponse(value: unknown): OwnedWorkplacesResponse {
  const data = object(value, ['workplaces']);
  if (!Array.isArray(data.workplaces)) throw new SyncContractValidationError('Invalid workplaces');
  return {
    workplaces: data.workplaces.map(item => {
      const row = object(item, [
        'workplaceId',
        'name',
        'icon',
        'defaultCurrencyCode',
        'updatedAt',
        'currentCheckpoint',
        'publishedAt',
      ]);
      return {
        workplaceId: uuid(row.workplaceId) as WorkplaceId,
        name: string(row.name),
        icon: string(row.icon),
        defaultCurrencyCode: string(row.defaultCurrencyCode),
        updatedAt: integer(row.updatedAt),
        currentCheckpoint: integer(row.currentCheckpoint),
        publishedAt: integer(row.publishedAt),
      };
    }),
  };
}
export function parseSupabaseConfig(value: {
  url?: string;
  anonKey?: string;
}): SupabaseConfig | null {
  const url = value.url?.trim();
  const anonKey = value.anonKey?.trim();
  if (!url || !anonKey) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  } catch {
    return null;
  }
  return { url, anonKey };
}

function positiveInteger(value: unknown): number {
  const result = integer(value);
  if (result < 1) throw new SyncContractValidationError('Expected positive integer');
  return result;
}

function parseRevisionsMap(value: unknown): Record<string, number> {
  const raw = object(value);
  const result: Record<string, number> = {};
  for (const [key, rev] of Object.entries(raw)) {
    if (!key.includes(':')) {
      throw new SyncContractValidationError(`Invalid revision key "${key}"`);
    }
    result[key] = positiveInteger(rev);
  }
  return result;
}

export function parsePublishWorkplaceResponse(value: unknown): SyncPublishWorkplaceResponse {
  const data = object(value, [
    'workplaceId',
    'ownerUserId',
    'publishedByDeviceId',
    'serverAcceptedAt',
    'checkpoint',
    'revisions',
    'acceptedAuditIds',
    'attemptId',
  ]);
  if (!Array.isArray(data.acceptedAuditIds))
    throw new SyncContractValidationError('Invalid acceptedAuditIds');
  const acceptedAuditIds = data.acceptedAuditIds.map(item => string(item));
  return {
    workplaceId: uuid(data.workplaceId) as WorkplaceId,
    ownerUserId: uuid(data.ownerUserId) as CloudUserId,
    publishedByDeviceId: uuid(data.publishedByDeviceId) as DeviceEnrollmentId,
    serverAcceptedAt: integer(data.serverAcceptedAt),
    checkpoint: positiveInteger(data.checkpoint),
    revisions: parseRevisionsMap(data.revisions),
    acceptedAuditIds,
    attemptId: uuid(data.attemptId),
  };
}

export function parseBeginPublishResponse(value: unknown): SyncBeginPublishResponse {
  const data = object(value, ['sessionId', 'status', 'workplaceId', 'result', 'attemptId']);
  if (data.status !== 'staging' && data.status !== 'completed')
    throw new SyncContractValidationError('Invalid publish session status');
  const sessionId = uuid(data.sessionId);
  const workplaceId = uuid(data.workplaceId) as WorkplaceId;
  return data.status === 'completed'
    ? {
        sessionId,
        workplaceId,
        status: data.status,
        result: parsePublishWorkplaceResponse(data.result),
      }
    : { sessionId, workplaceId, status: data.status, attemptId: uuid(data.attemptId) };
}

export function parseUploadChunkResponse(value: unknown): SyncUploadChunkResponse {
  const data = object(value);
  return {
    sessionId: uuid(data.sessionId),
    attemptId: uuid(data.attemptId),
    chunkIndex: integer(data.chunkIndex),
    recordCount: integer(data.recordCount),
  };
}

export function parseDownloadSnapshotResponse(value: unknown): SyncDownloadSnapshotResponse {
  const data = object(value, [
    'workplaceId',
    'checkpoint',
    'serverSnapshotAt',
    'revisions',
    'snapshot',
    'hasMoreAuditLogs',
    'nextAuditCursor',
  ]);
  if (typeof data.hasMoreAuditLogs !== 'boolean')
    throw new SyncContractValidationError('Invalid hasMoreAuditLogs');
  if (data.nextAuditCursor !== null && typeof data.nextAuditCursor !== 'string')
    throw new SyncContractValidationError('Invalid nextAuditCursor');
  return {
    workplaceId: uuid(data.workplaceId) as WorkplaceId,
    checkpoint: positiveInteger(data.checkpoint),
    serverSnapshotAt: integer(data.serverSnapshotAt),
    revisions: parseRevisionsMap(data.revisions),
    snapshot: data.snapshot,
    hasMoreAuditLogs: data.hasMoreAuditLogs,
    nextAuditCursor: data.nextAuditCursor,
  };
}

export function parseDownloadAuditPageResponse(value: unknown): SyncDownloadAuditPageResponse {
  const data = object(value, [
    'workplaceId',
    'checkpoint',
    'auditLogs',
    'hasMoreAuditLogs',
    'nextAuditCursor',
  ]);
  if (!Array.isArray(data.auditLogs)) throw new SyncContractValidationError('Invalid auditLogs');
  if (typeof data.hasMoreAuditLogs !== 'boolean')
    throw new SyncContractValidationError('Invalid hasMoreAuditLogs');
  if (data.nextAuditCursor !== null && typeof data.nextAuditCursor !== 'string')
    throw new SyncContractValidationError('Invalid nextAuditCursor');
  return {
    workplaceId: uuid(data.workplaceId) as WorkplaceId,
    checkpoint: positiveInteger(data.checkpoint),
    auditLogs: data.auditLogs,
    hasMoreAuditLogs: data.hasMoreAuditLogs,
    nextAuditCursor: data.nextAuditCursor,
  };
}

export function parseRequestWorkplaceDeletionResponse(
  value: unknown,
): RequestWorkplaceDeletionResponse {
  const data = object(value, [
    'workplaceId',
    'lifecycleStatus',
    'deletionRequestedAt',
    'deletionExpiresAt',
    'alreadyPending',
  ]);
  if (data.lifecycleStatus !== 'deletion_pending')
    throw new SyncContractValidationError('Invalid lifecycleStatus');
  if (typeof data.alreadyPending !== 'boolean')
    throw new SyncContractValidationError('Invalid alreadyPending');
  const deletionRequestedAt = integer(data.deletionRequestedAt);
  const deletionExpiresAt = integer(data.deletionExpiresAt);
  if (deletionExpiresAt <= deletionRequestedAt)
    throw new SyncContractValidationError('deletionExpiresAt must exceed deletionRequestedAt');
  return {
    workplaceId: uuid(data.workplaceId) as WorkplaceId,
    lifecycleStatus: 'deletion_pending',
    deletionRequestedAt,
    deletionExpiresAt,
    alreadyPending: data.alreadyPending,
  };
}

export function parsePendingDeletionWorkplacesResponse(
  value: unknown,
): PendingDeletionWorkplacesResponse {
  const data = object(value, ['workplaces']);
  if (!Array.isArray(data.workplaces)) throw new SyncContractValidationError('Invalid workplaces');
  return {
    workplaces: data.workplaces.map(item => {
      const row = object(item, [
        'workplaceId',
        'name',
        'icon',
        'defaultCurrencyCode',
        'updatedAt',
        'currentCheckpoint',
        'publishedAt',
        'lifecycleStatus',
        'deletionRequestedAt',
        'deletionExpiresAt',
        'canRestore',
      ]);
      if (
        row.lifecycleStatus !== 'deletion_pending' &&
        row.lifecycleStatus !== 'deletion_expired'
      ) {
        throw new SyncContractValidationError('Invalid pending deletion lifecycleStatus');
      }
      if (typeof row.canRestore !== 'boolean') {
        throw new SyncContractValidationError('Invalid canRestore');
      }
      return {
        workplaceId: uuid(row.workplaceId) as WorkplaceId,
        name: string(row.name),
        icon: string(row.icon),
        defaultCurrencyCode: string(row.defaultCurrencyCode),
        updatedAt: integer(row.updatedAt),
        currentCheckpoint: integer(row.currentCheckpoint),
        publishedAt: integer(row.publishedAt),
        lifecycleStatus: row.lifecycleStatus,
        deletionRequestedAt: integer(row.deletionRequestedAt),
        deletionExpiresAt: integer(row.deletionExpiresAt),
        canRestore: row.canRestore,
      };
    }),
  };
}

export function parseRestoreWorkplaceResponse(value: unknown): RestoreWorkplaceResponse {
  const data = object(value, ['workplaceId', 'lifecycleStatus', 'restored', 'alreadyActive']);
  if (data.lifecycleStatus !== 'active')
    throw new SyncContractValidationError('Invalid lifecycleStatus');
  if (typeof data.restored !== 'boolean' || typeof data.alreadyActive !== 'boolean')
    throw new SyncContractValidationError('Invalid restore response flags');
  return {
    workplaceId: uuid(data.workplaceId) as WorkplaceId,
    lifecycleStatus: 'active',
    restored: data.restored,
    alreadyActive: data.alreadyActive,
  };
}

export function parseWorkplaceLifecycleStatusResponse(
  value: unknown,
): WorkplaceLifecycleStatusResponse {
  const data = object(value, [
    'workplaceId',
    'lifecycleStatus',
    'deletionRequestedAt',
    'deletionExpiresAt',
    'canRestore',
  ]);
  const lifecycleStatus = data.lifecycleStatus;
  if (
    lifecycleStatus !== 'active' &&
    lifecycleStatus !== 'deletion_pending' &&
    lifecycleStatus !== 'deletion_expired' &&
    lifecycleStatus !== 'not_found'
  ) {
    throw new SyncContractValidationError('Invalid lifecycleStatus');
  }
  if (typeof data.canRestore !== 'boolean') {
    throw new SyncContractValidationError('Invalid canRestore');
  }
  const deletionRequestedAt =
    data.deletionRequestedAt === null ? null : integer(data.deletionRequestedAt);
  const deletionExpiresAt =
    data.deletionExpiresAt === null ? null : integer(data.deletionExpiresAt);
  return {
    workplaceId: uuid(data.workplaceId) as WorkplaceId,
    lifecycleStatus,
    deletionRequestedAt,
    deletionExpiresAt,
    canRestore: data.canRestore,
  };
}
