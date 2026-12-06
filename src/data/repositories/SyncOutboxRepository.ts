import SyncConflict from '@/src/data/models/SyncConflict';
import type {
  SyncBeforeImages,
  SyncOccurrenceClaim,
  SyncWriteBundle,
} from '@/src/domain/sync/writeBundle';
import { database } from '@/src/data/database/Database';
import SyncOutboxAction from '@/src/data/models/SyncOutboxAction';
import {
  workplaceSyncStateRepository,
  validateWorkplaceId,
} from '@/src/data/repositories/WorkplaceSyncStateRepository';
import {
  parseSyncActionId,
  parseSyncAggregateKey,
  parseSyncBaseRevisions,
  type SyncActionId,
  type SyncAggregateKey,
  type SyncAuditEventPayload,
  type SyncBaseRevisions,
} from '@/src/domain/sync/keys';
import {
  parseSyncOutboxActionStatus,
  type SyncOutboxActionRecord,
  type SyncOutboxActionStatus,
} from '@/src/domain/sync/outboxState';
import type { WorkplaceId } from '@/src/types/ids';
import { generator } from '@/src/utils/idGenerator';
import { Model, Q } from '@nozbe/watermelondb';
import { type Observable } from 'rxjs';

export interface EnqueueSyncOutboxActionInput {
  workplaceId: WorkplaceId;
  actionId?: SyncActionId;
  primaryAggregateKey: SyncAggregateKey;
  aggregateKeys: readonly SyncAggregateKey[];
  baseRevisions?: SyncBaseRevisions;
  dependencies: readonly SyncAggregateKey[];
  bundle: SyncWriteBundle;
  beforeImages: SyncBeforeImages;
  occurrenceClaims?: readonly SyncOccurrenceClaim[];
  auditEvents: readonly SyncAuditEventPayload[];
  clientEditedAt?: number;
}
export const syncOutboxActions = () => database.get<SyncOutboxAction>('sync_outbox_actions');
const actions = syncOutboxActions;
const pendingStatuses: SyncOutboxActionStatus[] = ['pending', 'in_flight', 'held'];
export const unappliedStatuses: SyncOutboxActionStatus[] = [
  ...pendingStatuses,
  'conflicted',
  'failed_validation',
];

