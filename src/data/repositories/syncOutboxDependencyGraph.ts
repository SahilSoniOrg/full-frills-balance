import type SyncConflict from '@/src/data/models/SyncConflict';
import type SyncOutboxAction from '@/src/data/models/SyncOutboxAction';
import type { SyncActionId, SyncOutboxActionRecord } from '@/src/services/sync/outboxContracts';

export interface OutboxBlockedScope {
  actionIds: Set<string>;
  aggregateKeys: Set<string>;
}

export interface OutboxDependencyDescriptor {
  prerequisiteActionIds: readonly string[];
  dependencies: readonly string[];
  aggregateKeys: readonly string[];
}

export function createBlockedScope(
  initialActionIds: Iterable<string> = [],
  initialAggregateKeys: Iterable<string> = [],
): OutboxBlockedScope {
  return {
    actionIds: new Set(initialActionIds),
    aggregateKeys: new Set(initialAggregateKeys),
  };
}

export function addBlockedAction(
  scope: OutboxBlockedScope,
  actionId: string,
  aggregateKeys: Iterable<string>,
): void {
  scope.actionIds.add(actionId);
  for (const key of aggregateKeys) {
    scope.aggregateKeys.add(key);
  }
}

export function isActionBlockedByScope(
  scope: OutboxBlockedScope,
  action: OutboxDependencyDescriptor,
): boolean {
  return (
    action.prerequisiteActionIds.some(id => scope.actionIds.has(id)) ||
    action.dependencies.some(key => scope.aggregateKeys.has(key)) ||
    action.aggregateKeys.some(key => scope.aggregateKeys.has(key))
  );
}

export function parseJsonStringArray(raw: string): string[] {
  const parsed: unknown = JSON.parse(raw);
  return Array.isArray(parsed) ? (parsed as string[]) : [];
}

export function collectBlockedScopeFromRows(params: {
  outboxRows: readonly SyncOutboxAction[];
  openConflicts?: readonly SyncConflict[];
  excludeConflictId?: string;
  excludeActionIds?: ReadonlySet<string>;
}): OutboxBlockedScope {
  const { outboxRows, openConflicts = [], excludeConflictId, excludeActionIds } = params;
  const scope = createBlockedScope();

  for (const conflict of openConflicts) {
    if (excludeConflictId && conflict.conflictId === excludeConflictId) continue;
    scope.actionIds.add(conflict.actionId);
    scope.aggregateKeys.add(conflict.aggregateKey);
  }

  for (const row of outboxRows) {
    if (excludeActionIds?.has(row.actionId)) continue;
    if (row.status === 'conflicted' || row.status === 'failed_validation') {
      addBlockedAction(scope, row.actionId, parseJsonStringArray(row.aggregateKeysJson));
    }
  }

  return scope;
}

/**
 * Selects eligible pending actions in sequence order while ensuring conflicted,
 * failed_validation, held, or backed-off actions only block their own dependents
 * and never block unrelated independent actions.
 */
export function selectEligibleOutboxBatch(
  allActions: readonly SyncOutboxActionRecord[],
  nowMs: number,
  forceRetry: boolean,
  maxBatchSize: number,
): SyncOutboxActionRecord[] {
  const blocked = createBlockedScope();
  const pendingPrerequisiteIds = new Set<string>();
  const eligible: SyncOutboxActionRecord[] = [];

  for (const action of allActions) {
    if (
      action.status === 'conflicted' ||
      action.status === 'failed_validation' ||
      action.status === 'held'
    ) {
      addBlockedAction(blocked, action.actionId, action.aggregateKeys);
      continue;
    }
    if (action.status !== 'pending') continue;

    if (isActionBlockedByScope(blocked, action)) {
      addBlockedAction(blocked, action.actionId, action.aggregateKeys);
      continue;
    }

    if (action.prerequisiteActionIds.some(id => pendingPrerequisiteIds.has(id))) {
      // Wait for the prerequisite action in this batch to finish before sending its dependent.
      pendingPrerequisiteIds.add(action.actionId);
      continue;
    }

    if (!forceRetry && action.nextRetryAt !== null && action.nextRetryAt > nowMs) {
      // Backed-off action blocks later actions on the same aggregate, not unrelated ones.
      addBlockedAction(blocked, action.actionId, action.aggregateKeys);
      continue;
    }

    eligible.push(action);
    pendingPrerequisiteIds.add(action.actionId);
    if (eligible.length >= maxBatchSize) break;
  }

  return eligible;
}

export function findReleasableHeldActionIds(
  allActions: readonly SyncOutboxActionRecord[],
): SyncActionId[] {
  const blocked = createBlockedScope();
  for (const action of allActions) {
    if (action.status === 'conflicted' || action.status === 'failed_validation') {
      addBlockedAction(blocked, action.actionId, action.aggregateKeys);
    }
  }
  return allActions
    .filter(action => action.status === 'held' && !isActionBlockedByScope(blocked, action))
    .map(action => action.actionId);
}
