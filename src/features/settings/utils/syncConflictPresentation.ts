import { SYNC_CONFLICTS_STRINGS } from '@/src/constants/copy/domains/syncConflictsStrings';
import { splitRecordKey, type SyncRecordEntityType } from '@/src/domain/sync/keys';
import type { SyncOutboxActionRecord } from '@/src/domain/sync/outboxState';
import type { SyncConflictRecord } from '@/src/services/sync';

const NON_CONFLICT_ENTITY_TYPES = new Set<SyncRecordEntityType>([
  'workplace_settings',
  'audit_log',
]);

type SyncConflictEntityType = Exclude<
  SyncRecordEntityType,
  'workplace_settings' | 'audit_log'
>;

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
  reasonBadge: string;
  reasonDetail: string;
  isCloudDeleted: boolean;
  isLocalDeleted: boolean;
  supportsKeepMine: boolean;
  acceptedRevision: number;
  proposedBaseRevision: number | null;
  proposedActionLabel: string;
  fields: ConflictFieldDiff[];
}

export interface PresentedFailedAction {
  actionId: string;
  entityLabel: string;
  recordTitle: string;
  extraRecordCount: number;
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

function formatDateValue(value: unknown): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return SYNC_CONFLICTS_STRINGS.valueEmpty;
  try {
    return new Date(value).toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return String(value);
  }
}

function formatScalar(value: unknown): string {
  if (value === null || value === undefined || value === '') {
    return SYNC_CONFLICTS_STRINGS.valueEmpty;
  }
  if (typeof value === 'boolean') {
    return value ? SYNC_CONFLICTS_STRINGS.valueYes : SYNC_CONFLICTS_STRINGS.valueNo;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : SYNC_CONFLICTS_STRINGS.valueEmpty;
  }
  if (typeof value === 'string') {
    return value.trim() || SYNC_CONFLICTS_STRINGS.valueEmpty;
  }
  return SYNC_CONFLICTS_STRINGS.valueEmpty;
}

function formatJournalAmount(payload: Record<string, unknown> | null): string {
  if (!payload) return SYNC_CONFLICTS_STRINGS.valueEmpty;
  if (typeof payload.displayAmount === 'number') {
    const currency = typeof payload.currencyCode === 'string' ? `${payload.currencyCode} ` : '';
    return `${currency}${payload.displayAmount}`;
  }
  if (Array.isArray(payload.transactions)) {
    const debits = payload.transactions
      .filter(
        (tx): tx is Record<string, unknown> =>
          Boolean(tx) && typeof tx === 'object' && (tx as Record<string, unknown>).transactionType === 'DEBIT',
      )
      .reduce((sum, tx) => sum + (typeof tx.amount === 'number' ? tx.amount : 0), 0);
    if (debits > 0) {
      const currency = typeof payload.currencyCode === 'string' ? `${payload.currencyCode} ` : '';
      return `${currency}${debits}`;
    }
    return `${payload.transactions.length} entries`;
  }
  return SYNC_CONFLICTS_STRINGS.valueEmpty;
}

function formatAmountWithCurrency(
  amount: unknown,
  currency: unknown,
): string {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) {
    return SYNC_CONFLICTS_STRINGS.valueEmpty;
  }
  const code = typeof currency === 'string' && currency.trim() ? `${currency.trim()} ` : '';
  return `${code}${amount}`;
}

function addDiff(
  diffs: ConflictFieldDiff[],
  label: string,
  cloudValue: string,
  localValue: string,
): void {
  if (cloudValue !== localValue) {
    diffs.push({ label, cloudValue, localValue });
  }
}

