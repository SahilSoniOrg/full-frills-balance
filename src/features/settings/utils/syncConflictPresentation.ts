import { hasRecoveryActivity } from '@/src/domain/sync/recoveryGroup';
import { SYNC_CONFLICTS_STRINGS } from '@/src/constants/copy/domains/syncConflictsStrings';
import { SYNC_RECORD_PAYLOAD_SCHEMAS } from '@/src/domain/sync/records';
import { conflictScopeFingerprint } from '@/src/services/sync/WorkplaceConflictResolutionService';
import { splitRecordKey, type SyncRecordEntityType } from '@/src/domain/sync/keys';
import type { SyncOutboxActionRecord } from '@/src/domain/sync/outboxState';
import type { SyncConflictRecord } from '@/src/services/sync';

type SyncConflictEntityType = SyncRecordEntityType;

export interface ConflictFieldDiff {
  label: string;
  cloudValue: string;
  localValue: string;
}

export interface PresentedSyncConflict {
  conflictId: string;
  entityType: SyncConflictEntityType;
  entityLabel: string;
  recordTitle: string;
  conflictReason: SyncConflictRecord['conflictReason'];
  recovery?: boolean;
  groupSize?: number;
  applyTogether?: boolean;
  reasonBadge: string;
  reasonDetail: string;
  isCloudDeleted: boolean;
  isLocalDeleted: boolean;
  supportsKeepMine: boolean;
  acceptedRevision: number;
  proposedBaseRevision: number | null;
  proposedActionLabel: string;
  fields: ConflictFieldDiff[];
  reviewable: boolean;
  scopeFingerprint: string;
  scopeDetails: string[];
}

export interface PresentedFailedAction {
  actionId: string;
  entityLabel: string;
  recordTitle: string;
  extraRecordCount: number;
  warningTitle: string;
  warningMessage: string;
  records: string[];
  repairTargets: {
    entityType: 'journal' | 'person' | 'planned_payment';
    entityId: string;
    label: string;
  }[];
  hasUnsupportedRepair: boolean;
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

function fieldLabel(key: string): string {
  const labels: Record<string, string> = {
    totalAmount: 'Total amount',
    originalAmount: 'Original amount',
    currencyCode: 'Currency',
    defaultCurrencyCode: 'Default currency',
    journalDate: 'Date',
    transactionType: 'Type',
    accountId: 'Account reference',
    fromAccountId: 'From account reference',
    toAccountId: 'To account reference',
    personId: 'Person reference',
  };
  return (
    labels[key] ?? key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/^./, c => c.toUpperCase())
  );
}

function formatValue(value: unknown, key = '', currency?: unknown): string {
  if (value === null || value === undefined || value === '')
    return SYNC_CONFLICTS_STRINGS.valueEmpty;
  if (typeof value === 'boolean')
    return value ? SYNC_CONFLICTS_STRINGS.valueYes : SYNC_CONFLICTS_STRINGS.valueNo;
  if (typeof value === 'string' && /json$/i.test(key)) {
    try {
      return formatValue(JSON.parse(value));
    } catch {
      return value;
    }
  }
  if (Array.isArray(value))
    return value.length
      ? value.map(item => formatValue(item)).join('\n')
      : SYNC_CONFLICTS_STRINGS.valueEmpty;
  if (typeof value === 'object') {
    const object = value as Record<string, unknown>;
    return Object.entries(object)
      .map(([name, item]) => `${fieldLabel(name)}: ${formatValue(item, name, object.currencyCode)}`)
      .join(' · ');
  }
  if (typeof value === 'number' && /amount$/i.test(key) && typeof currency === 'string') {
    return `${currency} ${value}`;
  }
  if (typeof value === 'number' && /date$/i.test(key)) {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) return date.toLocaleString();
  }
  return String(value);
}

function hasUnreviewedFields(input: unknown, parsed: unknown): boolean {
  if (Array.isArray(input)) {
    return (
      !Array.isArray(parsed) ||
      input.some((value, index) => hasUnreviewedFields(value, parsed[index]))
    );
  }
  if (!input || typeof input !== 'object') return false;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return true;
  return Object.entries(input).some(
    ([key, value]) =>
      !(key in parsed) || hasUnreviewedFields(value, (parsed as Record<string, unknown>)[key]),
  );
}

