import {
  parseAuthUserId,
  parseDeviceEnrollmentId,
  parseRecordKey,
  parseSyncActionId,
  parseWorkplaceId,
  splitRecordKey,
  type AuthUserId,
  type DeviceEnrollmentId,
  type SyncActionId,
  type SyncAuditEventDetails,
  type SyncAuditEventPayload,
  type SyncRecordEntityType,
  type SyncRecordKey,
} from './keys';
import type { WorkplaceId } from '@/src/types/ids';
import {
  decodeSyncAuditEvent,
  decodeSyncRecord,
  decodeSyncRecordPayload,
  type SyncRecord,
  type SyncRecordPayload,
} from './recordCodec';
import type { SyncRecordPayloadMap } from './records';
import {
  array,
  boolean,
  integer,
  nullable,
  object,
  oneOf,
  positiveInteger,
  requiredNullable,
  string,
  timestamp,
  SyncContractValidationError,
} from './wire';

type SyncRecordWriteFor<E extends SyncRecordEntityType> = {
  recordKey: SyncRecordKey<E>;
  baseRevision: number | null;
  deleted: boolean;
  payload: SyncRecordPayloadMap[E] | null;
};

export type SyncRecordWrite = {
  [E in SyncRecordEntityType]: SyncRecordWriteFor<E>;
}[SyncRecordEntityType];

export interface SyncAuditEventWrite {
  id: string;
  payload: SyncAuditEventDetails;
  actingUserId?: AuthUserId | null;
  originDeviceId?: DeviceEnrollmentId | null;
}

export interface SyncPushAction {
  actionId: SyncActionId;
  clientEditedAt: number;
  writes: SyncRecordWrite[];
  auditEvents: SyncAuditEventWrite[];
}

export type SyncConflictReason = 'revision_mismatch' | 'accepted_deletion';

export interface SyncConflictProposal {
  recordKey: SyncRecordKey;
  conflictReason: SyncConflictReason;
  proposedBaseRevision: number | null;
  acceptedRevision: number;
  acceptedSeq: number;
  acceptedAt: number;
  acceptedByDeviceId: DeviceEnrollmentId | null;
  observedAtSeq: number;
  acceptedDeleted: boolean;
  acceptedPayload: SyncRecordPayload | null;
}

interface SyncAppliedActionResult {
  actionId: SyncActionId;
  status: 'applied';
  serverSeq: number;
  serverAcceptedAt: number;
  actingUserId: AuthUserId;
  newRevisions: Record<string, number>;
  acceptedAuditIds: string[];
}

interface SyncConflictActionResult {
  actionId: SyncActionId;
  status: 'conflict';
  conflicts: SyncConflictProposal[];
}

interface SyncDuplicateAppliedActionResult extends Omit<SyncAppliedActionResult, 'status'> {
  status: 'duplicate_idempotent';
}

export type SyncPushActionResult =
  | SyncAppliedActionResult
  | SyncConflictActionResult
  | SyncDuplicateAppliedActionResult;

interface SyncPushActionsResponse {
  workplaceId: WorkplaceId;
  results: SyncPushActionResult[];
}

export interface SyncPullChangesResponse {
  workplaceId: WorkplaceId;
  checkpoint: number;
  hasMore: boolean;
  records: SyncRecord[];
  auditEvents: SyncAuditEventPayload[];
  nextAfterSeq: number | null;
}

function parseRevisionMap(value: unknown): Record<string, number> {
  const row = object(value, 'revision map');
  const revisions: Record<string, number> = {};
  for (const [key, revision] of Object.entries(row)) {
    const recordKey = parseRecordKey(key);
    revisions[recordKey] = positiveInteger(revision, `revision ${recordKey}`);
  }
  return revisions;
}

