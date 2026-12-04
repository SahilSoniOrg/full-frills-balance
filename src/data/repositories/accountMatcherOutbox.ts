import AccountMatcher from '@/src/data/models/AccountMatcher';
import AuditLog from '@/src/data/models/AuditLog';
import {
  type EnqueueSyncOutboxActionInput,
  type SyncOutboxWorkplaceContext,
} from '@/src/data/repositories/SyncOutboxRepository';
import { prepareOutboxBatchesByWorkplaceSync } from '@/src/data/repositories/syncOutboxBatch';
import {
  type SyncAccountMatcherDeletePayload,
  type SyncAccountMatcherUpsertPayload,
} from '@/src/services/sync/accountMatcherSyncPayload';
import { serializeSyncAccountMatcher } from '@/src/services/sync/accountSyncPayload';
import { serializeSyncAuditEvent } from '@/src/services/sync/journalSyncPayload';
import {
  formatSyncAggregateKey,
  type SyncAggregateKey,
  type SyncAuditEventPayload,
} from '@/src/services/sync/outboxContracts';
import type { WorkplaceId } from '@/src/types/ids';
import type { Model } from '@nozbe/watermelondb';

export type AccountMatcherSyncIntent =
  | {
      kind: 'account_matcher.upsert';
      workplaceId: WorkplaceId;
      matcherId: string;
    }
  | {
      kind: 'account_matcher.delete';
      workplaceId: WorkplaceId;
      matcherId: string;
    };

interface WorkplaceStagedAccountMatcherModels {
  activeMatchersById: Map<string, AccountMatcher>;
  destroyedMatchersById: Map<string, AccountMatcher>;
  auditLogsByMatcherId: Map<string, AuditLog[]>;
}

