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
