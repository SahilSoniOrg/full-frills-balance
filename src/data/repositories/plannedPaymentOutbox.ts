import AuditLog from '@/src/data/models/AuditLog';
import Journal from '@/src/data/models/Journal';
import PlannedPayment from '@/src/data/models/PlannedPayment';
import Transaction from '@/src/data/models/Transaction';
import {
  type EnqueueSyncOutboxActionInput,
  type SyncOutboxWorkplaceContext,
} from '@/src/data/repositories/SyncOutboxRepository';
import { prepareOutboxBatchesByWorkplaceSync } from '@/src/data/repositories/syncOutboxBatch';
import { serializeSyncPlannedPayment } from '@/src/services/sync/accountSyncPayload';
import {
  serializeSyncAuditEvent,
  serializeSyncJournal,
  serializeSyncTransaction,
} from '@/src/services/sync/journalSyncPayload';
import {
  formatSyncAggregateKey,
  type SyncAggregateKey,
  type SyncAuditEventPayload,
} from '@/src/services/sync/outboxContracts';
import type {
  SyncPlannedPaymentDeletePayload,
  SyncPlannedPaymentUpsertPayload,
} from '@/src/services/sync/plannedPaymentSyncPayload';
import type { JournalId, PlannedPaymentId, WorkplaceId } from '@/src/types/ids';
import type { Model } from '@nozbe/watermelondb';

export type PlannedPaymentSyncIntent =
  | {
      kind: 'planned_payment.upsert';
      workplaceId: WorkplaceId;
      plannedPaymentId: PlannedPaymentId;
      deletedJournalIds?: readonly JournalId[];
    }
  | {
      kind: 'planned_payment.delete';
      workplaceId: WorkplaceId;
      plannedPaymentId: PlannedPaymentId;
      deletedJournalIds?: readonly JournalId[];
    };

interface WorkplaceStagedPlannedPaymentModels {
  plannedPaymentsById: Map<PlannedPaymentId, PlannedPayment>;
  deletedJournalsById: Map<JournalId, Journal>;
  deletedJournalsByPlannedPaymentId: Map<PlannedPaymentId, Journal[]>;
  transactionsByJournal: Map<JournalId, Transaction[]>;
  auditLogsByPlannedPaymentId: Map<PlannedPaymentId, AuditLog[]>;
  auditLogsByJournalId: Map<JournalId, AuditLog[]>;
}

