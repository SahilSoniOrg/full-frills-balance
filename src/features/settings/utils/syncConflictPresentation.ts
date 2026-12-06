import { SYNC_CONFLICTS_STRINGS } from '@/src/constants/copy/domains/syncConflictsStrings';
import type { SyncConflictReason, SyncWriteBundle } from '@/src/domain/sync/writeBundle';
import {
  isConflictEligibleEntityType,
  SYNC_CONFLICT_ENTITY_CAPABILITIES,
  type SyncConflictEntityType,
} from '@/src/services/sync/conflictEntityTypes';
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
  /** Keep mine cannot rewrite a diverged planned-occurrence identity; cloud must win. */
  supportsKeepMine: boolean;
  acceptedRevision: number;
  proposedBaseRevision: number | null;
  proposedActionLabel: string;
}

function getEntity(bundle: SyncWriteBundle, type: SyncConflictEntityType, id: string) {
  const e = bundle.entities;
  switch (type) {
    case 'workplace':
      return e.workplace;
    case 'workplace_settings':
      return e.workplaceSettings;
    case 'account':
      return e.accounts?.find(row => row.id === id);
    case 'account_matcher':
      return e.accountMatchers?.find(row => row.id === id);
    case 'budget':
      return e.budgets?.find(row => row.id === id);
    case 'planned_payment':
      return e.plannedPayments?.find(row => row.id === id);
    case 'journal':
      return e.journals?.find(row => row.id === id);
    case 'person':
      return e.people?.find(row => row.id === id);
    case 'person_account':
      return e.personAccounts?.find(row => row.id === id);
    case 'inbox_record':
      return e.inboxRecords?.find(row => row.id === id);
  }
}

function deleted(bundle: SyncWriteBundle, type: SyncConflictEntityType, id: string) {
  const row = getEntity(bundle, type, id);
  return Boolean(
    (row && 'deletedAt' in row && row.deletedAt !== null) ||
    bundle.tombstones.some(tombstone => tombstone.entityType === type && tombstone.entityId === id),
  );
}

function title(row: ReturnType<typeof getEntity>): string | undefined {
  if (!row) return undefined;
  if ('name' in row) return row.name.trim();
  if ('description' in row) return row.description?.trim();
  if ('parsedMerchant' in row) return row.parsedMerchant?.trim();
  if ('conditionsKey' in row) return row.conditionsKey.trim();
  return undefined;
}

export function presentSyncConflict(conflict: SyncConflictRecord): PresentedSyncConflict | null {
  const { entityType, entityId, acceptedState, conflictReason } = conflict;
  if (!isConflictEligibleEntityType(entityType)) return null;
  const local = conflict.proposedAction.bundle;
  const entityLabel = SYNC_CONFLICTS_STRINGS.entityLabels[entityType];
  const reasonCopy = SYNC_CONFLICTS_STRINGS.reasonLabels[conflictReason];
  const shortId = entityId.length <= 12 ? entityId : `${entityId.slice(0, 8)}…`;
  const recordTitle =
    entityType === 'workplace_settings'
      ? entityLabel
      : title(getEntity(local, entityType, entityId)) ||
        title(getEntity(acceptedState, entityType, entityId)) ||
        `${entityLabel} ${shortId}`;
  return {
    conflictId: conflict.conflictId,
    entityType,
    entityLabel,
    recordTitle,
    conflictReason,
    reasonBadge: reasonCopy.badge,
    reasonDetail: reasonCopy.detail,
    isCloudDeleted:
      conflictReason === 'accepted_deletion' || deleted(acceptedState, entityType, entityId),
    supportsDeletionReinstatement:
      SYNC_CONFLICT_ENTITY_CAPABILITIES[entityType].supportsDeletionReinstatement,
    supportsKeepMine: conflictReason !== 'planned_occurrence_diverged',
    acceptedRevision: conflict.acceptedRevision,
    proposedBaseRevision: conflict.proposedBaseRevision,
    proposedActionLabel: deleted(local, entityType, entityId)
      ? 'Delete'
      : conflict.proposedBaseRevision === null
        ? 'Create'
        : 'Edit',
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
