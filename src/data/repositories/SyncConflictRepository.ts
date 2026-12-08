import { database } from '@/src/data/database/Database';
import SyncConflict from '@/src/data/models/SyncConflict';
import SyncOutboxAction from '@/src/data/models/SyncOutboxAction';
import {
  applySyncRecords,
  type SyncRecordApplyInput,
} from '@/src/data/repositories/applySyncEntityBundle';
import { balanceRebuildIntentRepository } from '@/src/data/repositories/BalanceRebuildIntentRepository';
import { batchPreparedModels } from '@/src/data/repositories/persistBatch';
import {
  encodePlannedPaymentRecord,
  recordWrite,
} from '@/src/data/repositories/syncAggregateRecords';
import {
  convergePlannedOccurrence,
  reconcileNextOccurrence,
} from '@/src/domain/sync/occurrenceConvergence';
import {
  addRecordKey,
  emptySyncLoadRequest,
  isLoadedRecordActive,
  loadSyncRecords,
} from '@/src/data/repositories/syncEntityStore';
import {
  readOutboxAction,
  serializeOutboxActionPayload,
  syncOutboxActions,
  syncOutboxRepository,
  unappliedStatuses,
} from '@/src/data/repositories/SyncOutboxRepository';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import type { SyncConflictProposal, SyncRecordWrite } from '@/src/domain/sync/actions';
import type { SyncOutboxActionRecord } from '@/src/domain/sync/outboxState';
import { isSyncError, SyncError } from '@/src/domain/sync/wire';
import {
  formatRecordKey,
  isRecordKeyFor,
  parseRecordKey,
  parseSyncActionId,
  splitRecordKey,
  type SyncRecordEntityType,
  type SyncRecordKey,
} from '@/src/domain/sync/keys';
import type { SyncRecordPayload } from '@/src/domain/sync/recordCodec';
import type { SyncJournalPayload, SyncPlannedPaymentPayload } from '@/src/domain/sync/records';
import type { WorkplaceId } from '@/src/types/ids';
import { generator } from '@/src/utils/idGenerator';
import { Q, type Model } from '@nozbe/watermelondb';

export type SyncConflictStatus = 'open' | 'resolved_cloud' | 'resolved_mine' | 'discarded';
export type StoredConflictReason =
  SyncConflictProposal['conflictReason'] | 'planned_occurrence_diverged';

/** A prior-generation proposal is not necessarily present in local books. */
export const LOCAL_ONLY_DIVERGENCE_ERROR_CODE = 'LOCAL_ONLY_DIVERGENCE';

export const RETIRED_GENERATION_CONFLICT_MESSAGE =
  'An unsent proposal from an earlier cloud generation is not applied to your local books. Recreate it manually or discard it.';

export function isLocalOnlyDivergenceOutboxRow(row: {
  status: string;
  lastErrorCode?: string | null;
}): boolean {
  return (
    row.status === 'failed_validation' && row.lastErrorCode === LOCAL_ONLY_DIVERGENCE_ERROR_CODE
  );
}

/**
 * Proposed writes that are not represented by book rows in a publish snapshot.
 * Snapshot inclusion must not be treated as capturing these payloads.
 */
export function isPublishPreservedProposalOutboxRow(row: {
  status: string;
  lastErrorCode?: string | null;
}): boolean {
  return row.status === 'conflicted' || isLocalOnlyDivergenceOutboxRow(row);
}