function emptyWorkplaceModels(): WorkplaceStagedPlannedPaymentModels {
  return {
    plannedPaymentsById: new Map(),
    deletedJournalsById: new Map(),
    deletedJournalsByPlannedPaymentId: new Map(),
    transactionsByJournal: new Map(),
    auditLogsByPlannedPaymentId: new Map(),
    auditLogsByJournalId: new Map(),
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

function collectModelsByWorkplace(
  operations: readonly Model[],
): Map<WorkplaceId, WorkplaceStagedPlannedPaymentModels> {
  const byWorkplace = new Map<WorkplaceId, WorkplaceStagedPlannedPaymentModels>();
  const ensure = (workplaceId: WorkplaceId): WorkplaceStagedPlannedPaymentModels => {
    let bucket = byWorkplace.get(workplaceId);
    if (!bucket) {
      bucket = emptyWorkplaceModels();
      byWorkplace.set(workplaceId, bucket);
    }
    return bucket;
  };

  for (const model of operations) {
    if (model instanceof PlannedPayment) {
      ensure(model.workplaceId).plannedPaymentsById.set(model.id, model);
    } else if (model instanceof Journal && model.deletedAt != null) {
      const bucket = ensure(model.workplaceId);
      bucket.deletedJournalsById.set(model.id, model);
      if (model.plannedPaymentId) {
        appendToMapArray(bucket.deletedJournalsByPlannedPaymentId, model.plannedPaymentId, model);
      }
    } else if (model instanceof Transaction) {
      appendToMapArray(ensure(model.workplaceId).transactionsByJournal, model.journalId, model);
    } else if (model instanceof AuditLog) {
      const bucket = ensure(model.workplaceId);
      if (model.entityType === 'planned_payment') {
        appendToMapArray(
          bucket.auditLogsByPlannedPaymentId,
          model.entityId as PlannedPaymentId,
          model,
        );
      } else if (model.entityType === 'journal') {
        appendToMapArray(bucket.auditLogsByJournalId, model.entityId as JournalId, model);
      }
    }
  }

  return byWorkplace;
}

function normalizeIntents(
  rawIntents: readonly PlannedPaymentSyncIntent[],
  bucket: WorkplaceStagedPlannedPaymentModels,
  claimedPlannedPaymentIds: ReadonlySet<PlannedPaymentId>,
): PlannedPaymentSyncIntent[] {
  const byId = new Map<PlannedPaymentId, PlannedPaymentSyncIntent>();

  for (const intent of rawIntents) {
    if (claimedPlannedPaymentIds.has(intent.plannedPaymentId)) continue;
    const staged = bucket.plannedPaymentsById.get(intent.plannedPaymentId);
    if (!staged) continue;
    const existing = byId.get(intent.plannedPaymentId);
    const mergedDeletedJournalIds = [
      ...new Set([...(existing?.deletedJournalIds ?? []), ...(intent.deletedJournalIds ?? [])]),
    ];
    const resolvedKind =
      intent.kind === 'planned_payment.delete' ||
      existing?.kind === 'planned_payment.delete' ||
      staged.deletedAt != null
        ? 'planned_payment.delete'
        : 'planned_payment.upsert';
    byId.set(intent.plannedPaymentId, {
      kind: resolvedKind,
      workplaceId: intent.workplaceId,
      plannedPaymentId: intent.plannedPaymentId,
      ...(mergedDeletedJournalIds.length > 0 ? { deletedJournalIds: mergedDeletedJournalIds } : {}),
    });
  }

  for (const [plannedPaymentId, payment] of bucket.plannedPaymentsById) {
    if (claimedPlannedPaymentIds.has(plannedPaymentId) || byId.has(plannedPaymentId)) continue;
    byId.set(plannedPaymentId, {
      kind: payment.deletedAt != null ? 'planned_payment.delete' : 'planned_payment.upsert',
      workplaceId: payment.workplaceId,
      plannedPaymentId,
    });
  }

  return [...byId.values()];
}

function collectPlannedPaymentAuditEvents(
  bucket: WorkplaceStagedPlannedPaymentModels,
  plannedPaymentId: PlannedPaymentId,
  deletedJournalIds: readonly JournalId[],
  now: number,
): SyncAuditEventPayload[] {
  const rawLogs: AuditLog[] = [...(bucket.auditLogsByPlannedPaymentId.get(plannedPaymentId) ?? [])];
  for (const journalId of deletedJournalIds) {
    rawLogs.push(...(bucket.auditLogsByJournalId.get(journalId) ?? []));
  }
  return dedupeById(rawLogs)
    .sort((left, right) => left.timestamp - right.timestamp || left.id.localeCompare(right.id))
    .map(log => serializeSyncAuditEvent(log, now));
}

function buildActionForIntent(params: {
  intent: PlannedPaymentSyncIntent;
  bucket: WorkplaceStagedPlannedPaymentModels;
  now: number;
}): {
  input: EnqueueSyncOutboxActionInput;
  claimedJournalIds: JournalId[];
} | null {
  const { intent, bucket, now } = params;
  const payment = bucket.plannedPaymentsById.get(intent.plannedPaymentId);
  if (!payment) return null;

  const candidateDeletedJournals: Journal[] = [
    ...(bucket.deletedJournalsByPlannedPaymentId.get(intent.plannedPaymentId) ?? []),
  ];
  for (const journalId of intent.deletedJournalIds ?? []) {
    const journal = bucket.deletedJournalsById.get(journalId);
    if (journal) candidateDeletedJournals.push(journal);
  }
  const deletedJournals = dedupeById(candidateDeletedJournals);
  const deletedJournalIds = deletedJournals.map(journal => journal.id);
  const deletedTransactions = dedupeById(
    deletedJournalIds.flatMap(journalId => bucket.transactionsByJournal.get(journalId) ?? []),
  );

  const payload: SyncPlannedPaymentUpsertPayload | SyncPlannedPaymentDeletePayload = {
    plannedPayment: serializeSyncPlannedPayment(payment, now),
    deletedJournals: deletedJournals.map(journal => serializeSyncJournal(journal, now)),
    deletedTransactions: deletedTransactions.map(tx => serializeSyncTransaction(tx, now)),
  };

  const primaryKey = formatSyncAggregateKey('planned_payment', payment.id);
  const aggregateKeys: SyncAggregateKey[] = [
    primaryKey,
    ...deletedJournalIds.map(journalId => formatSyncAggregateKey('journal', journalId)),
  ];
  const dependencies = excludeSelfKeys(
    [
      formatSyncAggregateKey('account', payment.fromAccountId),
      ...(payment.toAccountId ? [formatSyncAggregateKey('account', payment.toAccountId)] : []),
    ],
    aggregateKeys,
  );

  return {
    input: {
      workplaceId: intent.workplaceId,
      kind: intent.kind,
      primaryAggregateKey: primaryKey,
      aggregateKeys,
      dependencies,
      payload,
      auditEvents: collectPlannedPaymentAuditEvents(bucket, payment.id, deletedJournalIds, now),
      clientEditedAt: now,
    },
    claimedJournalIds: deletedJournalIds,
  };
}

/**
 * Synchronously builds per-workplace standalone Planned Payment outbox actions from
 * staged session operations, claiming any soft-deleted unposted journals bundled into
 * schedule edits or deletes so journal outbox does not emit duplicate delete actions.
 */
export function buildPlannedPaymentOutboxInputsByWorkplaceSync(params: {
  intents: readonly PlannedPaymentSyncIntent[];
  operations: readonly Model[];
  claimedPlannedPaymentIds?: ReadonlySet<PlannedPaymentId>;
  clientEditedAt?: number;
}): {
  inputsByWorkplace: Map<WorkplaceId, EnqueueSyncOutboxActionInput[]>;
  claimedJournalIds: Set<JournalId>;
} {
  const { intents, operations, claimedPlannedPaymentIds = new Set(), clientEditedAt } = params;
  const modelsByWorkplace = collectModelsByWorkplace(operations);

  const intentsByWorkplace = new Map<WorkplaceId, PlannedPaymentSyncIntent[]>();
  for (const intent of intents) {
    appendToMapArray(intentsByWorkplace, intent.workplaceId, intent);
  }
  for (const [workplaceId, bucket] of modelsByWorkplace) {
    if (!intentsByWorkplace.has(workplaceId) && bucket.plannedPaymentsById.size > 0) {
      intentsByWorkplace.set(workplaceId, []);
    }
  }
  if (intentsByWorkplace.size === 0) {
    return { inputsByWorkplace: new Map(), claimedJournalIds: new Set() };
  }

  const now = clientEditedAt ?? Date.now();
  const inputsByWorkplace = new Map<WorkplaceId, EnqueueSyncOutboxActionInput[]>();
  const claimedJournalIds = new Set<JournalId>();

  for (const [workplaceId, rawIntents] of intentsByWorkplace) {
    const bucket = modelsByWorkplace.get(workplaceId) ?? emptyWorkplaceModels();
    const resolvedIntents = normalizeIntents(rawIntents, bucket, claimedPlannedPaymentIds);
    if (resolvedIntents.length === 0) continue;

    const inputs: EnqueueSyncOutboxActionInput[] = [];
    for (const intent of resolvedIntents) {
      const built = buildActionForIntent({ intent, bucket, now });
      if (!built) continue;
      inputs.push(built.input);
      for (const journalId of built.claimedJournalIds) {
        claimedJournalIds.add(journalId);
      }
    }
    if (inputs.length > 0) {
      inputsByWorkplace.set(workplaceId, inputs);
    }
  }

  return { inputsByWorkplace, claimedJournalIds };
}

export function preparePlannedPaymentOutboxOperationsSync(params: {
  intents: readonly PlannedPaymentSyncIntent[];
  operations: readonly Model[];
  outboxContextByWorkplace: ReadonlyMap<WorkplaceId, SyncOutboxWorkplaceContext>;
  claimedPlannedPaymentIds?: ReadonlySet<PlannedPaymentId>;
  clientEditedAt?: number;
}): Model[] {
  const { inputsByWorkplace } = buildPlannedPaymentOutboxInputsByWorkplaceSync(params);
  return prepareOutboxBatchesByWorkplaceSync(inputsByWorkplace, params.outboxContextByWorkplace);
}
