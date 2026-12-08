import {
  parseRecordKey,
  parseRecordKeyFor,
  parseSyncAuditEvent,
  splitRecordKey,
  type SyncAuditEventPayload,
  type SyncRecordEntityType,
  type SyncRecordKey,
} from './keys';
import {
  SYNC_AUDIT_DETAILS_CODEC,
  SYNC_RECORD_PAYLOAD_CODECS,
  type SyncRecordPayloadMap,
} from './records';
import { boolean, object, positiveInteger, SyncContractValidationError } from './wire';

export type SyncRecordFor<E extends SyncRecordEntityType> = {
  entityType: E;
  recordKey: SyncRecordKey<E>;
  revision: number;
  serverSeq: number;
  deleted: boolean;
  payload: SyncRecordPayloadMap[E] | null;
};

export type SyncRecord = {
  [E in SyncRecordEntityType]: SyncRecordFor<E>;
}[SyncRecordEntityType];

export type SyncRecordPayload = SyncRecordPayloadMap[SyncRecordEntityType];

export function decodeSyncRecordPayload<E extends SyncRecordEntityType>(
  entityType: E,
  value: unknown,
): SyncRecordPayloadMap[E] {
  const payloadCodec = SYNC_RECORD_PAYLOAD_CODECS[
    entityType
  ] as (typeof SYNC_RECORD_PAYLOAD_CODECS)[E];
  return payloadCodec.decode(value, `${entityType} payload`) as SyncRecordPayloadMap[E];
}

export function decodeSyncPayloadOrNull<E extends SyncRecordEntityType>(
  entityType: E,
  value: unknown,
  deleted: boolean,
): SyncRecordPayloadMap[E] | null {
  if (value == null && !deleted) {
    throw new SyncContractValidationError(`Missing ${entityType} payload`);
  }
  return value == null ? null : decodeSyncRecordPayload(entityType, value);
}

export function encodeSyncRecordPayload<E extends SyncRecordEntityType>(
  entityType: E,
  value: unknown,
): SyncRecordPayloadMap[E] {
  const payloadCodec = SYNC_RECORD_PAYLOAD_CODECS[
    entityType
  ] as (typeof SYNC_RECORD_PAYLOAD_CODECS)[E];
  return payloadCodec.encode(value, `${entityType} payload`) as SyncRecordPayloadMap[E];
}

function assertKeyMatchesPayload<E extends SyncRecordEntityType>(
  recordKey: SyncRecordKey<E>,
  entityType: E,
  payload: SyncRecordPayloadMap[E],
): void {
  const { entityId } = splitRecordKey(recordKey);
  const row = object(payload, `${entityType} payload`);
  const payloadId = entityType === 'workplace_settings' ? row.workplaceId : row.id;
  if (typeof payloadId === 'string' && payloadId !== entityId) {
    throw new SyncContractValidationError(`${entityType} record key does not match payload id`);
  }
}

export function decodeSyncRecord(value: unknown): SyncRecord {
  const row = object(value, 'sync record');
  const recordKey = parseRecordKey(row.recordKey);
  const { entityType } = splitRecordKey(recordKey);
  return decodeRecordFor(entityType, row) as SyncRecord;
}

function decodeRecordFor<E extends SyncRecordEntityType>(
  entityType: E,
  row: Record<string, unknown>,
): SyncRecordFor<E> {
  const recordKey = parseRecordKeyFor(row.recordKey, entityType);
  const deleted = boolean(row.deleted, 'record deleted');
  const payload = decodeSyncPayloadOrNull(entityType, row.payload, deleted);
  if (payload) assertKeyMatchesPayload(recordKey, entityType, payload);
  return {
    entityType,
    recordKey,
    revision: positiveInteger(row.revision, 'record revision'),
    serverSeq: positiveInteger(row.serverSeq, 'record serverSeq'),
    deleted,
    payload,
  };
}

export function decodeSyncAuditEvent(value: unknown): SyncAuditEventPayload {
  const event = parseSyncAuditEvent(value);
  return {
    ...event,
    payload: SYNC_AUDIT_DETAILS_CODEC.decode(event.payload, 'audit event payload'),
  };
}

export function encodeSyncAuditEvent(value: unknown): SyncAuditEventPayload {
  const event = parseSyncAuditEvent(value);
  return {
    ...event,
    payload: SYNC_AUDIT_DETAILS_CODEC.encode(event.payload, 'audit event payload'),
  };
}
