import { z } from 'zod';
import {
  parseRecordKeyFor,
  splitRecordKey,
  zAuthUserId,
  zDeviceEnrollmentId,
  zRecordKey,
  type AuthUserId,
  type DeviceEnrollmentId,
  type SyncRecordEntityType,
  type SyncRecordKey,
} from './keys';
import {
  scrubEncodedAuditLogPayload,
  scrubEncodedJournalPayload,
  SYNC_RECORD_PAYLOAD_SCHEMAS,
  type SyncAuditLogPayload,
  type SyncJournalPayload,
  type SyncRecordPayloadMap,
} from './records';
import {
  isRecord,
  parseWithSchema,
  SyncContractValidationError,
  zPositiveInt,
} from './wire';

type SyncRecordFor<E extends SyncRecordEntityType> = {
  entityType: E;
  recordKey: SyncRecordKey<E>;
  revision: number;
  serverSeq: number;
  deleted: boolean;
  actingUserId?: AuthUserId | null;
  originDeviceId?: DeviceEnrollmentId | null;
  payload: SyncRecordPayloadMap[E] | null;
};

export type SyncRecord = {
  [E in SyncRecordEntityType]: SyncRecordFor<E>;
}[SyncRecordEntityType];

export type SyncRecordPayload = SyncRecordPayloadMap[SyncRecordEntityType];

const PAYLOAD_SCHEMA_REGISTRY: {
  [E in SyncRecordEntityType]: z.ZodType<SyncRecordPayloadMap[E]>;
} = SYNC_RECORD_PAYLOAD_SCHEMAS;

export function decodeSyncRecordPayload<E extends SyncRecordEntityType>(
  entityType: E,
  value: unknown,
): SyncRecordPayloadMap[E] {
  return parseWithSchema(PAYLOAD_SCHEMA_REGISTRY[entityType], value, `${entityType} payload`);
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

/** Encode for push: apply privacy scrubbing only. */
export function encodeSyncRecordPayload<E extends SyncRecordEntityType>(
  entityType: E,
  value: unknown,
): SyncRecordPayloadMap[E] {
  const payload = value as SyncRecordPayloadMap[E];
  if (entityType === 'journal') {
    return scrubEncodedJournalPayload(payload as SyncJournalPayload) as SyncRecordPayloadMap[E];
  }
  if (entityType === 'audit_log') {
    return scrubEncodedAuditLogPayload(payload as SyncAuditLogPayload) as SyncRecordPayloadMap[E];
  }
  return payload;
}

const zSyncRecordEnvelope = z.object({
  recordKey: zRecordKey,
  revision: zPositiveInt,
  serverSeq: zPositiveInt,
  deleted: z.boolean(),
  actingUserId: zAuthUserId.nullable().optional(),
  originDeviceId: zDeviceEnrollmentId.nullable().optional(),
  payload: z.unknown(),
});

function assertKeyMatchesPayload<E extends SyncRecordEntityType>(
  recordKey: SyncRecordKey<E>,
  entityType: E,
  payload: SyncRecordPayloadMap[E],
): void {
  const { entityId } = splitRecordKey(recordKey);
  if (!isRecord(payload)) {
    throw new SyncContractValidationError(`Expected object for ${entityType} payload`);
  }
  const raw = payload as Record<string, unknown>;
  const payloadId = entityType === 'workplace_settings' ? raw.workplaceId : raw.id;
  if (typeof payloadId === 'string' && payloadId !== entityId) {
    throw new SyncContractValidationError(`${entityType} record key does not match payload id`);
  }
}

export function decodeSyncRecord(value: unknown): SyncRecord {
  const envelope = parseWithSchema(zSyncRecordEnvelope, value, 'sync record');
  const { entityType } = splitRecordKey(envelope.recordKey);
  return decodeRecordFor(entityType, envelope) as SyncRecord;
}

function decodeRecordFor<E extends SyncRecordEntityType>(
  entityType: E,
  envelope: z.infer<typeof zSyncRecordEnvelope>,
): SyncRecordFor<E> {
  const recordKey = parseRecordKeyFor(envelope.recordKey, entityType);
  const payload = decodeSyncPayloadOrNull(entityType, envelope.payload, envelope.deleted);
  if (payload) assertKeyMatchesPayload(recordKey, entityType, payload);
  return {
    entityType,
    recordKey,
    revision: envelope.revision,
    serverSeq: envelope.serverSeq,
    deleted: envelope.deleted,
    ...(envelope.actingUserId === undefined ? {} : { actingUserId: envelope.actingUserId }),
    ...(envelope.originDeviceId === undefined ? {} : { originDeviceId: envelope.originDeviceId }),
    payload,
  };
}
