import type { Brand, WorkplaceId } from '@/src/types/ids';

export type CloudUserId = Brand<string, 'CloudUserId'>;
export type DeviceEnrollmentId = Brand<string, 'DeviceEnrollmentId'>;
export const SYNC_CONTRACT_VERSION = 'workplace-sync.v1';
export const SYNC_CLIENT_SCHEMA_VERSION = 42;
export type DevicePlatform = 'ios' | 'android' | 'web' | 'unknown';
export interface CloudIdentity {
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
export interface OwnedWorkplacesResponse {
  contractVersion: typeof SYNC_CONTRACT_VERSION;
  workplaces: OwnedWorkplace[];
}
export interface WorkplaceAccessAuthorization {
  contractVersion: typeof SYNC_CONTRACT_VERSION;
  workplaceId: WorkplaceId;
  actingUserId: CloudUserId;
  originDeviceId: DeviceEnrollmentId;
  role: 'owner';
}
export interface SupabaseConfig {
  url: string;
  anonKey: string;
  appEnv: string;
}
export class SyncNotConfiguredError extends Error {}
export class SyncAuthRequiredError extends Error {}
export class SyncDeviceNotEnrolledError extends Error {}
export class SyncAccessDeniedError extends Error {}
export class SyncContractVersionUnsupportedError extends Error {}
export class SyncContractValidationError extends Error {}
export class SyncUploadGatedError extends Error {}
export class SyncDisclosureRequiredError extends Error {}
export class SyncWorkplaceAlreadyPublishedError extends Error {}
export class SyncWorkplaceAlreadyLocalError extends Error {}
export class SyncIncompleteSnapshotError extends Error {}

export interface SyncPublishWorkplaceResponse {
  contractVersion: typeof SYNC_CONTRACT_VERSION;
  workplaceId: WorkplaceId;
  ownerUserId: CloudUserId;
  publishedByDeviceId: DeviceEnrollmentId;
  serverAcceptedAt: number;
  checkpoint: number;
  revisions: Record<string, number>;
  acceptedAuditIds: string[];
}

export interface SyncBeginPublishResponse {
  contractVersion: typeof SYNC_CONTRACT_VERSION;
  sessionId: string;
  status: 'staging' | 'completed';
  workplaceId: WorkplaceId;
  result?: SyncPublishWorkplaceResponse;
}

export interface SyncUploadChunkResponse {
  contractVersion: typeof SYNC_CONTRACT_VERSION;
  sessionId: string;
  status: 'staging' | 'completed';
  chunkIndex: number;
  recordCount: number;
}

export interface SyncDownloadAuditPageResponse {
  contractVersion: typeof SYNC_CONTRACT_VERSION;
  workplaceId: WorkplaceId;
  checkpoint: number;
  auditLogs: unknown[];
  hasMoreAuditLogs: boolean;
  nextAuditCursor: string | null;
}

export interface SyncDownloadSnapshotResponse {
  contractVersion: typeof SYNC_CONTRACT_VERSION;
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
  if (allowedKeys) {
    const allowed = new Set(allowedKeys);
    for (const key of Object.keys(record)) {
      if (!allowed.has(key)) {
        throw new SyncContractValidationError(`Unexpected field "${key}" in sync response`);
      }
    }
  }
  return record;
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
export function parseCloudIdentityResponse(value: unknown): CloudIdentity {
  return { userId: uuid(object(value, ['userId']).userId) as CloudUserId };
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
  const raw = object(value);
  if (raw.contractVersion !== SYNC_CONTRACT_VERSION)
    throw new SyncContractVersionUnsupportedError('Unsupported sync contract');
  const data = object(raw, ['contractVersion', 'workplaces']);
  if (!Array.isArray(data.workplaces)) throw new SyncContractValidationError('Invalid workplaces');
  return {
    contractVersion: SYNC_CONTRACT_VERSION,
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
export function parseWorkplaceAccessAuthorizationResponse(
  value: unknown,
): WorkplaceAccessAuthorization {
  const raw = object(value);
  if (raw.contractVersion !== SYNC_CONTRACT_VERSION)
    throw new SyncContractVersionUnsupportedError('Unsupported sync contract');
  const data = object(raw, [
    'contractVersion',
    'workplaceId',
    'actingUserId',
    'originDeviceId',
    'role',
  ]);
  if (data.role !== 'owner')
    throw new SyncContractValidationError('Invalid workplace access role');
  const workplaceId = uuid(data.workplaceId) as WorkplaceId;
  const actingUserId = uuid(data.actingUserId) as CloudUserId;
  const originDeviceId = uuid(data.originDeviceId) as DeviceEnrollmentId;
  if (
    (actingUserId as string) === (originDeviceId as string) ||
    (workplaceId as string) === (actingUserId as string) ||
    (workplaceId as string) === (originDeviceId as string)
  ) {
    throw new SyncContractValidationError('Authorization IDs must be distinct');
  }
  return {
    contractVersion: SYNC_CONTRACT_VERSION,
    workplaceId,
    actingUserId,
    originDeviceId,
    role: 'owner',
  };
}
export function parseSupabaseConfig(value: {
  url?: string;
  anonKey?: string;
  appEnv?: string;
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
  return { url, anonKey, appEnv: value.appEnv?.trim() || 'development' };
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
  const raw = object(value);
  if (raw.contractVersion !== SYNC_CONTRACT_VERSION)
    throw new SyncContractVersionUnsupportedError('Unsupported sync contract');
  const data = object(raw, [
    'contractVersion',
    'workplaceId',
    'ownerUserId',
    'publishedByDeviceId',
    'serverAcceptedAt',
    'checkpoint',
    'revisions',
    'acceptedAuditIds',
  ]);
  if (!Array.isArray(data.acceptedAuditIds))
    throw new SyncContractValidationError('Invalid acceptedAuditIds');
  const acceptedAuditIds = data.acceptedAuditIds.map(item => string(item));
  return {
    contractVersion: SYNC_CONTRACT_VERSION,
    workplaceId: uuid(data.workplaceId) as WorkplaceId,
    ownerUserId: uuid(data.ownerUserId) as CloudUserId,
    publishedByDeviceId: uuid(data.publishedByDeviceId) as DeviceEnrollmentId,
    serverAcceptedAt: integer(data.serverAcceptedAt),
    checkpoint: positiveInteger(data.checkpoint),
    revisions: parseRevisionsMap(data.revisions),
    acceptedAuditIds,
  };
}

export function parseBeginPublishResponse(value: unknown): SyncBeginPublishResponse {
  const raw = object(value);
  if (raw.contractVersion !== SYNC_CONTRACT_VERSION)
    throw new SyncContractVersionUnsupportedError('Unsupported sync contract');
  const data = object(raw, ['contractVersion', 'sessionId', 'status', 'workplaceId', 'result']);
  if (data.status !== 'staging' && data.status !== 'completed')
    throw new SyncContractValidationError('Invalid publish session status');
  const result =
    data.status === 'completed' ? parsePublishWorkplaceResponse(data.result) : undefined;
  return {
    contractVersion: SYNC_CONTRACT_VERSION,
    sessionId: uuid(data.sessionId),
    status: data.status,
    workplaceId: uuid(data.workplaceId) as WorkplaceId,
    ...(result ? { result } : {}),
  };
}

export function parseUploadChunkResponse(value: unknown): SyncUploadChunkResponse {
  const raw = object(value);
  if (raw.contractVersion !== SYNC_CONTRACT_VERSION)
    throw new SyncContractVersionUnsupportedError('Unsupported sync contract');
  const data = object(raw, ['contractVersion', 'sessionId', 'status', 'chunkIndex', 'recordCount']);
  if (data.status !== 'staging' && data.status !== 'completed')
    throw new SyncContractValidationError('Invalid publish chunk status');
  return {
    contractVersion: SYNC_CONTRACT_VERSION,
    sessionId: uuid(data.sessionId),
    status: data.status,
    chunkIndex: integer(data.chunkIndex),
    recordCount: integer(data.recordCount),
  };
}

export function parseDownloadSnapshotResponse(value: unknown): SyncDownloadSnapshotResponse {
  const raw = object(value);
  if (raw.contractVersion !== SYNC_CONTRACT_VERSION)
    throw new SyncContractVersionUnsupportedError('Unsupported sync contract');
  const data = object(raw, [
    'contractVersion',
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
    contractVersion: SYNC_CONTRACT_VERSION,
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
  const raw = object(value);
  if (raw.contractVersion !== SYNC_CONTRACT_VERSION)
    throw new SyncContractVersionUnsupportedError('Unsupported sync contract');
  const data = object(raw, [
    'contractVersion',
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
    contractVersion: SYNC_CONTRACT_VERSION,
    workplaceId: uuid(data.workplaceId) as WorkplaceId,
    checkpoint: positiveInteger(data.checkpoint),
    auditLogs: data.auditLogs,
    hasMoreAuditLogs: data.hasMoreAuditLogs,
    nextAuditCursor: data.nextAuditCursor,
  };
}
