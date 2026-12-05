import { database } from '@/src/data/database/Database';
import SyncOutboxAction from '@/src/data/models/SyncOutboxAction';
import {
  workplaceSyncStateRepository,
  validateWorkplaceId,
} from '@/src/data/repositories/WorkplaceSyncStateRepository';
import {
  formatSyncAggregateKey,
  parseSyncActionId,
  parseSyncActionKind,
  parseSyncAggregateKey,
  parseSyncBaseRevisions,
  parseSyncCheckpoint,
  parseSyncHardDeleteTombstone,
  parseSyncOutboxActionStatus,
  type SyncActionId,
  type SyncActionKind,
  type SyncAggregateKey,
  type SyncAuditEventPayload,
  type SyncBaseRevisions,
  type SyncOutboxActionRecord,
  type SyncOutboxActionStatus,
} from '@/src/services/sync/outboxContracts';
import type { WorkplaceId } from '@/src/types/ids';
import { generator } from '@/src/utils/idGenerator';
import { Model, Q } from '@nozbe/watermelondb';
import { type Observable } from 'rxjs';

export interface EnqueueSyncOutboxActionInput {
  workplaceId: WorkplaceId;
  actionId?: SyncActionId;
  kind: SyncActionKind;
  primaryAggregateKey: SyncAggregateKey;
  aggregateKeys?: readonly SyncAggregateKey[];
  baseRevisions?: SyncBaseRevisions;
  dependencies?: readonly SyncAggregateKey[];
  prerequisiteActionIds?: readonly SyncActionId[];
  payload: unknown;
  auditEvents?: readonly SyncAuditEventPayload[];
  clientEditedAt?: number;
  initialStatus?: 'pending' | 'held';
  lastErrorCode?: string;
  lastErrorMessage?: string;
}
const actions = () => database.get<SyncOutboxAction>('sync_outbox_actions');
const pendingStatuses: SyncOutboxActionStatus[] = ['pending', 'in_flight', 'held'];
function record(row: SyncOutboxAction): SyncOutboxActionRecord {
  return {
    workplaceId: row.workplaceId,
    actionId: parseSyncActionId(row.actionId),
    sequenceNum: row.sequenceNum,
    kind: parseSyncActionKind(row.kind),
    status: parseSyncOutboxActionStatus(row.status),
    primaryAggregateKey: parseSyncAggregateKey(row.primaryAggregateKey),
    aggregateKeys: JSON.parse(row.aggregateKeysJson),
    baseRevisions: parseSyncBaseRevisions(JSON.parse(row.baseRevisionsJson)),
    dependencies: JSON.parse(row.dependenciesJson),
    prerequisiteActionIds: JSON.parse(row.prerequisiteActionIdsJson),
    payload: JSON.parse(row.payloadJson),
    auditEvents: JSON.parse(row.auditEventsJson),
    clientEditedAt: row.clientEditedAt,
    attemptCount: row.attemptCount,
    lastAttemptAt: row.lastAttemptAt ?? null,
    nextRetryAt: row.nextRetryAt ?? null,
    lastErrorCode: row.lastErrorCode ?? null,
    lastErrorMessage: row.lastErrorMessage ?? null,
    serverSeq: row.serverSeq ?? null,
    serverAcceptedAt: row.serverAcceptedAt ?? null,
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
  };
}
function normalized(input: EnqueueSyncOutboxActionInput) {
  validateWorkplaceId(input.workplaceId);
  const actionId = parseSyncActionId(input.actionId ?? generator());
  const kind = parseSyncActionKind(input.kind);
  const primary = parseSyncAggregateKey(input.primaryAggregateKey);
  const keys = [...new Set([primary, ...(input.aggregateKeys ?? []).map(parseSyncAggregateKey)])];
  const dependencies = [...new Set((input.dependencies ?? []).map(parseSyncAggregateKey))];
  const prerequisites = [...new Set((input.prerequisiteActionIds ?? []).map(parseSyncActionId))];
  const base = parseSyncBaseRevisions(input.baseRevisions ?? {});
  if (kind === 'budget.delete' || kind === 'account_matcher.delete') {
    if (!input.payload || typeof input.payload !== 'object' || !('tombstone' in input.payload))
      throw new Error('Invalid tombstone');
    const tombstone = parseSyncHardDeleteTombstone(kind, input.payload.tombstone);
    if (
      tombstone.workplaceId !== input.workplaceId ||
      formatSyncAggregateKey(tombstone.entityType, tombstone.entityId) !== primary
    )
      throw new Error('Invalid tombstone scope');
  }
  const payload = JSON.stringify(input.payload);
  if (payload === undefined) throw new Error('Invalid payload');
  return { input, actionId, kind, primary, keys, dependencies, prerequisites, base, payload };
}
type Prepared = ReturnType<typeof normalized>;
export type SyncOutboxBatchTransition =
  | {
      kind: 'applied';
      actionId: SyncActionId;
      serverSeq: number;
      serverAcceptedAt?: number;
      newRevisions?: Readonly<Record<string, number>>;
    }
  | {
      kind: 'retryable_failure';
      actionId: SyncActionId;
      code?: string;
      message?: string;
      nextRetryAt?: number | null;
    }
  | {
      kind: 'held';
      actionId: SyncActionId;
      code?: string;
      message?: string;
    }
  | {
      kind: 'validation_failure';
      actionId: SyncActionId;
      code?: string;
      message?: string;
    };

