import SyncConflict from '@/src/data/models/SyncConflict';
import { database } from '@/src/data/database/Database';
import SyncOutboxAction from '@/src/data/models/SyncOutboxAction';
import {
  workplaceSyncStateRepository,
  validateWorkplaceId,
} from '@/src/data/repositories/WorkplaceSyncStateRepository';
import type { SyncAuditEventWrite, SyncRecordWrite } from '@/src/domain/sync/actions';
import { parseSyncActionId, type SyncActionId, type SyncRecordKey } from '@/src/domain/sync/keys';
import {
  parseSyncOutboxActionStatus,
  type SyncOutboxActionRecord,
  type SyncOutboxActionStatus,
} from '@/src/domain/sync/outboxState';
import type { WorkplaceId } from '@/src/types/ids';
import {
  addRecordKey,
  emptySyncLoadRequest,
  isLoadedRecordActive,
  loadSyncRecords,
} from '@/src/data/repositories/syncEntityStore';
import { generator } from '@/src/utils/idGenerator';
import { Model, Q } from '@nozbe/watermelondb';
import { map } from 'rxjs';

export interface EnqueueSyncOutboxActionInput {
  workplaceId: WorkplaceId;
  actionId?: SyncActionId;
  writes: readonly SyncRecordWrite[];
  dependencies: readonly SyncRecordKey[];
  auditEvents: readonly SyncAuditEventWrite[];
  clientEditedAt?: number;
  initialErrorCode?: string;
}

export const syncOutboxActions = () => database.get<SyncOutboxAction>('sync_outbox_actions');
const actions = syncOutboxActions;
const pendingStatuses: SyncOutboxActionStatus[] = ['pending', 'in_flight', 'held'];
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
  dependencies: SyncRecordKey[];
}

function storedPayload(row: SyncOutboxAction): StoredActionPayload {
  const parsed = JSON.parse(row.actionPayloadJson) as Partial<StoredActionPayload> &
    Record<string, unknown>;
  return {
    writes: Array.isArray(parsed.writes) ? parsed.writes : [],
    dependencies: Array.isArray(parsed.dependencies) ? parsed.dependencies : [],
  };
}

export function serializeOutboxActionPayload(input: {
  writes: readonly SyncRecordWrite[];
  dependencies: readonly SyncRecordKey[];
}): string {
  return JSON.stringify({
    writes: input.writes,
    dependencies: input.dependencies,
  });
}

function storedAudits(raw: string): SyncAuditEventWrite[] {
  const parsed: unknown = JSON.parse(raw);
  return Array.isArray(parsed) ? (parsed as SyncAuditEventWrite[]) : [];
}

export function readOutboxAction(row: SyncOutboxAction): SyncOutboxActionRecord {
  const payload = storedPayload(row);
  return {
    workplaceId: row.workplaceId,
    actionId: row.actionId,
    sequenceNum: row.sequenceNum,
    status: parseSyncOutboxActionStatus(row.status),
    writes: payload.writes,
    dependencies: payload.dependencies,
    auditEvents: storedAudits(row.auditEventsJson),
    clientEditedAt: row.clientEditedAt,
    attemptCount: row.attemptCount,
    nextRetryAt: row.nextRetryAt ?? null,
    lastErrorCode: row.lastErrorCode ?? null,
    lastErrorMessage: row.lastErrorMessage ?? null,
    serverSeq: row.serverSeq ?? null,
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
  };
}

function writtenKeys(action: SyncOutboxActionRecord): SyncRecordKey[] {
  return action.writes.map(write => write.recordKey);
}

function baseRevision(action: SyncOutboxActionRecord, key: SyncRecordKey): number | null {
  return action.writes.find(write => write.recordKey === key)?.baseRevision ?? null;
}

