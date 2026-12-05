import { database } from '@/src/data/database/Database';
import AuditLog from '@/src/data/models/AuditLog';
import Budget from '@/src/data/models/Budget';
import BudgetScope from '@/src/data/models/BudgetScope';
import {
  type EnqueueSyncOutboxActionInput,
  type SyncOutboxWorkplaceContext,
} from '@/src/data/repositories/SyncOutboxRepository';
import { prepareOutboxBatchesByWorkplaceSync } from '@/src/data/repositories/syncOutboxBatch';
import {
  serializeSyncBudget,
  serializeSyncBudgetScope,
} from '@/src/services/sync/accountSyncPayload';
import type {
  SyncBudgetDeletePayload,
  SyncBudgetUpsertPayload,
} from '@/src/services/sync/budgetSyncPayload';
import { serializeSyncAuditEvent } from '@/src/services/sync/journalSyncPayload';
import {
  formatSyncAggregateKey,
  type SyncAggregateKey,
  type SyncAuditEventPayload,
  type SyncHardDeleteTombstone,
} from '@/src/services/sync/outboxContracts';
import type { BudgetId, WorkplaceId } from '@/src/types/ids';
import { Model, Q } from '@nozbe/watermelondb';

export type BudgetSyncIntent =
  | {
      kind: 'budget.upsert';
      workplaceId: WorkplaceId;
      budgetId: BudgetId;
    }
  | {
      kind: 'budget.delete';
      workplaceId: WorkplaceId;
      budgetId: BudgetId;
    };

export interface BudgetOutboxPreloadWorkplace {
  budgetsById: Map<BudgetId, Budget>;
  budgetScopesByBudgetId: Map<BudgetId, BudgetScope[]>;
}

interface WorkplaceStagedBudgetModels {
  activeBudgetsById: Map<BudgetId, Budget>;
  destroyedBudgetsById: Map<BudgetId, Budget>;
  activeBudgetScopesByBudgetId: Map<BudgetId, BudgetScope[]>;
  destroyedBudgetScopesByBudgetId: Map<BudgetId, BudgetScope[]>;
  destroyedBudgetScopeIds: Set<string>;
  auditLogsByBudgetId: Map<BudgetId, AuditLog[]>;
}