export interface SyncOutboxWorkplaceContext {
  existingActions: readonly SyncOutboxActionRecord[];
  knownRevisions: Readonly<Record<SyncAggregateKey, number>>;
}
export class SyncOutboxRepository {
  private async findRow(id: WorkplaceId, actionId: SyncActionId) {
    validateWorkplaceId(id);
    parseSyncActionId(actionId);
    return (
      await actions().query(Q.where('workplace_id', id), Q.where('action_id', actionId)).fetch()
    )[0];
  }
  async preloadEnqueueContext(
    workplaceIds: readonly WorkplaceId[],
  ): Promise<Map<WorkplaceId, SyncOutboxWorkplaceContext>> {
    const uniqueIds = [...new Set(workplaceIds)];
    const context = new Map<WorkplaceId, SyncOutboxWorkplaceContext>();
    await Promise.all(
      uniqueIds.map(async id => {
        validateWorkplaceId(id);
        const [rows, knownRevisions] = await Promise.all([
          actions().query(Q.where('workplace_id', id), Q.sortBy('sequence_num', Q.asc)).fetch(),
          workplaceSyncStateRepository.getEntityRevisions(id),
        ]);
        context.set(id, {
          existingActions: rows.map(record),
          knownRevisions,
        });
      }),
    );
    return context;
  }
  prepareEnqueueBatchSync(
    inputs: readonly EnqueueSyncOutboxActionInput[],
    context: ReadonlyMap<WorkplaceId, SyncOutboxWorkplaceContext>,
  ): { operations: () => Model[]; plannedActionIds: SyncActionId[] } {
    const plans = inputs.map(normalized);
    const plannedActionIds = plans.map(plan => plan.actionId);
    const groups = new Map<WorkplaceId, Prepared[]>();
    for (const plan of plans)
      groups.set(plan.input.workplaceId, [...(groups.get(plan.input.workplaceId) ?? []), plan]);
    const creates: { plan: Prepared; sequence: number; base: SyncBaseRevisions }[] = [];
    for (const [id, items] of groups) {
      const workplaceContext = context.get(id);
      if (!workplaceContext) throw new Error(`Missing preloaded outbox context for ${id}`);
      const rows = workplaceContext.existingActions;
      let sequence = rows.reduce((max, row) => Math.max(max, row.sequenceNum), 0);
      const existing = new Map<string, { kind: string; primary: string }>(
        rows.map(row => [row.actionId, { kind: row.kind, primary: row.primaryAggregateKey }]),
      );
      const known = workplaceContext.knownRevisions;
      for (const plan of items) {
        const old = existing.get(plan.actionId);
        if (old) {
          if (old.kind !== plan.kind || old.primary !== plan.primary)
            throw new Error('Sync outbox actionId conflict');
          continue;
        }
        existing.set(plan.actionId, { kind: plan.kind, primary: plan.primary });
        const base = { ...plan.base };
        for (const key of plan.keys) if (!(key in base)) base[key] = known[key] ?? null;
        creates.push({ plan, sequence: ++sequence, base });
      }
    }
    return {
      plannedActionIds,
      operations: () =>
        creates.map(({ plan, sequence, base }) =>
          actions().prepareCreate(row => {
            const { input } = plan;
            row._raw.id = `${input.workplaceId}:${plan.actionId}`;
            row.workplaceId = input.workplaceId;
            row.actionId = plan.actionId;
            row.sequenceNum = sequence;
            row.kind = plan.kind;
            row.status = input.initialStatus ?? 'pending';
            row.primaryAggregateKey = plan.primary;
            row.aggregateKeysJson = JSON.stringify(plan.keys);
            row.baseRevisionsJson = JSON.stringify(base);
            row.dependenciesJson = JSON.stringify(plan.dependencies);
            row.prerequisiteActionIdsJson = JSON.stringify(plan.prerequisites);
            row.payloadJson = plan.payload;
            row.auditEventsJson = JSON.stringify(input.auditEvents ?? []);
            row.clientEditedAt = input.clientEditedAt ?? Date.now();
            row.attemptCount = 0;
            row.lastErrorCode = input.lastErrorCode;
            row.lastErrorMessage = input.lastErrorMessage;
          }),
        ),
    };
  }
  async prepareEnqueueBatch(
    inputs: readonly EnqueueSyncOutboxActionInput[],
  ): Promise<{ operations: () => Model[]; plannedActionIds: SyncActionId[] }> {
    const plans = inputs.map(normalized);
    const context = await this.preloadEnqueueContext(plans.map(plan => plan.input.workplaceId));
    return this.prepareEnqueueBatchSync(
      plans.map(plan => ({ ...plan.input, actionId: plan.actionId })),
      context,
    );
  }
  async enqueue(input: EnqueueSyncOutboxActionInput): Promise<SyncOutboxActionRecord> {
    const [result] = await this.enqueueBatch([input]);
    return result;
  }
  async enqueueBatch(
    inputs: readonly EnqueueSyncOutboxActionInput[],
  ): Promise<SyncOutboxActionRecord[]> {
    return database.write(async () => {
      const { operations, plannedActionIds } = await this.prepareEnqueueBatch(inputs);
      await database.batch(operations());
      const results: SyncOutboxActionRecord[] = [];
      for (let i = 0; i < inputs.length; i++) {
        const row = await this.findRow(inputs[i].workplaceId, plannedActionIds[i]);
        if (!row) throw new Error('Outbox action missing after enqueue');
        results.push(record(row));
      }
      return results;
    });
  }
  async findByActionId(
    id: WorkplaceId,
    actionId: SyncActionId,
  ): Promise<SyncOutboxActionRecord | null> {
    const row = await this.findRow(id, actionId);
    return row ? record(row) : null;
  }
  async listActions(
    id: WorkplaceId,
    options?: { statuses?: readonly SyncOutboxActionStatus[] },
  ): Promise<SyncOutboxActionRecord[]> {
    validateWorkplaceId(id);
    const rows = await actions()
      .query(Q.where('workplace_id', id), Q.sortBy('sequence_num', Q.asc))
      .fetch();
    return rows
      .filter(
        row =>
          !options?.statuses || options.statuses.includes(parseSyncOutboxActionStatus(row.status)),
      )
      .map(record);
  }
  listPendingActions(id: WorkplaceId) {
    return this.listActions(id, { statuses: pendingStatuses });
  }
  async listReadyActions(id: WorkplaceId, nowMs = Date.now()) {
    return (await this.listActions(id, { statuses: ['pending'] })).filter(
      row => row.nextRetryAt === null || row.nextRetryAt <= nowMs,
    );
  }
  async countPendingActions(id: WorkplaceId) {
    return (await this.listPendingActions(id)).length;
  }
  async countActionsByStatus(id: WorkplaceId): Promise<Record<SyncOutboxActionStatus, number>> {
    const counts: Record<SyncOutboxActionStatus, number> = {
      pending: 0,
      in_flight: 0,
      held: 0,
      conflicted: 0,
      failed_validation: 0,
      applied: 0,
    };
    for (const row of await this.listActions(id)) counts[row.status]++;
    return counts;
  }
  observePendingCount(id: WorkplaceId): Observable<number> {
    validateWorkplaceId(id);
    return actions()
      .query(Q.where('workplace_id', id), Q.where('status', Q.oneOf(pendingStatuses)))
      .observeCount(false);
  }
  async markInFlight(
    id: WorkplaceId,
    actionId: SyncActionId,
    nowMs = Date.now(),
  ): Promise<{ claimed: boolean; action: SyncOutboxActionRecord | null }> {
    return database.write(async () => {
      const row = await this.findRow(id, actionId);
      if (!row || row.status !== 'pending')
        return { claimed: false, action: row ? record(row) : null };
      await row.update(item => {
        item.status = 'in_flight';
        item.attemptCount++;
        item.lastAttemptAt = nowMs;
        item.nextRetryAt = undefined;
      });
      return { claimed: true, action: record(row) };
    });
  }
  async markBatchInFlight(
    id: WorkplaceId,
    actionIds: readonly SyncActionId[],
    nowMs = Date.now(),
  ): Promise<SyncOutboxActionRecord[]> {
    validateWorkplaceId(id);
    if (actionIds.length === 0) return [];
    actionIds.forEach(parseSyncActionId);
    const idSet = new Set<string>(actionIds);
    return database.write(async () => {
      const rows = await actions()
        .query(
          Q.where('workplace_id', id),
          Q.where('status', 'pending'),
          Q.where('action_id', Q.oneOf([...idSet])),
          Q.sortBy('sequence_num', Q.asc),
        )
        .fetch();
      if (rows.length === 0) return [];
      await database.batch(
        rows.map(row =>
          row.prepareUpdate(item => {
            item.status = 'in_flight';
            item.attemptCount++;
            item.lastAttemptAt = nowMs;
            item.nextRetryAt = undefined;
          }),
        ),
      );
      return rows.map(record);
    });
  }
  private async moveMany(
    id: WorkplaceId,
    from: string,
    to: string,
    ids?: readonly SyncActionId[],
  ): Promise<SyncOutboxActionRecord[]> {
    validateWorkplaceId(id);
    ids?.forEach(parseSyncActionId);
    return database.write(async () => {
      const rows = await actions()
        .query(
          Q.where('workplace_id', id),
          Q.where('status', from),
          Q.sortBy('sequence_num', Q.asc),
        )
        .fetch();
      const chosen = rows.filter(row => !ids || ids.some(actionId => actionId === row.actionId));
      await database.batch(
        chosen.map(row =>
          row.prepareUpdate(item => {
            item.status = to;
          }),
        ),
      );
      return chosen.map(record);
    });
  }
  requeueInFlight(id: WorkplaceId, ids?: readonly SyncActionId[]) {
    return this.moveMany(id, 'in_flight', 'pending', ids);
  }
  releaseHeld(id: WorkplaceId, ids?: readonly SyncActionId[]) {
    return this.moveMany(id, 'held', 'pending', ids);
  }
  private async transition(
    id: WorkplaceId,
    actionId: SyncActionId,
    allowed: readonly SyncOutboxActionStatus[],
    update: (row: SyncOutboxAction) => void,
  ): Promise<SyncOutboxActionRecord | null> {
    return database.write(async () => {
      const row = await this.findRow(id, actionId);
      if (!row) return null;
      if (!allowed.includes(parseSyncOutboxActionStatus(row.status)))
        throw new Error('Sync outbox terminal status regression');
      await row.update(update);
      return record(row);
    });
  }
  markRetryableFailure(
    id: WorkplaceId,
    actionId: SyncActionId,
    error: { code?: string; message?: string; nextRetryAt?: number | null },
  ) {
    return this.transition(id, actionId, ['pending', 'in_flight'], row => {
      row.status = 'pending';
      row.nextRetryAt = error.nextRetryAt ?? undefined;
      row.lastErrorCode = error.code;
      row.lastErrorMessage = error.message;
    });
  }
  markHeld(id: WorkplaceId, actionId: SyncActionId, reason?: { code?: string; message?: string }) {
    return this.transition(id, actionId, ['pending', 'in_flight', 'held'], row => {
      row.status = 'held';
      row.lastErrorCode = reason?.code;
      row.lastErrorMessage = reason?.message;
    });
  }
  acknowledgeConflict(
    id: WorkplaceId,
    actionId: SyncActionId,
    error: { code?: string; message?: string },
  ) {
    return this.transition(id, actionId, ['pending', 'in_flight', 'held', 'conflicted'], row => {
      row.status = 'conflicted';
      row.lastErrorCode = error.code;
      row.lastErrorMessage = error.message;
      row.nextRetryAt = undefined;
    });
  }
  acknowledgeValidationFailure(
    id: WorkplaceId,
    actionId: SyncActionId,
    error: { code?: string; message?: string },
  ) {
    return this.transition(
      id,
      actionId,
      ['pending', 'in_flight', 'held', 'failed_validation'],
      row => {
        row.status = 'failed_validation';
        row.lastErrorCode = error.code;
        row.lastErrorMessage = error.message;
        row.nextRetryAt = undefined;
      },
    );
  }
  async acknowledgeApplied(
    id: WorkplaceId,
    ack: {
      actionId: SyncActionId;
      serverSeq: number;
      serverAcceptedAt?: number;
      newRevisions?: Readonly<Record<string, number>>;
    },
  ): Promise<SyncOutboxActionRecord | null> {
    if (!Number.isSafeInteger(ack.serverSeq) || ack.serverSeq < 1)
      throw new Error('Invalid server sequence');
    return database.write(async () => {
      const row = await this.findRow(id, ack.actionId);
      if (!row) return null;
      if (!['pending', 'in_flight', 'held', 'applied'].includes(row.status))
        throw new Error('Sync outbox terminal status regression');
      const prepare = await workplaceSyncStateRepository.prepareEntityRevisionUpserts(
        id,
        ack.newRevisions ?? {},
        ack.serverSeq,
      );
      await database.batch([
        row.prepareUpdate(item => {
          item.status = 'applied';
          item.serverSeq = Math.max(item.serverSeq ?? 0, ack.serverSeq);
          item.serverAcceptedAt = ack.serverAcceptedAt ?? item.serverAcceptedAt;
          item.nextRetryAt = undefined;
          item.lastErrorCode = undefined;
          item.lastErrorMessage = undefined;
        }),
        ...prepare(),
      ]);
      return record(row);
    });
  }
  async discardActions(id: WorkplaceId, ids: readonly SyncActionId[]): Promise<number> {
    validateWorkplaceId(id);
    ids.forEach(parseSyncActionId);
    return database.write(async () => {
      const rows = await actions().query(Q.where('workplace_id', id)).fetch();
      const chosen = rows.filter(row => ids.some(actionId => actionId === row.actionId));
      await database.batch(chosen.map(row => row.prepareDestroyPermanently()));
      return chosen.length;
    });
  }
  async pruneAppliedUpToCheckpoint(id: WorkplaceId, checkpoint: number): Promise<number> {
    validateWorkplaceId(id);
    parseSyncCheckpoint(checkpoint);
    return database.write(async () => {
      const rows = await actions()
        .query(
          Q.where('workplace_id', id),
          Q.where('status', 'applied'),
          Q.where('server_seq', Q.notEq(null)),
          Q.where('server_seq', Q.lte(checkpoint)),
        )
        .fetch();
      await database.batch(rows.map(row => row.prepareDestroyPermanently()));
      return rows.length;
    });
  }
  async applyBatchTransitions(
    id: WorkplaceId,
    transitions: readonly (
      | {
          kind: 'applied';
          actionId: SyncActionId;
          serverSeq: number;
          serverAcceptedAt?: number;
          newRevisions?: Readonly<Record<string, number>>;
        }
      | {
          kind: 'retryable_failure';
          actionId: SyncActionId;
          code?: string;
          message?: string;
          nextRetryAt?: number | null;
        }
      | {
          kind: 'held';
          actionId: SyncActionId;
          code?: string;
          message?: string;
        }
      | {
          kind: 'validation_failure';
          actionId: SyncActionId;
          code?: string;
          message?: string;
        }
    )[],
  ): Promise<void> {
    validateWorkplaceId(id);
    if (transitions.length === 0) return;
    const actionIds = transitions.map(t => parseSyncActionId(t.actionId));
    await database.write(async () => {
      const rows = await actions()
        .query(Q.where('workplace_id', id), Q.where('action_id', Q.oneOf(actionIds)))
        .fetch();
      const rowByActionId = new Map(rows.map(row => [row.actionId, row]));
      const ops: Model[] = [];
      const mergedRevisions: Record<string, number> = {};
      let maxServerSeq = 0;

      for (const t of transitions) {
        const row = rowByActionId.get(t.actionId);
        if (!row) continue;
        const currentStatus = parseSyncOutboxActionStatus(row.status);
        if (t.kind === 'applied') {
          if (!Number.isSafeInteger(t.serverSeq) || t.serverSeq < 1) {
            throw new Error('Invalid server sequence');
          }
          if (!['pending', 'in_flight', 'held', 'applied'].includes(currentStatus)) {
            throw new Error('Sync outbox terminal status regression');
          }
          maxServerSeq = Math.max(maxServerSeq, t.serverSeq);
          for (const [k, rev] of Object.entries(t.newRevisions ?? {})) {
            mergedRevisions[k] = Math.max(mergedRevisions[k] ?? 0, rev);
          }
          ops.push(
            row.prepareUpdate(item => {
              item.status = 'applied';
              item.serverSeq = Math.max(item.serverSeq ?? 0, t.serverSeq);
              item.serverAcceptedAt = t.serverAcceptedAt ?? item.serverAcceptedAt;
              item.nextRetryAt = undefined;
              item.lastErrorCode = undefined;
              item.lastErrorMessage = undefined;
            }),
          );
        } else if (t.kind === 'retryable_failure') {
          if (!['pending', 'in_flight'].includes(currentStatus)) {
            throw new Error('Sync outbox terminal status regression');
          }
          ops.push(
            row.prepareUpdate(item => {
              item.status = 'pending';
              item.nextRetryAt = t.nextRetryAt ?? undefined;
              item.lastErrorCode = t.code;
              item.lastErrorMessage = t.message;
            }),
          );
        } else if (t.kind === 'held') {
          if (!['pending', 'in_flight', 'held'].includes(currentStatus)) {
            throw new Error('Sync outbox terminal status regression');
          }
          ops.push(
            row.prepareUpdate(item => {
              item.status = 'held';
              item.lastErrorCode = t.code;
              item.lastErrorMessage = t.message;
            }),
          );
        } else if (t.kind === 'validation_failure') {
          if (!['pending', 'in_flight', 'held', 'failed_validation'].includes(currentStatus)) {
            throw new Error('Sync outbox terminal status regression');
          }
          ops.push(
            row.prepareUpdate(item => {
              item.status = 'failed_validation';
              item.lastErrorCode = t.code;
              item.lastErrorMessage = t.message;
              item.nextRetryAt = undefined;
            }),
          );
        }
      }

      if (Object.keys(mergedRevisions).length > 0 && maxServerSeq > 0) {
        const prepareRevs = await workplaceSyncStateRepository.prepareEntityRevisionUpserts(
          id,
          mergedRevisions,
          maxServerSeq,
        );
        ops.push(...prepareRevs());
      }

      if (ops.length > 0) {
        await database.batch(ops);
      }
    });
  }
}
export const syncOutboxRepository = new SyncOutboxRepository();
