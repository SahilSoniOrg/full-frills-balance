import { SYNC_CONFLICTS_STRINGS } from '@/src/constants/copy/domains/syncConflictsStrings';
import {
  isConflictEligibleEntityType,
  SYNC_CONFLICT_ENTITY_CAPABILITIES,
  type SyncConflictEntityType,
} from '@/src/services/sync/conflictEntityTypes';
import type { SyncConflictReason } from '@/src/services/sync/contracts';
import type { SyncActionKind } from '@/src/services/sync/outboxContracts';
import { isRecord } from '@/src/services/sync/payloadUtils';
import type { SyncConflictRecord } from '@/src/services/sync/WorkplaceConflictResolutionService';

export interface PresentedSyncConflict {
  conflictId: string;
  entityType: SyncConflictEntityType;
  entityLabel: string;
  recordTitle: string;
  conflictReason: SyncConflictReason;
  reasonBadge: string;
  reasonDetail: string;
  isCloudDeleted: boolean;
  supportsDeletionReinstatement: boolean;
  acceptedRevision: number;
  proposedBaseRevision: number | null;
  proposedActionLabel: string;
}

type UnknownRecord = Record<string, unknown>;

const TITLE_KEYS = ['name', 'description', 'parsedMerchant', 'conditionsKey'] as const;

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function shortRef(id: string): string {
  return id.length <= 12 ? id : `${id.slice(0, 8)}…`;
}

function prettifyActionKind(kind: SyncActionKind): string {
  const tail = kind.includes('.') ? kind.slice(kind.indexOf('.') + 1) : kind;
  return tail
    .split(/[._]/)
    .filter(Boolean)
    .map(part => (part.length > 0 ? part[0].toUpperCase() + part.slice(1) : ''))
    .join(' ');
}

function extractProposedPayload(proposedAction: unknown): UnknownRecord {
  if (!isRecord(proposedAction)) return {};
  return isRecord(proposedAction.payload) ? proposedAction.payload : {};
}

function recordFromPayload(payload: UnknownRecord): UnknownRecord | null {
  for (const value of Object.values(payload)) {
    if (isRecord(value) && typeof value.id === 'string') return value;
  }
  return null;
}

function titleFromPayload(payload: UnknownRecord, entityId: string, entityType: SyncConflictEntityType): string {
  const record = recordFromPayload(payload);
  if (record) {
    for (const key of TITLE_KEYS) {
      const value = asString(record[key]);
      if (value) return value;
    }
  }
  return `${SYNC_CONFLICTS_STRINGS.entityLabels[entityType]} ${shortRef(entityId)}`;
}

function isCloudDeletedState(conflict: SyncConflictRecord, accepted: UnknownRecord): boolean {
  if (conflict.conflictReason === 'accepted_deletion') return true;
  if (accepted.deleted === true) return true;
  if (isRecord(accepted.tombstone)) return true;
  const record = recordFromPayload(accepted);
  if (record && record.deletedAt !== null && record.deletedAt !== undefined) return true;
  return false;
}

/**
 * Projects a persisted `SyncConflictRecord` into a safe UI model.
 * Returns `null` for non-conflict-eligible records such as append-only `audit` logs.
 */
export function presentSyncConflict(conflict: SyncConflictRecord): PresentedSyncConflict | null {
  if (
    conflict.entityType === 'audit' ||
    conflict.proposedActionKind === 'audit.append' ||
    !isConflictEligibleEntityType(conflict.entityType)
  ) {
    return null;
  }

  const entityType = conflict.entityType;
  const accepted = isRecord(conflict.acceptedState) ? conflict.acceptedState : {};
  const payload = extractProposedPayload(conflict.proposedAction);
  const isCloudDeleted = isCloudDeletedState(conflict, accepted);
  const recordTitle =
    entityType === 'workplace_settings'
      ? SYNC_CONFLICTS_STRINGS.entityLabels.workplace_settings
      : titleFromPayload(payload, conflict.entityId, entityType);

  const reasonCopy = SYNC_CONFLICTS_STRINGS.reasonLabels[conflict.conflictReason];
  return {
    conflictId: conflict.conflictId,
    entityType,
    entityLabel: SYNC_CONFLICTS_STRINGS.entityLabels[entityType],
    recordTitle,
    conflictReason: conflict.conflictReason,
    reasonBadge: reasonCopy.badge,
    reasonDetail: reasonCopy.detail,
    isCloudDeleted,
    supportsDeletionReinstatement:
      SYNC_CONFLICT_ENTITY_CAPABILITIES[entityType].supportsDeletionReinstatement,
    acceptedRevision: conflict.acceptedRevision,
    proposedBaseRevision: conflict.proposedBaseRevision,
    proposedActionLabel: prettifyActionKind(conflict.proposedActionKind),
  };
}

export function presentSyncConflicts(
  conflicts: readonly SyncConflictRecord[],
): PresentedSyncConflict[] {
  const result: PresentedSyncConflict[] = [];
  for (const conflict of conflicts) {
    const presented = presentSyncConflict(conflict);
    if (presented) result.push(presented);
  }
  return result;
}