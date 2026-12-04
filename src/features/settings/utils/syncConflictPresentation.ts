import { SYNC_CONFLICTS_STRINGS } from '@/src/constants/copy/domains/syncConflictsStrings';
import {
  isConflictEligibleEntityType,
  SYNC_CONFLICT_ENTITY_OPERATIONS,
  type SyncConflictEntityType,
} from '@/src/services/sync/conflictEntityOperations';
import type { SyncConflictReason } from '@/src/services/sync/contracts';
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

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function asBoolean(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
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

function formatAmount(amount: unknown, currencyCode: unknown): string {
  const num = asNumber(amount);
  if (num === null) return UNSET_VALUE;
  const code = asString(currencyCode);
  const formatted = Number.isInteger(num) ? String(num) : num.toFixed(2);
  return code ? `${code} ${formatted}` : formatted;
}

function formatBool(value: unknown, trueLabel = 'On', falseLabel = 'Off'): string {
  const bool = asBoolean(value);
  if (bool === null) return UNSET_VALUE;
  return bool ? trueLabel : falseLabel;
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

function formatRecurrence(intervalN: unknown, intervalType: unknown): string {
  const n = asNumber(intervalN);
  const type = asString(intervalType);
  if (n === null && !type) return UNSET_VALUE;
  const unit = type ? type.toLowerCase() : 'period';
  if (n === null || n === 1) return `Every ${unit}`;
  return `Every ${n} ${unit}s`;
}

function formatActionKindLabel(kind: SyncActionKind): string {
  const labels: Record<SyncActionKind, string> = {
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

function pushComparison(
  list: ConflictFieldComparison[],
  key: string,
  label: string,
  cloudValue: string,
  localValue: string,
): void {
  if (cloudValue === UNSET_VALUE && localValue === UNSET_VALUE) return;
  list.push({
    key,
    label,
    cloudValue,
    localValue,
    changed: cloudValue !== localValue,
  });
}

function summarizeMatcherDefinition(definitionJson: unknown): string {
  const raw = asString(definitionJson);
  if (!raw) return UNSET_VALUE;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return UNSET_VALUE;
    const parts: string[] = [];
    const flow = asString(parsed.flow);
    if (flow) parts.push(`Flow: ${formatEnumLabel(flow)}`);
    if (isRecord(parsed.sender) && asString(parsed.sender.pattern)) {
      parts.push(`Sender rule set`);
    }
    if (isRecord(parsed.body) && asString(parsed.body.pattern)) {
      parts.push(`Body rule set`);
    }
    return parts.length > 0 ? parts.join(' · ') : 'Custom rule';
  } catch {
    return 'Custom rule';
  }
}

function countActiveLines(container: UnknownRecord, journalId: string): number | null {
  const tx = container.transactions;
  if (!Array.isArray(tx)) return null;
  return tx.filter(
    item =>
      isRecord(item) &&
      (item.journalId === undefined || item.journalId === journalId) &&
      (item.deletedAt === null || item.deletedAt === undefined),
  ).length;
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
  const comparisons: ConflictFieldComparison[] = [];
  const entityId = conflict.entityId;

  switch (entityType) {
    case 'workplace': {
      const cloud = findEntityInContainer(accepted, 'workplace', 'workplaces', entityId);
      const local = findEntityInContainer(payload, 'workplace', 'workplaces', entityId);
      const isCloudDeleted = isRecordDeleted(accepted, cloud);
      const recordTitle =
        asString(local?.name) ?? asString(cloud?.name) ?? `Space ${shortRef(entityId)}`;

      pushComparison(
        comparisons,
        'name',
        'Name',
        asString(cloud?.name) ?? UNSET_VALUE,
        asString(local?.name) ?? UNSET_VALUE,
      );
      pushComparison(
        comparisons,
        'currency',
        'Default currency',
        asString(cloud?.defaultCurrencyCode) ?? UNSET_VALUE,
        asString(local?.defaultCurrencyCode) ?? UNSET_VALUE,
      );
      pushComparison(
        comparisons,
        'icon',
        'Icon',
        formatEnumLabel(cloud?.icon),
        formatEnumLabel(local?.icon),
      );
      return { recordTitle, isCloudDeleted, comparisons };
    }

    case 'workplace_settings': {
      const cloud = isRecord(accepted.workplaceSettings) ? accepted.workplaceSettings : null;
      const local = isRecord(payload.workplaceSettings) ? payload.workplaceSettings : null;
      const cloudDays = asNumber(cloud?.safeToSpendDays);
      const localDays = asNumber(local?.safeToSpendDays);
      pushComparison(
        comparisons,
        'safeToSpendDays',
        'Safe to Spend horizon',
        cloudDays !== null ? `${cloudDays} days` : UNSET_VALUE,
        localDays !== null ? `${localDays} days` : UNSET_VALUE,
      );
      pushComparison(
        comparisons,
        'autoSettlePeopleBalances',
        'Auto-settle People balances',
        formatBool(cloud?.autoSettlePeopleBalances),
        formatBool(local?.autoSettlePeopleBalances),
      );
      const cloudCapture = isRecord(cloud?.automaticTransactionCapture)
        ? cloud.automaticTransactionCapture
        : null;
      const localCapture = isRecord(local?.automaticTransactionCapture)
        ? local.automaticTransactionCapture
        : null;
      pushComparison(
        comparisons,
        'automaticCapture',
        'Automatic capture',
        formatBool(cloudCapture?.enabled),
        formatBool(localCapture?.enabled),
      );
      const cloudDefaults = Array.isArray(cloud?.captureCategoryDefaults)
        ? `${cloud.captureCategoryDefaults.length} saved`
        : UNSET_VALUE;
      const localDefaults = Array.isArray(local?.captureCategoryDefaults)
        ? `${local.captureCategoryDefaults.length} saved`
        : UNSET_VALUE;
      pushComparison(
        comparisons,
        'captureCategoryDefaults',
        'Category defaults',
        cloudDefaults,
        localDefaults,
      );
      return {
        recordTitle: SYNC_CONFLICTS_STRINGS.entityLabels.workplace_settings,
        isCloudDeleted: false,
        comparisons,
      };
    }

    case 'account': {
      const cloud = findEntityInContainer(accepted, 'account', 'accounts', entityId);
      const local = findEntityInContainer(payload, 'account', 'accounts', entityId);
      const isCloudDeleted =
        conflict.conflictReason === 'accepted_deletion' || isRecordDeleted(accepted, cloud);
      const isLocalDeleted = isLocalDeletionAction(conflict.proposedActionKind, payload, local);
      const recordTitle =
        asString(local?.name) ?? asString(cloud?.name) ?? `Account ${shortRef(entityId)}`;

      if (isCloudDeleted || isLocalDeleted) {
        pushComparison(
          comparisons,
          'status',
          'Status',
          isCloudDeleted ? SYNC_CONFLICTS_STRINGS.cloudDeletedBadge : 'Active',
          isLocalDeleted ? 'Delete account' : 'Keep / edit account',
        );
      }
      pushComparison(
        comparisons,
        'name',
        'Name',
        isCloudDeleted ? 'Deleted' : (asString(cloud?.name) ?? UNSET_VALUE),
        asString(local?.name) ?? UNSET_VALUE,
      );
      pushComparison(
        comparisons,
        'type',
        'Type',
        isCloudDeleted ? 'Deleted' : formatEnumLabel(cloud?.accountType),
        formatEnumLabel(local?.accountType),
      );
      pushComparison(
        comparisons,
        'currency',
        'Currency',
        isCloudDeleted ? 'Deleted' : (asString(cloud?.currencyCode) ?? UNSET_VALUE),
        asString(local?.currencyCode) ?? UNSET_VALUE,
      );
      pushComparison(
        comparisons,
        'description',
        'Description',
        isCloudDeleted ? 'Deleted' : (asString(cloud?.description) ?? UNSET_VALUE),
        asString(local?.description) ?? UNSET_VALUE,
      );
      return { recordTitle, isCloudDeleted, comparisons };
    }

    case 'account_matcher': {
      const cloud = findEntityInContainer(accepted, 'accountMatcher', 'accountMatchers', entityId);
      const local = findEntityInContainer(payload, 'accountMatcher', 'accountMatchers', entityId);
      const isCloudDeleted =
        conflict.conflictReason === 'accepted_deletion' || isRecordDeleted(accepted, cloud);
      const isLocalDeleted = isLocalDeletionAction(conflict.proposedActionKind, payload, local);
      const tombSummary = isRecord(payload.tombstone)
        ? asString(payload.tombstone.lastKnownSummary)
        : null;
      const recordTitle = tombSummary ?? `Matcher ${shortRef(entityId)}`;

      pushComparison(
        comparisons,
        'state',
        'Status',
        isCloudDeleted
          ? SYNC_CONFLICTS_STRINGS.cloudDeletedBadge
          : formatBool(cloud?.isEnabled, 'Enabled', 'Disabled'),
        isLocalDeleted ? 'Delete matcher' : formatBool(local?.isEnabled, 'Enabled', 'Disabled'),
      );
      pushComparison(
        comparisons,
        'rule',
        'Rule',
        isCloudDeleted ? 'Deleted' : summarizeMatcherDefinition(cloud?.definitionJson),
        isLocalDeleted ? 'Deleted' : summarizeMatcherDefinition(local?.definitionJson),
      );
      pushComparison(
        comparisons,
        'provenance',
        'Source',
        isCloudDeleted ? 'Deleted' : formatEnumLabel(cloud?.provenance),
        isLocalDeleted ? 'Deleted' : formatEnumLabel(local?.provenance),
      );
      return { recordTitle, isCloudDeleted, comparisons };
    }

    case 'budget': {
      const cloud = findEntityInContainer(accepted, 'budget', 'budgets', entityId);
      const local = findEntityInContainer(payload, 'budget', 'budgets', entityId);
      const isCloudDeleted =
        conflict.conflictReason === 'accepted_deletion' || isRecordDeleted(accepted, cloud);
      const isLocalDeleted = isLocalDeletionAction(conflict.proposedActionKind, payload, local);
      const tombSummary = isRecord(payload.tombstone)
        ? asString(payload.tombstone.lastKnownSummary)
        : null;
      const recordTitle =
        asString(local?.name) ??
        asString(cloud?.name) ??
        tombSummary ??
        `Budget ${shortRef(entityId)}`;

      if (isCloudDeleted || isLocalDeleted) {
        pushComparison(
          comparisons,
          'status',
          'Status',
          isCloudDeleted ? SYNC_CONFLICTS_STRINGS.cloudDeletedBadge : 'Active',
          isLocalDeleted ? 'Delete budget' : 'Keep / edit budget',
        );
      }
      pushComparison(
        comparisons,
        'name',
        'Name',
        isCloudDeleted ? 'Deleted' : (asString(cloud?.name) ?? UNSET_VALUE),
        isLocalDeleted ? 'Deleted' : (asString(local?.name) ?? UNSET_VALUE),
      );
      pushComparison(
        comparisons,
        'amount',
        'Limit',
        isCloudDeleted ? 'Deleted' : formatAmount(cloud?.amount, cloud?.currencyCode),
        isLocalDeleted ? 'Deleted' : formatAmount(local?.amount, local?.currencyCode),
      );
      pushComparison(
        comparisons,
        'period',
        'Cycle',
        isCloudDeleted ? 'Deleted' : formatRecurrence(cloud?.intervalN, cloud?.intervalType),
        isLocalDeleted ? 'Deleted' : formatRecurrence(local?.intervalN, local?.intervalType),
      );
      const cloudScopeCount = Array.isArray(accepted.budgetScopes)
        ? `${accepted.budgetScopes.length} categories`
        : UNSET_VALUE;
      const localScopeCount = Array.isArray(payload.budgetScopes)
        ? `${payload.budgetScopes.length} categories`
        : UNSET_VALUE;
      pushComparison(
        comparisons,
        'scopes',
        'Included categories',
        isCloudDeleted ? 'Deleted' : cloudScopeCount,
        isLocalDeleted ? 'Deleted' : localScopeCount,
      );
      return { recordTitle, isCloudDeleted, comparisons };
    }

    case 'planned_payment': {
      const cloud = findEntityInContainer(accepted, 'plannedPayment', 'plannedPayments', entityId);
      const local = findEntityInContainer(payload, 'plannedPayment', 'plannedPayments', entityId);
      const isCloudDeleted =
        conflict.conflictReason === 'accepted_deletion' || isRecordDeleted(accepted, cloud);
      const isLocalDeleted = isLocalDeletionAction(conflict.proposedActionKind, payload, local);
      const recordTitle =
        asString(local?.name) ?? asString(cloud?.name) ?? `Planned payment ${shortRef(entityId)}`;

      if (isCloudDeleted || isLocalDeleted) {
        pushComparison(
          comparisons,
          'deleted',
          'Record state',
          isCloudDeleted ? SYNC_CONFLICTS_STRINGS.cloudDeletedBadge : 'Active',
          isLocalDeleted ? 'Delete planned payment' : 'Keep / edit planned payment',
        );
      }
      pushComparison(
        comparisons,
        'name',
        'Name',
        isCloudDeleted ? 'Deleted' : (asString(cloud?.name) ?? UNSET_VALUE),
        asString(local?.name) ?? UNSET_VALUE,
      );
      pushComparison(
        comparisons,
        'amount',
        'Amount',
        isCloudDeleted ? 'Deleted' : formatAmount(cloud?.amount, cloud?.currencyCode),
        formatAmount(local?.amount, local?.currencyCode),
      );
      pushComparison(
        comparisons,
        'schedule',
        'Repeat',
        isCloudDeleted ? 'Deleted' : formatRecurrence(cloud?.intervalN, cloud?.intervalType),
        formatRecurrence(local?.intervalN, local?.intervalType),
      );
      pushComparison(
        comparisons,
        'nextOccurrence',
        'Next date',
        isCloudDeleted ? 'Deleted' : formatDateMs(cloud?.nextOccurrence),
        formatDateMs(local?.nextOccurrence),
      );
      pushComparison(
        comparisons,
        'status',
        'Status',
        isCloudDeleted ? 'Deleted' : formatEnumLabel(cloud?.status),
        formatEnumLabel(local?.status),
      );
      return { recordTitle, isCloudDeleted, comparisons };
    }

    case 'journal': {
      const cloud = findEntityInContainer(accepted, 'journal', 'journals', entityId);
      const local = findEntityInContainer(payload, 'journal', 'journals', entityId);
      const isCloudDeleted =
        conflict.conflictReason === 'accepted_deletion' || isRecordDeleted(accepted, cloud);
      const isLocalDeleted = isLocalDeletionAction(conflict.proposedActionKind, payload, local);
      const recordTitle =
        asString(local?.description) ??
        asString(cloud?.description) ??
        `Transaction ${shortRef(entityId)}`;

      if (isCloudDeleted || isLocalDeleted) {
        pushComparison(
          comparisons,
          'recordState',
          'Record state',
          isCloudDeleted
            ? `${SYNC_CONFLICTS_STRINGS.cloudDeletedBadge}${cloud?.deletedAt ? ` (${formatDateMs(cloud.deletedAt)})` : ''}`
            : 'Active',
          isLocalDeleted ? 'Delete transaction' : 'Keep / reinstate transaction',
        );
      }
      pushComparison(
        comparisons,
        'description',
        'Description',
        isCloudDeleted ? 'Deleted' : (asString(cloud?.description) ?? UNSET_VALUE),
        asString(local?.description) ?? UNSET_VALUE,
      );
      pushComparison(
        comparisons,
        'amount',
        'Amount',
        isCloudDeleted ? 'Deleted' : formatAmount(cloud?.totalAmount, cloud?.currencyCode),
        formatAmount(local?.totalAmount, local?.currencyCode),
      );
      pushComparison(
        comparisons,
        'date',
        'Date',
        isCloudDeleted ? 'Deleted' : formatDateMs(cloud?.journalDate),
        formatDateMs(local?.journalDate),
      );
      pushComparison(
        comparisons,
        'status',
        'Status',
        isCloudDeleted ? 'Deleted' : formatEnumLabel(cloud?.status),
        formatEnumLabel(local?.status),
      );
      const cloudLines = countActiveLines(accepted, entityId) ?? asNumber(cloud?.transactionCount);
      const localLines = countActiveLines(payload, entityId) ?? asNumber(local?.transactionCount);
      pushComparison(
        comparisons,
        'lines',
        'Entries',
        isCloudDeleted ? 'Deleted' : cloudLines !== null ? `${cloudLines} lines` : UNSET_VALUE,
        localLines !== null ? `${localLines} lines` : UNSET_VALUE,
      );
      pushComparison(
        comparisons,
        'notes',
        'Notes',
        isCloudDeleted ? 'Deleted' : (asString(cloud?.notes) ?? UNSET_VALUE),
        asString(local?.notes) ?? UNSET_VALUE,
      );
      return { recordTitle, isCloudDeleted, comparisons };
    }

    case 'person': {
      const cloud = findEntityInContainer(accepted, 'person', 'people', entityId);
      const local = findEntityInContainer(payload, 'person', 'people', entityId);
      const isCloudDeleted =
        conflict.conflictReason === 'accepted_deletion' || isRecordDeleted(accepted, cloud);
      const isLocalDeleted = isLocalDeletionAction(conflict.proposedActionKind, payload, local);
      const recordTitle =
        asString(local?.name) ?? asString(cloud?.name) ?? `Person ${shortRef(entityId)}`;

      if (isCloudDeleted || isLocalDeleted) {
        pushComparison(
          comparisons,
          'recordState',
          'Record state',
          isCloudDeleted ? SYNC_CONFLICTS_STRINGS.cloudDeletedBadge : 'Active',
          isLocalDeleted ? 'Delete person' : 'Keep / edit person',
        );
      }
      pushComparison(
        comparisons,
        'name',
        'Name',
        isCloudDeleted ? 'Deleted' : (asString(cloud?.name) ?? UNSET_VALUE),
        asString(local?.name) ?? UNSET_VALUE,
      );
      pushComparison(
        comparisons,
        'email',
        'Email',
        isCloudDeleted ? 'Deleted' : (asString(cloud?.email) ?? UNSET_VALUE),
        asString(local?.email) ?? UNSET_VALUE,
      );
      pushComparison(
        comparisons,
        'phone',
        'Phone',
        isCloudDeleted ? 'Deleted' : (asString(cloud?.phone) ?? UNSET_VALUE),
        asString(local?.phone) ?? UNSET_VALUE,
      );
      pushComparison(
        comparisons,
        'notes',
        'Notes',
        isCloudDeleted ? 'Deleted' : (asString(cloud?.notes) ?? UNSET_VALUE),
        asString(local?.notes) ?? UNSET_VALUE,
      );
      return { recordTitle, isCloudDeleted, comparisons };
    }

    case 'person_account': {
      const cloud = findEntityInContainer(accepted, 'personAccount', 'personAccounts', entityId);
      const local = findEntityInContainer(payload, 'personAccount', 'personAccounts', entityId);
      const isCloudDeleted =
        conflict.conflictReason === 'accepted_deletion' || isRecordDeleted(accepted, cloud);
      const isLocalDeleted = isLocalDeletionAction(conflict.proposedActionKind, payload, local);
      const recordTitle = `Person link ${shortRef(entityId)}`;

      pushComparison(
        comparisons,
        'linkState',
        'Link status',
        isCloudDeleted ? SYNC_CONFLICTS_STRINGS.cloudDeletedBadge : 'Linked',
        isLocalDeleted ? 'Unlink account' : 'Link account',
      );
      pushComparison(
        comparisons,
        'person',
        'Person',
        isCloudDeleted
          ? 'Deleted'
          : asString(cloud?.personId)
            ? shortRef(asString(cloud?.personId)!)
            : UNSET_VALUE,
        asString(local?.personId) ? shortRef(asString(local?.personId)!) : UNSET_VALUE,
      );
      pushComparison(
        comparisons,
        'account',
        'Account',
        isCloudDeleted
          ? 'Deleted'
          : asString(cloud?.accountId)
            ? shortRef(asString(cloud?.accountId)!)
            : UNSET_VALUE,
        asString(local?.accountId) ? shortRef(asString(local?.accountId)!) : UNSET_VALUE,
      );
      return { recordTitle, isCloudDeleted, comparisons };
    }

    case 'inbox_record': {
      const cloud = findEntityInContainer(accepted, 'inboxRecord', 'inboxRecords', entityId);
      const local = findEntityInContainer(payload, 'inboxRecord', 'inboxRecords', entityId);
      const isCloudDeleted = isRecordDeleted(accepted, cloud);
      const recordTitle =
        asString(local?.parsedMerchant) ??
        asString(cloud?.parsedMerchant) ??
        `Inbox record ${shortRef(entityId)}`;

      pushComparison(
        comparisons,
        'processingStatus',
        'Review status',
        formatEnumLabel(cloud?.processingStatus),
        formatEnumLabel(local?.processingStatus),
      );
      pushComparison(
        comparisons,
        'merchant',
        'Merchant',
        asString(cloud?.parsedMerchant) ?? UNSET_VALUE,
        asString(local?.parsedMerchant) ?? UNSET_VALUE,
      );
      pushComparison(
        comparisons,
        'amount',
        'Amount',
        formatAmount(cloud?.parsedAmount, cloud?.parsedCurrencyCode),
        formatAmount(local?.parsedAmount, local?.parsedCurrencyCode),
      );
      pushComparison(
        comparisons,
        'channel',
        'Channel',
        formatEnumLabel(cloud?.channel),
        formatEnumLabel(local?.channel),
      );
      pushComparison(
        comparisons,
        'linked',
        'Linked transaction',
        asString(cloud?.linkedJournalId) ? 'Linked' : cloud ? 'Unlinked' : UNSET_VALUE,
        asString(local?.linkedJournalId) ? 'Linked' : local ? 'Unlinked' : UNSET_VALUE,
      );
      return { recordTitle, isCloudDeleted, comparisons };
    }
  }
}

/**
 * Projects a persisted `SyncConflictRecord` into a safe, allowlisted UI model.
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
  const entityOp = SYNC_CONFLICT_ENTITY_OPERATIONS[entityType];

  return {
    conflictId: conflict.conflictId,
    entityType,
    entityLabel: SYNC_CONFLICTS_STRINGS.entityLabels[entityType],
    recordTitle,
    conflictReason: conflict.conflictReason,
    reasonBadge: reasonCopy.badge,
    reasonDetail: reasonCopy.detail,
    isCloudDeleted,
    supportsDeletionReinstatement: entityOp.supportsDeletionReinstatement,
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
