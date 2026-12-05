import {
  syncOutboxRepository,
  type EnqueueSyncOutboxActionInput,
  type SyncOutboxWorkplaceContext,
} from '@/src/data/repositories/SyncOutboxRepository';
import {
  parseSyncActionId,
  type SyncActionId,
  type SyncAggregateKey,
  type SyncOutboxActionRecord,
  type SyncOutboxActionStatus,
} from '@/src/services/sync/outboxContracts';
import { isRecord } from '@/src/services/sync/payloadUtils';
import type { WorkplaceId } from '@/src/types/ids';
import { generator } from '@/src/utils/idGenerator';
import type { Model } from '@nozbe/watermelondb';

export const UNAPPLIED_SYNC_ACTION_STATUSES: readonly SyncOutboxActionStatus[] = [
  'pending',
  'in_flight',
  'held',
  'conflicted',
  'failed_validation',
];

export { isRecord };

export function getOrCreateMapValue<K, V>(map: Map<K, V>, key: K, create: () => V): V {
  let existing = map.get(key);
  if (existing === undefined) {
    existing = create();
    map.set(key, existing);
  }
  return existing;
}

export function appendToMapArray<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const existing = map.get(key);
  if (existing) existing.push(value);
  else map.set(key, [value]);
}

export function dedupeById<T extends { id: string }>(items: readonly T[]): T[] {
  return [...new Map(items.map(item => [item.id, item])).values()];
}

export function excludeSelfKeys(
  dependencies: readonly SyncAggregateKey[],
  ownKeys: readonly SyncAggregateKey[],
): SyncAggregateKey[] {
  const own = new Set(ownKeys);
  return [...new Set(dependencies)].filter(key => !own.has(key));
}

/**
 * Orders outbox actions within one write batch so any action producing an aggregate key
 * precedes actions in the same batch that declare that key in `dependencies`.
 */
export function orderOutboxInputsTopologically(
  inputs: readonly EnqueueSyncOutboxActionInput[],
): EnqueueSyncOutboxActionInput[] {
  if (inputs.length <= 1) return [...inputs];
  const ownKeys = inputs.map(
    input => new Set([input.primaryAggregateKey, ...(input.aggregateKeys ?? [])]),
  );
  const edges = inputs.map(() => new Set<number>());
  const inDegree = inputs.map(() => 0);
  const addEdge = (from: number, to: number) => {
    if (from === to || edges[from].has(to)) return;
    edges[from].add(to);
    inDegree[to]++;
  };

  for (let i = 0; i < inputs.length; i++) {
    for (let j = i + 1; j < inputs.length; j++) {
      for (const key of ownKeys[i]) {
        if (ownKeys[j].has(key)) {
          addEdge(i, j);
          break;
        }
      }
    }
    for (const dep of inputs[i].dependencies ?? []) {
      for (let j = 0; j < inputs.length; j++) {
        if (i !== j && ownKeys[j].has(dep)) {
          addEdge(j, i);
        }
      }
    }
  }

  const ready = inDegree.map((deg, idx) => (deg === 0 ? idx : -1)).filter(idx => idx >= 0);
  const orderedIndices: number[] = [];
  const emitted = new Set<number>();

  while (ready.length > 0) {
    ready.sort((a, b) => a - b);
    const current = ready.shift()!;
    orderedIndices.push(current);
    emitted.add(current);
    for (const next of edges[current]) {
      inDegree[next]--;
      if (inDegree[next] === 0) ready.push(next);
    }
  }

  for (let i = 0; i < inputs.length; i++) {
    if (!emitted.has(i)) orderedIndices.push(i);
  }
  return orderedIndices.map(idx => inputs[idx]);
}

export function unappliedActionsFromContext(
  context: SyncOutboxWorkplaceContext | undefined,
): SyncOutboxActionRecord[] {
  if (!context) return [];
  return context.existingActions.filter(row => UNAPPLIED_SYNC_ACTION_STATUSES.includes(row.status));
}