function emptyWorkplaceModels(): WorkplaceStagedBudgetModels {
  return {
    activeBudgetsById: new Map(),
    destroyedBudgetsById: new Map(),
    activeBudgetScopesByBudgetId: new Map(),
    destroyedBudgetScopesByBudgetId: new Map(),
    destroyedBudgetScopeIds: new Set(),
    auditLogsByBudgetId: new Map(),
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

function resolveScopeBudgetId(scope: BudgetScope): BudgetId {
  return scope.budgetId || (scope.budget.id as BudgetId);
}

function collectModelsByWorkplace(
  operations: readonly Model[],
): Map<WorkplaceId, WorkplaceStagedBudgetModels> {
  const byWorkplace = new Map<WorkplaceId, WorkplaceStagedBudgetModels>();
  const ensure = (workplaceId: WorkplaceId): WorkplaceStagedBudgetModels => {
    let bucket = byWorkplace.get(workplaceId);
    if (!bucket) {
      bucket = emptyWorkplaceModels();
      byWorkplace.set(workplaceId, bucket);
    }
    return bucket;
  };

  for (const model of operations) {
    if (model instanceof Budget) {
      const bucket = ensure(model.workplaceId);
      if (model._preparedState === 'destroyPermanently') {
        bucket.destroyedBudgetsById.set(model.id, model);
      } else {
        bucket.activeBudgetsById.set(model.id, model);
      }
    } else if (model instanceof BudgetScope) {
      const bucket = ensure(model.workplaceId);
      const budgetId = resolveScopeBudgetId(model);
      if (model._preparedState === 'destroyPermanently') {
        bucket.destroyedBudgetScopeIds.add(model.id);
        appendToMapArray(bucket.destroyedBudgetScopesByBudgetId, budgetId, model);
      } else {
        appendToMapArray(bucket.activeBudgetScopesByBudgetId, budgetId, model);
      }
    } else if (model instanceof AuditLog && model.entityType === 'budget') {
      appendToMapArray(
        ensure(model.workplaceId).auditLogsByBudgetId,
        model.entityId as BudgetId,
        model,
      );
    }
  }

  return byWorkplace;
}

function hasBudgetRelevantModels(bucket: WorkplaceStagedBudgetModels): boolean {
  return (
    bucket.activeBudgetsById.size > 0 ||
    bucket.destroyedBudgetsById.size > 0 ||
    bucket.activeBudgetScopesByBudgetId.size > 0 ||
    bucket.destroyedBudgetScopesByBudgetId.size > 0
  );
}

function normalizeIntents(
  rawIntents: readonly BudgetSyncIntent[],
  bucket: WorkplaceStagedBudgetModels,
  preloaded: BudgetOutboxPreloadWorkplace | undefined,
  claimedBudgetIds: ReadonlySet<BudgetId>,
): BudgetSyncIntent[] {
  const byId = new Map<BudgetId, BudgetSyncIntent>();

  for (const intent of rawIntents) {
    if (claimedBudgetIds.has(intent.budgetId)) continue;
    const isDestroyed = bucket.destroyedBudgetsById.has(intent.budgetId);
    const hasBudget =
      isDestroyed ||
      bucket.activeBudgetsById.has(intent.budgetId) ||
      (preloaded?.budgetsById.has(intent.budgetId) ?? false);
    if (!hasBudget) continue;
    const existing = byId.get(intent.budgetId);
    const resolvedKind =
      intent.kind === 'budget.delete' || existing?.kind === 'budget.delete' || isDestroyed
        ? 'budget.delete'
        : 'budget.upsert';
    byId.set(intent.budgetId, {
      kind: resolvedKind,
      workplaceId: intent.workplaceId,
      budgetId: intent.budgetId,
    });
  }

  const implicitBudgetIds = new Set<BudgetId>([
    ...bucket.activeBudgetsById.keys(),
    ...bucket.destroyedBudgetsById.keys(),
    ...bucket.activeBudgetScopesByBudgetId.keys(),
    ...bucket.destroyedBudgetScopesByBudgetId.keys(),
  ]);

  for (const budgetId of implicitBudgetIds) {
    if (claimedBudgetIds.has(budgetId) || byId.has(budgetId)) continue;
    const isDestroyed = bucket.destroyedBudgetsById.has(budgetId);
    const budget =
      bucket.destroyedBudgetsById.get(budgetId) ??
      bucket.activeBudgetsById.get(budgetId) ??
      preloaded?.budgetsById.get(budgetId);
    if (!budget) continue;
    byId.set(budgetId, {
      kind: isDestroyed ? 'budget.delete' : 'budget.upsert',
      workplaceId: budget.workplaceId,
      budgetId,
    });
  }

  return [...byId.values()];
}

function collectBudgetAuditEvents(
  bucket: WorkplaceStagedBudgetModels,
  budgetId: BudgetId,
  now: number,
): SyncAuditEventPayload[] {
  const rawLogs = bucket.auditLogsByBudgetId.get(budgetId) ?? [];
  return dedupeById(rawLogs)
    .sort((left, right) => left.timestamp - right.timestamp || left.id.localeCompare(right.id))
    .map(log => serializeSyncAuditEvent(log, now));
}

function sortBudgetScopes(scopes: Iterable<BudgetScope>): BudgetScope[] {
  return [...scopes].sort(
    (left, right) =>
      left.accountId.localeCompare(right.accountId) || left.id.localeCompare(right.id),
  );
}

function buildActionForIntent(params: {
  intent: BudgetSyncIntent;
  bucket: WorkplaceStagedBudgetModels;
  preloaded: BudgetOutboxPreloadWorkplace | undefined;
  now: number;
}): EnqueueSyncOutboxActionInput | null {
  const { intent, bucket, preloaded, now } = params;
  const primaryKey = formatSyncAggregateKey('budget', intent.budgetId);
  const aggregateKeys: SyncAggregateKey[] = [primaryKey];

  if (intent.kind === 'budget.delete') {
    const budget =
      bucket.destroyedBudgetsById.get(intent.budgetId) ??
      preloaded?.budgetsById.get(intent.budgetId);
    if (!budget) return null;

    const scopeMap = new Map<string, BudgetScope>();
    for (const scope of preloaded?.budgetScopesByBudgetId.get(intent.budgetId) ?? []) {
      scopeMap.set(scope.id, scope);
    }
    for (const scope of bucket.destroyedBudgetScopesByBudgetId.get(intent.budgetId) ?? []) {
      scopeMap.set(scope.id, scope);
    }
    const scopes = sortBudgetScopes(scopeMap.values());

    const serializedBudget = serializeSyncBudget(budget, now);
    const serializedScopes = scopes.map(scope => serializeSyncBudgetScope(scope, now));
    const tombstone: SyncHardDeleteTombstone = {
      entityType: 'budget',
      entityId: budget.id,
      workplaceId: intent.workplaceId,
      deletedAt: now,
      lastKnownSummary: budget.name,
    };
    const payload: SyncBudgetDeletePayload = {
      tombstone,
      budget: serializedBudget,
      budgetScopes: serializedScopes,
    };
    const dependencies = excludeSelfKeys(
      [
        ...serializedBudget.assetAccountIds.map(accountId =>
          formatSyncAggregateKey('account', accountId),
        ),
        ...serializedScopes.map(scope => formatSyncAggregateKey('account', scope.accountId)),
      ],
      aggregateKeys,
    );

    return {
      workplaceId: intent.workplaceId,
      kind: 'budget.delete',
      primaryAggregateKey: primaryKey,
      aggregateKeys,
      dependencies,
      payload,
      auditEvents: collectBudgetAuditEvents(bucket, budget.id, now),
      clientEditedAt: now,
    };
  }

  const budget =
    bucket.activeBudgetsById.get(intent.budgetId) ?? preloaded?.budgetsById.get(intent.budgetId);
  if (!budget) return null;

  const scopeMap = new Map<string, BudgetScope>();
  for (const scope of preloaded?.budgetScopesByBudgetId.get(intent.budgetId) ?? []) {
    if (!bucket.destroyedBudgetScopeIds.has(scope.id)) {
      scopeMap.set(scope.id, scope);
    }
  }
  for (const scope of bucket.activeBudgetScopesByBudgetId.get(intent.budgetId) ?? []) {
    scopeMap.set(scope.id, scope);
  }
  const scopes = sortBudgetScopes(scopeMap.values());

  const serializedBudget = serializeSyncBudget(budget, now);
  const serializedScopes = scopes.map(scope => serializeSyncBudgetScope(scope, now));
  const payload: SyncBudgetUpsertPayload = {
    budget: serializedBudget,
    budgetScopes: serializedScopes,
  };
  const dependencies = excludeSelfKeys(
    [
      ...serializedBudget.assetAccountIds.map(accountId =>
        formatSyncAggregateKey('account', accountId),
      ),
      ...serializedScopes.map(scope => formatSyncAggregateKey('account', scope.accountId)),
    ],
    aggregateKeys,
  );

  return {
    workplaceId: intent.workplaceId,
    kind: 'budget.upsert',
    primaryAggregateKey: primaryKey,
    aggregateKeys,
    dependencies,
    payload,
    auditEvents: collectBudgetAuditEvents(bucket, budget.id, now),
    clientEditedAt: now,
  };
}

export async function preloadBudgetOutboxData(params: {
  intents: readonly BudgetSyncIntent[];
  eagerOperations?: readonly Model[];
}): Promise<Map<WorkplaceId, BudgetOutboxPreloadWorkplace>> {
  const { intents, eagerOperations = [] } = params;
  const budgetIdsByWorkplace = new Map<WorkplaceId, Set<BudgetId>>();

  const addBudgetId = (workplaceId: WorkplaceId, budgetId: BudgetId) => {
    let ids = budgetIdsByWorkplace.get(workplaceId);
    if (!ids) {
      ids = new Set();
      budgetIdsByWorkplace.set(workplaceId, ids);
    }
    ids.add(budgetId);
  };

  for (const intent of intents) {
    addBudgetId(intent.workplaceId, intent.budgetId);
  }
  for (const model of eagerOperations) {
    if (model instanceof Budget) {
      addBudgetId(model.workplaceId, model.id);
    } else if (model instanceof BudgetScope) {
      addBudgetId(model.workplaceId, resolveScopeBudgetId(model));
    }
  }

  const result = new Map<WorkplaceId, BudgetOutboxPreloadWorkplace>();
  if (budgetIdsByWorkplace.size === 0) return result;

  await Promise.all(
    [...budgetIdsByWorkplace].map(async ([workplaceId, idSet]) => {
      const budgetIds = [...idSet];
      const [budgets, scopes] = await Promise.all([
        database.collections
          .get<Budget>('budgets')
          .query(Q.where('workplace_id', workplaceId), Q.where('id', Q.oneOf(budgetIds)))
          .fetch(),
        database.collections
          .get<BudgetScope>('budget_scopes')
          .query(Q.where('workplace_id', workplaceId), Q.where('budget_id', Q.oneOf(budgetIds)))
          .fetch(),
      ]);
      const budgetScopesByBudgetId = new Map<BudgetId, BudgetScope[]>();
      for (const scope of scopes) {
        appendToMapArray(budgetScopesByBudgetId, resolveScopeBudgetId(scope), scope);
      }
      result.set(workplaceId, {
        budgetsById: new Map(budgets.map(budget => [budget.id, budget])),
        budgetScopesByBudgetId,
      });
    }),
  );

  return result;
}

export function buildBudgetOutboxInputsByWorkplaceSync(params: {
  intents: readonly BudgetSyncIntent[];
  operations: readonly Model[];
  preloadedByWorkplace?: ReadonlyMap<WorkplaceId, BudgetOutboxPreloadWorkplace>;
  claimedBudgetIds?: ReadonlySet<BudgetId>;
  clientEditedAt?: number;
}): Map<WorkplaceId, EnqueueSyncOutboxActionInput[]> {
  const {
    intents,
    operations,
    preloadedByWorkplace,
    claimedBudgetIds = new Set(),
    clientEditedAt,
  } = params;
  const modelsByWorkplace = collectModelsByWorkplace(operations);

  const intentsByWorkplace = new Map<WorkplaceId, BudgetSyncIntent[]>();
  for (const intent of intents) {
    appendToMapArray(intentsByWorkplace, intent.workplaceId, intent);
  }
  for (const [workplaceId, bucket] of modelsByWorkplace) {
    if (!intentsByWorkplace.has(workplaceId) && hasBudgetRelevantModels(bucket)) {
      intentsByWorkplace.set(workplaceId, []);
    }
  }
  if (intentsByWorkplace.size === 0) return new Map();

  const now = clientEditedAt ?? Date.now();
  const inputsByWorkplace = new Map<WorkplaceId, EnqueueSyncOutboxActionInput[]>();

  for (const [workplaceId, rawIntents] of intentsByWorkplace) {
    const bucket = modelsByWorkplace.get(workplaceId) ?? emptyWorkplaceModels();
    const preloaded = preloadedByWorkplace?.get(workplaceId);
    const resolvedIntents = normalizeIntents(rawIntents, bucket, preloaded, claimedBudgetIds);
    if (resolvedIntents.length === 0) continue;

    const inputs: EnqueueSyncOutboxActionInput[] = [];
    for (const intent of resolvedIntents) {
      const built = buildActionForIntent({ intent, bucket, preloaded, now });
      if (built) inputs.push(built);
    }
    if (inputs.length > 0) {
      inputsByWorkplace.set(workplaceId, inputs);
    }
  }

  return inputsByWorkplace;
}

export function prepareBudgetOutboxOperationsSync(params: {
  intents: readonly BudgetSyncIntent[];
  operations: readonly Model[];
  preloadedByWorkplace?: ReadonlyMap<WorkplaceId, BudgetOutboxPreloadWorkplace>;
  outboxContextByWorkplace: ReadonlyMap<WorkplaceId, SyncOutboxWorkplaceContext>;
  claimedBudgetIds?: ReadonlySet<BudgetId>;
  clientEditedAt?: number;
}): Model[] {
  const inputsByWorkplace = buildBudgetOutboxInputsByWorkplaceSync(params);
  return prepareOutboxBatchesByWorkplaceSync(inputsByWorkplace, params.outboxContextByWorkplace);
}
