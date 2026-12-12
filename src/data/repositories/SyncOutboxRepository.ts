import { database } from '@/src/data/database/Database';
import SyncOutboxAction from '@/src/data/models/SyncOutboxAction';
import {
  workplaceSyncStateRepository,
  validateWorkplaceId,
} from '@/src/data/repositories/WorkplaceSyncStateRepository';
import type { SyncRecordWrite } from '@/src/domain/sync/actions';
import { parseSyncActionId, type SyncActionId, type SyncRecordKey } from '@/src/domain/sync/keys';
import type { SyncOutboxActionRecord, SyncOutboxActionStatus } from '@/src/domain/sync/outboxState';
import type { WorkplaceId } from '@/src/types/ids';
import { generator } from '@/src/utils/idGenerator';
import { Model, Q } from '@nozbe/watermelondb';
import { map } from 'rxjs';

export interface EnqueueSyncOutboxActionInput {
  workplaceId: WorkplaceId;
  actionId?: SyncActionId;
  writes: readonly SyncRecordWrite[];
  initialErrorCode?: string;
}

export const syncOutboxActions = () => database.get<SyncOutboxAction>('sync_outbox_actions');
const pendingStatuses: SyncOutboxActionStatus[] = ['pending', 'in_flight'];
export const unappliedStatuses: SyncOutboxActionStatus[] = [
  ...pendingStatuses,
  'conflicted',
  'failed_validation',
];

function outboxRowId(workplaceId: string, actionId: string): string {
  return `${workplaceId}:${actionId}`;
}

interface StoredActionPayload {
  writes: SyncRecordWrite[];
}

function storedPayload(row: SyncOutboxAction): StoredActionPayload {
  const parsed = JSON.parse(row.actionPayloadJson) as Partial<StoredActionPayload> &
    Record<string, unknown>;
  return {
    writes: Array.isArray(parsed.writes) ? parsed.writes : [],
  };
}

export function serializeOutboxActionPayload(input: {
  writes: readonly SyncRecordWrite[];
}): string {
  return JSON.stringify({ writes: input.writes });
}

export function readOutboxAction(row: SyncOutboxAction): SyncOutboxActionRecord {
  const payload = storedPayload(row);
  return {
    workplaceId: row.workplaceId,
    actionId: row.actionId,
    sequenceNum: row.sequenceNum,
    status: row.status as SyncOutboxActionStatus,
    writes: payload.writes,
    attemptCount: row.attemptCount,
    nextRetryAt: row.nextRetryAt ?? null,
    lastErrorCode: row.lastErrorCode ?? null,
    lastErrorMessage: row.lastErrorMessage ?? null,
    serverSeq: row.serverSeq ?? null,
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
  };
}

/**
 * Selects up to `limit` eligible pending outbox actions while preserving strict
 * per-recordKey ordering (transitively). A selected, conflicted, failed, in-flight,
 * or backoff-delayed action blocks later actions that share any of its recordKeys,
 * so a later offline edit waits until the earlier write is accepted and rebased.
 * Unrelated records in the same workplace keep syncing.
 */
export function selectEligibleOutboxBatch(
  actionsToScan: readonly SyncOutboxActionRecord[],
  now: number,
  force: boolean,
  limit: number,
): SyncOutboxActionRecord[] {
  const batch: SyncOutboxActionRecord[] = [];
  const blockedKeys = new Set<string>();
  for (const action of actionsToScan) {
    if (action.status === 'applied') continue;
    const keys = action.writes.map(write => write.recordKey);
    const touchesBlockedKey = keys.some(key => blockedKeys.has(key));
    const isDeferred =
      action.status !== 'pending' ||
      (!force && action.nextRetryAt !== null && action.nextRetryAt > now);
    if (isDeferred || touchesBlockedKey) {
      for (const key of keys) blockedKeys.add(key);
      continue;
    }
    batch.push(action);
    for (const key of keys) blockedKeys.add(key);
    if (batch.length >= limit) break;
  }
  return batch;
}

export interface OutboxWorkplaceSummary {
  pendingCount: number;
  blockedByConflictCount: number;
  failedValidationCount: number;
}

export function summarizeWorkplaceOutbox(
  actions: readonly SyncOutboxActionRecord[],
): OutboxWorkplaceSummary {
  let pendingCount = 0;
  let blockedByConflictCount = 0;
  let failedValidationCount = 0;
  const blockedKeys = new Set<string>();

  for (const action of actions) {
    if (action.status === 'applied') continue;
    const keys = action.writes.map(write => write.recordKey);
    if (action.status === 'conflicted') {
      for (const key of keys) blockedKeys.add(key);
      continue;
    }
    if (action.status === 'failed_validation') {
      failedValidationCount += 1;
      for (const key of keys) blockedKeys.add(key);
      continue;
    }
    if (action.status === 'pending' || action.status === 'in_flight') {
      pendingCount += 1;
      if (keys.some(key => blockedKeys.has(key))) {
        blockedByConflictCount += 1;
        for (const key of keys) blockedKeys.add(key);
      }
    }
  }

  return { pendingCount, blockedByConflictCount, failedValidationCount };
}