export interface SyncConflictRecord {
  conflictId: string;
  workplaceId: WorkplaceId;
  actionId: string;
  recordKey: SyncRecordKey;
  entityType: SyncRecordEntityType;
  entityId: string;
  status: SyncConflictStatus;
  conflictReason: StoredConflictReason;
  acceptedRevision: number;
  acceptedSeq: number;
  acceptedDeleted: boolean;
  acceptedPayloadJson: string | null;
  proposedBaseRevision: number | null;
  proposed: { deleted: boolean; payload: SyncRecordPayload | null } | null;
  replacementActionId: string | null;
  replacementAcceptedSeq: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface InvalidatedDependentAction {
  actionId: string;
  missingDependencies: SyncRecordKey[];
}

export interface KeepCloudPersistenceResult {
  conflict: SyncConflictRecord;
  alreadyResolved: boolean;
  removedActionIds: string[];
  releasedActionIds: string[];
  invalidatedActions: InvalidatedDependentAction[];
  preservedActionIds: string[];
}

export interface DiscardConflictsPersistenceResult {
  discardedConflictIds: string[];
  removedActionIds: string[];
  releasedActionIds: string[];
  invalidatedActions: InvalidatedDependentAction[];
  preservedActionIds: string[];
}

export interface DiscardFailedActionPersistenceResult {
  preservedActionIds: string[];
  releasedActionIds: string[];
  invalidatedActions: InvalidatedDependentAction[];
}

export interface KeepMinePersistenceResult {
  conflict: SyncConflictRecord;
  alreadyResolved: boolean;
  oldActionId: string;
  newActionId: string | null;
  rebasedBaseRevisions: Record<string, number | null>;
}

const conflicts = () => database.get<SyncConflict>('sync_conflicts');

export function conflictRowId(workplaceId: string, actionId: string, recordKey: string): string {
  return `${workplaceId}:${actionId}:${recordKey}`;
}

function encodeProposedPayload(write: {
  deleted: boolean;
  payload: SyncRecordPayload | null;
}): string {
  return JSON.stringify({ deleted: write.deleted, payload: write.payload });
}

function decodeProposedPayload(
  raw: string | null | undefined,
): { deleted: boolean; payload: SyncRecordPayload | null } | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const row = parsed as { deleted?: unknown; payload?: unknown };
    if (!('payload' in row) || typeof row.deleted !== 'boolean') return null;
    if (row.payload !== null && (typeof row.payload !== 'object' || Array.isArray(row.payload)))
      return null;
    return { deleted: row.deleted, payload: row.payload as SyncRecordPayload | null };
  } catch {
    return null;
  }
}

function toRecord(row: SyncConflict): SyncConflictRecord {
  const recordKey = parseRecordKey(row.recordKey);
  const { entityType, entityId } = splitRecordKey(recordKey);
  return {
    conflictId: row.id,
    workplaceId: row.workplaceId,
    actionId: row.actionId,
    recordKey,
    entityType,
    entityId,
    status: row.status as SyncConflictStatus,
    conflictReason: row.conflictReason as StoredConflictReason,
    acceptedRevision: row.acceptedRevision,
    acceptedSeq: row.acceptedSeq,
    acceptedDeleted: row.acceptedDeleted,
    acceptedPayloadJson: row.acceptedPayloadJson ?? null,
    proposedBaseRevision: row.proposedBaseRevision ?? null,
    proposed: decodeProposedPayload(row.proposedPayloadJson),
    replacementActionId: row.replacementActionId ?? null,
    replacementAcceptedSeq: row.replacementAcceptedSeq ?? null,
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
  };
}

export function prepareOpenConflict(input: {
  workplaceId: WorkplaceId;
  actionId: string;
  recordKey: SyncRecordKey;
  conflictReason: StoredConflictReason;
  proposal: Pick<
    SyncConflictProposal,
    | 'acceptedRevision'
    | 'acceptedSeq'
    | 'acceptedDeleted'
    | 'acceptedPayload'
    | 'proposedBaseRevision'
  >;
  proposed: { deleted: boolean; payload: SyncRecordPayload | null };
  existing?: SyncConflict;
}): Model {
  const assign = (row: SyncConflict) => {
    row.recordKey = input.recordKey;
    row.conflictReason = input.conflictReason;
    row.acceptedRevision = input.proposal.acceptedRevision;
    row.acceptedSeq = input.proposal.acceptedSeq;
    row.acceptedDeleted = input.proposal.acceptedDeleted;
    row.acceptedPayloadJson =
      input.proposal.acceptedPayload == null
        ? undefined
        : JSON.stringify(input.proposal.acceptedPayload);
    row.proposedBaseRevision = input.proposal.proposedBaseRevision ?? undefined;
    row.proposedPayloadJson = encodeProposedPayload(input.proposed);
  };
  if (input.existing) return input.existing.prepareUpdate(assign);
  return conflicts().prepareCreate(row => {
    row._raw.id = conflictRowId(input.workplaceId, input.actionId, input.recordKey);
    row.workplaceId = input.workplaceId;
    row.actionId = input.actionId;
    row.status = 'open';
    assign(row);
  });
}