export function readOutboxAction(row: SyncOutboxAction): SyncOutboxActionRecord {
  return {
    workplaceId: row.workplaceId,
    actionId: parseSyncActionId(row.actionId),
    sequenceNum: row.sequenceNum,
    status: parseSyncOutboxActionStatus(row.status),
    primaryAggregateKey: parseSyncAggregateKey(row.primaryAggregateKey),
    aggregateKeys: JSON.parse(row.aggregateKeysJson),
    baseRevisions: parseSyncBaseRevisions(JSON.parse(row.baseRevisionsJson)),
    dependencies: JSON.parse(row.dependenciesJson),
    bundle: JSON.parse(row.bundleJson),
    beforeImages: JSON.parse(row.beforeImagesJson),
    ...(row.occurrenceClaimsJson ? { occurrenceClaims: JSON.parse(row.occurrenceClaimsJson) } : {}),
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
  maxSequence: number;
  knownRevisions: Readonly<Record<SyncAggregateKey, number>>;
}

export class SyncOutboxRepository {
  private async findRow(id: WorkplaceId, actionId: SyncActionId) {
    validateWorkplaceId(id);
    return (
      await actions().query(Q.where('workplace_id', id), Q.where('action_id', actionId)).fetch()
    )[0];
  }

  subscribeToCommittedEnqueues(onEnqueue: (workplaceId: WorkplaceId) => void): () => void {
    return actions().experimentalSubscribe(changes => {
      const workplaces = new Set(
        changes.flatMap(change => (change.type === 'created' ? [change.record.workplaceId] : [])),
      );
      for (const workplaceId of workplaces) onEnqueue(workplaceId);
    });
  }

  async preloadEnqueueContext(
    workplaceIds: readonly WorkplaceId[],
  ): Promise<Map<WorkplaceId, SyncOutboxWorkplaceContext>> {
    return new Map(
      await Promise.all(
        [...new Set(workplaceIds)].map(async id => {
          validateWorkplaceId(id);
          const [last, knownRevisions] = await Promise.all([
            actions()
              .query(Q.where('workplace_id', id), Q.sortBy('sequence_num', Q.desc), Q.take(1))
              .fetch(),
            workplaceSyncStateRepository.getEntityRevisions(id),
          ]);
          return [id, { maxSequence: last[0]?.sequenceNum ?? 0, knownRevisions }] as const;
        }),
      ),
    );
  }

  prepareEnqueueBatchSync(
    inputs: readonly EnqueueSyncOutboxActionInput[],
    context: ReadonlyMap<WorkplaceId, SyncOutboxWorkplaceContext>,
  ): { operations: () => Model[]; plannedActionIds: SyncActionId[] } {
    const sequences = new Map<WorkplaceId, number>();
    const plans = inputs.map(input => {
      const state = context.get(input.workplaceId);
      const sequence = (sequences.get(input.workplaceId) ?? state?.maxSequence ?? 0) + 1;
      sequences.set(input.workplaceId, sequence);
      const actionId = input.actionId ?? parseSyncActionId(generator());
      const base = { ...input.baseRevisions };
      for (const key of input.aggregateKeys)
        if (!(key in base)) base[key] = state?.knownRevisions[key] ?? null;
      return { input, sequence, actionId, base };
    });
    return {
      plannedActionIds: plans.map(plan => plan.actionId),
      operations: () =>
        plans.map(({ input, sequence, actionId, base }) =>
          actions().prepareCreate(row => {
            row._raw.id = `${input.workplaceId}:${actionId}`;
            row.workplaceId = input.workplaceId;
            row.actionId = actionId;
            row.sequenceNum = sequence;
            row.status = 'pending';
            row.primaryAggregateKey = input.primaryAggregateKey;
            row.aggregateKeysJson = JSON.stringify(input.aggregateKeys);
            row.baseRevisionsJson = JSON.stringify(base);
            row.dependenciesJson = JSON.stringify(input.dependencies);
            row.bundleJson = JSON.stringify(input.bundle);
            row.beforeImagesJson = JSON.stringify(input.beforeImages);
            row.occurrenceClaimsJson =
              input.occurrenceClaims && JSON.stringify(input.occurrenceClaims);
            row.auditEventsJson = JSON.stringify(input.auditEvents);
            row.clientEditedAt = input.clientEditedAt ?? Date.now();
            row.attemptCount = 0;
          }),
        ),
    };
  }

  async findByActionId(
    id: WorkplaceId,
    actionId: SyncActionId,
  ): Promise<SyncOutboxActionRecord | null> {
    const row = await this.findRow(id, actionId);
    return row ? readOutboxAction(row) : null;
  }
  async listActions(
    id: WorkplaceId,
    options?: { statuses?: readonly SyncOutboxActionStatus[] },
  ): Promise<SyncOutboxActionRecord[]> {
    validateWorkplaceId(id);
    return (
      await actions()
        .query(
          Q.where('workplace_id', id),
          ...(options?.statuses ? [Q.where('status', Q.oneOf([...options.statuses]))] : []),
          Q.sortBy('sequence_num', Q.asc),
        )
        .fetch()
    ).map(readOutboxAction);
  }

  listPendingActions(id: WorkplaceId) {
    return this.listActions(id, { statuses: pendingStatuses });
  }

  /** Earliest future retry deadline among backoff-blocked actions, or null when none apply. */
  async findEarliestNextRetryAt(workplaceId: WorkplaceId, nowMs: number): Promise<number | null> {
    validateWorkplaceId(workplaceId);
    const row = (
      await actions()
        .query(
          Q.where('workplace_id', workplaceId),
          Q.where('status', Q.oneOf(['pending', 'held', 'failed_validation'])),
          Q.where('next_retry_at', Q.notEq(null)),
          Q.where('next_retry_at', Q.gt(nowMs)),
          Q.sortBy('next_retry_at', Q.asc),
          Q.take(1),
        )
        .fetch()
    )[0];
    return row?.nextRetryAt ?? null;
  }

  countPendingActions(id: WorkplaceId) {
    return actions()
      .query(Q.where('workplace_id', id), Q.where('status', Q.oneOf(pendingStatuses)))
      .fetchCount();
  }

  async countActionsByStatus(id: WorkplaceId): Promise<Record<SyncOutboxActionStatus, number>> {
    const statuses = [...unappliedStatuses, 'applied'] as const;
    const counts = await Promise.all(
      statuses.map(
        async status =>
          [
            status,
            await actions()
              .query(Q.where('workplace_id', id), Q.where('status', status))
              .fetchCount(),
          ] as const,
      ),
    );
    return Object.fromEntries(counts) as Record<SyncOutboxActionStatus, number>;
  }
  observePendingCount(id: WorkplaceId): Observable<number> {
    validateWorkplaceId(id);
    return actions()
      .query(Q.where('workplace_id', id), Q.where('status', Q.oneOf(pendingStatuses)))
      .observeCount(false);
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
      return rows.map(readOutboxAction);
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
          ...(ids ? [Q.where('action_id', Q.oneOf([...ids]))] : []),
          Q.sortBy('sequence_num', Q.asc),
        )
        .fetch();
      const chosen = rows;
      await database.batch(
        chosen.map(row =>
          row.prepareUpdate(item => {
            item.status = to;
          }),
        ),
      );
      return chosen.map(readOutboxAction);
    });
  }
  requeueInFlight(id: WorkplaceId, ids?: readonly SyncActionId[]) {
    return this.moveMany(id, 'in_flight', 'pending', ids);
  }
  releaseHeld(id: WorkplaceId, ids?: readonly SyncActionId[]) {
    return this.moveMany(id, 'held', 'pending', ids);
  }
  async discardActions(id: WorkplaceId, ids: readonly SyncActionId[]): Promise<number> {
    if (!ids.length) return 0;
    validateWorkplaceId(id);
    return database.write(async () => {
      const rows = await actions()
        .query(Q.where('workplace_id', id), Q.where('action_id', Q.oneOf([...ids])))
        .fetch();
      await database.batch(rows.map(row => row.prepareDestroyPermanently()));
      return rows.length;
    });
  }
  async applyBatchTransitions(
    id: WorkplaceId,
    transitions: readonly SyncOutboxBatchTransition[],
  ): Promise<void> {
    if (transitions.length === 0) return;
    validateWorkplaceId(id);
    await database.write(async () => {
      const rows = await actions()
        .query(
          Q.where('workplace_id', id),
          Q.where('action_id', Q.oneOf(transitions.map(item => item.actionId))),
        )
        .fetch();
      const byId = new Map(rows.map(row => [row.actionId, row]));
      const accepted = transitions.flatMap(transition => {
        const row = byId.get(transition.actionId);
        return transition.kind === 'applied' && row
          ? [
              {
                action: readOutboxAction(row),
                serverSeq: transition.serverSeq,
                revisions: transition.newRevisions ?? {},
              },
            ]
          : [];
      });
      const mergedRevisions: Record<string, number> = {};
      for (const item of accepted) {
        for (const [key, revision] of Object.entries(item.revisions)) {
          mergedRevisions[key] = Math.max(mergedRevisions[key] ?? 0, revision);
        }
      }
      const [prepareAccepted, prepareFollowUps] = await Promise.all([
        workplaceSyncStateRepository.prepareAcceptedState(
          id,
          mergedRevisions,
          Math.max(0, ...accepted.map(item => item.serverSeq)),
        ),
        prepareOutboxAcceptanceEffects(id, accepted),
      ]);

      const operations = transitions.flatMap(transition => {
        const row = byId.get(transition.actionId);
        if (
          !row ||
          row.status === 'conflicted' ||
          row.status === 'failed_validation' ||
          row.status === 'applied'
        )
          return [];
        return [
          row.prepareUpdate(item => {
            if (transition.kind === 'applied') {
              item.status = 'applied';
              item.serverSeq = transition.serverSeq;
              item.serverAcceptedAt = transition.serverAcceptedAt;
              item.nextRetryAt = undefined;
              item.lastErrorCode = undefined;
              item.lastErrorMessage = undefined;
            } else {
              item.status =
                transition.kind === 'held'
                  ? 'held'
                  : transition.kind === 'validation_failure'
                    ? 'failed_validation'
                    : 'pending';
              item.nextRetryAt =
                transition.kind === 'retryable_failure'
                  ? (transition.nextRetryAt ?? undefined)
                  : undefined;
              item.lastErrorCode = transition.code;
              item.lastErrorMessage = transition.message;
            }
          }),
        ];
      });
      await database.batch([...operations, ...prepareAccepted(), ...prepareFollowUps()]);
    });
  }
}
export const syncOutboxRepository = new SyncOutboxRepository();

