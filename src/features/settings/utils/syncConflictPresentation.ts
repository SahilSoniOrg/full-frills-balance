import { SYNC_CONFLICTS_STRINGS } from '@/src/constants/copy/domains/syncConflictsStrings';
import { splitRecordKey, type SyncRecordEntityType } from '@/src/domain/sync/keys';
import type { SyncOutboxActionRecord } from '@/src/domain/sync/outboxState';
import type { SyncConflictRecord } from '@/src/services/sync';

const NON_CONFLICT_ENTITY_TYPES = new Set<SyncRecordEntityType>([
  'workplace',
  'workplace_settings',
  'audit_log',
]);

type SyncConflictEntityType = Exclude<
  SyncRecordEntityType,
  'workplace' | 'workplace_settings' | 'audit_log'
>;

export interface PresentedSyncConflict {
  conflictId: string;
  entityType: SyncConflictEntityType;
  entityLabel: string;
  recordTitle: string;
  conflictReason: SyncConflictRecord['conflictReason'];
  reasonBadge: string;
  reasonDetail: string;
  isCloudDeleted: boolean;
  supportsKeepMine: boolean;
  acceptedRevision: number;
  proposedBaseRevision: number | null;
  proposedActionLabel: string;
}

export interface PresentedFailedAction {
  actionId: string;
  warningTitle: string;
  warningMessage: string;
}

function readAcceptedPayload(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function title(payload: Record<string, unknown> | null): string | undefined {
  if (!payload) return undefined;
  if (typeof payload.name === 'string' && payload.name.trim()) return payload.name.trim();
  if (typeof payload.description === 'string' && payload.description.trim())
    return payload.description.trim();
  if (typeof payload.conditionsKey === 'string' && payload.conditionsKey.trim()) {
    return payload.conditionsKey.trim();
  }
  return undefined;
}

function isDeletedPayload(payload: Record<string, unknown> | null): boolean {
  return payload?.deletedAt != null;
}

function presentSyncConflict(conflict: SyncConflictRecord): PresentedSyncConflict | null {
  const { entityType, entityId } = splitRecordKey(conflict.recordKey);
  if (NON_CONFLICT_ENTITY_TYPES.has(entityType)) return null;
  const conflictEntityType = entityType as SyncConflictEntityType;
  const reasonCopy =
    SYNC_CONFLICTS_STRINGS.reasonLabels[
      conflict.conflictReason as keyof typeof SYNC_CONFLICTS_STRINGS.reasonLabels
    ];
  if (!reasonCopy) return null;
  const local = conflict.proposed?.payload as Record<string, unknown> | null | undefined;
  const accepted = readAcceptedPayload(conflict.acceptedPayloadJson);
  const entityLabel = SYNC_CONFLICTS_STRINGS.entityLabels[conflictEntityType];
  const shortId = entityId.length <= 12 ? entityId : `${entityId.slice(0, 8)}…`;
  const recordTitle = title(local ?? null) || title(accepted) || `${entityLabel} ${shortId}`;
  const proposedDeleted = conflict.proposed?.deleted === true || isDeletedPayload(local ?? null);
  return {
    conflictId: conflict.conflictId,
    entityType: conflictEntityType,
    entityLabel,
    recordTitle,
    conflictReason: conflict.conflictReason,
    reasonBadge: reasonCopy.badge,
    reasonDetail: reasonCopy.detail,
    isCloudDeleted: conflict.acceptedDeleted || isDeletedPayload(accepted),
    supportsKeepMine: conflict.conflictReason !== 'planned_occurrence_diverged',
    acceptedRevision: conflict.acceptedRevision,
    proposedBaseRevision: conflict.proposedBaseRevision,
    proposedActionLabel: proposedDeleted
      ? SYNC_CONFLICTS_STRINGS.actionDelete
      : conflict.proposedBaseRevision === null
        ? SYNC_CONFLICTS_STRINGS.actionCreate
        : SYNC_CONFLICTS_STRINGS.actionEdit,
  };
}

export function presentSyncConflicts(
  conflicts: readonly SyncConflictRecord[],
): PresentedSyncConflict[] {
  return conflicts.flatMap(conflict => {
    const presented = presentSyncConflict(conflict);
    return presented ? [presented] : [];
  });
}

function presentFailedSyncAction(action: SyncOutboxActionRecord): PresentedFailedAction {
  return {
    actionId: action.actionId,
    warningTitle: SYNC_CONFLICTS_STRINGS.failedActionSavedNote,
    warningMessage:
      action.lastErrorMessage || action.lastErrorCode || SYNC_CONFLICTS_STRINGS.resolveError,
  };
}

export function presentFailedSyncActions(
  actions: readonly SyncOutboxActionRecord[],
): PresentedFailedAction[] {
  return actions.map(presentFailedSyncAction);
}