function validatedPayload(
  entityType: SyncConflictEntityType,
  payload: unknown,
): Record<string, unknown> | null {
  const result = SYNC_RECORD_PAYLOAD_SCHEMAS[entityType].safeParse(payload);
  return result.success && !hasUnreviewedFields(payload, result.data) ? result.data : null;
}

function computeFieldDiffs(
  accepted: Record<string, unknown> | null,
  local: Record<string, unknown> | null,
  cloudDeleted: boolean,
  localDeleted: boolean,
  absent: boolean,
): ConflictFieldDiff[] {
  const fields: ConflictFieldDiff[] = [];
  if (cloudDeleted || localDeleted) {
    fields.push({
      label: SYNC_CONFLICTS_STRINGS.fieldLabels.state,
      cloudValue: absent
        ? SYNC_CONFLICTS_STRINGS.valueAbsent
        : cloudDeleted
          ? SYNC_CONFLICTS_STRINGS.valueDeleted
          : SYNC_CONFLICTS_STRINGS.actionEdit,
      localValue: localDeleted
        ? SYNC_CONFLICTS_STRINGS.valueDeleted
        : SYNC_CONFLICTS_STRINGS.actionEdit,
    });
  }
  for (const key of new Set([...Object.keys(accepted ?? {}), ...Object.keys(local ?? {})])) {
    const cloudValue = formatValue(accepted?.[key], key, accepted?.currencyCode);
    const localValue = formatValue(local?.[key], key, local?.currencyCode);
    if (JSON.stringify(accepted?.[key]) !== JSON.stringify(local?.[key]))
      fields.push({ label: fieldLabel(key), cloudValue, localValue });
  }
  return fields;
}

function describePayload(payload: Record<string, unknown>): string {
  return Object.entries(payload)
    .map(([key, value]) => `${fieldLabel(key)}: ${formatValue(value, key, payload.currencyCode)}`)
    .join('\n');
}

function activitySummary(payload: Record<string, unknown> | null) {
  if (!payload) return null;
  return { action: payload.action, record: payload.entityType, date: payload.timestamp };
}

function describeWrite(write: SyncOutboxActionRecord['writes'][number]): string {
  const { entityType, entityId } = splitRecordKey(write.recordKey);
  const label = SYNC_CONFLICTS_STRINGS.entityLabels[entityType] ?? entityType;
  const payload = write.deleted ? null : validatedPayload(entityType, write.payload);
  if (entityType === 'audit_log')
    return (
      label +
      ' · ' +
      (write.deleted
        ? SYNC_CONFLICTS_STRINGS.actionDelete
        : describePayload(activitySummary(payload) ?? {}))
    );
  const name = title(payload) || `${label} ${entityId}`;
  return `${label} · ${name} · ${write.deleted ? SYNC_CONFLICTS_STRINGS.actionDelete : SYNC_CONFLICTS_STRINGS.actionEdit}\n${write.deleted ? '' : payload ? describePayload(payload) : SYNC_CONFLICTS_STRINGS.reviewUnavailable}`;
}