interface AcceptedOutboxWrite {
  action: SyncOutboxActionRecord;
  serverSeq: number;
  revisions: Readonly<Record<string, number>>;
}

export async function prepareOutboxAcceptanceEffects(
  workplaceId: WorkplaceId,
  accepted: readonly AcceptedOutboxWrite[],
  excludeActionIds: readonly string[] = [],
): Promise<() => Model[]> {
  if (!accepted.length) return () => [];
  const acceptedIds = accepted.map(item => item.action.actionId);
  const exclude = new Set<string>([...acceptedIds, ...excludeActionIds]);
  const [dependentRows, receiptRows] = await Promise.all([
    actions()
      .query(
        Q.where('workplace_id', workplaceId),
        Q.where('status', Q.oneOf(pendingStatuses)),
        Q.where('sequence_num', Q.gt(Math.min(...accepted.map(item => item.action.sequenceNum)))),
      )
      .fetch(),
    database
      .get<SyncConflict>('sync_conflicts')
      .query(
        Q.where('workplace_id', workplaceId),
        Q.where('replacement_action_id', Q.oneOf(acceptedIds)),
      )
      .fetch(),
  ]);
  return () => {
    const ops: Model[] = [];
    for (const row of dependentRows) {
      if (exclude.has(row.actionId) || row.attemptCount > 0) continue;
      const action = readOutboxAction(row);
      const base = { ...action.baseRevisions };
      let changed = false;
      for (const previous of accepted) {
        if (previous.action.sequenceNum >= action.sequenceNum) continue;
        for (const key of action.aggregateKeys) {
          const revision = previous.revisions[key];
          if (revision && (base[key] ?? null) === (previous.action.baseRevisions[key] ?? null)) {
            base[key] = revision;
            changed = true;
          }
        }
      }
      if (changed)
        ops.push(
          row.prepareUpdate(item => {
            item.baseRevisionsJson = JSON.stringify(base);
          }),
        );
    }
    for (const row of receiptRows) {
      const previous = accepted.find(item => item.action.actionId === row.replacementActionId);
      if (previous && !row.replacementAcceptedSeq)
        ops.push(
          row.prepareUpdate(item => {
            item.replacementAcceptedSeq = previous.serverSeq;
          }),
        );
    }
    return ops;
  };
}