function emptyWorkplaceModels(): WorkplaceStagedAccountMatcherModels {
  return {
    activeMatchersById: new Map(),
    destroyedMatchersById: new Map(),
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

function collectModelsByWorkplace(
  operations: readonly Model[],
): Map<WorkplaceId, WorkplaceStagedAccountMatcherModels> {
  const byWorkplace = new Map<WorkplaceId, WorkplaceStagedAccountMatcherModels>();
  const ensure = (workplaceId: WorkplaceId): WorkplaceStagedAccountMatcherModels => {
    let bucket = byWorkplace.get(workplaceId);
    if (!bucket) {
      bucket = emptyWorkplaceModels();
      byWorkplace.set(workplaceId, bucket);
    }
    return bucket;
  };

  for (const model of operations) {
    if (model instanceof AccountMatcher) {
      const bucket = ensure(model.workplaceId);
      if (model._preparedState === 'destroyPermanently') {
        bucket.destroyedMatchersById.set(model.id, model);
      } else {
        bucket.activeMatchersById.set(model.id, model);
      }
    } else if (model instanceof AuditLog && model.entityType === 'account_matcher') {
      appendToMapArray(ensure(model.workplaceId).auditLogsByMatcherId, model.entityId, model);
    }
  }

  return byWorkplace;
}

function normalizeIntents(
  rawIntents: readonly AccountMatcherSyncIntent[],
  bucket: WorkplaceStagedAccountMatcherModels,
  claimedAccountMatcherIds: ReadonlySet<string>,
): AccountMatcherSyncIntent[] {
  const byId = new Map<string, AccountMatcherSyncIntent>();

  for (const intent of rawIntents) {
    if (claimedAccountMatcherIds.has(intent.matcherId)) continue;
    const destroyed = bucket.destroyedMatchersById.get(intent.matcherId);
    const active = bucket.activeMatchersById.get(intent.matcherId);
    if (!destroyed && !active) continue;
    byId.set(intent.matcherId, {
      kind: destroyed ? 'account_matcher.delete' : 'account_matcher.upsert',
      workplaceId: intent.workplaceId,
      matcherId: intent.matcherId,
    });
  }

  for (const [matcherId, matcher] of bucket.destroyedMatchersById) {
    if (claimedAccountMatcherIds.has(matcherId) || byId.has(matcherId)) continue;
    byId.set(matcherId, {
      kind: 'account_matcher.delete',
      workplaceId: matcher.workplaceId,
      matcherId,
    });
  }

  for (const [matcherId, matcher] of bucket.activeMatchersById) {
    if (claimedAccountMatcherIds.has(matcherId) || byId.has(matcherId)) continue;
    byId.set(matcherId, {
      kind: 'account_matcher.upsert',
      workplaceId: matcher.workplaceId,
      matcherId,
    });
  }

  // Emit deletes before upserts when a single session both removes a colliding
  // matcher (for example via move + coalesce) and updates/creates another.
  return [...byId.values()].sort((left, right) => {
    if (left.kind === right.kind) return left.matcherId.localeCompare(right.matcherId);
    return left.kind === 'account_matcher.delete' ? -1 : 1;
  });
}

function collectMatcherAuditEvents(
  bucket: WorkplaceStagedAccountMatcherModels,
  matcherId: string,
  now: number,
): SyncAuditEventPayload[] {
  const rawLogs = bucket.auditLogsByMatcherId.get(matcherId) ?? [];
  return dedupeById(rawLogs)
    .sort((left, right) => left.timestamp - right.timestamp || left.id.localeCompare(right.id))
    .map(log => serializeSyncAuditEvent(log, now));
}

function buildActionForIntent(params: {
  intent: AccountMatcherSyncIntent;
  bucket: WorkplaceStagedAccountMatcherModels;
  now: number;
}): EnqueueSyncOutboxActionInput | null {
  const { intent, bucket, now } = params;
  const primaryKey = formatSyncAggregateKey('account_matcher', intent.matcherId);
  const auditEvents = collectMatcherAuditEvents(bucket, intent.matcherId, now);

  if (intent.kind === 'account_matcher.delete') {
    const matcher = bucket.destroyedMatchersById.get(intent.matcherId);
    if (!matcher) return null;
    const payload: SyncAccountMatcherDeletePayload = {
      tombstone: {
        entityType: 'account_matcher',
        entityId: matcher.id,
        workplaceId: intent.workplaceId,
        deletedAt: now,
      },
    };
    const dependencies: SyncAggregateKey[] = [formatSyncAggregateKey('account', matcher.accountId)];
    return {
      workplaceId: intent.workplaceId,
      kind: 'account_matcher.delete',
      primaryAggregateKey: primaryKey,
      aggregateKeys: [primaryKey],
      dependencies,
      payload,
      auditEvents,
      clientEditedAt: now,
    };
  }

  const matcher = bucket.activeMatchersById.get(intent.matcherId);
  if (!matcher) return null;
  const payload: SyncAccountMatcherUpsertPayload = {
    accountMatcher: serializeSyncAccountMatcher(matcher, now),
  };
  const dependencies: SyncAggregateKey[] = [formatSyncAggregateKey('account', matcher.accountId)];
  return {
    workplaceId: intent.workplaceId,
    kind: 'account_matcher.upsert',
    primaryAggregateKey: primaryKey,
    aggregateKeys: [primaryKey],
    dependencies,
    payload,
    auditEvents,
    clientEditedAt: now,
  };
}

export function buildAccountMatcherOutboxInputsByWorkplaceSync(params: {
  intents: readonly AccountMatcherSyncIntent[];
  operations: readonly Model[];
  claimedAccountMatcherIds?: ReadonlySet<string>;
  clientEditedAt?: number;
}): Map<WorkplaceId, EnqueueSyncOutboxActionInput[]> {
  const { intents, operations, claimedAccountMatcherIds = new Set(), clientEditedAt } = params;
  const modelsByWorkplace = collectModelsByWorkplace(operations);

  const intentsByWorkplace = new Map<WorkplaceId, AccountMatcherSyncIntent[]>();
  for (const intent of intents) {
    appendToMapArray(intentsByWorkplace, intent.workplaceId, intent);
  }
  for (const [workplaceId, bucket] of modelsByWorkplace) {
    if (
      !intentsByWorkplace.has(workplaceId) &&
      (bucket.activeMatchersById.size > 0 || bucket.destroyedMatchersById.size > 0)
    ) {
      intentsByWorkplace.set(workplaceId, []);
    }
  }
  if (intentsByWorkplace.size === 0) return new Map();

  const now = clientEditedAt ?? Date.now();
  const inputsByWorkplace = new Map<WorkplaceId, EnqueueSyncOutboxActionInput[]>();

  for (const [workplaceId, rawIntents] of intentsByWorkplace) {
    const bucket = modelsByWorkplace.get(workplaceId) ?? emptyWorkplaceModels();
    const resolvedIntents = normalizeIntents(rawIntents, bucket, claimedAccountMatcherIds);
    if (resolvedIntents.length === 0) continue;

    const inputs: EnqueueSyncOutboxActionInput[] = [];
    for (const intent of resolvedIntents) {
      const built = buildActionForIntent({ intent, bucket, now });
      if (built) inputs.push(built);
    }
    if (inputs.length > 0) {
      inputsByWorkplace.set(workplaceId, inputs);
    }
  }

  return inputsByWorkplace;
}

export function prepareAccountMatcherOutboxOperationsSync(params: {
  intents: readonly AccountMatcherSyncIntent[];
  operations: readonly Model[];
  outboxContextByWorkplace: ReadonlyMap<WorkplaceId, SyncOutboxWorkplaceContext>;
  claimedAccountMatcherIds?: ReadonlySet<string>;
  clientEditedAt?: number;
}): Model[] {
  const inputsByWorkplace = buildAccountMatcherOutboxInputsByWorkplaceSync(params);
  return prepareOutboxBatchesByWorkplaceSync(inputsByWorkplace, params.outboxContextByWorkplace);
}
