import type { Brand, WorkplaceId } from '@/src/types/ids';
import { asWorkplaceId } from '@/src/types/ids';
import {
  integer,
  isUuid,
  number,
  nonEmptyString,
  record,
  string,
  SyncContractValidationError,
  timestamp,
  uuid,
} from './wire';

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
  'inbox_record',
] as const;

export type SyncRecordEntityType = (typeof SYNC_RECORD_ENTITY_TYPES)[number];
type SyncRecordKeyBase = Brand<string, 'SyncRecordKey'>;
export type SyncRecordKey<E extends SyncRecordEntityType = SyncRecordEntityType> =
  SyncRecordKeyBase & { readonly __syncRecordEntityType?: E };
export type SyncActionId = Brand<string, 'SyncActionId'>;
export type AuthUserId = Brand<string, 'AuthUserId'>;
export type CloudIncarnationId = Brand<string, 'CloudIncarnationId'>;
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
  if (!isSyncActionId(value)) throw new SyncContractValidationError('Invalid sync action id');
  return value;
}

function isSyncActionId(value: unknown): value is SyncActionId {
  return typeof value === 'string' && isUuid(value);
}

export function parseAuthUserId(value: unknown): AuthUserId {
  if (!isAuthUserId(value)) throw new SyncContractValidationError('Invalid auth user id');
  return value;
}

function isAuthUserId(value: unknown): value is AuthUserId {
  return typeof value === 'string' && isUuid(value);
}

export function parseCloudIncarnationId(value: unknown): CloudIncarnationId {
  if (!isCloudIncarnationId(value)) {
    throw new SyncContractValidationError('Invalid cloud incarnation id');
  }
  return value;
}

function isCloudIncarnationId(value: unknown): value is CloudIncarnationId {
  return typeof value === 'string' && isUuid(value);
}

export function parseDeviceEnrollmentId(value: unknown): DeviceEnrollmentId {
  if (!isDeviceEnrollmentId(value))
    throw new SyncContractValidationError('Invalid device enrollment id');
  return value;
}

function isDeviceEnrollmentId(value: unknown): value is DeviceEnrollmentId {
  return typeof value === 'string' && isUuid(value);
}

export function parseWorkplaceId(value: unknown): WorkplaceId {
  return asWorkplaceId(uuid(value, 'workplace id'));
}

export interface SyncAuditEventDetails {
  entityType: string;
  entityId: string;
  action: string;
  changes: string;
  timestamp: number;
  createdAt: number;
  source: string | null;
  eventType: string | null;
  correlationId: string | null;
}

export interface SyncAuditEventPayload {
  id: string;
  payload: SyncAuditEventDetails;
  actingUserId?: AuthUserId | null;
  originDeviceId?: DeviceEnrollmentId | null;
  serverSeq?: number;
  serverAcceptedAt?: number;
}

export function parseSyncAuditEvent(value: unknown): SyncAuditEventPayload {
  const row = record(value, 'audit event');
  const payload = record(row.payload, 'audit event payload');
  const id = nonEmptyString(row.id, 'audit event id');
  if (id.length > 512) throw new SyncContractValidationError('Invalid audit event id');
  const actor = row.actingUserId;
  const device = row.originDeviceId;
  const serverSeq = row.serverSeq;
  const serverAcceptedAt = row.serverAcceptedAt;
  return {
    id,
    payload: {
      entityType: string(payload.entityType, 'audit payload entityType'),
      entityId: string(payload.entityId, 'audit payload entityId'),
      action: string(payload.action, 'audit payload action'),
      changes: string(payload.changes, 'audit payload changes'),
      timestamp: number(payload.timestamp, 'audit payload timestamp'),
      createdAt: timestamp(payload.createdAt, 'audit payload createdAt'),
      source: payload.source == null ? null : string(payload.source, 'audit payload source'),
      eventType:
        payload.eventType == null ? null : string(payload.eventType, 'audit payload eventType'),
      correlationId:
        payload.correlationId == null
          ? null
          : string(payload.correlationId, 'audit payload correlationId'),
    },
    ...(actor === undefined
      ? {}
      : { actingUserId: actor === null ? null : parseAuthUserId(actor) }),
    ...(device === undefined
      ? {}
      : { originDeviceId: device === null ? null : parseDeviceEnrollmentId(device) }),
    ...(serverSeq === undefined ? {} : { serverSeq: integer(serverSeq, 'audit serverSeq') }),
    ...(serverAcceptedAt === undefined
      ? {}
      : { serverAcceptedAt: timestamp(serverAcceptedAt, 'audit serverAcceptedAt') }),
  };
}
