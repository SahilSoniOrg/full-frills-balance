import { database } from '@/src/data/database/Database';
import Account from '@/src/data/models/Account';
import AccountMatcher from '@/src/data/models/AccountMatcher';
import AccountMetadata from '@/src/data/models/AccountMetadata';
import AuditLog from '@/src/data/models/AuditLog';
import Budget from '@/src/data/models/Budget';
import BudgetScope from '@/src/data/models/BudgetScope';
import Journal from '@/src/data/models/Journal';
import JournalMetadata from '@/src/data/models/JournalMetadata';
import PlannedPayment from '@/src/data/models/PlannedPayment';
import Transaction from '@/src/data/models/Transaction';
import {
  syncOutboxRepository,
  type EnqueueSyncOutboxActionInput,
  type SyncOutboxWorkplaceContext,
} from '@/src/data/repositories/SyncOutboxRepository';
import {
  prepareOutboxBatchesByWorkplaceSync,
  unappliedActionsFromContext,
} from '@/src/data/repositories/syncOutboxBatch';
import { readCaptureMetadata } from '@/src/domain/transaction-intelligence/captureMetadata';
import {
  serializeSyncAccount,
  serializeSyncAccountMatcher,
  serializeSyncAccountMetadata,
  serializeSyncBudget,
  serializeSyncBudgetScope,
  serializeSyncPlannedPayment,
  type SyncAccountDeletePayload,
  type SyncAccountMergePayload,
  type SyncAccountRecoverPayload,
  type SyncAccountTreeUpdatePayload,
  type SyncAccountUpsertPayload,
} from '@/src/services/sync/accountSyncPayload';
import {
  serializeSyncAuditEvent,
  serializeSyncJournal,
  serializeSyncJournalMetadata,
  serializeSyncTransaction,
} from '@/src/services/sync/journalSyncPayload';
import {
  formatSyncAggregateKey,
  type SyncActionId,
  type SyncAggregateKey,
  type SyncAuditEventPayload,
  type SyncHardDeleteTombstone,
  type SyncOutboxActionRecord,
} from '@/src/services/sync/outboxContracts';
import type {
  AccountId,
  BudgetId,
  JournalId,
  PlannedPaymentId,
  WorkplaceId,
} from '@/src/types/ids';
import { Model, Q } from '@nozbe/watermelondb';

export type AccountSyncIntent =
  | {
      kind: 'account.upsert';
      workplaceId: WorkplaceId;
      accountId: AccountId;
      openingJournalId?: JournalId;
      openingBalancesAccountId?: AccountId;
    }
  | {
      kind: 'account.tree_update';
      workplaceId: WorkplaceId;
      accountIds: readonly AccountId[];
    }
  | {
      kind: 'account.delete';
      workplaceId: WorkplaceId;
      accountId: AccountId;
    }
  | {
      kind: 'account.recover';
      workplaceId: WorkplaceId;
      accountId: AccountId;
    }
  | {
      kind: 'account.merge';
      workplaceId: WorkplaceId;
      targetAccountId: AccountId;
      sourceAccountIds: readonly AccountId[];
    };

export interface AccountOutboxPreloadWorkplace {
  accountsById: Map<AccountId, Account>;
  metadataByAccountId: Map<AccountId, AccountMetadata>;
  journalsById: Map<JournalId, Journal>;
  budgetsById: Map<BudgetId, Budget>;
  budgetScopesByBudgetId: Map<BudgetId, BudgetScope[]>;
}

interface WorkplaceStagedAccountModels {
  accountsById: Map<AccountId, Account>;
  activeMetadataByAccountId: Map<AccountId, AccountMetadata>;
  destroyedMetadataAccountIds: Set<AccountId>;
  destroyedMetadataIdsByAccountId: Map<AccountId, string[]>;
  journalsById: Map<JournalId, Journal>;
  transactions: Transaction[];
  journalMetadataRows: JournalMetadata[];
  plannedPayments: PlannedPayment[];
  budgetsById: Map<BudgetId, Budget>;
  activeBudgetScopesById: Map<string, BudgetScope>;
  destroyedBudgetScopeIds: Set<string>;
  affectedBudgetIds: Set<BudgetId>;
  activeMatchers: AccountMatcher[];
  destroyedMatchers: AccountMatcher[];
  affectedJournalIds: Set<JournalId>;
  auditLogsByAccountId: Map<AccountId, AuditLog[]>;
  auditLogsByJournalId: Map<JournalId, AuditLog[]>;
  auditLogsByPlannedPaymentId: Map<PlannedPaymentId, AuditLog[]>;
  auditLogsByBudgetId: Map<BudgetId, AuditLog[]>;
  auditLogsByMatcherId: Map<string, AuditLog[]>;
}

function emptyWorkplaceModels(): WorkplaceStagedAccountModels {
  return {
    accountsById: new Map(),
    activeMetadataByAccountId: new Map(),
    destroyedMetadataAccountIds: new Set(),
    destroyedMetadataIdsByAccountId: new Map(),
    journalsById: new Map(),
    transactions: [],
    journalMetadataRows: [],
    plannedPayments: [],
    budgetsById: new Map(),
    activeBudgetScopesById: new Map(),
    destroyedBudgetScopeIds: new Set(),
    affectedBudgetIds: new Set(),
    activeMatchers: [],
    destroyedMatchers: [],
    affectedJournalIds: new Set(),
    auditLogsByAccountId: new Map(),
    auditLogsByJournalId: new Map(),
    auditLogsByPlannedPaymentId: new Map(),
    auditLogsByBudgetId: new Map(),
    auditLogsByMatcherId: new Map(),
  };
}

function appendToMapArray<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const existing = map.get(key);
  if (existing) existing.push(value);
  else map.set(key, [value]);
}

function dedupeById<T extends { id: string }>(items: readonly T[]): T[] {
  return [...new Map(items.map(item => [item.id, item])).values()];
}