function journalPayload(payload: SyncRecordPayload | null | undefined): SyncJournalPayload | null {
  if (!payload || !('transactions' in payload) || !('plannedPaymentId' in payload)) return null;
  return payload.plannedPaymentId ? (payload as SyncJournalPayload) : null;
}

function planPayload(
  payload: SyncRecordPayload | null | undefined,
): SyncPlannedPaymentPayload | null {
  if (!payload || !('nextOccurrence' in payload) || !('fromAccountId' in payload)) return null;
  return payload as SyncPlannedPaymentPayload;
}

export class SyncConflictRepository {
  private async findRow(workplaceId: WorkplaceId, conflictId: string): Promise<SyncConflict> {
    const [row] = await conflicts()
      .query(Q.where('workplace_id', workplaceId), Q.where('id', conflictId), Q.take(1))
      .fetch();
    if (!row) throw new SyncError('conflict_not_found', `Sync conflict not found: ${conflictId}`);
    return row;
  }

  openRows(workplaceId: WorkplaceId) {
    return conflicts().query(
      Q.where('workplace_id', workplaceId),
      Q.where('status', 'open'),
      Q.sortBy('created_at', Q.asc),
    );
  }

  listOpenConflicts(workplaceId: WorkplaceId) {
    return this.openRows(workplaceId)
      .fetch()
      .then(rows => rows.map(toRecord));
  }

  observeOpenConflictCount(workplaceId: WorkplaceId) {
    return this.openRows(workplaceId).observeCount(false);
  }

  async findOpenByActionId(workplaceId: WorkplaceId, actionId: string) {
    const [row] = await this.openRows(workplaceId)
      .extend(Q.where('action_id', actionId), Q.take(1))
      .fetch();
    return row ? toRecord(row) : null;
  }

  async findByConflictId(workplaceId: WorkplaceId, conflictId: string) {
    try {
      return toRecord(await this.findRow(workplaceId, conflictId));
    } catch (error) {
      if (isSyncError(error, 'conflict_not_found')) return null;
      throw error;
    }
  }

