import { isRecord } from '@/src/data/repositories/syncOutboxBatch';
import { readCaptureMetadata } from '@/src/domain/transaction-intelligence/captureMetadata';
import {
  formatSyncAggregateKey,
  type SyncActionId,
  type SyncAggregateKey,
  type SyncAuditEventPayload,
  type SyncOutboxActionRecord,
} from '@/src/services/sync/outboxContracts';
import type { AccountId } from '@/src/types/ids';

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

export function findAccountReferencePrerequisiteActionIds(
  existingActions: readonly SyncOutboxActionRecord[],
  accountId: AccountId,
): SyncActionId[] {
  const accountKey = formatSyncAggregateKey('account', accountId);
  const accountIdSet = new Set<string>([accountId]);
  return existingActions
    .filter(
      action =>
        action.aggregateKeys.includes(accountKey) ||
        action.dependencies.includes(accountKey) ||
        payloadReferencesAnyAccount(action.payload, accountIdSet) ||
        auditEventsReferenceAnyAccount(action.auditEvents, accountIdSet),
    )
    .map(action => action.actionId);
}

export function findMergePrerequisiteActionIds(
  existingActions: readonly SyncOutboxActionRecord[],
  aggregateKeys: readonly SyncAggregateKey[],
  sourceAccountIds: readonly AccountId[],
): SyncActionId[] {
  const ownedKeys = new Set<SyncAggregateKey>(aggregateKeys);
  const sourceIdSet = new Set<string>(sourceAccountIds);
  return existingActions
    .filter(
      action =>
        action.aggregateKeys.some(key => ownedKeys.has(key)) ||
        action.dependencies.some(key => ownedKeys.has(key)) ||
        payloadReferencesAnyAccount(action.payload, sourceIdSet) ||
        auditEventsReferenceAnyAccount(action.auditEvents, sourceIdSet),
    )
    .map(action => action.actionId);
}