function excludeSelfKeys(
  dependencies: readonly SyncAggregateKey[],
  ownKeys: readonly SyncAggregateKey[],
): SyncAggregateKey[] {
  const own = new Set(ownKeys);
  return [...new Set(dependencies)].filter(key => !own.has(key));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function collectModelsByWorkplace(
  operations: readonly Model[],
): Map<WorkplaceId, WorkplaceStagedAccountModels> {
  const byWorkplace = new Map<WorkplaceId, WorkplaceStagedAccountModels>();
  const ensure = (workplaceId: WorkplaceId): WorkplaceStagedAccountModels => {
    let bucket = byWorkplace.get(workplaceId);
    if (!bucket) {
      bucket = emptyWorkplaceModels();
      byWorkplace.set(workplaceId, bucket);
    }
    return bucket;
  };

  for (const model of operations) {
    if (model instanceof Account) {
      ensure(model.workplaceId).accountsById.set(model.id, model);
    } else if (model instanceof AccountMetadata) {
      const bucket = ensure(model.workplaceId);
      if (model._preparedState === 'destroyPermanently') {
        bucket.destroyedMetadataAccountIds.add(model.accountId);
        appendToMapArray(bucket.destroyedMetadataIdsByAccountId, model.accountId, model.id);
      } else {
        bucket.activeMetadataByAccountId.set(model.accountId, model);
      }
    } else if (model instanceof Journal) {
      ensure(model.workplaceId).journalsById.set(model.id, model);
    } else if (model instanceof Transaction) {
      const bucket = ensure(model.workplaceId);
      bucket.transactions.push(model);
      bucket.affectedJournalIds.add(model.journalId);
    } else if (model instanceof JournalMetadata) {
      const bucket = ensure(model.workplaceId);
      bucket.journalMetadataRows.push(model);
      bucket.affectedJournalIds.add(model.journalId);
    } else if (model instanceof PlannedPayment) {
      ensure(model.workplaceId).plannedPayments.push(model);
    } else if (model instanceof Budget) {
      const bucket = ensure(model.workplaceId);
      bucket.budgetsById.set(model.id, model);
      bucket.affectedBudgetIds.add(model.id);
    } else if (model instanceof BudgetScope) {
      const bucket = ensure(model.workplaceId);
      bucket.affectedBudgetIds.add(model.budgetId);
      if (model._preparedState === 'destroyPermanently') {
        bucket.destroyedBudgetScopeIds.add(model.id);
      } else {
        bucket.activeBudgetScopesById.set(model.id, model);
      }
    } else if (model instanceof AccountMatcher) {
      const bucket = ensure(model.workplaceId);
      if (model._preparedState === 'destroyPermanently') {
        bucket.destroyedMatchers.push(model);
      } else {
        bucket.activeMatchers.push(model);
      }
    } else if (model instanceof AuditLog) {
      const bucket = ensure(model.workplaceId);
      if (model.entityType === 'account') {
        appendToMapArray(bucket.auditLogsByAccountId, model.entityId as AccountId, model);
      } else if (model.entityType === 'journal') {
        const journalId = model.entityId as JournalId;
        appendToMapArray(bucket.auditLogsByJournalId, journalId, model);
        bucket.affectedJournalIds.add(journalId);
      } else if (model.entityType === 'planned_payment') {
        appendToMapArray(
          bucket.auditLogsByPlannedPaymentId,
          model.entityId as PlannedPaymentId,
          model,
        );
      } else if (model.entityType === 'budget') {
        const budgetId = model.entityId as BudgetId;
        appendToMapArray(bucket.auditLogsByBudgetId, budgetId, model);
        bucket.affectedBudgetIds.add(budgetId);
      } else if (model.entityType === 'account_matcher') {
        appendToMapArray(bucket.auditLogsByMatcherId, model.entityId, model);
      }
    }
  }

  return byWorkplace;
}

function hasAccountRelevantModels(bucket: WorkplaceStagedAccountModels): boolean {
  return (
    bucket.accountsById.size > 0 ||
    bucket.activeMetadataByAccountId.size > 0 ||
    bucket.destroyedMetadataAccountIds.size > 0
  );
}

function hasStagedChangeForAccount(
  bucket: WorkplaceStagedAccountModels,
  accountId: AccountId,
): boolean {
  return (
    bucket.accountsById.has(accountId) ||
    bucket.activeMetadataByAccountId.has(accountId) ||
    bucket.destroyedMetadataAccountIds.has(accountId) ||
    (bucket.auditLogsByAccountId.get(accountId)?.length ?? 0) > 0
  );
}

function collectClaimedAccountIds(intents: readonly AccountSyncIntent[]): Set<AccountId> {
  const claimed = new Set<AccountId>();
  for (const intent of intents) {
    switch (intent.kind) {
      case 'account.upsert':
        claimed.add(intent.accountId);
        if (intent.openingBalancesAccountId) claimed.add(intent.openingBalancesAccountId);
        break;
      case 'account.delete':
      case 'account.recover':
        claimed.add(intent.accountId);
        break;
      case 'account.tree_update':
        for (const id of intent.accountIds) claimed.add(id);
        break;
      case 'account.merge':
        claimed.add(intent.targetAccountId);
        for (const id of intent.sourceAccountIds) claimed.add(id);
        break;
    }
  }
  return claimed;
}

function normalizeIntents(
  rawIntents: readonly AccountSyncIntent[],
  bucket: WorkplaceStagedAccountModels,
  claimedAccountIds: ReadonlySet<AccountId> = new Set(),
): AccountSyncIntent[] {
  const absorbedOpeningAccounts = new Set<AccountId>();
  const upsertsByAccount = new Map<
    AccountId,
    Extract<AccountSyncIntent, { kind: 'account.upsert' }>
  >();

  for (const intent of rawIntents) {
    if (intent.kind === 'account.upsert' && intent.openingBalancesAccountId) {
      absorbedOpeningAccounts.add(intent.openingBalancesAccountId);
    }
  }

  const resolved: AccountSyncIntent[] = [];
  for (const intent of rawIntents) {
    if (intent.kind === 'account.upsert') {
      if (claimedAccountIds.has(intent.accountId)) continue;
      if (absorbedOpeningAccounts.has(intent.accountId)) continue;
      if (!hasStagedChangeForAccount(bucket, intent.accountId)) continue;
      const existing = upsertsByAccount.get(intent.accountId);
      if (existing) {
        if (intent.openingJournalId) existing.openingJournalId = intent.openingJournalId;
        if (intent.openingBalancesAccountId) {
          existing.openingBalancesAccountId = intent.openingBalancesAccountId;
        }
        continue;
      }
      const copy = { ...intent };
      upsertsByAccount.set(intent.accountId, copy);
      resolved.push(copy);
      continue;
    }
    if (intent.kind === 'account.tree_update') {
      const stagedIds = [...new Set(intent.accountIds)].filter(id => bucket.accountsById.has(id));
      if (stagedIds.length === 0) continue;
      resolved.push({ ...intent, accountIds: stagedIds });
      continue;
    }
    if (intent.kind === 'account.delete' || intent.kind === 'account.recover') {
      if (!hasStagedChangeForAccount(bucket, intent.accountId)) continue;
      resolved.push(intent);
      continue;
    }
    resolved.push(intent);
  }

  const claimed = collectClaimedAccountIds(resolved);
  for (const accountId of claimedAccountIds) claimed.add(accountId);
  const implicitAccountIds = new Set<AccountId>([
    ...bucket.accountsById.keys(),
    ...bucket.activeMetadataByAccountId.keys(),
    ...bucket.destroyedMetadataAccountIds,
  ]);
  for (const accountId of implicitAccountIds) {
    if (claimed.has(accountId)) continue;
    const workplaceId =
      bucket.accountsById.get(accountId)?.workplaceId ??
      bucket.activeMetadataByAccountId.get(accountId)?.workplaceId;
    if (!workplaceId) continue;
    resolved.push({ kind: 'account.upsert', workplaceId, accountId });
    claimed.add(accountId);
  }

  return resolved;
}

function requireAccount(accounts: ReadonlyMap<AccountId, Account>, accountId: AccountId): Account {
  const account = accounts.get(accountId);
  if (!account) throw new Error(`Missing account ${accountId} for sync outbox serialization`);
  return account;
}

function collectAccountAuditEvents(
  bucket: WorkplaceStagedAccountModels,
  ownedAccountIds: readonly AccountId[],
  now: number,
  extra?: {
    journalIds?: readonly JournalId[];
    plannedPaymentIds?: readonly PlannedPaymentId[];
    budgetIds?: readonly BudgetId[];
    matcherIds?: readonly string[];
  },
): SyncAuditEventPayload[] {
  const rawLogs: AuditLog[] = [];
  for (const accountId of ownedAccountIds) {
    rawLogs.push(...(bucket.auditLogsByAccountId.get(accountId) ?? []));
  }
  for (const journalId of extra?.journalIds ?? []) {
    rawLogs.push(...(bucket.auditLogsByJournalId.get(journalId) ?? []));
  }
  for (const plannedPaymentId of extra?.plannedPaymentIds ?? []) {
    rawLogs.push(...(bucket.auditLogsByPlannedPaymentId.get(plannedPaymentId) ?? []));
  }
  for (const budgetId of extra?.budgetIds ?? []) {
    rawLogs.push(...(bucket.auditLogsByBudgetId.get(budgetId) ?? []));
  }
  for (const matcherId of extra?.matcherIds ?? []) {
    rawLogs.push(...(bucket.auditLogsByMatcherId.get(matcherId) ?? []));
  }
  return dedupeById(rawLogs)
    .sort((left, right) => left.timestamp - right.timestamp || left.id.localeCompare(right.id))
    .map(log => serializeSyncAuditEvent(log, now));
}

function captureMetadataReferencesAnyAccount(
  metadataJson: unknown,
  targetAccountIds: ReadonlySet<string>,
): boolean {
  if (typeof metadataJson !== 'string' || !metadataJson) return false;
  const capture = readCaptureMetadata(metadataJson);
  if (!capture) return false;
  if (capture.allocations.some(allocation => targetAccountIds.has(allocation.accountId))) {
    return true;
  }
  return (capture.uncategorizedAccountIds ?? []).some(accountId => targetAccountIds.has(accountId));
}

function transactionsReferenceAnyAccount(
  transactions: unknown,
  targetAccountIds: ReadonlySet<string>,
): boolean {
  if (!Array.isArray(transactions)) return false;
  return transactions.some(
    tx => isRecord(tx) && typeof tx.accountId === 'string' && targetAccountIds.has(tx.accountId),
  );
}

function accountArrayReferencesParent(
  accounts: unknown,
  targetAccountIds: ReadonlySet<string>,
): boolean {
  if (!Array.isArray(accounts)) return false;
  return accounts.some(
    acc =>
      isRecord(acc) &&
      typeof acc.parentAccountId === 'string' &&
      targetAccountIds.has(acc.parentAccountId),
  );
}

function plannedPaymentReferencesAnyAccount(
  payment: unknown,
  targetAccountIds: ReadonlySet<string>,
): boolean {
  if (!isRecord(payment)) return false;
  return (
    (typeof payment.fromAccountId === 'string' && targetAccountIds.has(payment.fromAccountId)) ||
    (typeof payment.toAccountId === 'string' && targetAccountIds.has(payment.toAccountId))
  );
}

function budgetReferencesAnyAccount(
  budget: unknown,
  targetAccountIds: ReadonlySet<string>,
): boolean {
  if (!isRecord(budget) || !Array.isArray(budget.assetAccountIds)) return false;
  return budget.assetAccountIds.some(id => typeof id === 'string' && targetAccountIds.has(id));
}

function payloadReferencesAnyAccount(
  payload: unknown,
  targetAccountIds: ReadonlySet<string>,
): boolean {
  if (!isRecord(payload)) return false;

  if (
    transactionsReferenceAnyAccount(payload.transactions, targetAccountIds) ||
    transactionsReferenceAnyAccount(payload.retargetedTransactions, targetAccountIds) ||
    transactionsReferenceAnyAccount(payload.openingTransactions, targetAccountIds) ||
    transactionsReferenceAnyAccount(payload.deletedTransactions, targetAccountIds)
  ) {
    return true;
  }
  if (isRecord(payload.account) && typeof payload.account.parentAccountId === 'string') {
    if (targetAccountIds.has(payload.account.parentAccountId)) return true;
  }
  if (
    accountArrayReferencesParent(payload.accounts, targetAccountIds) ||
    accountArrayReferencesParent(payload.movedChildren, targetAccountIds) ||
    accountArrayReferencesParent(payload.sourceAccounts, targetAccountIds)
  ) {
    return true;
  }
  if (isRecord(payload.metadata) && typeof payload.metadata.payFromAccountId === 'string') {
    if (targetAccountIds.has(payload.metadata.payFromAccountId)) return true;
  }
  if (Array.isArray(payload.retargetedAccountMetadata)) {
    for (const meta of payload.retargetedAccountMetadata) {
      if (
        isRecord(meta) &&
        typeof meta.payFromAccountId === 'string' &&
        targetAccountIds.has(meta.payFromAccountId)
      ) {
        return true;
      }
    }
  }
  if (
    isRecord(payload.journalMetadata) &&
    captureMetadataReferencesAnyAccount(payload.journalMetadata.metadataJson, targetAccountIds)
  ) {
    return true;
  }
  for (const field of ['retargetedMetadata', 'retargetedJournalMetadata'] as const) {
    const rows = payload[field];
    if (
      Array.isArray(rows) &&
      rows.some(
        row =>
          isRecord(row) && captureMetadataReferencesAnyAccount(row.metadataJson, targetAccountIds),
      )
    ) {
      return true;
    }
  }
  if (plannedPaymentReferencesAnyAccount(payload.plannedPayment, targetAccountIds)) return true;
  if (
    Array.isArray(payload.plannedPayments) &&
    payload.plannedPayments.some(payment =>
      plannedPaymentReferencesAnyAccount(payment, targetAccountIds),
    )
  ) {
    return true;
  }
  if (budgetReferencesAnyAccount(payload.budget, targetAccountIds)) return true;
  if (
    Array.isArray(payload.budgets) &&
    payload.budgets.some(budget => budgetReferencesAnyAccount(budget, targetAccountIds))
  ) {
    return true;
  }
  if (
    Array.isArray(payload.budgetScopes) &&
    payload.budgetScopes.some(
      scope =>
        isRecord(scope) &&
        typeof scope.accountId === 'string' &&
        targetAccountIds.has(scope.accountId),
    )
  ) {
    return true;
  }
  if (
    isRecord(payload.accountMatcher) &&
    typeof payload.accountMatcher.accountId === 'string' &&
    targetAccountIds.has(payload.accountMatcher.accountId)
  ) {
    return true;
  }
  if (
    Array.isArray(payload.accountMatchers) &&
    payload.accountMatchers.some(
      matcher =>
        isRecord(matcher) &&
        typeof matcher.accountId === 'string' &&
        targetAccountIds.has(matcher.accountId),
    )
  ) {
    return true;
  }
  return false;
}

function recordReferencesAnyAccount(
  candidate: unknown,
  targetAccountIds: ReadonlySet<string>,
): boolean {
  if (!isRecord(candidate)) return false;
  if (
    typeof candidate.parentAccountId === 'string' &&
    targetAccountIds.has(candidate.parentAccountId)
  ) {
    return true;
  }
  if (typeof candidate.accountId === 'string' && targetAccountIds.has(candidate.accountId)) {
    return true;
  }
  if (
    typeof candidate.fromAccountId === 'string' &&
    targetAccountIds.has(candidate.fromAccountId)
  ) {
    return true;
  }
  if (typeof candidate.toAccountId === 'string' && targetAccountIds.has(candidate.toAccountId)) {
    return true;
  }
  if (
    isRecord(candidate.metadata) &&
    typeof candidate.metadata.payFromAccountId === 'string' &&
    targetAccountIds.has(candidate.metadata.payFromAccountId)
  ) {
    return true;
  }
  if (transactionsReferenceAnyAccount(candidate.transactions, targetAccountIds)) return true;
  for (const field of ['assetAccountIds', 'scopedAccountIds'] as const) {
    const ids = candidate[field];
    if (Array.isArray(ids) && ids.some(id => typeof id === 'string' && targetAccountIds.has(id))) {
      return true;
    }
  }
  return false;
}

function auditEventsReferenceAnyAccount(
  auditEvents: readonly SyncAuditEventPayload[],
  targetAccountIds: ReadonlySet<string>,
): boolean {
  for (const event of auditEvents) {
    try {
      const parsed: unknown = JSON.parse(event.changes);
      if (!isRecord(parsed)) continue;
      if (recordReferencesAnyAccount(parsed.before, targetAccountIds)) return true;
      if (!isRecord(parsed.before)) continue;
      if (
        Array.isArray(parsed.before.allocations) &&
        parsed.before.allocations.some(
          allocation =>
            isRecord(allocation) &&
            typeof allocation.accountId === 'string' &&
            targetAccountIds.has(allocation.accountId),
        )
      ) {
        return true;
      }
      if (
        Array.isArray(parsed.before.uncategorizedAccountIds) &&
        parsed.before.uncategorizedAccountIds.some(
          accountId => typeof accountId === 'string' && targetAccountIds.has(accountId),
        )
      ) {
        return true;
      }
    } catch {
      continue;
    }
  }
  return false;
}

function findAccountReferencePrerequisiteActionIds(
  existingActions: readonly SyncOutboxActionRecord[],
  accountId: AccountId,
): SyncActionId[] {
  const accountKey = formatSyncAggregateKey('account', accountId);
  const accountIdSet = new Set<string>([accountId]);
  const prerequisiteIds: SyncActionId[] = [];
  for (const action of existingActions) {
    if (
      action.aggregateKeys.includes(accountKey) ||
      action.dependencies.includes(accountKey) ||
      payloadReferencesAnyAccount(action.payload, accountIdSet) ||
      auditEventsReferenceAnyAccount(action.auditEvents, accountIdSet)
    ) {
      prerequisiteIds.push(action.actionId);
    }
  }
  return prerequisiteIds;
}

function findMergePrerequisiteActionIds(
  existingActions: readonly SyncOutboxActionRecord[],
  aggregateKeys: readonly SyncAggregateKey[],
  sourceAccountIds: readonly AccountId[],
): SyncActionId[] {
  const ownedKeys = new Set<SyncAggregateKey>(aggregateKeys);
  const sourceIdSet = new Set<string>(sourceAccountIds);
  const prerequisiteIds: SyncActionId[] = [];
  for (const action of existingActions) {
    const touchesOwnedKey =
      action.aggregateKeys.some(key => ownedKeys.has(key)) ||
      action.dependencies.some(key => ownedKeys.has(key));
    if (
      touchesOwnedKey ||
      payloadReferencesAnyAccount(action.payload, sourceIdSet) ||
      auditEventsReferenceAnyAccount(action.auditEvents, sourceIdSet)
    ) {
      prerequisiteIds.push(action.actionId);
    }
  }
  return prerequisiteIds;
}

function resolveCurrentMetadataForAccount(
  accountId: AccountId,
  bucket: WorkplaceStagedAccountModels,
  existingMetadataByAccount: ReadonlyMap<AccountId, AccountMetadata>,
): AccountMetadata | null {
  if (bucket.destroyedMetadataAccountIds.has(accountId)) return null;
  return (
    bucket.activeMetadataByAccountId.get(accountId) ??
    existingMetadataByAccount.get(accountId) ??
    null
  );
}

function collectCaptureMetadataAccountDeps(rows: readonly JournalMetadata[]): SyncAggregateKey[] {
  const deps: SyncAggregateKey[] = [];
  for (const row of rows) {
    const capture = readCaptureMetadata(row.metadataJson);
    if (!capture) continue;
    for (const allocation of capture.allocations) {
      deps.push(formatSyncAggregateKey('account', allocation.accountId));
    }
    for (const accountId of capture.uncategorizedAccountIds ?? []) {
      deps.push(formatSyncAggregateKey('account', accountId));
    }
  }
  return deps;
}

function buildActionForIntent(params: {
  intent: AccountSyncIntent;
  bucket: WorkplaceStagedAccountModels;
  accounts: ReadonlyMap<AccountId, Account>;
  existingMetadataByAccount: ReadonlyMap<AccountId, AccountMetadata>;
  journals: ReadonlyMap<JournalId, Journal>;
  preloadedBudgets: ReadonlyMap<BudgetId, Budget>;
  preloadedBudgetScopes: ReadonlyMap<BudgetId, readonly BudgetScope[]>;
  existingActions: readonly SyncOutboxActionRecord[];
  now: number;
}): EnqueueSyncOutboxActionInput | null {
  const {
    intent,
    bucket,
    accounts,
    existingMetadataByAccount,
    journals,
    preloadedBudgets,
    preloadedBudgetScopes,
    existingActions,
    now,
  } = params;

  switch (intent.kind) {
    case 'account.upsert': {
      const account = requireAccount(accounts, intent.accountId);
      const metadata = resolveCurrentMetadataForAccount(
        intent.accountId,
        bucket,
        existingMetadataByAccount,
      );
      const openingJournal = intent.openingJournalId
        ? (journals.get(intent.openingJournalId) ?? null)
        : null;
      const openingTransactions = intent.openingJournalId
        ? dedupeById(bucket.transactions.filter(tx => tx.journalId === intent.openingJournalId))
        : [];
      const openingBalancesAccount = intent.openingBalancesAccountId
        ? (accounts.get(intent.openingBalancesAccountId) ?? null)
        : null;

      const payload: SyncAccountUpsertPayload = {
        account: serializeSyncAccount(account, now),
        metadata: metadata ? serializeSyncAccountMetadata(metadata, now) : null,
        ...(openingJournal
          ? {
              openingBalancesAccount: openingBalancesAccount
                ? serializeSyncAccount(openingBalancesAccount, now)
                : null,
              openingJournal: serializeSyncJournal(openingJournal, now),
              openingTransactions: openingTransactions.map(tx => serializeSyncTransaction(tx, now)),
            }
          : {}),
      };
      const primaryKey = formatSyncAggregateKey('account', intent.accountId);
      const aggregateKeys: SyncAggregateKey[] = [
        primaryKey,
        ...(openingJournal ? [formatSyncAggregateKey('journal', openingJournal.id)] : []),
        ...(openingBalancesAccount
          ? [formatSyncAggregateKey('account', openingBalancesAccount.id)]
          : []),
      ];
      const dependencies = excludeSelfKeys(
        [
          ...(account.parentAccountId
            ? [formatSyncAggregateKey('account', account.parentAccountId)]
            : []),
          ...(metadata?.payFromAccountId
            ? [formatSyncAggregateKey('account', metadata.payFromAccountId)]
            : []),
          ...openingTransactions.map(tx => formatSyncAggregateKey('account', tx.accountId)),
        ],
        aggregateKeys,
      );
      return {
        workplaceId: intent.workplaceId,
        kind: 'account.upsert',
        primaryAggregateKey: primaryKey,
        aggregateKeys,
        dependencies,
        payload,
        auditEvents: collectAccountAuditEvents(
          bucket,
          [intent.accountId, ...(openingBalancesAccount ? [openingBalancesAccount.id] : [])],
          now,
          openingJournal ? { journalIds: [openingJournal.id] } : undefined,
        ),
        clientEditedAt: now,
      };
    }

    case 'account.tree_update': {
      const uniqueIds = [...new Set(intent.accountIds)];
      if (uniqueIds.length === 0) return null;
      const targetAccounts = uniqueIds.map(id => requireAccount(accounts, id));
      const payload: SyncAccountTreeUpdatePayload = {
        accounts: targetAccounts.map(account => serializeSyncAccount(account, now)),
      };
      const aggregateKeys = uniqueIds.map(id => formatSyncAggregateKey('account', id));
      const dependencies = excludeSelfKeys(
        targetAccounts.flatMap(account =>
          account.parentAccountId
            ? [formatSyncAggregateKey('account', account.parentAccountId)]
            : [],
        ),
        aggregateKeys,
      );
      const deletedIds = targetAccounts
        .filter(account => account.deletedAt != null)
        .map(account => account.id);
      const prerequisiteActionIds = [
        ...new Set(
          deletedIds.flatMap(id => findAccountReferencePrerequisiteActionIds(existingActions, id)),
        ),
      ];
      return {
        workplaceId: intent.workplaceId,
        kind: 'account.tree_update',
        primaryAggregateKey: aggregateKeys[0],
        aggregateKeys,
        dependencies,
        ...(prerequisiteActionIds.length > 0 ? { prerequisiteActionIds } : {}),
        payload,
        auditEvents: collectAccountAuditEvents(bucket, uniqueIds, now),
        clientEditedAt: now,
      };
    }

    case 'account.delete': {
      const account = requireAccount(accounts, intent.accountId);
      const payload: SyncAccountDeletePayload = {
        account: serializeSyncAccount(account, now),
      };
      const primaryKey = formatSyncAggregateKey('account', intent.accountId);
      return {
        workplaceId: intent.workplaceId,
        kind: 'account.delete',
        primaryAggregateKey: primaryKey,
        aggregateKeys: [primaryKey],
        dependencies: [],
        prerequisiteActionIds: findAccountReferencePrerequisiteActionIds(
          existingActions,
          intent.accountId,
        ),
        payload,
        auditEvents: collectAccountAuditEvents(bucket, [intent.accountId], now),
        clientEditedAt: now,
      };
    }

    case 'account.recover': {
      const account = requireAccount(accounts, intent.accountId);
      const metadata = resolveCurrentMetadataForAccount(
        intent.accountId,
        bucket,
        existingMetadataByAccount,
      );
      const payload: SyncAccountRecoverPayload = {
        account: serializeSyncAccount(account, now),
      };
      const primaryKey = formatSyncAggregateKey('account', intent.accountId);
      const aggregateKeys = [primaryKey];
      const dependencies = excludeSelfKeys(
        [
          ...(account.parentAccountId
            ? [formatSyncAggregateKey('account', account.parentAccountId)]
            : []),
          ...(metadata?.payFromAccountId
            ? [formatSyncAggregateKey('account', metadata.payFromAccountId)]
            : []),
        ],
        aggregateKeys,
      );
      return {
        workplaceId: intent.workplaceId,
        kind: 'account.recover',
        primaryAggregateKey: primaryKey,
        aggregateKeys,
        dependencies,
        payload,
        auditEvents: collectAccountAuditEvents(bucket, [intent.accountId], now),
        clientEditedAt: now,
      };
    }

    case 'account.merge': {
      const targetAccount = requireAccount(accounts, intent.targetAccountId);
      const sourceIdSet = new Set<AccountId>(intent.sourceAccountIds);
      const sourceAccounts = [...sourceIdSet].map(id => requireAccount(accounts, id));
      const movedChildren = [...bucket.accountsById.values()].filter(
        account => account.id !== intent.targetAccountId && !sourceIdSet.has(account.id),
      );
      const retargetedAccountMetadata = [...bucket.activeMetadataByAccountId.values()].filter(
        metadata => !sourceIdSet.has(metadata.accountId),
      );
      const removedSourceMetadataIds = [...sourceIdSet].flatMap(
        sourceId => bucket.destroyedMetadataIdsByAccountId.get(sourceId) ?? [],
      );
      const retargetedTransactions = dedupeById(bucket.transactions);
      const retargetedJournalMetadata = dedupeById(bucket.journalMetadataRows);
      const plannedPayments = dedupeById(bucket.plannedPayments);

      const affectedBudgetIds = [...bucket.affectedBudgetIds];
      const budgets: Budget[] = [];
      for (const budgetId of affectedBudgetIds) {
        const budget = bucket.budgetsById.get(budgetId) ?? preloadedBudgets.get(budgetId);
        if (budget) budgets.push(budget);
      }
      const survivingBudgetScopes: BudgetScope[] = [];
      for (const budgetId of affectedBudgetIds) {
        const scopesForBudget = preloadedBudgetScopes.get(budgetId) ?? [];
        const scopeMap = new Map<string, BudgetScope>();
        for (const scope of scopesForBudget) {
          if (!bucket.destroyedBudgetScopeIds.has(scope.id)) {
            scopeMap.set(scope.id, scope);
          }
        }
        for (const [scopeId, staged] of bucket.activeBudgetScopesById) {
          if (staged.budgetId === budgetId) {
            scopeMap.set(scopeId, staged);
          }
        }
        survivingBudgetScopes.push(...scopeMap.values());
      }
      const removedBudgetScopeIds = [...bucket.destroyedBudgetScopeIds];
      const accountMatchers = dedupeById(bucket.activeMatchers);
      const deletedMatchers = dedupeById(bucket.destroyedMatchers);
      const deletedAccountMatcherTombstones: SyncHardDeleteTombstone[] = deletedMatchers.map(
        matcher => ({
          entityType: 'account_matcher',
          entityId: matcher.id,
          workplaceId: intent.workplaceId,
          deletedAt: now,
        }),
      );

      const payload: SyncAccountMergePayload = {
        targetAccountId: intent.targetAccountId,
        sourceAccounts: sourceAccounts.map(account => serializeSyncAccount(account, now)),
        movedChildren: movedChildren.map(account => serializeSyncAccount(account, now)),
        retargetedAccountMetadata: retargetedAccountMetadata.map(metadata =>
          serializeSyncAccountMetadata(metadata, now),
        ),
        removedSourceMetadataIds,
        retargetedTransactions: retargetedTransactions.map(tx => serializeSyncTransaction(tx, now)),
        retargetedJournalMetadata: retargetedJournalMetadata.map(row =>
          serializeSyncJournalMetadata(row, now),
        ),
        plannedPayments: plannedPayments.map(payment => serializeSyncPlannedPayment(payment, now)),
        budgets: budgets.map(budget => serializeSyncBudget(budget, now)),
        budgetScopes: survivingBudgetScopes.map(scope => serializeSyncBudgetScope(scope, now)),
        removedBudgetScopeIds,
        accountMatchers: accountMatchers.map(matcher => serializeSyncAccountMatcher(matcher, now)),
        deletedAccountMatcherTombstones,
      };

      const ownedAccountIds = [
        ...new Set<AccountId>([
          intent.targetAccountId,
          ...sourceIdSet,
          ...movedChildren.map(child => child.id),
          ...retargetedAccountMetadata.map(metadata => metadata.accountId),
        ]),
      ];
      const affectedJournalIds = [...bucket.affectedJournalIds];
      const plannedPaymentIds = plannedPayments.map(payment => payment.id);
      const matcherIds = [
        ...new Set([
          ...accountMatchers.map(matcher => matcher.id),
          ...deletedMatchers.map(matcher => matcher.id),
        ]),
      ];

      const primaryKey = formatSyncAggregateKey('account', intent.targetAccountId);
      const aggregateKeys: SyncAggregateKey[] = [
        primaryKey,
        ...ownedAccountIds
          .filter(id => id !== intent.targetAccountId)
          .map(id => formatSyncAggregateKey('account', id)),
        ...affectedJournalIds.map(id => formatSyncAggregateKey('journal', id)),
        ...plannedPaymentIds.map(id => formatSyncAggregateKey('planned_payment', id)),
        ...affectedBudgetIds.map(id => formatSyncAggregateKey('budget', id)),
        ...matcherIds.map(id => formatSyncAggregateKey('account_matcher', id)),
      ];
      const targetMetadata = resolveCurrentMetadataForAccount(
        intent.targetAccountId,
        bucket,
        existingMetadataByAccount,
      );
      const dependencies = excludeSelfKeys(
        [
          ...(targetAccount.parentAccountId
            ? [formatSyncAggregateKey('account', targetAccount.parentAccountId)]
            : []),
          ...sourceAccounts.flatMap(account =>
            account.parentAccountId
              ? [formatSyncAggregateKey('account', account.parentAccountId)]
              : [],
          ),
          ...(targetMetadata?.payFromAccountId
            ? [formatSyncAggregateKey('account', targetMetadata.payFromAccountId)]
            : []),
          ...retargetedTransactions.map(tx => formatSyncAggregateKey('account', tx.accountId)),
          ...collectCaptureMetadataAccountDeps(retargetedJournalMetadata),
          ...affectedJournalIds.flatMap(journalId => {
            const plannedId = journals.get(journalId)?.plannedPaymentId;
            return plannedId ? [formatSyncAggregateKey('planned_payment', plannedId)] : [];
          }),
          ...plannedPayments.flatMap(payment => [
            formatSyncAggregateKey('account', payment.fromAccountId),
            ...(payment.toAccountId
              ? [formatSyncAggregateKey('account', payment.toAccountId)]
              : []),
          ]),
          ...budgets.flatMap(budget =>
            serializeSyncBudget(budget, now).assetAccountIds.map(accountId =>
              formatSyncAggregateKey('account', accountId),
            ),
          ),
          ...survivingBudgetScopes.map(scope => formatSyncAggregateKey('account', scope.accountId)),
          ...accountMatchers.map(matcher => formatSyncAggregateKey('account', matcher.accountId)),
        ],
        aggregateKeys,
      );
      return {
        workplaceId: intent.workplaceId,
        kind: 'account.merge',
        primaryAggregateKey: primaryKey,
        aggregateKeys,
        dependencies,
        prerequisiteActionIds: findMergePrerequisiteActionIds(
          existingActions,
          aggregateKeys,
          intent.sourceAccountIds,
        ),
        payload,
        auditEvents: collectAccountAuditEvents(bucket, ownedAccountIds, now, {
          journalIds: affectedJournalIds,
          plannedPaymentIds,
          budgetIds: affectedBudgetIds,
          matcherIds,
        }),
        clientEditedAt: now,
      };
    }
  }
}

export async function preloadAccountOutboxData(params: {
  intents: readonly AccountSyncIntent[];
  eagerOperations?: readonly Model[];
}): Promise<Map<WorkplaceId, AccountOutboxPreloadWorkplace>> {
  const { intents, eagerOperations = [] } = params;
  const accountIdsByWorkplace = new Map<WorkplaceId, Set<AccountId>>();
  const metadataAccountIdsByWorkplace = new Map<WorkplaceId, Set<AccountId>>();
  const journalIdsByWorkplace = new Map<WorkplaceId, Set<JournalId>>();
  const mergeWorkplaces = new Set<WorkplaceId>();

  const addId = <K, V>(map: Map<K, Set<V>>, key: K, value: V) => {
    let set = map.get(key);
    if (!set) {
      set = new Set();
      map.set(key, set);
    }
    set.add(value);
  };

  for (const intent of intents) {
    switch (intent.kind) {
      case 'account.upsert':
        addId(accountIdsByWorkplace, intent.workplaceId, intent.accountId);
        addId(metadataAccountIdsByWorkplace, intent.workplaceId, intent.accountId);
        if (intent.openingBalancesAccountId) {
          addId(accountIdsByWorkplace, intent.workplaceId, intent.openingBalancesAccountId);
        }
        if (intent.openingJournalId) {
          addId(journalIdsByWorkplace, intent.workplaceId, intent.openingJournalId);
        }
        break;
      case 'account.tree_update':
        for (const id of intent.accountIds) addId(accountIdsByWorkplace, intent.workplaceId, id);
        break;
      case 'account.delete':
        addId(accountIdsByWorkplace, intent.workplaceId, intent.accountId);
        break;
      case 'account.recover':
        addId(accountIdsByWorkplace, intent.workplaceId, intent.accountId);
        addId(metadataAccountIdsByWorkplace, intent.workplaceId, intent.accountId);
        break;
      case 'account.merge':
        mergeWorkplaces.add(intent.workplaceId);
        addId(accountIdsByWorkplace, intent.workplaceId, intent.targetAccountId);
        addId(metadataAccountIdsByWorkplace, intent.workplaceId, intent.targetAccountId);
        for (const id of intent.sourceAccountIds) {
          addId(accountIdsByWorkplace, intent.workplaceId, id);
        }
        break;
    }
  }

  for (const model of eagerOperations) {
    if (model instanceof Account) {
      addId(accountIdsByWorkplace, model.workplaceId, model.id);
    } else if (model instanceof AccountMetadata) {
      addId(accountIdsByWorkplace, model.workplaceId, model.accountId);
      addId(metadataAccountIdsByWorkplace, model.workplaceId, model.accountId);
    }
  }

  const allWorkplaces = new Set<WorkplaceId>([
    ...accountIdsByWorkplace.keys(),
    ...metadataAccountIdsByWorkplace.keys(),
    ...journalIdsByWorkplace.keys(),
    ...mergeWorkplaces,
  ]);
  const result = new Map<WorkplaceId, AccountOutboxPreloadWorkplace>();

  await Promise.all(
    [...allWorkplaces].map(async workplaceId => {
      if (mergeWorkplaces.has(workplaceId)) {
        const [accounts, metadata, journals, budgets, scopes] = await Promise.all([
          database.collections
            .get<Account>('accounts')
            .query(Q.where('workplace_id', workplaceId))
            .fetch(),
          database.collections
            .get<AccountMetadata>('account_metadata')
            .query(Q.where('workplace_id', workplaceId))
            .fetch(),
          database.collections
            .get<Journal>('journals')
            .query(Q.where('workplace_id', workplaceId))
            .fetch(),
          database.collections
            .get<Budget>('budgets')
            .query(Q.where('workplace_id', workplaceId))
            .fetch(),
          database.collections
            .get<BudgetScope>('budget_scopes')
            .query(Q.where('workplace_id', workplaceId))
            .fetch(),
        ]);
        const budgetScopesByBudgetId = new Map<BudgetId, BudgetScope[]>();
        for (const scope of scopes) {
          appendToMapArray(budgetScopesByBudgetId, scope.budgetId, scope);
        }
        result.set(workplaceId, {
          accountsById: new Map(accounts.map(account => [account.id, account])),
          metadataByAccountId: new Map(metadata.map(row => [row.accountId, row])),
          journalsById: new Map(journals.map(journal => [journal.id, journal])),
          budgetsById: new Map(budgets.map(budget => [budget.id, budget])),
          budgetScopesByBudgetId,
        });
        return;
      }

      const accountIds = [...(accountIdsByWorkplace.get(workplaceId) ?? [])];
      const metadataAccountIds = [...(metadataAccountIdsByWorkplace.get(workplaceId) ?? [])];
      const journalIds = [...(journalIdsByWorkplace.get(workplaceId) ?? [])];
      const [accounts, metadata, journals] = await Promise.all([
        accountIds.length > 0
          ? database.collections
              .get<Account>('accounts')
              .query(Q.where('workplace_id', workplaceId), Q.where('id', Q.oneOf(accountIds)))
              .fetch()
          : Promise.resolve([] as Account[]),
        metadataAccountIds.length > 0
          ? database.collections
              .get<AccountMetadata>('account_metadata')
              .query(
                Q.where('workplace_id', workplaceId),
                Q.where('account_id', Q.oneOf(metadataAccountIds)),
              )
              .fetch()
          : Promise.resolve([] as AccountMetadata[]),
        journalIds.length > 0
          ? database.collections
              .get<Journal>('journals')
              .query(Q.where('workplace_id', workplaceId), Q.where('id', Q.oneOf(journalIds)))
              .fetch()
          : Promise.resolve([] as Journal[]),
      ]);
      result.set(workplaceId, {
        accountsById: new Map(accounts.map(account => [account.id, account])),
        metadataByAccountId: new Map(metadata.map(row => [row.accountId, row])),
        journalsById: new Map(journals.map(journal => [journal.id, journal])),
        budgetsById: new Map(),
        budgetScopesByBudgetId: new Map(),
      });
    }),
  );

  return result;
}

export function buildAccountOutboxInputsByWorkplaceSync(params: {
  intents: readonly AccountSyncIntent[];
  operations: readonly Model[];
  preloadedByWorkplace?: ReadonlyMap<WorkplaceId, AccountOutboxPreloadWorkplace>;
  outboxContextByWorkplace?: ReadonlyMap<WorkplaceId, SyncOutboxWorkplaceContext>;
  claimedAccountIds?: ReadonlySet<AccountId>;
  clientEditedAt?: number;
}): {
  inputsByWorkplace: Map<WorkplaceId, EnqueueSyncOutboxActionInput[]>;
  claimedJournalIds: Set<JournalId>;
  claimedPlannedPaymentIds: Set<PlannedPaymentId>;
  claimedBudgetIds: Set<BudgetId>;
  claimedAccountMatcherIds: Set<string>;
} {
  const {
    intents,
    operations,
    preloadedByWorkplace,
    outboxContextByWorkplace,
    claimedAccountIds = new Set(),
    clientEditedAt,
  } = params;
  const modelsByWorkplace = collectModelsByWorkplace(operations);

  const intentsByWorkplace = new Map<WorkplaceId, AccountSyncIntent[]>();
  for (const intent of intents) {
    appendToMapArray(intentsByWorkplace, intent.workplaceId, intent);
  }
  for (const [workplaceId, bucket] of modelsByWorkplace) {
    if (!intentsByWorkplace.has(workplaceId) && hasAccountRelevantModels(bucket)) {
      intentsByWorkplace.set(workplaceId, []);
    }
  }
  if (intentsByWorkplace.size === 0) {
    return {
      inputsByWorkplace: new Map(),
      claimedJournalIds: new Set(),
      claimedPlannedPaymentIds: new Set(),
      claimedBudgetIds: new Set(),
      claimedAccountMatcherIds: new Set(),
    };
  }

  const now = clientEditedAt ?? Date.now();
  const inputsByWorkplace = new Map<WorkplaceId, EnqueueSyncOutboxActionInput[]>();
  const claimedJournalIds = new Set<JournalId>();
  const claimedPlannedPaymentIds = new Set<PlannedPaymentId>();
  const claimedBudgetIds = new Set<BudgetId>();
  const claimedAccountMatcherIds = new Set<string>();

  for (const [workplaceId, rawIntents] of intentsByWorkplace) {
    const bucket = modelsByWorkplace.get(workplaceId) ?? emptyWorkplaceModels();
    const resolvedIntents = normalizeIntents(rawIntents, bucket, claimedAccountIds);
    if (resolvedIntents.length === 0) continue;

    const preloaded = preloadedByWorkplace?.get(workplaceId);
    const accounts = new Map<AccountId, Account>(preloaded?.accountsById ?? []);
    for (const [id, account] of bucket.accountsById) accounts.set(id, account);

    const existingMetadataByAccount = new Map<AccountId, AccountMetadata>(
      preloaded?.metadataByAccountId ?? [],
    );
    const journals = new Map<JournalId, Journal>(preloaded?.journalsById ?? []);
    for (const [id, journal] of bucket.journalsById) journals.set(id, journal);

    const existingActions = unappliedActionsFromContext(outboxContextByWorkplace?.get(workplaceId));

    const inputs: EnqueueSyncOutboxActionInput[] = [];
    for (const intent of resolvedIntents) {
      if (intent.kind === 'account.upsert' && intent.openingJournalId) {
        claimedJournalIds.add(intent.openingJournalId);
      } else if (intent.kind === 'account.merge') {
        for (const journalId of bucket.affectedJournalIds) {
          claimedJournalIds.add(journalId);
        }
        for (const payment of bucket.plannedPayments) {
          claimedPlannedPaymentIds.add(payment.id);
        }
        for (const budgetId of bucket.affectedBudgetIds) {
          claimedBudgetIds.add(budgetId);
        }
        for (const matcher of bucket.activeMatchers) {
          claimedAccountMatcherIds.add(matcher.id);
        }
        for (const matcher of bucket.destroyedMatchers) {
          claimedAccountMatcherIds.add(matcher.id);
        }
      }
      const built = buildActionForIntent({
        intent,
        bucket,
        accounts,
        existingMetadataByAccount,
        journals,
        preloadedBudgets: preloaded?.budgetsById ?? new Map(),
        preloadedBudgetScopes: preloaded?.budgetScopesByBudgetId ?? new Map(),
        existingActions,
        now,
      });
      if (built) inputs.push(built);
    }
    if (inputs.length > 0) {
      inputsByWorkplace.set(workplaceId, inputs);
    }
  }

  return {
    inputsByWorkplace,
    claimedJournalIds,
    claimedPlannedPaymentIds,
    claimedBudgetIds,
    claimedAccountMatcherIds,
  };
}

export function prepareAccountOutboxOperationsSync(params: {
  intents: readonly AccountSyncIntent[];
  operations: readonly Model[];
  preloadedByWorkplace?: ReadonlyMap<WorkplaceId, AccountOutboxPreloadWorkplace>;
  outboxContextByWorkplace: ReadonlyMap<WorkplaceId, SyncOutboxWorkplaceContext>;
  clientEditedAt?: number;
}): Model[] {
  const { inputsByWorkplace } = buildAccountOutboxInputsByWorkplaceSync(params);
  return prepareOutboxBatchesByWorkplaceSync(inputsByWorkplace, params.outboxContextByWorkplace);
}

export async function prepareAccountOutboxOperations(params: {
  intents: readonly AccountSyncIntent[];
  operations: readonly Model[];
  clientEditedAt?: number;
}): Promise<() => Model[]> {
  const workplaceIds = new Set<WorkplaceId>(params.intents.map(intent => intent.workplaceId));
  for (const model of params.operations) {
    if (model instanceof Account || model instanceof AccountMetadata) {
      workplaceIds.add(model.workplaceId);
    }
  }
  if (workplaceIds.size === 0) return () => [];
  const [preloadedByWorkplace, outboxContextByWorkplace] = await Promise.all([
    preloadAccountOutboxData({ intents: params.intents, eagerOperations: params.operations }),
    syncOutboxRepository.preloadEnqueueContext([...workplaceIds]),
  ]);
  return () =>
    prepareAccountOutboxOperationsSync({
      ...params,
      preloadedByWorkplace,
      outboxContextByWorkplace,
    });
}