function parseConflictProposal(value: unknown): SyncConflictProposal {
  const row = object(value, 'conflict proposal');
  if (!('acceptedPayload' in row)) {
    throw new SyncContractValidationError('Missing acceptedPayload');
  }
  const recordKey = parseRecordKey(row.recordKey);
  const acceptedPayload = row.acceptedPayload;
  const acceptedDeleted = boolean(row.acceptedDeleted, 'acceptedDeleted');
  if (acceptedPayload == null && !acceptedDeleted) {
    throw new SyncContractValidationError('A nondeleted conflict must include acceptedPayload');
  }
  return {
    recordKey,
    conflictReason: oneOf(row.conflictReason, 'conflictReason', [
      'revision_mismatch',
      'accepted_deletion',
    ] as const),
    proposedBaseRevision: requiredNullable(
      row,
      'proposedBaseRevision',
      'proposedBaseRevision',
      integer,
    ),
    acceptedRevision: integer(row.acceptedRevision, 'acceptedRevision'),
    acceptedSeq: integer(row.acceptedSeq, 'acceptedSeq'),
    acceptedAt: timestamp(row.acceptedAt, 'acceptedAt'),
    acceptedByDeviceId: requiredNullable(
      row,
      'acceptedByDeviceId',
      'acceptedByDeviceId',
      parseDeviceEnrollmentId,
    ),
    observedAtSeq: integer(row.observedAtSeq, 'observedAtSeq'),
    acceptedDeleted,
    acceptedPayload:
      acceptedPayload == null
        ? null
        : decodeSyncRecordPayload(splitRecordKey(recordKey).entityType, acceptedPayload),
  };
}

function parseConflicts(value: unknown): SyncConflictProposal[] {
  return array(value, 'conflicts', parseConflictProposal);
}

function parseAppliedResult(
  row: Record<string, unknown>,
  actionId: SyncActionId,
  status: 'applied' | 'duplicate_idempotent',
): SyncAppliedActionResult | SyncDuplicateAppliedActionResult {
  const serverSeq = positiveInteger(row.serverSeq, 'serverSeq');
  const acceptedAuditIds = array(row.acceptedAuditIds, 'acceptedAuditIds', (item, label) =>
    string(item, label),
  );
  return {
    actionId,
    status,
    serverSeq,
    serverAcceptedAt: timestamp(row.serverAcceptedAt, 'serverAcceptedAt'),
    actingUserId: parseAuthUserId(row.actingUserId),
    newRevisions: parseRevisionMap(row.newRevisions),
    acceptedAuditIds,
  };
}

function parseConflictResult(
  row: Record<string, unknown>,
  actionId: SyncActionId,
): SyncConflictActionResult {
  return {
    actionId,
    status: 'conflict',
    conflicts: parseConflicts(row.conflicts),
  };
}

function parsePushActionResult(value: unknown): SyncPushActionResult {
  const row = object(value, 'push action result');
  const actionId = parseSyncActionId(row.actionId);
  if (row.status === 'applied') return parseAppliedResult(row, actionId, 'applied');
  if (row.status === 'conflict') return parseConflictResult(row, actionId);
  if (row.status === 'duplicate_idempotent') {
    return parseAppliedResult(row, actionId, 'duplicate_idempotent');
  }
  throw new SyncContractValidationError('Invalid push action result status');
}

export function parsePushActionsResponse(value: unknown): SyncPushActionsResponse {
  const row = object(value, 'push actions response');
  return {
    workplaceId: parseWorkplaceId(row.workplaceId),
    results: array(row.results, 'results', parsePushActionResult),
  };
}

function parseAcceptedAuditEvent(value: unknown): SyncAuditEventPayload {
  const row = object(value, 'accepted audit event');
  if (!('actingUserId' in row) || !('originDeviceId' in row) || !('serverAcceptedAt' in row)) {
    throw new SyncContractValidationError('Accepted audit event is missing server attribution');
  }
  return decodeSyncAuditEvent(row);
}

export function parsePullChangesResponse(value: unknown): SyncPullChangesResponse {
  const row = object(value, 'pull changes response');
  const checkpoint = positiveInteger(row.checkpoint, 'checkpoint');
  const hasMore = boolean(row.hasMore, 'hasMore');
  const records = array(row.records, 'records', decodeSyncRecord);
  const auditEvents = array(row.auditEvents, 'auditEvents', parseAcceptedAuditEvent);
  const nextAfterSeq = nullable(row.nextAfterSeq, 'nextAfterSeq', integer);

  for (const record of records) {
    if (record.serverSeq > checkpoint) {
      throw new SyncContractValidationError('Invalid pull checkpoint');
    }
  }
  for (const event of auditEvents) {
    if (event.serverSeq !== undefined && event.serverSeq > checkpoint) {
      throw new SyncContractValidationError('Invalid pull checkpoint');
    }
  }
  if (
    hasMore &&
    ((records.length === 0 && auditEvents.length === 0) || nextAfterSeq === null)
  ) {
    throw new SyncContractValidationError('Invalid pull checkpoint');
  }

  return {
    workplaceId: parseWorkplaceId(row.workplaceId),
    checkpoint,
    hasMore,
    records,
    auditEvents,
    nextAfterSeq,
  };
}
