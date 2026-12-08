import type { WorkplaceId } from '@/src/types/ids';
import {
  parseAuthUserId,
  parseCloudIncarnationId,
  parseDeviceEnrollmentId,
  parseWorkplaceId,
  type AuthUserId,
  type CloudIncarnationId,
  type DeviceEnrollmentId,
  SyncAuditEventPayload,
} from '@/src/domain/sync/keys';
import {
  parsePullChangesResponse,
  parsePushActionsResponse,
  type SyncConflictProposal,
  type SyncConflictReason,
  type SyncPullChangesResponse,
  type SyncPullEntry,
  type SyncPushActionResult,
} from '@/src/domain/sync/actions';
import { decodeSyncAuditEvent, decodeSyncRecord } from '@/src/domain/sync/recordCodec';
import type { SyncRecord } from '@/src/domain/sync/recordCodec';
import {
  array,
  boolean,
  integer,
  nonEmptyString,
  nullable,
  object,
  oneOf,
  positiveInteger,
  string,
  timestamp,
  isSyncError,
  SyncContractValidationError,
  SyncError,
  type SyncErrorCode,
} from '@/src/domain/sync/wire';

export {
  isSyncError,
  parsePullChangesResponse,
  parsePushActionsResponse,
  SyncContractValidationError,
  SyncError,
};
export type {
  AuthUserId,
  CloudIncarnationId,
  DeviceEnrollmentId,
  SyncConflictProposal,
  SyncConflictReason,
  SyncErrorCode,
  SyncPullChangesResponse,
  SyncPullEntry,
  SyncPushActionResult,
};

const CLOUD_WORKPLACE_DELETION_RETENTION_DAYS = 30;
export const CLOUD_WORKPLACE_DELETION_RETENTION_MS =
  CLOUD_WORKPLACE_DELETION_RETENTION_DAYS * 24 * 60 * 60 * 1000;

type DevicePlatform = 'ios' | 'android' | 'web' | 'unknown';
type CloudWorkplaceLifecycleStatus =
  'active' | 'deletion_pending' | 'deletion_expired' | 'not_found';

export interface DeviceEnrollment {
  userId: AuthUserId;
  deviceId: DeviceEnrollmentId;
  installationKey: string;
  platform: DevicePlatform;
  enrolledAt: string;
  isNew: boolean;
}

export interface OwnedWorkplace {
  workplaceId: WorkplaceId;
  incarnationId: CloudIncarnationId;
  name: string;
  icon: string;
  defaultCurrencyCode: string;
  updatedAt: number;
  currentCheckpoint: number;
  publishedAt: number;
}

export interface ActiveCloudWorkplace extends OwnedWorkplace {
  lifecycleStatus: 'active';
}

export interface SupabaseConfig {
  url: string;
  anonKey: string;
}

export interface PendingDeletionWorkplace extends OwnedWorkplace {
  lifecycleStatus: 'deletion_pending' | 'deletion_expired';
  deletionRequestedAt: number;
  deletionExpiresAt: number;
  canRestore: boolean;
}

export type CloudWorkplace = ActiveCloudWorkplace | PendingDeletionWorkplace;

export interface CloudWorkplacesResponse {
  workplaces: CloudWorkplace[];
}

export interface RequestWorkplaceDeletionResponse {
  workplaceId: WorkplaceId;
  incarnationId: CloudIncarnationId;
  lifecycleStatus: 'deletion_pending';
  deletionRequestedAt: number;
  deletionExpiresAt: number;
  alreadyPending: boolean;
}

export interface RestoreWorkplaceResponse {
  workplaceId: WorkplaceId;
  incarnationId: CloudIncarnationId;
  lifecycleStatus: 'active';
  restored: boolean;
  alreadyActive: boolean;
}

export interface WorkplaceLifecycleStatusResponse {
  workplaceId: WorkplaceId;
  incarnationId: CloudIncarnationId | null;
  lifecycleStatus: CloudWorkplaceLifecycleStatus;
  deletionRequestedAt: number | null;
  deletionExpiresAt: number | null;
  canRestore: boolean;
}

