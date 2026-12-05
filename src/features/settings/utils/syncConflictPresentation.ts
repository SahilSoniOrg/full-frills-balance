import { SYNC_CONFLICTS_STRINGS } from '@/src/constants/copy/domains/syncConflictsStrings';
import {
  isConflictEligibleEntityType,
  SYNC_CONFLICT_ENTITY_CAPABILITIES,
  type SyncConflictEntityType,
} from '@/src/services/sync/conflictEntityTypes';
import type { SyncConflictReason } from '@/src/services/sync/contracts';
import { isExcludedRawSyncKey } from '@/src/services/sync/journalSyncPayload';
import { splitSyncAggregateKey, type SyncActionKind } from '@/src/services/sync/outboxContracts';
import type {
  InvalidatedDependentAction,
  SyncConflictRecord,
} from '@/src/services/sync/WorkplaceConflictResolutionService';

export interface ConflictFieldComparison {
  key: string;
  label: string;
  cloudValue: string;
  localValue: string;
  changed: boolean;
}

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
  acceptedAtLabel: string;
  proposedActionLabel: string;
  comparisons: ConflictFieldComparison[];
}

export interface PresentedInvalidatedAction {
  actionId: string;
  shortActionId: string;
  missingEntityLabel: string;
  missingRecordRef: string;
  errorCode: string;
  explanation: string;
}

type UnknownRecord = Record<string, unknown>;

const UNSET_VALUE = '—';

/** Keys that should never render in conflict UI (secrets / bulky blobs). */
const HIDDEN_COMPARE_KEYS = new Set([
  'metadataJson',
  'definitionJson',
  'changes',
  'rawBody',
  'rawSmsBody',
  'id',
  'workplaceId',
  'createdAt',
  'updatedAt',
]);

const ENTITY_LOOKUP: Record<
  SyncConflictEntityType,
  { singular: string; plural: string; titleKeys: string[] }
> = {
  workplace: { singular: 'workplace', plural: 'workplaces', titleKeys: ['name'] },
  workplace_settings: {
    singular: 'workplaceSettings',
    plural: 'workplaceSettings',
    titleKeys: [],
  },
  account: { singular: 'account', plural: 'accounts', titleKeys: ['name'] },
  account_matcher: {
    singular: 'accountMatcher',
    plural: 'accountMatchers',
    titleKeys: ['conditionsKey'],
  },
  budget: { singular: 'budget', plural: 'budgets', titleKeys: ['name'] },
  planned_payment: {
    singular: 'plannedPayment',
    plural: 'plannedPayments',
    titleKeys: ['name'],
  },
  journal: { singular: 'journal', plural: 'journals', titleKeys: ['description'] },
  person: { singular: 'person', plural: 'people', titleKeys: ['name'] },
  person_account: {
    singular: 'personAccount',
    plural: 'personAccounts',
    titleKeys: ['personId', 'accountId'],
  },
  inbox_record: {
    singular: 'inboxRecord',
    plural: 'inboxRecords',
    titleKeys: ['parsedMerchant'],
  },
};

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function shortRef(id: string): string {
  return id.length <= 12 ? id : `${id.slice(0, 8)}…`;
}

function formatDateMs(ms: unknown): string {
  const num = asNumber(ms);
  if (num === null) return UNSET_VALUE;
  try {
    return new Date(num).toISOString().slice(0, 10);
  } catch {
    return UNSET_VALUE;
  }
}

function formatEnumLabel(value: unknown): string {
  const raw = asString(value);
  if (!raw) return UNSET_VALUE;
  return raw
    .toLowerCase()
    .split('_')
    .map(part => (part.length > 0 ? part[0].toUpperCase() + part.slice(1) : ''))
    .join(' ');
}