function buildBatchInputsWithPrerequisites(
  inputs: readonly EnqueueSyncOutboxActionInput[],
  existingUnapplied: readonly SyncOutboxActionRecord[],
): EnqueueSyncOutboxActionInput[] {
  const orderedInputs = orderOutboxInputsTopologically(inputs);
  const actionsByKey = new Map<SyncAggregateKey, SyncActionId[]>();
  for (const row of existingUnapplied) {
    for (const key of row.aggregateKeys) {
      appendToMapArray(actionsByKey, key, row.actionId);
    }
  }

  return orderedInputs.map(input => {
    const actionId = input.actionId ?? parseSyncActionId(generator());
    const keys = [input.primaryAggregateKey, ...(input.aggregateKeys ?? [])];
    const prerequisiteSet = new Set<SyncActionId>(input.prerequisiteActionIds ?? []);
    for (const key of [...keys, ...(input.dependencies ?? [])]) {
      for (const priorId of actionsByKey.get(key) ?? []) {
        prerequisiteSet.add(priorId);
      }
    }
    for (const key of new Set(keys)) {
      appendToMapArray(actionsByKey, key, actionId);
    }
    return {
      ...input,
      actionId,
      prerequisiteActionIds: [...prerequisiteSet],
    };
  });
}

/**
 * Synchronously assigns action IDs, links prerequisite edges, and prepares outbox create
 * operations from preloaded workplace outbox context so zero awaits occur after model writes.
 */
export function prepareWorkplaceOutboxBatchSync(
  workplaceId: WorkplaceId,
  inputs: readonly EnqueueSyncOutboxActionInput[],
  context: ReadonlyMap<WorkplaceId, SyncOutboxWorkplaceContext>,
): () => Model[] {
  if (inputs.length === 0) return () => [];
  const withPrerequisites = buildBatchInputsWithPrerequisites(
    inputs,
    unappliedActionsFromContext(context.get(workplaceId)),
  );
  return syncOutboxRepository.prepareEnqueueBatchSync(withPrerequisites, context).operations;
}

/**
 * Synchronously prepares outbox create operations across all workplaces using preloaded context.
 */
export function prepareOutboxBatchesByWorkplaceSync(
  inputsByWorkplace: ReadonlyMap<WorkplaceId, readonly EnqueueSyncOutboxActionInput[]>,
  context: ReadonlyMap<WorkplaceId, SyncOutboxWorkplaceContext>,
): Model[] {
  if (inputsByWorkplace.size === 0) return [];
  const operations: Model[] = [];
  for (const [workplaceId, inputs] of inputsByWorkplace) {
    if (inputs.length === 0) continue;
    operations.push(...prepareWorkplaceOutboxBatchSync(workplaceId, inputs, context)());
  }
  return operations;
}

export async function prepareWorkplaceOutboxBatch(
  workplaceId: WorkplaceId,
  inputs: readonly EnqueueSyncOutboxActionInput[],
): Promise<() => Model[]> {
  if (inputs.length === 0) return () => [];
  const context = await syncOutboxRepository.preloadEnqueueContext([workplaceId]);
  return prepareWorkplaceOutboxBatchSync(workplaceId, inputs, context);
}

export async function prepareOutboxBatchesByWorkplace(
  inputsByWorkplace: ReadonlyMap<WorkplaceId, readonly EnqueueSyncOutboxActionInput[]>,
): Promise<() => Model[]> {
  const workplaceIds = [...inputsByWorkplace.keys()].filter(
    id => (inputsByWorkplace.get(id)?.length ?? 0) > 0,
  );
  if (workplaceIds.length === 0) return () => [];
  const context = await syncOutboxRepository.preloadEnqueueContext(workplaceIds);
  return () => prepareOutboxBatchesByWorkplaceSync(inputsByWorkplace, context);
}
