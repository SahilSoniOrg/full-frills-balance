import { asWorkplaceId, type Brand } from '@/src/types/ids';
import {
  formatSyncAggregateKey,
  parseSyncAggregateKey,
  parseSyncActionId,
  parseSyncHardDeleteTombstone,
  type SyncActionId,
  type SyncAggregateKey,
  type SyncAuditEventPayload,
  type SyncBaseRevisions,
  type SyncHardDeleteTombstone,
  type SyncEntityType,
} from './keys';
import * as rows from './rowDecoders';
import type { SyncWorkplaceSnapshotPayload } from './snapshot';
import { SyncContractValidationError } from './validation';

export * from './keys';

export type CloudUserId = Brand<string, 'CloudUserId'>;
export type DeviceEnrollmentId = Brand<string, 'DeviceEnrollmentId'>;

export type SyncEntityRows = Omit<
  SyncWorkplaceSnapshotPayload,
  'auditLogs' | 'transactionInboxRecords'
> & {
  inboxRecords: SyncWorkplaceSnapshotPayload['transactionInboxRecords'];
};

export interface SyncWriteBundle {
  entities: Partial<SyncEntityRows> & {
    clearedAccountMetadataAccountIds?: string[];
    replaceBudgetScopeBudgetIds?: string[];
    removedAccountMetadataIds?: string[];
    removedBudgetScopeIds?: string[];
  };
  tombstones: SyncHardDeleteTombstone[];
}

export interface SyncBeforeImages {
  entities: SyncWriteBundle['entities'];
  created: Partial<Record<keyof SyncEntityRows, string[]>>;
}

export type SyncOccurrenceClaim =
  | {
      kind: 'journal';
      plannedPaymentId: string;
      occurrenceDayMs: number;
      journalId: string;
      advanceCursor: boolean;
    }
  | { kind: 'no_destination'; plannedPaymentId: string; occurrenceDayMs: number };

export interface SyncOccurrenceResolution {
  plannedPaymentId: string;
  occurrenceDayMs: number;
  proposedJournalId: string;
  canonicalJournalId: string;
}

export interface SyncPushAction extends SyncWriteBundle {
  actionId: SyncActionId;
  clientEditedAt: number;
  baseRevisions: SyncBaseRevisions;
  dependencies: SyncAggregateKey[];
  auditEvents: SyncAuditEventPayload[];
  occurrenceClaims?: SyncOccurrenceClaim[];
}

export type SyncConflictReason =
  | 'revision_mismatch'
  | 'accepted_deletion'
  | 'unique_constraint'
  | 'invariant_violation'
  | 'planned_occurrence_diverged';

export interface SyncConflictProposal {
  conflictId: string;
  aggregateKey: SyncAggregateKey;
  conflictReason: SyncConflictReason;
  proposedBaseRevision: number | null;
  acceptedRevision: number;
  acceptedSeq: number;
  acceptedAt: number;
  acceptedByDeviceId: string | null;
  observedAtSeq: number;
  acceptedState: SyncWriteBundle;
}

export type SyncPushActionResult =
  | {
      actionId: SyncActionId;
      status: 'applied' | 'duplicate_idempotent';
      serverSeq: number;
      serverAcceptedAt: number;
      actingUserId: CloudUserId;
      newRevisions: Record<string, number>;
      acceptedAuditIds: string[];
      occurrenceResolutions: SyncOccurrenceResolution[];
    }
  | { actionId: SyncActionId; status: 'conflict'; conflict: SyncConflictProposal }
  | {
      actionId: SyncActionId;
      status: 'rejected_dependency';
      missingDependency: SyncAggregateKey;
      errorCode: string;
      errorMessage: string;
    }
  | {
      actionId: SyncActionId;
      status: 'rejected_validation';
      errorCode: string;
      errorMessage: string;
    };

export interface SyncPullEntry extends SyncWriteBundle {
  serverSeq: number;
  actionId: SyncActionId;
  actingUserId: CloudUserId;
  originDeviceId: DeviceEnrollmentId;
  clientEditedAt: number;
  serverAcceptedAt: number;
  revisions: Record<string, number>;
  auditLogs: SyncAuditEventPayload[];
  occurrenceResolutions: SyncOccurrenceResolution[];
}