export type SyncOutboxBatchTransition =
  | {
      kind: 'applied';
      actionId: string;
      serverSeq: number;
      newRevisions?: Readonly<Record<string, number>>;
    }
  | {
      kind: 'retryable_failure';
      actionId: string;
      code?: string;
      message?: string;
      nextRetryAt?: number | null;
    }
  | { kind: 'validation_failure'; actionId: string; code?: string; message?: string };

interface SyncOutboxWorkplaceContext {
  maxSequence: number;
  knownRevisions: Readonly<Record<string, number>>;
}

export class SyncOutboxRepository {
  subscribeToCommittedEnqueues(onEnqueue: (workplaceId: WorkplaceId) => void): () => void {
    return syncOutboxActions().experimentalSubscribe(changes => {
      const workplaces = new Set(
        changes.flatMap(change => (change.type === 'created' ? [change.record.workplaceId] : [])),
      );
      for (const workplaceId of workplaces) onEnqueue(workplaceId);
    });
  }

  async preloadEnqueueContext(
    targets: readonly { workplaceId: WorkplaceId; recordKeys: readonly SyncRecordKey[] }[],
  ): Promise<Map<WorkplaceId, SyncOutboxWorkplaceContext>> {
    const keysByWorkplace = new Map<WorkplaceId, Set<SyncRecordKey>>();
    for (const target of targets) {
      validateWorkplaceId(target.workplaceId);
      const keys = keysByWorkplace.get(target.workplaceId) ?? new Set<SyncRecordKey>();
      for (const key of target.recordKeys) keys.add(key);
      keysByWorkplace.set(target.workplaceId, keys);
    }
    return new Map(
      await Promise.all(
        [...keysByWorkplace].map(async ([id, keys]) => {
          const [last, knownRevisions] = await Promise.all([
            syncOutboxActions()
              .query(Q.where('workplace_id', id), Q.sortBy('sequence_num', Q.desc), Q.take(1))
              .fetch(),
            workplaceSyncStateRepository.getEntityRevisions(id, [...keys]),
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
      const known = state?.knownRevisions ?? {};
      const writes = input.writes.map(write => ({
        ...write,
        baseRevision: write.baseRevision ?? known[write.recordKey] ?? null,
      }));
      return { input, sequence, actionId, writes };
    });
    return {
      plannedActionIds: plans.map(plan => plan.actionId),
      operations: () =>
        plans.map(({ input, sequence, actionId, writes }) =>
          syncOutboxActions().prepareCreate(row => {
            row._raw.id = outboxRowId(input.workplaceId, actionId);
            row.workplaceId = input.workplaceId;
            row.sequenceNum = sequence;
            row.status = 'pending';
            row.actionPayloadJson = serializeOutboxActionPayload({ writes });
            row.attemptCount = 0;
            if (input.initialErrorCode) row.lastErrorCode = input.initialErrorCode;
          }),
        ),
    };
  }

  async listAllActions(): Promise<SyncOutboxActionRecord[]> {
    return (await syncOutboxActions().query().fetch()).map(readOutboxAction);
  }

  async listActions(
    id: WorkplaceId,
    options?: { statuses?: readonly SyncOutboxActionStatus[] },
  ): Promise<SyncOutboxActionRecord[]> {
    validateWorkplaceId(id);
    return (
      await syncOutboxActions()
        .query(
          Q.where('workplace_id', id),
          ...(options?.statuses ? [Q.where('status', Q.oneOf([...options.statuses]))] : []),
          Q.sortBy('sequence_num', Q.asc),
        )
        .fetch()
    ).map(readOutboxAction);
  }

  observeFailedValidationActions(id: WorkplaceId) {
    validateWorkplaceId(id);
    return syncOutboxActions()
      .query(
        Q.where('workplace_id', id),
        Q.where('status', 'failed_validation'),
        Q.sortBy('sequence_num', Q.asc),
      )
      .observe()
      .pipe(map(rows => rows.map(readOutboxAction)));
  }

  observeUnappliedActions(id: WorkplaceId) {
    validateWorkplaceId(id);
    return syncOutboxActions()
      .query(
        Q.where('workplace_id', id),
        Q.where('status', Q.oneOf(unappliedStatuses)),
        Q.sortBy('sequence_num', Q.asc),
      )
      .observe()
      .pipe(map(rows => rows.map(readOutboxAction)));
  }

  observeAllUnappliedActions() {
    return syncOutboxActions()
      .query(Q.where('status', Q.oneOf(unappliedStatuses)), Q.sortBy('sequence_num', Q.asc))
      .observe()
      .pipe(map(rows => rows.map(readOutboxAction)));
  }

  async findEarliestNextRetryAt(workplaceId: WorkplaceId): Promise<number | null> {
    validateWorkplaceId(workplaceId);
    const row = (
      await syncOutboxActions()
        .query(
          Q.where('workplace_id', workplaceId),
          Q.where('status', Q.oneOf(['pending', 'failed_validation'])),
          Q.where('next_retry_at', Q.notEq(null)),
          Q.sortBy('next_retry_at', Q.asc),
          Q.take(1),
        )
        .fetch()
    )[0];
    return row?.nextRetryAt ?? null;
  }

  async markBatchInFlight(
    id: WorkplaceId,
    actionIds: readonly string[],
  ): Promise<SyncOutboxActionRecord[]> {
    validateWorkplaceId(id);
    if (actionIds.length === 0) return [];
    actionIds.forEach(actionId => parseSyncActionId(actionId));
    return database.write(async () => {
      const rows = await syncOutboxActions()
        .query(
          Q.where('workplace_id', id),
          Q.where('status', 'pending'),
          Q.where('id', Q.oneOf(actionIds.map(actionId => outboxRowId(id, actionId)))),
          Q.sortBy('sequence_num', Q.asc),
        )
        .fetch();
      if (rows.length === 0) return [];
      await database.batch(
        rows.map(row =>
          row.prepareUpdate(item => {
            item.status = 'in_flight';
            item.attemptCount++;
            item.nextRetryAt = undefined;
          }),
        ),
      );
      return rows.map(readOutboxAction);
    });
  }

  async requeueInFlight(id: WorkplaceId, ids?: readonly string[]): Promise<number> {
    validateWorkplaceId(id);
    ids?.forEach(actionId => parseSyncActionId(actionId));
    return database.write(async () => {
      const rows = await syncOutboxActions()
        .query(
          Q.where('workplace_id', id),
          Q.where('status', 'in_flight'),
          ...(ids ? [Q.where('id', Q.oneOf(ids.map(actionId => outboxRowId(id, actionId))))] : []),
        )
        .fetch();
      if (!rows.length) return 0;
      await database.batch(
        rows.map(row =>
          row.prepareUpdate(item => {
            item.status = 'pending';
          }),
        ),
      );
      return rows.length;
    });
  }

  async applyBatchTransitions(
    id: WorkplaceId,
    transitions: readonly SyncOutboxBatchTransition[],
  ): Promise<void> {
    if (transitions.length === 0) return;
    validateWorkplaceId(id);
    transitions.forEach(transition => parseSyncActionId(transition.actionId));
    await database.write(async () => {
      const rows = await syncOutboxActions()
        .query(Q.where('id', Q.oneOf(transitions.map(item => outboxRowId(id, item.actionId)))))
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
        workplaceSyncStateRepository.prepareAcceptedState(id, mergedRevisions),
        prepareOutboxAcceptanceEffects(id, accepted),
      ]);
      const operations = transitions.flatMap(transition => {
        const row = byId.get(transition.actionId);
        if (
          !row ||
          row.status === 'conflicted' ||
          row.status === 'failed_validation' ||
          row.status === 'applied'
        ) {
          return [];
        }
        return [
          row.prepareUpdate(item => {
            if (transition.kind === 'applied') {
              item.status = 'applied';
              item.serverSeq = transition.serverSeq;
              item.nextRetryAt = undefined;
              item.lastErrorCode = undefined;
              item.lastErrorMessage = undefined;
            } else {
              item.status =
                transition.kind === 'validation_failure' ? 'failed_validation' : 'pending';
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

async function prepareOutboxAcceptanceEffects(
  workplaceId: WorkplaceId,
  accepted: readonly AcceptedOutboxWrite[],
): Promise<() => Model[]> {
  if (!accepted.length) return () => [];
  const exclude = new Set(accepted.map(item => item.action.actionId));
  const dependentRows = await syncOutboxActions()
    .query(
      Q.where('workplace_id', workplaceId),
      Q.where('status', 'pending'),
      Q.where('sequence_num', Q.gt(Math.min(...accepted.map(item => item.action.sequenceNum)))),
    )
    .fetch();
  return () => {
    const ops: Model[] = [];
    for (const row of dependentRows) {
      if (exclude.has(row.actionId) || row.attemptCount > 0) continue;
      const action = readOutboxAction(row);
      let changed = false;
      const writes = action.writes.map(write => {
        for (const previous of accepted) {
          if (previous.action.sequenceNum >= action.sequenceNum) continue;
          const previousWrite = previous.action.writes.find(
            item => item.recordKey === write.recordKey,
          );
          const revision = previous.revisions[write.recordKey];
          if (
            previousWrite &&
            revision &&
            (write.baseRevision ?? null) === (previousWrite.baseRevision ?? null)
          ) {
            changed = true;
            return { ...write, baseRevision: revision };
          }
        }
        return write;
      });
      if (changed) {
        ops.push(
          row.prepareUpdate(item => {
            item.actionPayloadJson = serializeOutboxActionPayload({ writes });
          }),
        );
      }
    }
    return ops;
  };
}
