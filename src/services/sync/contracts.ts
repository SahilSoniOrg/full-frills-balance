import { z } from 'zod';
import type { WorkplaceId } from '@/src/types/ids';
import {
  zAuthUserId,
  zDeviceEnrollmentId,
  zWorkplaceId,
  type AuthUserId,
  type DeviceEnrollmentId,
} from '@/src/domain/sync/keys';
import { parsePullChangesResponse, parsePushActionsResponse } from '@/src/domain/sync/actions';
import { decodeSyncRecord, type SyncRecord } from '@/src/domain/sync/recordCodec';
import {
  isSyncError,
  parseWithSchema,
  SyncContractValidationError,
  SyncError,
  zNonEmptyString,
  zNonNegativeInt,
  zPositiveInt,
  zTimestamp,
  type SyncErrorCode,
} from '@/src/domain/sync/wire';

export {
  isSyncError,
  parsePullChangesResponse,
  parsePushActionsResponse,
  SyncContractValidationError,
  SyncError,
};
export type { AuthUserId, DeviceEnrollmentId, SyncErrorCode };

const CLOUD_WORKPLACE_DELETION_RETENTION_DAYS = 30;
export const CLOUD_WORKPLACE_DELETION_RETENTION_MS =
  CLOUD_WORKPLACE_DELETION_RETENTION_DAYS * 24 * 60 * 60 * 1000;

interface SupabaseConfig {
  url: string;
  anonKey: string;
}

