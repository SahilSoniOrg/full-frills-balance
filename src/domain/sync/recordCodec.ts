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
  decodeSyncAuditDetails,
  scrubEncodedAuditDetails,
  scrubEncodedJournalPayload,
  SYNC_RECORD_PAYLOAD_DECODERS,
  type SyncJournalPayload,
  type SyncRecordPayloadMap,
} from './records';
import { boolean, object, positiveInteger, SyncContractValidationError } from './wire';

type SyncRecordFor<E extends SyncRecordEntityType> = {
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
  const decode = SYNC_RECORD_PAYLOAD_DECODERS[entityType] as (
    value: unknown,
    label: string,
  ) => SyncRecordPayloadMap[E];
  return decode(value, `${entityType} payload`);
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

/**
 * Encode for push: trust TypeScript-shaped local models; apply privacy scrubbing only.
 * Accepts `unknown` pragmatically so out-of-domain callers with loosely typed payloads still compile.
 */
export function encodeSyncRecordPayload<E extends SyncRecordEntityType>(
  entityType: E,
  value: unknown,
): SyncRecordPayloadMap[E] {
  const payload = value as SyncRecordPayloadMap[E];
  if (entityType === 'journal') {
    return scrubEncodedJournalPayload(payload as SyncJournalPayload) as SyncRecordPayloadMap[E];
  }
  return payload;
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
    payload: decodeSyncAuditDetails(event.payload, 'audit event payload'),
  };
}

/** Encode for push: parse structure once, scrub private audit changes, no field-table revalidation. */
export function encodeSyncAuditEvent(value: unknown): SyncAuditEventPayload {
  const event = parseSyncAuditEvent(value);
  return {
    ...event,
    payload: scrubEncodedAuditDetails(event.payload),
  };
}
