import { z } from 'zod';
import type { Brand, WorkplaceId } from '@/src/types/ids';
import { asWorkplaceId } from '@/src/types/ids';
import { isUuid, parseWithSchema, SyncContractValidationError, zUuid } from './wire';

export const SYNC_RECORD_ENTITY_TYPES = [
  'workplace',
  'workplace_settings',
  'account',
  'account_matcher',
  'budget',
  'planned_payment',
  'journal',
  'person',
  'person_account',
  'open_item',
  'settlement_allocation',
  'audit_log',
] as const;

export type SyncRecordEntityType = (typeof SYNC_RECORD_ENTITY_TYPES)[number];
type SyncRecordKeyBase = Brand<string, 'SyncRecordKey'>;
export type SyncRecordKey<E extends SyncRecordEntityType = SyncRecordEntityType> =
  SyncRecordKeyBase & { readonly __syncRecordEntityType?: E };
export type SyncActionId = Brand<string, 'SyncActionId'>;
export type AuthUserId = Brand<string, 'AuthUserId'>;
export type DeviceEnrollmentId = Brand<string, 'DeviceEnrollmentId'>;

const recordEntityTypes = new Set<string>(SYNC_RECORD_ENTITY_TYPES);

function isSyncRecordKey(value: unknown): value is SyncRecordKey {
  if (typeof value !== 'string') return false;
  const separator = value.indexOf(':');
  return (
    separator > 0 &&
    separator < value.length - 1 &&
    value.length <= 512 &&
    value.trim() === value &&
    !/[\u0000-\u001f\u007f]/.test(value) &&
    recordEntityTypes.has(value.slice(0, separator))
  );
}

export const zRecordKey = z.custom<SyncRecordKey>(isSyncRecordKey, {
  message: 'Invalid sync record key',
});

export const zSyncActionId = zUuid.transform(value => value as SyncActionId);
export const zAuthUserId = zUuid.transform(value => value as AuthUserId);
export const zDeviceEnrollmentId = zUuid.transform(value => value as DeviceEnrollmentId);
export const zWorkplaceId = zUuid.transform(asWorkplaceId);

export function parseRecordKey(value: unknown): SyncRecordKey {
  if (!isSyncRecordKey(value)) throw new SyncContractValidationError('Invalid sync record key');
  return value;
}

export function formatRecordKey<E extends SyncRecordEntityType>(
  entityType: E,
  entityId: string,
): SyncRecordKey<E> {
  return parseRecordKeyFor(`${entityType}:${entityId}`, entityType);
}

export function splitRecordKey(recordKey: SyncRecordKey): {
  entityType: SyncRecordEntityType;
  entityId: string;
} {
  const separator = recordKey.indexOf(':');
  const entityType = SYNC_RECORD_ENTITY_TYPES.find(
    candidate => candidate === recordKey.slice(0, separator),
  );
  if (!entityType) throw new SyncContractValidationError('Invalid sync record key');
  return {
    entityType,
    entityId: recordKey.slice(separator + 1),
  };
}

export function isRecordKeyFor<E extends SyncRecordEntityType>(
  value: unknown,
  entityType: E,
): value is SyncRecordKey<E> {
  return isSyncRecordKey(value) && value.startsWith(`${entityType}:`);
}

export function parseRecordKeyFor<E extends SyncRecordEntityType>(
  value: unknown,
  entityType: E,
): SyncRecordKey<E> {
  if (!isRecordKeyFor(value, entityType)) {
    throw new SyncContractValidationError(`Expected ${entityType} record key`);
  }
  return value;
}

export function parseSyncActionId(value: unknown): SyncActionId {
  if (typeof value !== 'string' || !isUuid(value)) {
    throw new SyncContractValidationError('Invalid sync action id');
  }
  return value as SyncActionId;
}

export function parseAuthUserId(value: unknown): AuthUserId {
  if (typeof value !== 'string' || !isUuid(value)) {
    throw new SyncContractValidationError('Invalid auth user id');
  }
  return value as AuthUserId;
}

export function parseDeviceEnrollmentId(value: unknown): DeviceEnrollmentId {
  if (typeof value !== 'string' || !isUuid(value)) {
    throw new SyncContractValidationError('Invalid device enrollment id');
  }
  return value as DeviceEnrollmentId;
}

export function parseWorkplaceId(value: unknown): WorkplaceId {
  return parseWithSchema(zWorkplaceId, value, 'workplace id');
}