  async recordPushConflicts(
    workplaceId: WorkplaceId,
    proposals: readonly SyncConflictProposal[],
    action: SyncOutboxActionRecord,
  ): Promise<{ userConflict: boolean }> {
    if (!proposals.length) return { userConflict: false };
    return database.write(async () => {
      const [outbox] = await syncOutboxActions()
        .query(Q.where('id', `${workplaceId}:${action.actionId}`))
        .fetch();
      if (!outbox || outbox.status === 'applied') return { userConflict: false };
      const open = await this.openRows(workplaceId).fetch();
      const existingById = new Map(open.map(row => [row.id, row]));
      const skipConvergence = action.lastErrorCode === 'occurrence_converged';
      const decisions = proposals.map(proposal => {
        const write = action.writes.find(item => item.recordKey === proposal.recordKey);
        const accepted = journalPayload(proposal.acceptedPayload);
        const proposed = journalPayload(write?.payload);
        const occurrence =
          accepted && proposed ? convergePlannedOccurrence(accepted, proposed) : null;
        const canApply =
          !skipConvergence &&
          Boolean(write && accepted && proposed && !proposal.acceptedDeleted && !write.deleted);
        if (canApply && occurrence?.kind === 'converged') {
          return {
            proposal,
            write,
            converged: occurrence.payload,
            redundant: occurrence.redundant,
            occurrence,
          };
        }
        return {
          proposal,
          write,
          converged: null as SyncJournalPayload | null,
          redundant: false,
          occurrence,
        };
      });
      const userConflicts = decisions.filter(decision => !decision.converged);
      const request = emptySyncLoadRequest();
      for (const proposal of proposals) addRecordKey(request, proposal.recordKey);
      for (const decision of decisions) {
        if (decision.converged?.plannedPaymentId) {
          addRecordKey(
            request,
            formatRecordKey('planned_payment', decision.converged.plannedPaymentId),
          );
        }
      }
      const loaded = await loadSyncRecords(workplaceId, request);
      const planWrites = new Map<string, SyncRecordWrite>();
      const applyInputs: SyncRecordApplyInput[] = [];
      for (const decision of decisions) {
        const merged = decision.converged;
        if (merged && decision.redundant) {
          applyInputs.push(acceptedInput(decision.proposal));
        } else if (merged) {
          applyInputs.push({
            recordKey: decision.proposal.recordKey,
            deleted: false,
            payload: merged,
          });
          const planId = merged.plannedPaymentId;
          if (planId) {
            const plan = loaded.plans.get(planId);
            const acceptedPlan = planPayload(
              proposals.find(
                item =>
                  isRecordKeyFor(item.recordKey, 'planned_payment') &&
                  splitRecordKey(item.recordKey).entityId === planId,
              )?.acceptedPayload,
            );
            const proposedPlan = planPayload(
              action.writes.find(
                item =>
                  isRecordKeyFor(item.recordKey, 'planned_payment') &&
                  splitRecordKey(item.recordKey).entityId === planId,
              )?.payload,
            );
            if (plan) {
              const cursor = reconcileNextOccurrence({
                durableNextOccurrence: plan.nextOccurrence,
                acceptedNextOccurrence: acceptedPlan?.nextOccurrence,
                proposedNextOccurrence: proposedPlan?.nextOccurrence,
              });
              if (cursor !== (acceptedPlan?.nextOccurrence ?? plan.nextOccurrence)) {
                const payload = encodePlannedPaymentRecord(plan, cursor);
                const key = formatRecordKey('planned_payment', planId);
                planWrites.set(
                  key,
                  recordWrite(
                    key,
                    false,
                    payload,
                    acceptedPlan ? decision.proposal.acceptedRevision : null,
                  ),
                );
                applyInputs.push({ recordKey: key, deleted: false, payload });
              }
            }
          }
        } else {
          applyInputs.push(acceptedInput(decision.proposal));
        }
      }
      const applied = applySyncRecords({ workplaceId, records: applyInputs, loaded });
      const revisions: Record<string, number> = {};
      for (const proposal of proposals) {
        if (proposal.acceptedRevision >= 1)
          revisions[proposal.recordKey] = proposal.acceptedRevision;
      }
      const prepareRevisions = await workplaceSyncStateRepository.prepareEntityRevisionUpserts(
        workplaceId,
        revisions,
        Math.max(0, ...proposals.map(proposal => proposal.acceptedSeq)),
      );
      const prepareRebuilds = await balanceRebuildIntentRepository.prepareUpserts(applied.rebuilds);
      const ops: Model[] = [...applied.ops, ...prepareRevisions(), ...prepareRebuilds()];
      const resubmit = [
        ...decisions.flatMap(decision =>
          decision.converged && !decision.redundant
            ? [
                recordWrite(
                  decision.proposal.recordKey,
                  false,
                  decision.converged,
                  decision.proposal.acceptedRevision,
                ),
              ]
            : [],
        ),
        ...planWrites.values(),
        ...action.writes.filter(
          write => !proposals.some(proposal => proposal.recordKey === write.recordKey),
        ),
      ];
      if (userConflicts.length === 0) {
        if (resubmit.length || action.auditEvents.length) {
          const context = await syncOutboxRepository.preloadEnqueueContext([
            { workplaceId, recordKeys: resubmit.map(write => write.recordKey) },
          ]);
          ops.push(
            ...syncOutboxRepository
              .prepareEnqueueBatchSync(
                [
                  {
                    workplaceId,
                    writes: resubmit,
                    dependencies: action.dependencies.filter(
                      key => !resubmit.some(write => write.recordKey === key),
                    ),
                    auditEvents: action.auditEvents,
                    initialErrorCode: 'occurrence_converged',
                  },
                ],
                context,
              )
              .operations(),
          );
        }
        ops.push(outbox.prepareDestroyPermanently());
      } else {
        const remaining = action.writes.filter(write =>
          userConflicts.some(decision => decision.proposal.recordKey === write.recordKey),
        );
        ops.push(
          outbox.prepareUpdate(row => {
            row.status = 'conflicted';
            row.lastErrorCode = userConflicts[0]?.proposal.conflictReason;
            row.actionPayloadJson = serializeOutboxActionPayload({
              writes: remaining,
              dependencies: action.dependencies,
            });
          }),
        );
        for (const decision of userConflicts) {
          const id = conflictRowId(workplaceId, action.actionId, decision.proposal.recordKey);
          ops.push(
            prepareOpenConflict({
              workplaceId,
              actionId: action.actionId,
              recordKey: decision.proposal.recordKey,
              conflictReason:
                decision.occurrence?.kind === 'diverged'
                  ? 'planned_occurrence_diverged'
                  : decision.proposal.conflictReason,
              proposal: decision.proposal,
              proposed: {
                deleted: decision.write?.deleted ?? false,
                payload: (decision.write?.payload ??
                  decision.proposal.acceptedPayload ??
                  {}) as SyncRecordPayload,
              },
              existing: existingById.get(id),
            }),
          );
        }
        const conflictKeys = new Set(userConflicts.map(decision => decision.proposal.recordKey));
        const dependents = await syncOutboxActions()
          .query(
            Q.where('workplace_id', workplaceId),
            Q.where('status', 'pending'),
            Q.where('sequence_num', Q.gt(action.sequenceNum)),
          )
          .fetch();
        for (const row of dependents) {
          const dependent = readOutboxAction(row);
          if (dependent.dependencies.some(key => conflictKeys.has(key))) {
            ops.push(
              row.prepareUpdate(item => {
                item.status = 'held';
              }),
            );
          }
        }
        if (resubmit.length) {
          const context = await syncOutboxRepository.preloadEnqueueContext([
            { workplaceId, recordKeys: resubmit.map(write => write.recordKey) },
          ]);
          ops.push(
            ...syncOutboxRepository
              .prepareEnqueueBatchSync(
                [
                  {
                    workplaceId,
                    writes: resubmit,
                    dependencies: action.dependencies.filter(
                      key =>
                        !resubmit.some(write => write.recordKey === key) && !conflictKeys.has(key),
                    ),
                    auditEvents: [],
                    initialErrorCode: 'occurrence_converged',
                  },
                ],
                context,
              )
              .operations(),
          );
        }
      }
      await batchPreparedModels(ops);
      return { userConflict: userConflicts.length > 0 };
    });
  }

