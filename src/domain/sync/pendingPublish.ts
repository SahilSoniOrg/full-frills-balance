import {
  parseAuthUserId,
  parseCloudIncarnationId,
  parseDeviceEnrollmentId,
  parseRecordKey,
  parseWorkplaceId,
  type AuthUserId,
  type CloudIncarnationId,
  type DeviceEnrollmentId,
  type SyncRecordKey,
} from './keys';
import { array, integer, nonEmptyString, object, SyncContractValidationError } from './wire';
import type { WorkplaceId } from '@/src/types/ids';

export interface PendingPublishRecordEntry {
  readonly recordKey: SyncRecordKey;
  readonly payload: Readonly<Record<string, unknown>>;
}

export interface PendingPublishAuditEntry {
  readonly id: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly actingUserId: AuthUserId | null;
  readonly originDeviceId: DeviceEnrollmentId | null;
}

export interface PendingPublishSnapshot {
  readonly workplaceId: WorkplaceId;
  readonly incarnationId: CloudIncarnationId;
  readonly userId: AuthUserId;
  readonly deviceId: DeviceEnrollmentId;
  readonly maxIncludedOutboxSeq: number;
  readonly records: readonly PendingPublishRecordEntry[];
  readonly auditEvents: readonly PendingPublishAuditEntry[];
  readonly priorEntityRevisions: Readonly<Record<string, number>>;
}

function parsePendingRecordEntry(value: unknown): PendingPublishRecordEntry {
  const row = object(value, 'pending publish record');
  return {
    recordKey: parseRecordKey(row.recordKey),
    payload: Object.fromEntries(Object.entries(object(row.payload, 'pending publish record payload'))),
  };
}

function parsePendingAuditEntry(value: unknown): PendingPublishAuditEntry {
  const row = object(value, 'pending publish audit event');
  const actingUserId = row.actingUserId;
  const originDeviceId = row.originDeviceId;
  return {
    id: nonEmptyString(row.id, 'pending publish audit id'),
    payload: Object.fromEntries(Object.entries(object(row.payload, 'pending publish audit payload'))),
    actingUserId:
      actingUserId === undefined || actingUserId === null ? null : parseAuthUserId(actingUserId),
    originDeviceId:
      originDeviceId === undefined || originDeviceId === null
        ? null
        : parseDeviceEnrollmentId(originDeviceId),
  };
}

/** Parses and strictly validates persisted pending publish JSON; throws on corruption. */
export function parsePendingPublishSnapshot(
  raw: string | null | undefined,
): PendingPublishSnapshot | null {
  if (raw == null || raw === '') return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new SyncContractValidationError('Corrupted pending publish snapshot JSON');
  }
  const row = object(parsed, 'pending publish snapshot');
  const prior = object(row.priorEntityRevisions, 'pending publish priorEntityRevisions');
  const priorEntityRevisions: Record<string, number> = {};
  for (const [rawKey, rawValue] of Object.entries(prior)) {
    const revision = integer(rawValue, `priorEntityRevisions.${rawKey}`);
    if (revision < 1) {
      throw new SyncContractValidationError(
        `priorEntityRevisions.${rawKey} must be a positive revision`,
      );
    }
    priorEntityRevisions[parseRecordKey(rawKey)] = revision;
  }
  return {
    workplaceId: parseWorkplaceId(row.workplaceId),
    incarnationId: parseCloudIncarnationId(row.incarnationId),
    userId: parseAuthUserId(row.userId),
    deviceId: parseDeviceEnrollmentId(row.deviceId),
    maxIncludedOutboxSeq: integer(row.maxIncludedOutboxSeq, 'maxIncludedOutboxSeq'),
    records: array(row.records, 'pending publish records', parsePendingRecordEntry),
    auditEvents: array(row.auditEvents, 'pending publish auditEvents', parsePendingAuditEntry),
    priorEntityRevisions,
  };
}