export interface GetWorkplaceSnapshotResponse {
  workplaceId: WorkplaceId;
  checkpoint: number;
  records: SyncRecord[];
  hasMore: boolean;
  nextAfterKey: string | null;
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
  if (message.includes('INSTALLATION_REVOKED'))
    return new SyncError('installation_revoked', message);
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

const zProtocolVersion = z.literal(1).optional();

const zDeviceEnrollment = z.object({
  protocolVersion: zProtocolVersion,
  userId: zAuthUserId,
  deviceId: zDeviceEnrollmentId,
  installationKey: zNonEmptyString,
  reviewRequired: z.boolean().optional(),
  platform: z.enum(['ios', 'android', 'web', 'unknown']),
  deviceName: z.string().optional(),
});

const zEnrolledDevice = z.object({
  deviceId: zDeviceEnrollmentId,
  platform: z.enum(['ios', 'android', 'web', 'unknown']),
  deviceName: z.string().default(''),
  createdAt: zTimestamp,
  updatedAt: zTimestamp,
  isCurrentDevice: z.boolean(),
});

const zRemovedDevice = zEnrolledDevice
  .pick({ deviceId: true, platform: true, deviceName: true })
  .extend({ removedAt: zTimestamp });
export type RemovedDevice = z.infer<typeof zRemovedDevice>;

const zEnrolledDevicesResponse = z.object({
  protocolVersion: zProtocolVersion,
  devices: z.array(zEnrolledDevice),
  removed: z.array(zRemovedDevice).optional(),
});

const zRevokeDeviceResponse = z.object({
  protocolVersion: zProtocolVersion,
  revokedDeviceId: zDeviceEnrollmentId,
});

const zCloudWorkplaceBase = z.object({
  workplaceId: zWorkplaceId,
  name: zNonEmptyString,
  icon: zNonEmptyString,
  defaultCurrencyCode: zNonEmptyString,
  updatedAt: zTimestamp,
});

const zActiveCloudWorkplace = zCloudWorkplaceBase.extend({ lifecycleStatus: z.literal('active') });

const zPendingDeletionWorkplaceBase = zCloudWorkplaceBase.extend({
  deletionExpiresAt: zTimestamp,
  canRestore: z.boolean(),
});

const zCloudWorkplace = z.discriminatedUnion('lifecycleStatus', [
  zActiveCloudWorkplace,
  zPendingDeletionWorkplaceBase.extend({ lifecycleStatus: z.literal('deletion_pending') }),
  zPendingDeletionWorkplaceBase.extend({ lifecycleStatus: z.literal('deletion_expired') }),
]);

const zCloudWorkplacesResponse = z.object({
  protocolVersion: zProtocolVersion,
  workplaces: z.array(zCloudWorkplace),
});

const zPublishWorkplaceResponse = z.object({
  protocolVersion: zProtocolVersion,
  workplaceId: zWorkplaceId,
  ownerUserId: zAuthUserId,
  publishedByDeviceId: zDeviceEnrollmentId.nullable(),
  serverAcceptedAt: zTimestamp,
  currentCheckpoint: zPositiveInt,
  recordCount: zNonNegativeInt,
  alreadyPublished: z.boolean(),
});

const zGetWorkplaceSnapshotResponse = z.object({
  protocolVersion: zProtocolVersion,
  workplaceId: zWorkplaceId,
  checkpoint: zPositiveInt,
  records: z.array(z.unknown()),
  hasMore: z.boolean(),
  nextAfterKey: z.string().nullable(),
});

const zRequestWorkplaceDeletionResponse = z.object({
  protocolVersion: zProtocolVersion,
  workplaceId: zWorkplaceId,
  lifecycleStatus: z.literal('deletion_pending'),
  deletionExpiresAt: zTimestamp,
});

const zRestoreWorkplaceResponse = z.object({
  protocolVersion: zProtocolVersion,
  workplaceId: zWorkplaceId,
  lifecycleStatus: z.literal('active'),
});

export type DeviceEnrollment = z.infer<typeof zDeviceEnrollment>;
export type EnrolledDevice = z.infer<typeof zEnrolledDevice>;
export type ActiveCloudWorkplace = z.infer<typeof zActiveCloudWorkplace>;
export type CloudWorkplace = z.infer<typeof zCloudWorkplace>;
export type PendingDeletionWorkplace = Exclude<CloudWorkplace, ActiveCloudWorkplace>;
export type CloudWorkplacesResponse = z.infer<typeof zCloudWorkplacesResponse>;
export type RequestWorkplaceDeletionResponse = z.infer<typeof zRequestWorkplaceDeletionResponse>;
export type RestoreWorkplaceResponse = z.infer<typeof zRestoreWorkplaceResponse>;
type PublishWorkplaceResponse = z.infer<typeof zPublishWorkplaceResponse>;

export function parseDeviceEnrollmentResponse(value: unknown): DeviceEnrollment {
  return parseWithSchema(zDeviceEnrollment, value, 'enroll_device response');
}

export function parseEnrolledDevicesResponse(value: unknown): {
  devices: EnrolledDevice[];
  removed?: RemovedDevice[];
} {
  return parseWithSchema(zEnrolledDevicesResponse, value, 'list_enrolled_devices response');
}

export function parseRevokeDeviceResponse(value: unknown): { revokedDeviceId: DeviceEnrollmentId } {
  return parseWithSchema(zRevokeDeviceResponse, value, 'revoke_device response');
}

export function parseCloudWorkplacesResponse(value: unknown): CloudWorkplacesResponse {
  return parseWithSchema(zCloudWorkplacesResponse, value, 'list_cloud_workplaces response');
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
  return parseWithSchema(zPublishWorkplaceResponse, value, 'publish_workplace response');
}

export function parseGetWorkplaceSnapshotResponse(value: unknown): GetWorkplaceSnapshotResponse {
  const parsed = parseWithSchema(
    zGetWorkplaceSnapshotResponse,
    value,
    'get_workplace_snapshot response',
  );
  const records = parsed.records.map(decodeSyncRecord);
  let previousKey = '';
  for (const record of records) {
    if (record.recordKey <= previousKey) {
      throw new SyncContractValidationError('Snapshot records are not ordered by recordKey');
    }
    previousKey = record.recordKey;
  }
  const lastRecordKey = records.at(-1)?.recordKey ?? null;
  if (
    (parsed.hasMore &&
      (parsed.nextAfterKey === null ||
        lastRecordKey === null ||
        parsed.nextAfterKey !== lastRecordKey)) ||
    (!parsed.hasMore && parsed.nextAfterKey !== null)
  ) {
    throw new SyncContractValidationError('Snapshot page has an invalid cursor');
  }
  return {
    workplaceId: parsed.workplaceId,
    checkpoint: parsed.checkpoint,
    records,
    hasMore: parsed.hasMore,
    nextAfterKey: parsed.nextAfterKey,
  };
}

export function parseRequestWorkplaceDeletionResponse(
  value: unknown,
): RequestWorkplaceDeletionResponse {
  return parseWithSchema(
    zRequestWorkplaceDeletionResponse,
    value,
    'request_workplace_deletion response',
  );
}

export function parseRestoreWorkplaceResponse(value: unknown): RestoreWorkplaceResponse {
  return parseWithSchema(zRestoreWorkplaceResponse, value, 'restore_workplace response');
}