function presentSyncConflict(
  conflict: SyncConflictRecord,
  conflicts: readonly SyncConflictRecord[],
  actions: readonly SyncOutboxActionRecord[],
): PresentedSyncConflict | null {
  const { entityType, entityId } = splitRecordKey(conflict.recordKey);
  const conflictEntityType = entityType;
  const reasonCopy =
    SYNC_CONFLICTS_STRINGS.reasonLabels[
      conflict.conflictReason as keyof typeof SYNC_CONFLICTS_STRINGS.reasonLabels
    ];
  const safeReasonCopy = reasonCopy ?? SYNC_CONFLICTS_STRINGS.reasonLabels.invariant_violation;
  const local = conflict.proposed?.payload as Record<string, unknown> | null | undefined;
  const acceptedRaw = readAcceptedPayload(conflict.acceptedPayloadJson);
  const accepted = validatedPayload(conflictEntityType, acceptedRaw);
  const validatedLocal = validatedPayload(conflictEntityType, local);
  const action = actions.find(item => item.actionId === conflict.actionId);
  const related = conflicts.filter(item => item.actionId === conflict.actionId);
  const grouped = hasRecoveryActivity(action);
  if (grouped) {
    const primary = related.find(item => item.entityType !== 'audit_log') ?? related[0];
    if (primary !== conflict) return null;
  }
  const activity = entityType === 'audit_log';
  const entityLabel = SYNC_CONFLICTS_STRINGS.entityLabels[conflictEntityType];
  const shortId = entityId.length <= 12 ? entityId : `${entityId.slice(0, 8)}…`;
  const recordTitle = activity
    ? SYNC_CONFLICTS_STRINGS.activityTitle
    : title(local ?? null) || title(accepted) || `${entityLabel} ${shortId}`;
  const isCloudDeleted = conflict.acceptedDeleted || isDeletedPayload(accepted);
  const isLocalDeleted = conflict.proposed?.deleted === true || isDeletedPayload(local ?? null);
  const reviewable = Boolean(
    action &&
    (!grouped || action.writes.length === related.length) &&
    conflict.proposed &&
    (isCloudDeleted || accepted) &&
    (isLocalDeleted || validatedLocal) &&
    related.every(item => action.writes.some(write => write.recordKey === item.recordKey)) &&
    action.writes.every(
      write =>
        write.deleted ||
        validatedPayload(splitRecordKey(write.recordKey).entityType, write.payload),
    ) &&
    related.every(item => {
      const type = splitRecordKey(item.recordKey).entityType;
      return (
        (item.acceptedDeleted ||
          validatedPayload(type, readAcceptedPayload(item.acceptedPayloadJson))) &&
        item.proposed &&
        (item.proposed.deleted || validatedPayload(type, item.proposed.payload))
      );
    }),
  );
  return {
    conflictId: conflict.conflictId,
    entityType: conflictEntityType,
    entityLabel,
    recordTitle,
    conflictReason: conflict.conflictReason,
    recovery:
      conflict.conflictReason === 'returning_device' ||
      action?.lastErrorCode === 'returning_device',
    groupSize: related.length,
    applyTogether: grouped && related.length > 1,
    reasonBadge: safeReasonCopy.badge,
    reasonDetail: safeReasonCopy.detail,
    isCloudDeleted: isCloudDeleted && conflict.acceptedRevision !== 0,
    isLocalDeleted,
    supportsKeepMine:
      reviewable &&
      !(grouped ? related : [conflict]).some(
        item => item.conflictReason === 'planned_occurrence_diverged',
      ),
    reviewable,
    scopeFingerprint: conflictScopeFingerprint(related, action ? [action] : []),
    scopeDetails: [
      ...related
        .filter(item => item.conflictId !== conflict.conflictId)
        .map(item => {
          const type = splitRecordKey(item.recordKey).entityType;
          if (type === 'audit_log') {
            const summary = (payload: unknown) =>
              describePayload(activitySummary(validatedPayload(type, payload)) ?? {});
            const cloud =
              item.acceptedRevision === 0
                ? SYNC_CONFLICTS_STRINGS.valueAbsent
                : item.acceptedDeleted
                  ? SYNC_CONFLICTS_STRINGS.valueDeleted
                  : summary(readAcceptedPayload(item.acceptedPayloadJson));
            const mine = item.proposed?.deleted
              ? SYNC_CONFLICTS_STRINGS.valueDeleted
              : summary(item.proposed?.payload);
            return `${SYNC_CONFLICTS_STRINGS.entityLabels.audit_log}\n${SYNC_CONFLICTS_STRINGS.cloudVersionLabel}: ${cloud}\n${SYNC_CONFLICTS_STRINGS.localVersionLabel}: ${mine}`;
          }
          const cloud =
            item.acceptedRevision === 0
              ? SYNC_CONFLICTS_STRINGS.valueAbsent
              : item.acceptedDeleted
                ? SYNC_CONFLICTS_STRINGS.valueDeleted
                : describePayload(
                    validatedPayload(type, readAcceptedPayload(item.acceptedPayloadJson)) ?? {},
                  );
          const mine = item.proposed?.deleted
            ? SYNC_CONFLICTS_STRINGS.valueDeleted
            : describePayload(validatedPayload(type, item.proposed?.payload) ?? {});
          return `${SYNC_CONFLICTS_STRINGS.relatedConflictLabel}: ${SYNC_CONFLICTS_STRINGS.entityLabels[type]} · ${item.entityId}\n${SYNC_CONFLICTS_STRINGS.cloudVersionLabel}: ${cloud}\n${SYNC_CONFLICTS_STRINGS.localVersionLabel}: ${mine}`;
        }),
      ...(grouped ? [] : (action?.writes.map(describeWrite) ?? [])),
    ],
    acceptedRevision: conflict.acceptedRevision,
    proposedBaseRevision: conflict.proposedBaseRevision,
    proposedActionLabel: isLocalDeleted
      ? SYNC_CONFLICTS_STRINGS.actionDelete
      : conflict.proposedBaseRevision === null
        ? SYNC_CONFLICTS_STRINGS.actionCreate
        : SYNC_CONFLICTS_STRINGS.actionEdit,
    fields: computeFieldDiffs(
      activity ? activitySummary(accepted) : accepted,
      activity ? activitySummary(validatedLocal) : validatedLocal,
      isCloudDeleted,
      isLocalDeleted,
      conflict.acceptedRevision === 0,
    ),
  };
}