  async applyKeepMine(
    workplaceId: WorkplaceId,
    conflictId: string,
    options?: { nowMs?: number },
  ): Promise<KeepMinePersistenceResult> {
    return database.write(async () => {
      const row = await this.findRow(workplaceId, conflictId);
      const conflict = toRecord(row);
      const result: KeepMinePersistenceResult = {
        conflict,
        alreadyResolved: row.status !== 'open',
        oldActionId: conflict.actionId,
        newActionId: conflict.replacementActionId,
        rebasedBaseRevisions: {},
      };
      if (result.alreadyResolved) return result;
      if (conflict.conflictReason === 'planned_occurrence_diverged') {
        throw new SyncError(
          'conflict_invariant',
          'Keep mine is not supported for diverged planned occurrences',
        );
      }
      const proposed = conflict.proposed;
      if (!proposed)
        throw new SyncError('conflict_invariant', 'Conflict is missing its proposed payload');
      const open = await this.openRows(workplaceId).fetch();
      const blocked = new Set(
        open
          .filter(item => item.actionId === conflict.actionId && item.id !== row.id)
          .map(item => item.recordKey),
      );
      const [old] = await syncOutboxActions()
        .query(Q.where('id', `${workplaceId}:${conflict.actionId}`))
        .fetch();
      const siblings = old
        ? readOutboxAction(old).writes.filter(
            write => write.recordKey !== conflict.recordKey && !blocked.has(write.recordKey),
          )
        : [];
      const submission = recordWrite(
        conflict.recordKey,
        proposed.deleted,
        proposed.payload,
        conflict.acceptedRevision,
      );
      const writes = [submission, ...siblings];
      const request = emptySyncLoadRequest();
      for (const write of writes) addRecordKey(request, write.recordKey);
      const loaded = await loadSyncRecords(workplaceId, request);
      const applied = applySyncRecords({
        workplaceId,
        records: writes.map(write => ({
          recordKey: write.recordKey,
          deleted: write.deleted,
          payload: write.payload,
        })),
        loaded,
      });
      const context = await syncOutboxRepository.preloadEnqueueContext([
        { workplaceId, recordKeys: writes.map(write => write.recordKey) },
      ]);
      const replacementId = parseSyncActionId(generator());
      const replacement = syncOutboxRepository.prepareEnqueueBatchSync(
        [
          {
            workplaceId,
            actionId: replacementId,
            writes,
            dependencies: old
              ? readOutboxAction(old).dependencies.filter(
                  key => !writes.some(write => write.recordKey === key),
                )
              : [],
            auditEvents: old ? readOutboxAction(old).auditEvents : [],
            clientEditedAt: options?.nowMs ?? Date.now(),
          },
        ],
        context,
      );
      const prepareRebuilds = await balanceRebuildIntentRepository.prepareUpserts(applied.rebuilds);
      const recoverableRows = await syncOutboxActions()
        .query(
          Q.where('workplace_id', workplaceId),
          Q.where('status', 'failed_validation'),
          Q.where('last_error_code', 'MISSING_DEPENDENCY'),
        )
        .fetch();
      const recoverableState = new Map(writes.map(write => [write.recordKey, !write.deleted]));
      const recoverableDependencies = [
        ...new Set(recoverableRows.flatMap(item => readOutboxAction(item).dependencies)),
      ];
      const recoverableRequest = emptySyncLoadRequest();
      for (const key of recoverableDependencies) addRecordKey(recoverableRequest, key);
      const recoverableLoaded = await loadSyncRecords(workplaceId, recoverableRequest);
      const recoveredOps = recoverableRows.flatMap(item => {
        const action = readOutboxAction(item);
        const allDependenciesActive = action.dependencies.every(
          key => recoverableState.get(key) ?? isLoadedRecordActive(recoverableLoaded, key),
        );
        if (!allDependenciesActive) return [];
        return [
          item.prepareUpdate(row => {
            row.status = 'pending';
            row.lastErrorCode = undefined;
            row.lastErrorMessage = undefined;
          }),
        ];
      });
      await batchPreparedModels([
        ...applied.ops,
        ...prepareRebuilds(),
        ...recoveredOps,
        ...(old ? [old.prepareDestroyPermanently()] : []),
        ...replacement.operations(),
        row.prepareUpdate(item => {
          item.status = 'resolved_mine';
          item.replacementActionId = replacementId;
        }),
      ]);
      return {
        ...result,
        conflict: { ...conflict, status: 'resolved_mine', replacementActionId: replacementId },
        newActionId: replacementId,
        rebasedBaseRevisions: { [conflict.recordKey]: conflict.acceptedRevision },
      };
    });
  }