export function wireObject(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new SyncContractValidationError('Expected sync object');
  return Object.fromEntries(Object.entries(value));
}

export function wireString(value: unknown): string {
  if (typeof value !== 'string' || !value.length)
    throw new SyncContractValidationError('Expected sync string');
  return value;
}

export function wireArray<T>(value: unknown, decode: (entry: unknown) => T): T[] {
  if (!Array.isArray(value)) throw new SyncContractValidationError('Expected sync array');
  return value.map(decode);
}

export function decodeOccurrenceResolution(value: unknown): SyncOccurrenceResolution {
  const row = wireObject(value);
  return {
    plannedPaymentId: wireString(row.plannedPaymentId),
    occurrenceDayMs: integer(row.occurrenceDayMs),
    proposedJournalId: wireString(row.proposedJournalId),
    canonicalJournalId: wireString(row.canonicalJournalId),
  };
}

const bundleDecoders = {
  workplace: rows.decodeSyncWorkplace,
  workplaceSettings: rows.decodeSyncWorkplaceSettings,
  accounts: (input: unknown) => wireArray(input, rows.decodeSyncAccount),
  accountMetadata: (input: unknown) => wireArray(input, rows.decodeSyncAccountMetadata),
  accountMatchers: (input: unknown) => wireArray(input, rows.decodeSyncAccountMatcher),
  budgets: (input: unknown) => wireArray(input, rows.decodeSyncBudget),
  budgetScopes: (input: unknown) => wireArray(input, rows.decodeSyncBudgetScope),
  plannedPayments: (input: unknown) => wireArray(input, rows.decodeSyncPlannedPayment),
  journals: (input: unknown) => wireArray(input, rows.decodeSyncJournal),
  transactions: (input: unknown) => wireArray(input, rows.decodeSyncTransaction),
  journalMetadata: (input: unknown) => wireArray(input, rows.decodeSyncJournalMetadata),
  people: (input: unknown) => wireArray(input, rows.decodeSyncPerson),
  personAccounts: (input: unknown) => wireArray(input, rows.decodeSyncPersonAccount),
  openItems: (input: unknown) => wireArray(input, rows.decodeSyncOpenItem),
  settlementAllocations: (input: unknown) => wireArray(input, rows.decodeSyncSettlementAllocation),
  inboxRecords: (input: unknown) => wireArray(input, rows.decodeSyncInboxRecord),
  clearedAccountMetadataAccountIds: (input: unknown) => wireArray(input, wireString),
  replaceBudgetScopeBudgetIds: (input: unknown) => wireArray(input, wireString),
  removedAccountMetadataIds: (input: unknown) => wireArray(input, wireString),
  removedBudgetScopeIds: (input: unknown) => wireArray(input, wireString),
} satisfies {
  [K in keyof Required<SyncWriteBundle['entities']>]: (
    input: unknown,
  ) => Required<SyncWriteBundle['entities']>[K];
};

export function decodeWriteBundle(value: unknown): SyncWriteBundle {
  const bundle = wireObject(value);
  const entities = wireObject(bundle.entities);
  return {
    entities: Object.fromEntries(
      Object.entries(bundleDecoders).flatMap(([key, decode]) =>
        entities[key] === undefined ? [] : [[key, decode(entities[key])]],
      ),
    ),
    tombstones: wireArray(bundle.tombstones, parseSyncHardDeleteTombstone),
  };
}

