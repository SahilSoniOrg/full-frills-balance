import {
  parseAuthUserId,
  parseCloudIncarnationId,
  parseDeviceEnrollmentId,
  parseRecordKey,
  parseRecordKeyFor,
  parseSyncActionId,
  parseWorkplaceId,
  splitRecordKey,
  type AuthUserId,
  type CloudIncarnationId,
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
  decodeSyncPayloadOrNull,
  decodeSyncRecordPayload,
  type SyncRecordPayload,
} from './recordCodec';
import type { SyncRecordPayloadMap } from './records';
import {
  array,
  boolean,
  integer,
  object,
  oneOf,
  positiveInteger,
  requiredNullable,
  signedInteger,
  string,
  timestamp,
  SyncContractValidationError,
} from './wire';

export type SyncRecordWriteFor<E extends SyncRecordEntityType> = {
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
  dependencies: SyncRecordKey[];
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

export interface SyncAppliedActionResult {
  actionId: SyncActionId;
  status: 'applied';
  serverSeq: number;
  serverAcceptedAt: number;
  actingUserId: AuthUserId;
  newRevisions: Record<string, number>;
  acceptedAuditIds: string[];
}

export interface SyncConflictActionResult {
  actionId: SyncActionId;
  status: 'conflict';
  conflicts: SyncConflictProposal[];
}

export interface SyncDuplicateAppliedActionResult extends Omit<SyncAppliedActionResult, 'status'> {
  status: 'duplicate_idempotent';
}

export interface SyncDuplicateConflictActionResult extends Omit<
  SyncConflictActionResult,
  'status'
> {
  status: 'duplicate_idempotent';
}

export interface SyncRejectedDependencyActionResult {
  actionId: SyncActionId;
  status: 'rejected_dependency';
  missingDependency: SyncRecordKey;
  errorCode: string;
  errorMessage: string;
}

export type SyncPushActionResult =
  | SyncAppliedActionResult
  | SyncConflictActionResult
  | SyncDuplicateAppliedActionResult
  | SyncDuplicateConflictActionResult
  | SyncRejectedDependencyActionResult;

export interface SyncPushActionsResponse {
  workplaceId: WorkplaceId;
  results: SyncPushActionResult[];
}

export interface SyncAcceptedWrite {
  recordKey: SyncRecordKey;
  revision: number;
  deleted: boolean;
  payload: SyncRecordPayload | null;
}

export interface SyncPullEntry {
  serverSeq: number;
  actionId: SyncActionId;
  actingUserId: AuthUserId | null;
  originDeviceId: DeviceEnrollmentId | null;
  clientEditedAt: number;
  serverAcceptedAt: number;
  writes: SyncAcceptedWrite[];
  auditEvents: SyncAuditEventPayload[];
}

export interface SyncPullChangesResponse {
  workplaceId: WorkplaceId;
  incarnationId: CloudIncarnationId;
  checkpoint: number;
  hasMore: boolean;
  entries: SyncPullEntry[];
}

export function parseSyncRecordWrite(value: unknown): SyncRecordWrite {
  const row = object(value, 'record write');
  const recordKey = parseRecordKey(row.recordKey);
  const { entityType } = splitRecordKey(recordKey);
  return parseSyncRecordWriteFor(row, entityType) as SyncRecordWrite;
}

function parseSyncRecordWriteFor<E extends SyncRecordEntityType>(
  row: Record<string, unknown>,
  entityType: E,
): SyncRecordWriteFor<E> {
  const deleted = boolean(row.deleted, 'deleted');
  return {
    recordKey: parseRecordKeyFor(row.recordKey, entityType),
    baseRevision: requiredNullable(row, 'baseRevision', 'baseRevision', integer),
    deleted,
    payload: decodeSyncPayloadOrNull(entityType, row.payload, deleted),
  };
}

function parseAcceptedWrite(value: unknown): SyncAcceptedWrite {
  const row = object(value, 'accepted write');
  const recordKey = parseRecordKey(row.recordKey);
  const { entityType } = splitRecordKey(recordKey);
  const deleted = boolean(row.deleted, 'write deleted');
  return {
    recordKey,
    revision: positiveInteger(row.revision, 'write revision'),
    deleted,
    payload: decodeSyncPayloadOrNull(entityType, row.payload, deleted),
  };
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
  const result = {
    actionId,
    status,
    serverSeq,
    serverAcceptedAt: timestamp(row.serverAcceptedAt, 'serverAcceptedAt'),
    actingUserId: parseAuthUserId(row.actingUserId),
    newRevisions: parseRevisionMap(row.newRevisions),
    acceptedAuditIds,
  };
  return result;
}

function parseConflictResult(
  row: Record<string, unknown>,
  actionId: SyncActionId,
  status: 'conflict' | 'duplicate_idempotent',
): SyncConflictActionResult | SyncDuplicateConflictActionResult {
  return {
    actionId,
    status,
    conflicts: parseConflicts(row.conflicts),
  };
}

function parsePushActionResult(value: unknown): SyncPushActionResult {
  const row = object(value, 'push action result');
  const actionId = parseSyncActionId(row.actionId);
  if (row.status === 'applied') return parseAppliedResult(row, actionId, 'applied');
  if (row.status === 'conflict') return parseConflictResult(row, actionId, 'conflict');
  if (row.status === 'duplicate_idempotent') {
    return 'conflicts' in row
      ? parseConflictResult(row, actionId, 'duplicate_idempotent')
      : parseAppliedResult(row, actionId, 'duplicate_idempotent');
  }
  if (row.status === 'rejected_dependency') {
    return {
      actionId,
      status: 'rejected_dependency',
      missingDependency: parseRecordKey(row.missingDependency),
      errorCode: string(row.errorCode, 'errorCode'),
      errorMessage: string(row.errorMessage, 'errorMessage'),
    };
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

function parsePullEntry(value: unknown): SyncPullEntry {
  const row = object(value, 'pull entry');
  return {
    serverSeq: positiveInteger(row.serverSeq, 'serverSeq'),
    actionId: parseSyncActionId(row.actionId),
    actingUserId: requiredNullable(row, 'actingUserId', 'actingUserId', parseAuthUserId),
    originDeviceId: requiredNullable(
      row,
      'originDeviceId',
      'originDeviceId',
      parseDeviceEnrollmentId,
    ),
    clientEditedAt: signedInteger(row.clientEditedAt, 'clientEditedAt'),
    serverAcceptedAt: timestamp(row.serverAcceptedAt, 'serverAcceptedAt'),
    writes: array(row.writes, 'writes', parseAcceptedWrite),
    auditEvents: array(row.auditEvents, 'auditEvents', parseAcceptedAuditEvent),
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
  const entries = array(row.entries, 'entries', parsePullEntry);
  let previousSeq = 0;
  for (const entry of entries) {
    if (entry.serverSeq <= previousSeq || entry.serverSeq > checkpoint) {
      throw new SyncContractValidationError('Invalid pull entry sequence');
    }
    previousSeq = entry.serverSeq;
  }
  if (hasMore && entries.length === 0) {
    throw new SyncContractValidationError('Invalid pull checkpoint');
  }
  return {
    workplaceId: parseWorkplaceId(row.workplaceId),
    incarnationId: parseCloudIncarnationId(row.incarnationId),
    checkpoint,
    hasMore,
    entries,
  };
}