  /** Destroys every conflict row for a Workplace without applying accepted cloud payloads. */
  async prepareDestroyWorkplaceConflicts(workplaceId: WorkplaceId): Promise<Model[]> {
    const rows = await conflicts().query(Q.where('workplace_id', workplaceId)).fetch();
    return rows.map(row => row.prepareDestroyPermanently());
  }

  /** Retire old cloud state while retaining unresolved proposals for explicit discard. */
  async prepareRetireOpenGenerationConflicts(workplaceId: WorkplaceId): Promise<Model[]> {
    const [destroyConflicts, conflicted] = await Promise.all([
      this.prepareDestroyWorkplaceConflicts(workplaceId),
      syncOutboxActions()
        .query(Q.where('workplace_id', workplaceId), Q.where('status', 'conflicted'))
        .fetch(),
    ]);
    return [...destroyConflicts, ...this.prepareRetireProposalRows(conflicted)];
  }

  /** Atomically retires open generation conflicts inside the repository persistence seam. */
  async retireOpenGenerationConflicts(workplaceId: WorkplaceId): Promise<void> {
    await database.write(async () => {
      const ops = await this.prepareRetireOpenGenerationConflicts(workplaceId);
      await batchPreparedModels(ops);
    });
  }

  prepareRetireProposalRows(rows: readonly SyncOutboxAction[]): Model[] {
    return rows.map(row =>
      row.prepareUpdate(item => {
        item.status = 'failed_validation';
        item.lastErrorCode = LOCAL_ONLY_DIVERGENCE_ERROR_CODE;
        item.lastErrorMessage = RETIRED_GENERATION_CONFLICT_MESSAGE;
      }),
    );
  }