export function bundleAggregateKeys(
  workplaceId: string,
  { entities, tombstones }: SyncWriteBundle,
): SyncAggregateKey[] {
  const key = formatSyncAggregateKey;
  return [
    ...new Set([
      ...(entities.workplace ? [key('workplace', entities.workplace.id)] : []),
      ...(entities.workplaceSettings ? [key('workplace_settings', workplaceId)] : []),
      ...(entities.accounts ?? []).map(row => key('account', row.id)),
      ...(entities.accountMetadata ?? []).map(row => key('account', row.accountId)),
      ...(entities.clearedAccountMetadataAccountIds ?? []).map(id => key('account', id)),
      ...(entities.accountMatchers ?? []).map(row => key('account_matcher', row.id)),
      ...(entities.budgets ?? []).map(row => key('budget', row.id)),
      ...(entities.budgetScopes ?? []).map(row => key('budget', row.budgetId)),
      ...(entities.replaceBudgetScopeBudgetIds ?? []).map(id => key('budget', id)),
      ...(entities.plannedPayments ?? []).map(row => key('planned_payment', row.id)),
      ...(entities.journals ?? []).map(row => key('journal', row.id)),
      ...(entities.transactions ?? []).map(row => key('journal', row.journalId)),
      ...(entities.journalMetadata ?? []).map(row => key('journal', row.journalId)),
      ...(entities.people ?? []).map(row => key('person', row.id)),
      ...(entities.personAccounts ?? []).map(row => key('person_account', row.id)),
      ...(entities.openItems ?? []).map(row => key('journal', row.originatingJournalId)),
      ...(entities.settlementAllocations ?? []).map(row => key('journal', row.settlementJournalId)),
      ...(entities.inboxRecords ?? []).map(row => key('inbox_record', row.id)),
      ...tombstones.map(row => key(row.entityType, row.entityId)),
    ]),
  ];
}

export const decodeDependency = parseSyncAggregateKey;

export function bundleDependencies(bundle: SyncWriteBundle): SyncAggregateKey[] {
  const { entities } = bundle;
  const keys = new Set<SyncAggregateKey>();
  const add = (type: SyncEntityType, ...ids: (string | null | undefined)[]) => {
    for (const id of ids) if (id) keys.add(formatSyncAggregateKey(type, id));
  };
  for (const row of entities.accounts ?? []) add('account', row.parentAccountId);
  for (const row of entities.accountMetadata ?? [])
    add('account', row.accountId, row.payFromAccountId);
  for (const row of entities.accountMatchers ?? []) add('account', row.accountId);
  for (const row of entities.budgets ?? []) {
    add('account', ...row.assetAccountIds);
  }
  for (const row of entities.budgetScopes ?? []) add('account', row.accountId);
  for (const row of entities.plannedPayments ?? [])
    add('account', row.fromAccountId, row.toAccountId);
  for (const row of entities.journals ?? []) {
    add('journal', row.originalJournalId);
    add('planned_payment', row.plannedPaymentId);
  }
  for (const row of entities.transactions ?? []) {
    add('journal', row.journalId);
    add('account', row.accountId);
  }
  for (const row of entities.journalMetadata ?? []) add('journal', row.journalId);
  for (const row of entities.personAccounts ?? []) {
    add('person', row.personId);
    add('account', row.accountId);
  }
  for (const row of entities.openItems ?? []) {
    add('journal', row.originatingJournalId);
    add('person', row.personId);
    add('account', row.accountId);
  }
  for (const row of entities.settlementAllocations ?? []) {
    add('journal', row.settlementJournalId);
    add('open_item', row.openItemId);
  }
  for (const row of entities.inboxRecords ?? [])
    add('journal', row.linkedJournalId, row.duplicateJournalId);
  return [...keys];
}

function integer(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new SyncContractValidationError('Expected nonnegative sync integer');
  }
  return value;
}

function positiveInteger(value: unknown): number {
  const result = integer(value);
  if (!result) throw new SyncContractValidationError('Expected positive sync integer');
  return result;
}

function uuid(value: unknown): string {
  return parseSyncActionId(value);
}

function parseRevisionsMap(value: unknown): Record<string, number> {
  return Object.fromEntries(
    Object.entries(wireObject(value)).map(([key, revision]) => [
      parseSyncAggregateKey(key),
      positiveInteger(revision),
    ]),
  );
}
const CONFLICT_REASONS: readonly SyncConflictReason[] = [
  'revision_mismatch',
  'accepted_deletion',
  'unique_constraint',
  'invariant_violation',
  'planned_occurrence_diverged',
];