export interface PublishWorkplaceResponse {
  workplaceId: WorkplaceId;
  incarnationId: CloudIncarnationId;
  ownerUserId: AuthUserId;
  publishedByDeviceId: DeviceEnrollmentId;
  serverAcceptedAt: number;
  currentCheckpoint: number;
  recordCount: number;
  auditCount: number;
  alreadyPublished: boolean;
}

export interface GetWorkplaceSnapshotResponse {
  workplaceId: WorkplaceId;
  incarnationId: CloudIncarnationId;
  checkpoint: number;
  records: SyncRecord[];
  hasMore: boolean;
  nextAfterKey: string | null;
}

export interface GetWorkplaceAuditPageResponse {
  workplaceId: WorkplaceId;
  incarnationId: CloudIncarnationId;
  checkpoint: number;
  auditEvents: SyncAuditEventPayload[];
  hasMore: boolean;
  nextAfterSeq: number | null;
  nextAfterId: string | null;
}

function parseDeletionErrorTimestamp(message: string): number | null {
  const match = message.match(/WORKPLACE_DELETION_(?:PENDING|EXPIRED):(\d+)/);
  if (!match) return null;
  const parsed = Number(match[1]);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

export function classifySyncRpcError(error: { message: string }): Error {
  const message = error.message;
  if (message.includes('WORKPLACE_DELETION_EXPIRED')) {
    return new SyncError('deletion_expired', message, {
      deletionExpiresAt: parseDeletionErrorTimestamp(message),
    });
  }
  if (message.includes('WORKPLACE_DELETION_PENDING')) {
    return new SyncError('deletion_pending', message, {
      deletionExpiresAt: parseDeletionErrorTimestamp(message),
    });
  }
  if (message.includes('WORKPLACE_ACCESS_DENIED')) {
    return new SyncError('access_denied', message);
  }
  if (message.includes('WORKPLACE_INCARNATION_MISMATCH')) {
    return new SyncError('incarnation_mismatch', message);
  }
  if (message.includes('DEVICE_NOT_ENROLLED')) {
    return new SyncError('device_not_enrolled', message);
  }
  if (message.includes('UNAUTHENTICATED')) return new SyncError('auth_required', message);
  if (message.startsWith('INVALID_')) return new SyncContractValidationError(message);
  return new Error(message);
}

export function throwSyncRpcError(error: { message: string }): never {
  throw classifySyncRpcError(error);
}

export function parseDeviceEnrollmentResponse(value: unknown): DeviceEnrollment {
  const row = object(value, 'enroll_device response');
  const platform = oneOf(row.platform, 'platform', ['ios', 'android', 'web', 'unknown'] as const);
  const isNew = boolean(row.isNew, 'isNew');
  if (row.userId === row.deviceId)
    throw new SyncContractValidationError('Device and user IDs must differ');
  const userId = parseAuthUserId(row.userId);
  const deviceId = parseDeviceEnrollmentId(row.deviceId);
  const enrolledAt = string(row.enrolledAt, 'enrolledAt');
  if (!Number.isFinite(Date.parse(enrolledAt))) {
    throw new SyncContractValidationError('Invalid enrollment date');
  }
  return {
    userId,
    deviceId,
    installationKey: nonEmptyString(row.installationKey, 'installationKey'),
    platform,
    enrolledAt,
    isNew,
  };
}

function parseOwnedWorkplace(value: unknown): OwnedWorkplace {
  const row = object(value, 'owned workplace');
  return {
    workplaceId: parseWorkplaceId(row.workplaceId),
    incarnationId: parseCloudIncarnationId(row.incarnationId),
    name: nonEmptyString(row.name, 'name'),
    icon: nonEmptyString(row.icon, 'icon'),
    defaultCurrencyCode: nonEmptyString(row.defaultCurrencyCode, 'defaultCurrencyCode'),
    updatedAt: timestamp(row.updatedAt, 'updatedAt'),
    currentCheckpoint: positiveInteger(row.currentCheckpoint, 'currentCheckpoint'),
    publishedAt: timestamp(row.publishedAt, 'publishedAt'),
  };
}

export function parseCloudWorkplacesResponse(value: unknown): CloudWorkplacesResponse {
  const row = object(value, 'list_cloud_workplaces response');
  return {
    workplaces: array(row.workplaces, 'workplaces', value => {
      const workplace = object(value, 'cloud workplace');
      const lifecycleStatus = oneOf(workplace.lifecycleStatus, 'lifecycleStatus', [
        'active',
        'deletion_pending',
        'deletion_expired',
      ] as const);
      const owned = parseOwnedWorkplace(workplace);
      if (lifecycleStatus === 'active') return { ...owned, lifecycleStatus };
      return {
        ...owned,
        lifecycleStatus,
        deletionRequestedAt: timestamp(workplace.deletionRequestedAt, 'deletionRequestedAt'),
        deletionExpiresAt: timestamp(workplace.deletionExpiresAt, 'deletionExpiresAt'),
        canRestore: boolean(workplace.canRestore, 'canRestore'),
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

export function parsePublishWorkplaceResponse(value: unknown): PublishWorkplaceResponse {
  const row = object(value, 'publish_workplace response');
  return {
    workplaceId: parseWorkplaceId(row.workplaceId),
    incarnationId: parseCloudIncarnationId(row.incarnationId),
    ownerUserId: parseAuthUserId(row.ownerUserId),
    publishedByDeviceId: parseDeviceEnrollmentId(row.publishedByDeviceId),
    serverAcceptedAt: timestamp(row.serverAcceptedAt, 'serverAcceptedAt'),
    currentCheckpoint: positiveInteger(row.currentCheckpoint, 'currentCheckpoint'),
    recordCount: integer(row.recordCount, 'recordCount'),
    auditCount: integer(row.auditCount, 'auditCount'),
    alreadyPublished: boolean(row.alreadyPublished, 'alreadyPublished'),
  };
}

export function parseGetWorkplaceSnapshotResponse(value: unknown): GetWorkplaceSnapshotResponse {
  const row = object(value, 'get_workplace_snapshot response');
  const records = array(row.records, 'records', decodeSyncRecord);
  let previousKey = '';
  for (const record of records) {
    if (record.recordKey <= previousKey) {
      throw new SyncContractValidationError('Snapshot records are not ordered by recordKey');
    }
    previousKey = record.recordKey;
  }
  const hasMore = boolean(row.hasMore, 'hasMore');
  const nextAfterKey = nullable(row.nextAfterKey, 'nextAfterKey', string);
  const lastRecordKey = records.at(-1)?.recordKey ?? null;
  if (
    (hasMore &&
      (nextAfterKey === null || lastRecordKey === null || nextAfterKey !== lastRecordKey)) ||
    (!hasMore && nextAfterKey !== null)
  ) {
    throw new SyncContractValidationError('Snapshot page has an invalid cursor');
  }
  return {
    workplaceId: parseWorkplaceId(row.workplaceId),
    incarnationId: parseCloudIncarnationId(row.incarnationId),
    checkpoint: positiveInteger(row.checkpoint, 'checkpoint'),
    records,
    hasMore,
    nextAfterKey,
  };
}

export function parseGetWorkplaceAuditPageResponse(value: unknown): GetWorkplaceAuditPageResponse {
  const row = object(value, 'get_workplace_audit_page response');
  const checkpoint = positiveInteger(row.checkpoint, 'checkpoint');
  const auditEvents = array(row.auditEvents, 'auditEvents', value => {
    const event = object(value, 'audit event');
    if (
      !('serverSeq' in event) ||
      !('actingUserId' in event) ||
      !('originDeviceId' in event) ||
      !('serverAcceptedAt' in event)
    ) {
      throw new SyncContractValidationError('Audit event is missing server attribution');
    }
    return decodeSyncAuditEvent(event);
  });
  let previousSequence = 0;
  let previousId = '';
  for (const event of auditEvents) {
    const sequence = event.serverSeq;
    if (sequence === undefined || sequence < 1) {
      throw new SyncContractValidationError('Audit event is missing its server sequence');
    }
    if (sequence < previousSequence || (sequence === previousSequence && event.id <= previousId)) {
      throw new SyncContractValidationError('Audit page is not ordered by server sequence and id');
    }
    if (sequence > checkpoint)
      throw new SyncContractValidationError('Audit event exceeds checkpoint');
    previousSequence = sequence;
    previousId = event.id;
  }
  const hasMore = boolean(row.hasMore, 'hasMore');
  const nextAfterSeq = nullable(row.nextAfterSeq, 'nextAfterSeq', integer);
  const nextAfterId = nullable(row.nextAfterId, 'nextAfterId', string);
  const lastEvent = auditEvents.at(-1);
  if (
    (hasMore && (nextAfterSeq === null || nextAfterId === null || !lastEvent)) ||
    (lastEvent && (nextAfterSeq !== lastEvent.serverSeq || nextAfterId !== lastEvent.id)) ||
    (!lastEvent && (nextAfterSeq !== null || nextAfterId !== null))
  ) {
    throw new SyncContractValidationError('Audit page has an invalid cursor');
  }
  return {
    workplaceId: parseWorkplaceId(row.workplaceId),
    incarnationId: parseCloudIncarnationId(row.incarnationId),
    checkpoint,
    auditEvents,
    hasMore,
    nextAfterSeq,
    nextAfterId,
  };
}

export function parseRequestWorkplaceDeletionResponse(
  value: unknown,
): RequestWorkplaceDeletionResponse {
  const row = object(value, 'request_workplace_deletion response');
  const deletionRequestedAt = timestamp(row.deletionRequestedAt, 'deletionRequestedAt');
  const deletionExpiresAt = timestamp(row.deletionExpiresAt, 'deletionExpiresAt');
  if (deletionExpiresAt <= deletionRequestedAt) {
    throw new SyncContractValidationError('deletionExpiresAt must exceed deletionRequestedAt');
  }
  return {
    workplaceId: parseWorkplaceId(row.workplaceId),
    incarnationId: parseCloudIncarnationId(row.incarnationId),
    lifecycleStatus: oneOf(row.lifecycleStatus, 'lifecycleStatus', ['deletion_pending'] as const),
    deletionRequestedAt,
    deletionExpiresAt,
    alreadyPending: boolean(row.alreadyPending, 'alreadyPending'),
  };
}

export function parseRestoreWorkplaceResponse(value: unknown): RestoreWorkplaceResponse {
  const row = object(value, 'restore_workplace response');
  return {
    workplaceId: parseWorkplaceId(row.workplaceId),
    incarnationId: parseCloudIncarnationId(row.incarnationId),
    lifecycleStatus: oneOf(row.lifecycleStatus, 'lifecycleStatus', ['active'] as const),
    restored: boolean(row.restored, 'restored'),
    alreadyActive: boolean(row.alreadyActive, 'alreadyActive'),
  };
}

export function parseWorkplaceLifecycleStatusResponse(
  value: unknown,
): WorkplaceLifecycleStatusResponse {
  const row = object(value, 'get_workplace_lifecycle_status response');
  return {
    workplaceId: parseWorkplaceId(row.workplaceId),
    incarnationId:
      row.incarnationId === null ? null : parseCloudIncarnationId(row.incarnationId),
    lifecycleStatus: oneOf(row.lifecycleStatus, 'lifecycleStatus', [
      'active',
      'deletion_pending',
      'deletion_expired',
      'not_found',
    ] as const),
    deletionRequestedAt: nullable(row.deletionRequestedAt, 'deletionRequestedAt', timestamp),
    deletionExpiresAt: nullable(row.deletionExpiresAt, 'deletionExpiresAt', timestamp),
    canRestore: boolean(row.canRestore, 'canRestore'),
  };
}