  async applyKeepCloud(
    workplaceId: WorkplaceId,
    conflictId: string,
  ): Promise<KeepCloudPersistenceResult> {
    return database.write(async () => {
      const row = await this.findRow(workplaceId, conflictId);
      if (row.status !== 'open') {
        return {
          conflict: toRecord(row),
          alreadyResolved: true,
          removedActionIds: [],
          releasedActionIds: [],
          invalidatedActions: [],
          preservedActionIds: [],
        };
      }
      const closed = await this.discardConflictRows(workplaceId, [row], 'resolved_cloud');
      return {
        ...closed,
        conflict: { ...toRecord(row), status: 'resolved_cloud' },
        alreadyResolved: false,
      };
    });
  }

  applyDiscardAllConflicts(workplaceId: WorkplaceId): Promise<DiscardConflictsPersistenceResult> {
    return database.write(async () =>
      this.discardConflictRows(workplaceId, await this.openRows(workplaceId).fetch(), 'discarded'),
    );
  }

  discardFailedValidationAction(
    workplaceId: WorkplaceId,
    actionId: string,
  ): Promise<DiscardFailedActionPersistenceResult> {
    return database.write(async () => {
      parseSyncActionId(actionId);
      const [target] = await syncOutboxActions()
        .query(Q.where('id', `${workplaceId}:${actionId}`), Q.where('status', 'failed_validation'))
        .fetch();
      if (!target) return { preservedActionIds: [], releasedActionIds: [], invalidatedActions: [] };

      const actions = await syncOutboxActions()
        .query(
          Q.where('workplace_id', workplaceId),
          Q.where('status', Q.oneOf(unappliedStatuses)),
          Q.sortBy('sequence_num', Q.asc),
        )
        .fetch();
      const survivors = actions.filter(row => row.actionId !== target.actionId);
      const { ops, releasedActionIds, invalidatedActions } = await prepareDependencyRevalidationOps(
        workplaceId,
        survivors,
      );
      await batchPreparedModels([target.prepareDestroyPermanently(), ...ops]);
      return { preservedActionIds: [], releasedActionIds, invalidatedActions };
    });
  }

  private async discardConflictRows(
    workplaceId: WorkplaceId,
    rows: SyncConflict[],
    status: 'resolved_cloud' | 'discarded',
  ): Promise<DiscardConflictsPersistenceResult> {
    if (!rows.length) {
      return {
        discardedConflictIds: [],
        removedActionIds: [],
        releasedActionIds: [],
        invalidatedActions: [],
        preservedActionIds: [],
      };
    }
    const actionIds = [...new Set(rows.map(row => row.actionId))];
    const related = await this.openRows(workplaceId)
      .extend(Q.where('action_id', Q.oneOf(actionIds)))
      .fetch();
    const closing = [...new Map([...rows, ...related].map(row => [row.id, row])).values()];
    const removed = new Set(closing.map(row => row.actionId));
    const actions = await syncOutboxActions()
      .query(
        Q.where('workplace_id', workplaceId),
        Q.where('status', Q.oneOf(unappliedStatuses)),
        Q.sortBy('sequence_num', Q.asc),
      )
      .fetch();
    const survivors = actions.filter(row => !removed.has(row.actionId));
    const dependencyKeys = [
      ...new Set(survivors.flatMap(row => readOutboxAction(row).dependencies)),
    ];
    const request = emptySyncLoadRequest();
    for (const key of dependencyKeys) addRecordKey(request, key);
    const loaded = await loadSyncRecords(workplaceId, request);
    const releasedActionIds: string[] = [];
    const invalidatedActions: InvalidatedDependentAction[] = [];
    const ops: Model[] = [];
    for (const row of actions) {
      if (removed.has(row.actionId)) {
        ops.push(row.prepareDestroyPermanently());
        continue;
      }
      const action = readOutboxAction(row);
      const missing = action.dependencies.filter(key => !isLoadedRecordActive(loaded, key));
      if (missing.length) {
        invalidatedActions.push({ actionId: action.actionId, missingDependencies: missing });
        ops.push(
          row.prepareUpdate(item => {
            item.status = 'failed_validation';
            item.lastErrorCode = 'MISSING_DEPENDENCY';
            item.lastErrorMessage = missing.join(', ');
          }),
        );
      } else if (row.status === 'held') {
        releasedActionIds.push(action.actionId);
        ops.push(
          row.prepareUpdate(item => {
            item.status = 'pending';
          }),
        );
      } else if (row.status === 'failed_validation' && row.lastErrorCode === 'MISSING_DEPENDENCY') {
        releasedActionIds.push(action.actionId);
        ops.push(
          row.prepareUpdate(item => {
            item.status = 'pending';
            item.lastErrorCode = undefined;
            item.lastErrorMessage = undefined;
          }),
        );
      }
    }
    for (const row of closing)
      ops.push(
        row.prepareUpdate(item => {
          item.status = status;
        }),
      );
    await batchPreparedModels(ops);
    return {
      discardedConflictIds: closing.map(row => row.id),
      removedActionIds: [...removed],
      releasedActionIds,
      invalidatedActions,
      preservedActionIds: survivors.map(row => row.actionId),
    };
  }
}