function formatActionKindLabel(kind: SyncActionKind): string {
  const labels: Partial<Record<SyncActionKind, string>> = {
    'workplace.publish': 'Publish space',
    'workplace.update': 'Update space details',
    'workplace_settings.update': 'Update space settings',
    'account.upsert': 'Update account',
    'account.tree_update': 'Reorder accounts',
    'account.delete': 'Delete account',
    'account.recover': 'Restore account',
    'account.merge': 'Merge accounts',
    'account_matcher.upsert': 'Update account matcher',
    'account_matcher.delete': 'Delete account matcher',
    'budget.upsert': 'Update budget',
    'budget.delete': 'Delete budget',
    'planned_payment.upsert': 'Update planned payment',
    'planned_payment.delete': 'Delete planned payment',
    'planned_payment.occurrence_settle': 'Settle scheduled occurrence',
    'journal.upsert': 'Update transaction',
    'journal.reverse': 'Reverse transaction',
    'journal.merge': 'Merge transactions',
    'journal.plan_attach': 'Link to planned payment',
    'journal.undo_plan_attach': 'Unlink from planned payment',
    'journal.delete': 'Delete transaction',
    'journal.recover': 'Restore transaction',
    'journal.status_update': 'Update transaction status',
    'person.upsert': 'Update person',
    'person.create_linked': 'Create linked person',
    'person_account.link': 'Link person account',
    'person_account.unlink': 'Unlink person account',
    'inbox_record.upsert': 'Update inbox record',
    'audit.append': 'Append audit log',
  };
  return labels[kind] ?? 'Local edit';
}

function extractProposedPayload(proposedAction: unknown): UnknownRecord {
  if (!isRecord(proposedAction)) return {};
  return isRecord(proposedAction.payload) ? proposedAction.payload : {};
}

function findEntityInContainer(
  container: UnknownRecord,
  singularKey: string,
  pluralKey: string,
  entityId: string,
): UnknownRecord | null {
  const single = container[singularKey];
  if (isRecord(single)) return single;
  const list = container[pluralKey];
  if (Array.isArray(list)) {
    const match = list.find(item => isRecord(item) && item.id === entityId);
    if (isRecord(match)) return match;
  }
  return null;
}

function isRecordDeleted(container: UnknownRecord, entity: UnknownRecord | null): boolean {
  if (container.deleted === true) return true;
  if (isRecord(container.tombstone)) return true;
  if (entity && entity.deletedAt !== null && entity.deletedAt !== undefined) return true;
  return false;
}

function isLocalDeletionAction(
  kind: SyncActionKind,
  payload: UnknownRecord,
  entity: UnknownRecord | null,
): boolean {
  if (
    kind === 'account.delete' ||
    kind === 'account_matcher.delete' ||
    kind === 'budget.delete' ||
    kind === 'planned_payment.delete' ||
    kind === 'journal.delete' ||
    kind === 'person_account.unlink'
  ) {
    return true;
  }
  return isRecordDeleted(payload, entity);
}

function formatCompareValue(value: unknown): string {
  if (value === null || value === undefined) return UNSET_VALUE;
  if (typeof value === 'string') return value.length > 0 ? value : UNSET_VALUE;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return `${value.length} items`;
  return 'object';
}

function labelForKey(key: string): string {
  return key
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, ch => ch.toUpperCase());
}

function shouldCompareKey(key: string): boolean {
  if (HIDDEN_COMPARE_KEYS.has(key)) return false;
  if (isExcludedRawSyncKey(key)) return false;
  if (/json$/i.test(key)) return false;
  return true;
}

/** ponytail: walk the two entity payloads and list keys that differ. */
function diffRecords(
  cloud: UnknownRecord | null,
  local: UnknownRecord | null,
): ConflictFieldComparison[] {
  const keys = new Set<string>([...Object.keys(cloud ?? {}), ...Object.keys(local ?? {})]);
  const comparisons: ConflictFieldComparison[] = [];
  for (const key of [...keys].sort()) {
    if (!shouldCompareKey(key)) continue;
    const cloudValue = formatCompareValue(cloud?.[key]);
    const localValue = formatCompareValue(local?.[key]);
    if (cloudValue === UNSET_VALUE && localValue === UNSET_VALUE) continue;
    if (cloudValue === localValue) continue;
    comparisons.push({
      key,
      label: labelForKey(key),
      cloudValue,
      localValue,
      changed: true,
    });
  }
  return comparisons;
}