function computeFieldDiffs(
  entityType: SyncConflictEntityType,
  accepted: Record<string, unknown> | null,
  local: Record<string, unknown> | null,
  isCloudDeleted: boolean,
  isLocalDeleted: boolean,
): ConflictFieldDiff[] {
  const labels = SYNC_CONFLICTS_STRINGS.fieldLabels;
  const diffs: ConflictFieldDiff[] = [];

  if (isCloudDeleted || isLocalDeleted) {
    addDiff(
      diffs,
      labels.state,
      isCloudDeleted ? SYNC_CONFLICTS_STRINGS.valueDeleted : SYNC_CONFLICTS_STRINGS.actionEdit,
      isLocalDeleted ? SYNC_CONFLICTS_STRINGS.valueDeleted : SYNC_CONFLICTS_STRINGS.actionEdit,
    );
    return diffs;
  }

  if (!accepted || !local) return diffs;

  switch (entityType) {
    case 'workplace':
      addDiff(diffs, labels.name, formatScalar(accepted.name), formatScalar(local.name));
      addDiff(diffs, labels.icon, formatScalar(accepted.icon), formatScalar(local.icon));
      addDiff(
        diffs,
        labels.currency,
        formatScalar(accepted.defaultCurrencyCode),
        formatScalar(local.defaultCurrencyCode),
      );
      break;
    case 'journal':
      addDiff(diffs, labels.description, formatScalar(accepted.description), formatScalar(local.description));
      addDiff(diffs, labels.amount, formatJournalAmount(accepted), formatJournalAmount(local));
      addDiff(diffs, labels.date, formatDateValue(accepted.journalDate), formatDateValue(local.journalDate));
      addDiff(diffs, labels.status, formatScalar(accepted.status), formatScalar(local.status));
      if (Array.isArray(accepted.transactions) || Array.isArray(local.transactions)) {
        const cloudCount = Array.isArray(accepted.transactions) ? `${accepted.transactions.length}` : '0';
        const localCount = Array.isArray(local.transactions) ? `${local.transactions.length}` : '0';
        addDiff(diffs, labels.entries, cloudCount, localCount);
      }
      break;
    case 'account':
      addDiff(diffs, labels.name, formatScalar(accepted.name), formatScalar(local.name));
      addDiff(diffs, labels.type, formatScalar(accepted.accountType), formatScalar(local.accountType));
      addDiff(diffs, labels.currency, formatScalar(accepted.currencyCode), formatScalar(local.currencyCode));
      addDiff(diffs, labels.archived, formatScalar(Boolean(accepted.isArchived)), formatScalar(Boolean(local.isArchived)));
      addDiff(diffs, labels.notes, formatScalar(accepted.description), formatScalar(local.description));
      break;
    case 'budget':
      addDiff(diffs, labels.name, formatScalar(accepted.name), formatScalar(local.name));
      addDiff(
        diffs,
        labels.limit,
        formatAmountWithCurrency(accepted.amount, accepted.currencyCode),
        formatAmountWithCurrency(local.amount, local.currencyCode),
      );
      addDiff(diffs, labels.schedule, formatScalar(accepted.period), formatScalar(local.period));
      break;
    case 'planned_payment':
      addDiff(diffs, labels.name, formatScalar(accepted.name), formatScalar(local.name));
      addDiff(
        diffs,
        labels.amount,
        formatAmountWithCurrency(accepted.amount, accepted.currencyCode),
        formatAmountWithCurrency(local.amount, local.currencyCode),
      );
      addDiff(diffs, labels.schedule, formatScalar(accepted.intervalType), formatScalar(local.intervalType));
      addDiff(
        diffs,
        labels.nextOccurrence,
        formatDateValue(accepted.nextOccurrence),
        formatDateValue(local.nextOccurrence),
      );
      addDiff(diffs, labels.status, formatScalar(accepted.status), formatScalar(local.status));
      break;
    case 'person':
      addDiff(diffs, labels.name, formatScalar(accepted.name), formatScalar(local.name));
      addDiff(diffs, labels.email, formatScalar(accepted.email), formatScalar(local.email));
      addDiff(diffs, labels.notes, formatScalar(accepted.notes), formatScalar(local.notes));
      break;
    case 'open_item':
      addDiff(diffs, labels.description, formatScalar(accepted.description), formatScalar(local.description));
      addDiff(
        diffs,
        labels.amount,
        formatAmountWithCurrency(accepted.amount, accepted.currencyCode),
        formatAmountWithCurrency(local.amount, local.currencyCode),
      );
      addDiff(diffs, labels.status, formatScalar(accepted.status), formatScalar(local.status));
      break;
    default:
      addDiff(diffs, labels.name, formatScalar(accepted.name), formatScalar(local.name));
      addDiff(diffs, labels.description, formatScalar(accepted.description), formatScalar(local.description));
      break;
  }

  return diffs;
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
  const isCloudDeleted = conflict.acceptedDeleted || isDeletedPayload(accepted);
  const isLocalDeleted = conflict.proposed?.deleted === true || isDeletedPayload(local ?? null);
  return {
    conflictId: conflict.conflictId,
    entityType: conflictEntityType,
    entityLabel,
    recordTitle,
    conflictReason: conflict.conflictReason,
    reasonBadge: reasonCopy.badge,
    reasonDetail: reasonCopy.detail,
    isCloudDeleted,
    isLocalDeleted,
    supportsKeepMine: conflict.conflictReason !== 'planned_occurrence_diverged',
    acceptedRevision: conflict.acceptedRevision,
    proposedBaseRevision: conflict.proposedBaseRevision,
    proposedActionLabel: isLocalDeleted
      ? SYNC_CONFLICTS_STRINGS.actionDelete
      : conflict.proposedBaseRevision === null
        ? SYNC_CONFLICTS_STRINGS.actionCreate
        : SYNC_CONFLICTS_STRINGS.actionEdit,
    fields: computeFieldDiffs(
      conflictEntityType,
      accepted,
      local ?? null,
      isCloudDeleted,
      isLocalDeleted,
    ),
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