function acceptedInput(proposal: SyncConflictProposal): SyncRecordApplyInput {
  return {
    recordKey: proposal.recordKey,
    deleted: proposal.acceptedDeleted,
    payload: (proposal.acceptedPayload ?? {}) as SyncRecordPayload,
  };
}

async function prepareDependencyRevalidationOps(
  workplaceId: WorkplaceId,
  survivors: SyncOutboxAction[],
): Promise<{
  ops: Model[];
  releasedActionIds: string[];
  invalidatedActions: InvalidatedDependentAction[];
}> {
  const dependencyKeys = [...new Set(survivors.flatMap(row => readOutboxAction(row).dependencies))];
  const request = emptySyncLoadRequest();
  for (const key of dependencyKeys) addRecordKey(request, key);
  const loaded = await loadSyncRecords(workplaceId, request);
  const acceptedRevisions = await workplaceSyncStateRepository.getEntityRevisions(
    workplaceId,
    dependencyKeys,
  );
  const releasedActionIds: string[] = [];
  const invalidatedActions: InvalidatedDependentAction[] = [];
  const ops: Model[] = [];

  for (const row of survivors) {
    const action = readOutboxAction(row);
    const waitingForWriter = action.dependencies.some(key =>
      survivors.some(writer => {
        const candidate = readOutboxAction(writer);
        return (
          candidate.sequenceNum < action.sequenceNum &&
          ['pending', 'in_flight', 'held'].includes(candidate.status) &&
          candidate.writes.some(write => write.recordKey === key)
        );
      }),
    );
    const missing = action.dependencies.filter(
      key => !(acceptedRevisions[key] > 0 && isLoadedRecordActive(loaded, key)),
    );
    if (waitingForWriter) {
      if (row.status === 'pending') {
        ops.push(
          row.prepareUpdate(item => {
            item.status = 'held';
          }),
        );
      }
      continue;
    }
    if (missing.length) {
      if (row.status === 'pending' || row.status === 'held') {
        invalidatedActions.push({ actionId: action.actionId, missingDependencies: missing });
        ops.push(
          row.prepareUpdate(item => {
            item.status = 'failed_validation';
            item.lastErrorCode = 'MISSING_DEPENDENCY';
            item.lastErrorMessage = missing.join(', ');
          }),
        );
      }
    } else if (
      row.status === 'held' ||
      (row.status === 'failed_validation' && row.lastErrorCode === 'MISSING_DEPENDENCY')
    ) {
      releasedActionIds.push(action.actionId);
      ops.push(
        row.prepareUpdate(item => {
          item.status = 'pending';
          item.lastErrorCode = undefined;
          item.lastErrorMessage = undefined;
        }),
      );
    }
  }

  return { ops, releasedActionIds, invalidatedActions };
}

export const syncConflictRepository = new SyncConflictRepository();