function titleFromEntity(
  entityType: SyncConflictEntityType,
  local: UnknownRecord | null,
  cloud: UnknownRecord | null,
  entityId: string,
): string {
  const keys = ENTITY_LOOKUP[entityType].titleKeys;
  for (const key of keys) {
    const value = asString(local?.[key]) ?? asString(cloud?.[key]);
    if (value) return value;
  }
  return `${SYNC_CONFLICTS_STRINGS.entityLabels[entityType]} ${shortRef(entityId)}`;
}

function buildEntityPresentation(
  entityType: SyncConflictEntityType,
  conflict: SyncConflictRecord,
  accepted: UnknownRecord,
  payload: UnknownRecord,
): {
  recordTitle: string;
  isCloudDeleted: boolean;
  comparisons: ConflictFieldComparison[];
} {
  const lookup = ENTITY_LOOKUP[entityType];
  const cloud =
    entityType === 'workplace_settings'
      ? isRecord(accepted.workplaceSettings)
        ? accepted.workplaceSettings
        : null
      : findEntityInContainer(accepted, lookup.singular, lookup.plural, conflict.entityId);
  const local =
    entityType === 'workplace_settings'
      ? isRecord(payload.workplaceSettings)
        ? payload.workplaceSettings
        : null
      : findEntityInContainer(payload, lookup.singular, lookup.plural, conflict.entityId);

  const isCloudDeleted =
    conflict.conflictReason === 'accepted_deletion' || isRecordDeleted(accepted, cloud);
  const isLocalDeleted = isLocalDeletionAction(conflict.proposedActionKind, payload, local);
  const comparisons = diffRecords(cloud, local);

  if (isCloudDeleted || isLocalDeleted) {
    comparisons.unshift({
      key: 'recordState',
      label: 'Status',
      cloudValue: isCloudDeleted ? SYNC_CONFLICTS_STRINGS.cloudDeletedBadge : 'Active',
      localValue: isLocalDeleted
        ? `Delete ${SYNC_CONFLICTS_STRINGS.entityLabels[entityType].toLowerCase()}`
        : `Keep / reinstate ${SYNC_CONFLICTS_STRINGS.entityLabels[entityType].toLowerCase()}`,
      changed: true,
    });
  }

  return {
    recordTitle:
      entityType === 'workplace_settings'
        ? SYNC_CONFLICTS_STRINGS.entityLabels.workplace_settings
        : titleFromEntity(entityType, local, cloud, conflict.entityId),
    isCloudDeleted,
    comparisons,
  };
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
  const { recordTitle, isCloudDeleted, comparisons } = buildEntityPresentation(
    entityType,
    conflict,
    accepted,
    payload,
  );

  const proposedActionLabel = formatActionKindLabel(conflict.proposedActionKind);

  if (comparisons.length === 0) {
    comparisons.push({
      key: 'summary',
      label: 'Change summary',
      cloudValue: isCloudDeleted
        ? SYNC_CONFLICTS_STRINGS.cloudDeletedBadge
        : SYNC_CONFLICTS_STRINGS.revisionLabel(conflict.acceptedRevision),
      localValue: proposedActionLabel,
      changed: true,
    });
  }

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
    acceptedAtLabel: formatDateMs(conflict.acceptedAt),
    proposedActionLabel,
    comparisons,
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

export function presentInvalidatedDependentAction(
  item: InvalidatedDependentAction,
): PresentedInvalidatedAction {
  const { entityType, entityId } = splitSyncAggregateKey(item.missingDependency);
  const entityLabel = isConflictEligibleEntityType(entityType)
    ? SYNC_CONFLICTS_STRINGS.entityLabels[entityType]
    : formatEnumLabel(entityType);
  const missingRecordRef = shortRef(entityId);
  const shortActionId = shortRef(item.actionId);

  const explanation =
    item.errorCode === 'DEPENDENCY_MISSING_AFTER_RESOLUTION'
      ? `Pending edit ${shortActionId} is blocked because the required ${entityLabel.toLowerCase()} (${missingRecordRef}) no longer exists after conflict resolution.`
      : item.errorMessage;

  return {
    actionId: item.actionId,
    shortActionId,
    missingEntityLabel: entityLabel,
    missingRecordRef,
    errorCode: item.errorCode,
    explanation,
  };
}
