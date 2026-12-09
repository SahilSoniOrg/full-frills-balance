import { z } from 'zod';
import {
  parseRecordKey,
  splitRecordKey,
  zAuthUserId,
  zDeviceEnrollmentId,
  zRecordKey,
  zSyncActionId,
  zWorkplaceId,
  type SyncActionId,
  type SyncRecordEntityType,
  type SyncRecordKey,
} from './keys';
import type { WorkplaceId } from '@/src/types/ids';
import { decodeSyncRecord, decodeSyncRecordPayload, type SyncRecord } from './recordCodec';
import type { SyncRecordPayloadMap } from './records';
import {
  parseWithSchema,
  SyncContractValidationError,
  zNonNegativeInt,
  zPositiveInt,
  zTimestamp,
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

export interface SyncWorkplaceMetadataUpdate {
  name: string;
  icon: string;
  defaultCurrencyCode: string;
}

export interface SyncPushAction {
  actionId: SyncActionId;
  clientEditedAt: number;
  writes: SyncRecordWrite[];
  workplaceMetadata?: SyncWorkplaceMetadataUpdate;
}

export interface SyncPullChangesResponse {
  workplaceId: WorkplaceId;
  checkpoint: number;
  hasMore: boolean;
  records: SyncRecord[];
  nextAfterSeq: number | null;
}

const zRevisionMap = z.record(z.string(), zPositiveInt).transform(entries => {
  const revisions: Record<string, number> = {};
  for (const [key, revision] of Object.entries(entries)) {
    revisions[parseRecordKey(key)] = revision;
  }
  return revisions;
});

const zConflictProposal = z
  .object({
    recordKey: zRecordKey,
    conflictReason: z.enum(['revision_mismatch', 'accepted_deletion']),
    proposedBaseRevision: zNonNegativeInt.nullable(),
    acceptedRevision: zNonNegativeInt,
    acceptedSeq: zNonNegativeInt,
    acceptedAt: zTimestamp,
    acceptedByDeviceId: zDeviceEnrollmentId.nullable(),
    observedAtSeq: zNonNegativeInt,
    acceptedDeleted: z.boolean(),
    acceptedPayload: z.unknown(),
  })
  .refine(row => row.acceptedDeleted || row.acceptedPayload != null, {
    message: 'A nondeleted conflict must include acceptedPayload',
  })
  .transform(row => ({
    recordKey: row.recordKey,
    conflictReason: row.conflictReason,
    proposedBaseRevision: row.proposedBaseRevision,
    acceptedRevision: row.acceptedRevision,
    acceptedSeq: row.acceptedSeq,
    acceptedAt: row.acceptedAt,
    acceptedByDeviceId: row.acceptedByDeviceId,
    observedAtSeq: row.observedAtSeq,
    acceptedDeleted: row.acceptedDeleted,
    acceptedPayload:
      row.acceptedPayload == null
        ? null
        : decodeSyncRecordPayload(splitRecordKey(row.recordKey).entityType, row.acceptedPayload),
  }));

const zAppliedActionBase = z.object({
  actionId: zSyncActionId,
  serverSeq: zPositiveInt,
  serverAcceptedAt: zTimestamp,
  actingUserId: zAuthUserId,
  newRevisions: zRevisionMap,
});

const zPushActionResult = z.discriminatedUnion('status', [
  zAppliedActionBase.extend({ status: z.literal('applied') }),
  zAppliedActionBase.extend({ status: z.literal('duplicate_idempotent') }),
  z.object({
    actionId: zSyncActionId,
    status: z.literal('conflict'),
    conflicts: z.array(zConflictProposal),
  }),
]);

const zPushActionsResponse = z.object({
  workplaceId: zWorkplaceId,
  results: z.array(zPushActionResult),
});

const zPullChangesResponse = z.object({
  workplaceId: zWorkplaceId,
  checkpoint: zPositiveInt,
  hasMore: z.boolean(),
  records: z.array(z.unknown()),
  nextAfterSeq: zNonNegativeInt.nullable().optional().default(null),
});

export type SyncConflictProposal = z.infer<typeof zConflictProposal>;
export type SyncConflictReason = SyncConflictProposal['conflictReason'];
export type SyncPushActionResult = z.infer<typeof zPushActionResult>;
type SyncPushActionsResponse = z.infer<typeof zPushActionsResponse>;

export function parsePushActionsResponse(value: unknown): SyncPushActionsResponse {
  return parseWithSchema(zPushActionsResponse, value, 'push actions response');
}

export function parsePullChangesResponse(value: unknown): SyncPullChangesResponse {
  const parsed = parseWithSchema(zPullChangesResponse, value, 'pull changes response');
  const records = parsed.records.map(decodeSyncRecord);
  for (const record of records) {
    if (record.serverSeq > parsed.checkpoint) {
      throw new SyncContractValidationError('Invalid pull checkpoint');
    }
  }
  if (parsed.hasMore && (records.length === 0 || parsed.nextAfterSeq === null)) {
    throw new SyncContractValidationError('Invalid pull checkpoint');
  }
  return {
    workplaceId: parsed.workplaceId,
    checkpoint: parsed.checkpoint,
    hasMore: parsed.hasMore,
    records,
    nextAfterSeq: parsed.nextAfterSeq,
  };
}
