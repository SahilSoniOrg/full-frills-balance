import {
  formatSyncAggregateKey,
  type SyncActionId,
  type SyncAggregateKey,
  type SyncOutboxActionRecord,
} from '@/src/services/sync/outboxContracts';
import type { AccountId } from '@/src/types/ids';

/**
 * Pending actions that own or declare a dependency on these aggregate keys.
 * Payload walking stays out: same-batch and prior-action edges come from keys
 * the writers already declared, which `buildBatchInputsWithPrerequisites` links.
 */
function actionIdsTouchingKeys(
  existingActions: readonly SyncOutboxActionRecord[],
  keys: ReadonlySet<SyncAggregateKey>,
): SyncActionId[] {
  return existingActions
    .filter(
      action =>
        action.aggregateKeys.some(key => keys.has(key)) ||
        action.dependencies.some(key => keys.has(key)),
    )
    .map(action => action.actionId);
}

export function findAccountReferencePrerequisiteActionIds(
  existingActions: readonly SyncOutboxActionRecord[],
  accountId: AccountId,
): SyncActionId[] {
  return actionIdsTouchingKeys(
    existingActions,
    new Set([formatSyncAggregateKey('account', accountId)]),
  );
}

export function findMergePrerequisiteActionIds(
  existingActions: readonly SyncOutboxActionRecord[],
  aggregateKeys: readonly SyncAggregateKey[],
): SyncActionId[] {
  return actionIdsTouchingKeys(existingActions, new Set(aggregateKeys));
}