export function presentSyncConflicts(
  conflicts: readonly SyncConflictRecord[],
  actions: readonly SyncOutboxActionRecord[] = [],
): PresentedSyncConflict[] {
  return conflicts.flatMap(conflict => {
    const presented = presentSyncConflict(conflict, conflicts, actions);
    return presented ? [presented] : [];
  });
}

function presentFailedSyncAction(action: SyncOutboxActionRecord): PresentedFailedAction {
  const primaryWrite = action.writes[0];
  let entityLabel: string = SYNC_CONFLICTS_STRINGS.failedActionsTitle;
  let recordTitle = action.actionId.slice(0, 8);
  if (primaryWrite) {
    const { entityType, entityId } = splitRecordKey(primaryWrite.recordKey);
    const knownLabel =
      SYNC_CONFLICTS_STRINGS.entityLabels[
        entityType as keyof typeof SYNC_CONFLICTS_STRINGS.entityLabels
      ];
    if (knownLabel) entityLabel = knownLabel;
    const payload = (primaryWrite.payload ?? null) as Record<string, unknown> | null;
    const shortId = entityId.length <= 12 ? entityId : `${entityId.slice(0, 8)}…`;
    recordTitle = title(payload) || `${entityLabel} ${shortId}`;
  }
  return {
    actionId: action.actionId,
    records: action.writes.map(describeWrite),
    repairTargets: action.writes.flatMap(write => {
      const { entityType, entityId } = splitRecordKey(write.recordKey);
      if (
        write.deleted ||
        !validatedPayload(entityType, write.payload) ||
        (write.payload as Record<string, unknown>)?.deletedAt != null
      )
        return [];
      if (entityType !== 'journal' && entityType !== 'person' && entityType !== 'planned_payment')
        return [];
      const payload = write.payload as Record<string, unknown>;
      return [
        {
          entityType,
          entityId,
          label: title(payload) || SYNC_CONFLICTS_STRINGS.entityLabels[entityType],
        },
      ];
    }),
    hasUnsupportedRepair: action.writes.some(write => {
      const { entityType } = splitRecordKey(write.recordKey);
      return (
        write.deleted ||
        !validatedPayload(entityType, write.payload) ||
        (write.payload as Record<string, unknown>)?.deletedAt != null ||
        (entityType !== 'journal' && entityType !== 'person' && entityType !== 'planned_payment')
      );
    }),
    entityLabel,
    recordTitle,
    extraRecordCount: Math.max(0, action.writes.length - 1),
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