export function selectEligibleOutboxBatch(
  actionsToScan: readonly SyncOutboxActionRecord[],
  now: number,
  force: boolean,
  limit: number,
): SyncOutboxActionRecord[] {
  const earliestWriter = new Map<SyncRecordKey, SyncOutboxActionRecord>();
  const failedCreateKeys = new Set<SyncRecordKey>();
  for (const action of actionsToScan) {
    if (action.status === 'failed_validation') {
      for (const key of writtenKeys(action)) {
        if (baseRevision(action, key) == null) failedCreateKeys.add(key);
      }
      continue;
    }
    for (const key of writtenKeys(action)) {
      if (!earliestWriter.has(key)) earliestWriter.set(key, action);
    }
  }
  const batch: SyncOutboxActionRecord[] = [];
  for (const action of actionsToScan) {
    if (
      action.status !== 'pending' ||
      (!force && action.nextRetryAt !== null && action.nextRetryAt > now)
    ) {
      continue;
    }
    if (writtenKeys(action).some(key => earliestWriter.get(key) !== action)) continue;
    if (
      action.dependencies.some(key => {
        const writer = earliestWriter.get(key);
        if (!writer) return failedCreateKeys.has(key);
        if (writer === action) return false;
        return writer.sequenceNum < action.sequenceNum || baseRevision(writer, key) == null;
      })
    ) {
      continue;
    }
    batch.push(action);
    if (batch.length === limit) break;
  }
  return batch;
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
  | { kind: 'held'; actionId: string; code?: string; message?: string }
  | { kind: 'validation_failure'; actionId: string; code?: string; message?: string };

export interface SyncOutboxWorkplaceContext {
  maxSequence: number;
  knownRevisions: Readonly<Record<string, number>>;
}

export class SyncOutboxRepository {
  subscribeToCommittedEnqueues(onEnqueue: (workplaceId: WorkplaceId) => void): () => void {
    return actions().experimentalSubscribe(changes => {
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
            actions()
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
          actions().prepareCreate(row => {
            row._raw.id = outboxRowId(input.workplaceId, actionId);
            row.workplaceId = input.workplaceId;
            row.sequenceNum = sequence;
            row.status = 'pending';
            row.actionPayloadJson = serializeOutboxActionPayload({
              writes,
              dependencies: input.dependencies,
            });
            row.auditEventsJson = JSON.stringify(input.auditEvents);
            row.clientEditedAt = input.clientEditedAt ?? Date.now();
            row.attemptCount = 0;
            if (input.initialErrorCode) row.lastErrorCode = input.initialErrorCode;
          }),
        ),
    };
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

  observeFailedValidationActions(id: WorkplaceId) {
    validateWorkplaceId(id);
    return actions()
      .query(
        Q.where('workplace_id', id),
        Q.where('status', 'failed_validation'),
        Q.sortBy('sequence_num', Q.asc),
      )
      .observe()
      .pipe(map(rows => rows.map(readOutboxAction)));
  }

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

  async markBatchInFlight(
    id: WorkplaceId,
    actionIds: readonly string[],
  ): Promise<SyncOutboxActionRecord[]> {
    validateWorkplaceId(id);
    if (actionIds.length === 0) return [];
    actionIds.forEach(actionId => parseSyncActionId(actionId));
    return database.write(async () => {
      const rows = await actions()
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

  private async moveMany(
    id: WorkplaceId,
    from: string,
    to: string,
    ids?: readonly string[],
  ): Promise<number> {
    validateWorkplaceId(id);
    ids?.forEach(actionId => parseSyncActionId(actionId));
    return database.write(async () => {
      const rows = await actions()
        .query(
          Q.where('workplace_id', id),
          Q.where('status', from),
          ...(ids ? [Q.where('id', Q.oneOf(ids.map(actionId => outboxRowId(id, actionId))))] : []),
        )
        .fetch();
      if (!rows.length) return 0;
      await database.batch(
        rows.map(row =>
          row.prepareUpdate(item => {
            item.status = to;
          }),
        ),
      );
      return rows.length;
    });
  }

  requeueInFlight(id: WorkplaceId, ids?: readonly string[]) {
    return this.moveMany(id, 'in_flight', 'pending', ids);
  }

  releaseHeld(id: WorkplaceId, ids?: readonly string[]) {
    return this.moveMany(id, 'held', 'pending', ids);
  }

  /** Reconcile queued prerequisites against accepted cloud revisions and queued writers. */
  async revalidateQueuedDependencies(id: WorkplaceId): Promise<number> {
    validateWorkplaceId(id);
    return database.write(async () => {
      const rows = await actions()
        .query(
          Q.where('workplace_id', id),
          Q.where('status', Q.oneOf(['pending', 'in_flight', 'held', 'failed_validation'])),
          Q.sortBy('sequence_num', Q.asc),
        )
        .fetch();
      const candidates = rows.filter(row => row.status !== 'in_flight');
      const keys = [...new Set(candidates.flatMap(row => readOutboxAction(row).dependencies))];
      if (!keys.length) return 0;
      const request = emptySyncLoadRequest();
      for (const key of keys) addRecordKey(request, key);
      const [revisions, loaded] = await Promise.all([
        workplaceSyncStateRepository.getEntityRevisions(id, keys),
        loadSyncRecords(id, request),
      ]);
      const pendingWritersByKey = new Map<SyncRecordKey, SyncOutboxActionRecord[]>();
      for (const row of rows) {
        const action = readOutboxAction(row);
        for (const write of action.writes) {
          const writers = pendingWritersByKey.get(write.recordKey) ?? [];
          writers.push(action);
          pendingWritersByKey.set(write.recordKey, writers);
        }
      }

      const operations: Model[] = [];
      for (const row of candidates) {
        const action = readOutboxAction(row);
        let waitingForWriter = false;
        const missing: SyncRecordKey[] = [];
        for (const key of action.dependencies) {
          const earlierWriter = pendingWritersByKey
            .get(key)
            ?.some(
              writer =>
                writer.sequenceNum < action.sequenceNum &&
                ['pending', 'in_flight', 'held'].includes(writer.status),
            );
          if (earlierWriter) {
            waitingForWriter = true;
          } else if (!(revisions[key] > 0 && isLoadedRecordActive(loaded, key))) {
            missing.push(key);
          }
        }

        if (waitingForWriter) {
          if (row.status === 'pending') {
            operations.push(
              row.prepareUpdate(item => {
                item.status = 'held';
              }),
            );
          }
          continue;
        }
        if (missing.length) {
          if (row.status === 'pending' || row.status === 'held') {
            operations.push(
              row.prepareUpdate(item => {
                item.status = 'failed_validation';
                item.lastErrorCode = 'MISSING_DEPENDENCY';
                item.lastErrorMessage = missing.join(', ');
              }),
            );
          }
          continue;
        }
        if (
          row.status === 'held' ||
          (row.status === 'failed_validation' && row.lastErrorCode === 'MISSING_DEPENDENCY')
        ) {
          operations.push(
            row.prepareUpdate(item => {
              item.status = 'pending';
              item.lastErrorCode = undefined;
              item.lastErrorMessage = undefined;
            }),
          );
        }
      }
      if (operations.length) await database.batch(operations);
      return operations.length;
    });
  }

  async discardActions(id: WorkplaceId, ids: readonly string[]): Promise<number> {
    if (!ids.length) return 0;
    validateWorkplaceId(id);
    return database.write(async () => {
      const rows = await actions()
        .query(Q.where('id', Q.oneOf(ids.map(actionId => outboxRowId(id, actionId)))))
        .fetch();
      if (!rows.length) return 0;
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
    transitions.forEach(transition => parseSyncActionId(transition.actionId));
    await database.write(async () => {
      const rows = await actions()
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

async function prepareOutboxAcceptanceEffects(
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
            item.actionPayloadJson = serializeOutboxActionPayload({
              writes,
              dependencies: action.dependencies,
            });
          }),
        );
      }
    }
    for (const row of receiptRows) {
      const previous = accepted.find(item => item.action.actionId === row.replacementActionId);
      if (previous && !row.replacementAcceptedSeq) {
        ops.push(
          row.prepareUpdate(item => {
            item.replacementAcceptedSeq = previous.serverSeq;
          }),
        );
      }
    }
    return ops;
  };
}