function parseConflictProposal(value: unknown): SyncConflictProposal {
  const row = wireObject(value);
  const conflictReason = CONFLICT_REASONS.find(reason => row.conflictReason === reason);
  if (!conflictReason) throw new SyncContractValidationError('Invalid conflict reason');
  return {
    conflictId: wireString(row.conflictId),
    aggregateKey: parseSyncAggregateKey(row.aggregateKey),
    conflictReason,
    proposedBaseRevision:
      row.proposedBaseRevision === null ? null : positiveInteger(row.proposedBaseRevision),
    acceptedRevision: integer(row.acceptedRevision),
    acceptedSeq: integer(row.acceptedSeq),
    acceptedAt: integer(row.acceptedAt),
    acceptedByDeviceId: row.acceptedByDeviceId === null ? null : wireString(row.acceptedByDeviceId),
    observedAtSeq: integer(row.observedAtSeq),
    acceptedState: decodeWriteBundle(row.acceptedState),
  };
}

function parsePushResult(value: unknown): SyncPushActionResult {
  const row = wireObject(value);
  const actionId = parseSyncActionId(row.actionId);
  switch (row.status) {
    case 'applied':
    case 'duplicate_idempotent':
      return {
        actionId,
        status: row.status,
        serverSeq: positiveInteger(row.serverSeq),
        serverAcceptedAt: integer(row.serverAcceptedAt),
        actingUserId: uuid(row.actingUserId) as CloudUserId,
        newRevisions: parseRevisionsMap(row.newRevisions),
        acceptedAuditIds: wireArray(row.acceptedAuditIds, wireString),
        occurrenceResolutions: wireArray(row.occurrenceResolutions, decodeOccurrenceResolution),
      };
    case 'conflict':
      return { actionId, status: row.status, conflict: parseConflictProposal(row.conflict) };
    case 'rejected_dependency':
      return {
        actionId,
        status: row.status,
        missingDependency: parseSyncAggregateKey(row.missingDependency),
        errorCode: wireString(row.errorCode),
        errorMessage: wireString(row.errorMessage),
      };
    case 'rejected_validation':
      return {
        actionId,
        status: row.status,
        errorCode: wireString(row.errorCode),
        errorMessage: wireString(row.errorMessage),
      };
    default:
      throw new SyncContractValidationError('Invalid push result status');
  }
}

export function parsePushActionsResponse(value: unknown): {
  workplaceId: ReturnType<typeof asWorkplaceId>;
  results: SyncPushActionResult[];
} {
  const data = wireObject(value);
  return {
    workplaceId: asWorkplaceId(uuid(data.workplaceId)),
    results: wireArray(data.results, parsePushResult),
  };
}

function parsePullEntry(value: unknown): SyncPullEntry {
  const row = wireObject(value);
  return {
    ...decodeWriteBundle(row),
    serverSeq: positiveInteger(row.serverSeq),
    actionId: parseSyncActionId(row.actionId),
    actingUserId: uuid(row.actingUserId) as CloudUserId,
    originDeviceId: uuid(row.originDeviceId) as DeviceEnrollmentId,
    clientEditedAt: integer(row.clientEditedAt),
    serverAcceptedAt: integer(row.serverAcceptedAt),
    revisions: parseRevisionsMap(row.revisions),
    auditLogs: wireArray(row.auditLogs, rows.decodeSyncAuditEvent),
    occurrenceResolutions: wireArray(row.occurrenceResolutions, decodeOccurrenceResolution),
  };
}

export function parsePullChangesResponse(value: unknown) {
  const data = wireObject(value);
  if (typeof data.hasMore !== 'boolean') throw new SyncContractValidationError('Invalid hasMore');
  const fromSeq = integer(data.fromSeq);
  const nextSeq = integer(data.nextSeq);
  const latestServerSeq = integer(data.latestServerSeq);
  const entries = wireArray(data.entries, parsePullEntry);
  let prior = fromSeq;
  for (const entry of entries) {
    if (entry.serverSeq <= prior || entry.serverSeq > nextSeq) {
      throw new SyncContractValidationError('Invalid pull entry sequence');
    }
    prior = entry.serverSeq;
  }
  if (nextSeq < fromSeq || nextSeq > latestServerSeq || (data.hasMore && nextSeq === fromSeq)) {
    throw new SyncContractValidationError('Invalid pull checkpoint');
  }
  return {
    workplaceId: asWorkplaceId(uuid(data.workplaceId)),
    fromSeq,
    nextSeq,
    hasMore: data.hasMore,
    latestServerSeq,
    entries,
  };
}
