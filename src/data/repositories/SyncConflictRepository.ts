import { hasRecoveryActivity } from '@/src/domain/sync/recoveryGroup';
import { database } from '@/src/data/database/Database';
import SyncConflict from '@/src/data/models/SyncConflict';
import {
  applySyncRecords,
  type SyncRecordApplyInput,
} from '@/src/data/repositories/applySyncEntityBundle';
import { balanceRebuildIntentRepository } from '@/src/data/repositories/BalanceRebuildIntentRepository';
import { batchPreparedModels } from '@/src/data/repositories/persistBatch';
import { encodePlannedPaymentRecord, recordWrite } from '@/src/data/repositories/syncEntities';
import {
  addRecordKey,
  emptySyncLoadRequest,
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
import {
  formatRecordKey,
  isRecordKeyFor,
  parseRecordKey,
  parseSyncActionId,
  splitRecordKey,
  type SyncRecordEntityType,
  type SyncRecordKey,
} from '@/src/domain/sync/keys';
import {
  convergePlannedOccurrence,
  reconcileNextOccurrence,
} from '@/src/domain/sync/occurrenceConvergence';
import type { SyncOutboxActionRecord } from '@/src/domain/sync/outboxState';
import type { SyncRecord, SyncRecordPayload } from '@/src/domain/sync/recordCodec';
import type { SyncJournalPayload, SyncPlannedPaymentPayload } from '@/src/domain/sync/records';
import { SyncError } from '@/src/domain/sync/wire';
import type { WorkplaceId } from '@/src/types/ids';
import { generator } from '@/src/utils/idGenerator';
import { Q, type Model } from '@nozbe/watermelondb';
import { map } from 'rxjs';

type SyncConflictStatus = 'open' | 'resolved_cloud' | 'resolved_mine' | 'discarded';
type StoredConflictReason =
  SyncConflictProposal['conflictReason'] | 'planned_occurrence_diverged' | 'returning_device';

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
  acceptedDeleted: boolean;
  acceptedPayloadJson: string | null;
  proposedBaseRevision: number | null;
  proposed: { deleted: boolean; payload: SyncRecordPayload | null } | null;
  replacementActionId: string | null;
  createdAt: number;
  updatedAt: number;
}

export function conflictScopeFingerprint(
  rows: readonly SyncConflictRecord[],
  actions: readonly SyncOutboxActionRecord[],
): string {
  const ids = new Set(rows.map(row => row.actionId));
  return JSON.stringify({
    conflicts: [...rows]
      .sort((a, b) => a.conflictId.localeCompare(b.conflictId))
      .map(row => ({
        id: row.conflictId,
        actionId: row.actionId,
        recordKey: row.recordKey,
        reason: row.conflictReason,
        revision: row.acceptedRevision,
        deleted: row.acceptedDeleted,
        accepted: row.acceptedPayloadJson,
        base: row.proposedBaseRevision,
        proposed: row.proposed,
      })),
    actions: actions
      .filter(action => ids.has(action.actionId))
      .sort((a, b) => a.actionId.localeCompare(b.actionId))
      .map(action => ({
        id: action.actionId,
        status: action.status,
        lastErrorCode: action.lastErrorCode,
        writes: action.writes,
      })),
  });
}

export interface KeepCloudPersistenceResult {
  conflict: SyncConflictRecord;
  alreadyResolved: boolean;
  removedActionIds: string[];
}

export interface DiscardConflictsPersistenceResult {
  discardedConflictIds: string[];
  removedActionIds: string[];
}

interface KeepMinePersistenceResult {
  updatedSettings?: ReturnType<typeof applySyncRecords>['updatedSettings'];
  conflict: SyncConflictRecord;
  alreadyResolved: boolean;
  oldActionId: string;
  newActionId: string | null;
  rebasedBaseRevisions: Record<string, number | null>;
}

interface ConflictDecision {
  proposal: SyncConflictProposal;
  write: SyncRecordWrite | undefined;
  converged: SyncJournalPayload | null;
  redundant: boolean;
  occurrence: ReturnType<typeof convergePlannedOccurrence> | null;
}

const conflicts = () => database.get<SyncConflict>('sync_conflicts');

export function conflictRowId(workplaceId: string, actionId: string, recordKey: string): string {
  return `${workplaceId}:${actionId}:${recordKey}`;
}

function parseProposedPayload(
  row: SyncConflict,
): { deleted: boolean; payload: SyncRecordPayload | null } | null {
  if (row.proposedDeleted) return { deleted: true, payload: null };
  if (!row.proposedPayloadJson) return null;
  try {
    const parsed: unknown = JSON.parse(row.proposedPayloadJson);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return { deleted: false, payload: parsed as SyncRecordPayload };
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
    acceptedDeleted: row.acceptedDeleted,
    acceptedPayloadJson: row.acceptedPayloadJson ?? null,
    proposedBaseRevision: row.proposedBaseRevision ?? null,
    proposed: parseProposedPayload(row),
    replacementActionId: row.replacementActionId ?? null,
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
    'acceptedRevision' | 'acceptedDeleted' | 'acceptedPayload' | 'proposedBaseRevision'
  >;
  proposed: { deleted: boolean; payload: SyncRecordPayload | null };
  existing?: SyncConflict;
}): Model {
  const assign = (row: SyncConflict) => {
    row.recordKey = input.recordKey;
    row.conflictReason = input.conflictReason;
    row.acceptedRevision = input.proposal.acceptedRevision;
    row.acceptedDeleted = input.proposal.acceptedDeleted;
    row.acceptedPayloadJson =
      input.proposal.acceptedPayload == null
        ? undefined
        : JSON.stringify(input.proposal.acceptedPayload);
    row.proposedBaseRevision = input.proposal.proposedBaseRevision ?? undefined;
    row.proposedDeleted = input.proposed.deleted;
    row.proposedPayloadJson =
      input.proposed.payload == null ? undefined : JSON.stringify(input.proposed.payload);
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

function acceptedInput(proposal: SyncConflictProposal): SyncRecordApplyInput {
  return {
    recordKey: proposal.recordKey,
    deleted: proposal.acceptedDeleted,
    payload: (proposal.acceptedPayload ?? {}) as SyncRecordPayload,
  };
}

function evaluateConflictDecisions(
  proposals: readonly SyncConflictProposal[],
  action: SyncOutboxActionRecord,
): ConflictDecision[] {
  const skipConvergence = action.lastErrorCode === 'occurrence_converged';
  return proposals.map(proposal => {
    const write = action.writes.find(item => item.recordKey === proposal.recordKey);
    const accepted = journalPayload(proposal.acceptedPayload);
    const proposed = journalPayload(write?.payload);
    const occurrence = accepted && proposed ? convergePlannedOccurrence(accepted, proposed) : null;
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
    return { proposal, write, converged: null, redundant: false, occurrence };
  });
}

function resolveOccurrenceConvergence(
  decisions: readonly ConflictDecision[],
  proposals: readonly SyncConflictProposal[],
  action: SyncOutboxActionRecord,
  loaded: Awaited<ReturnType<typeof loadSyncRecords>>,
): { applyInputs: SyncRecordApplyInput[]; planWrites: Map<string, SyncRecordWrite> } {
  const planWrites = new Map<string, SyncRecordWrite>();
  const applyInputs: SyncRecordApplyInput[] = [];
  for (const decision of decisions) {
    const merged = decision.converged;
    if (!merged || decision.redundant) {
      applyInputs.push(acceptedInput(decision.proposal));
      continue;
    }
    applyInputs.push({ recordKey: decision.proposal.recordKey, deleted: false, payload: merged });
    const planId = merged.plannedPaymentId;
    if (!planId) continue;
    const plan = loaded.plans.get(planId);
    if (!plan) continue;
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
        recordWrite(key, false, payload, acceptedPlan ? decision.proposal.acceptedRevision : null),
      );
      applyInputs.push({ recordKey: key, deleted: false, payload });
    }
  }
  return { applyInputs, planWrites };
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

  observeOpenConflicts(workplaceId: WorkplaceId) {
    return this.openRows(workplaceId)
      .observe()
      .pipe(map(rows => rows.map(toRecord)));
  }

  observeAllOpenConflicts() {
    return conflicts()
      .query(Q.where('status', 'open'), Q.sortBy('created_at', Q.asc))
      .observe()
      .pipe(map(rows => rows.map(toRecord)));
  }

  countOpenConflicts(workplaceId?: WorkplaceId): Promise<number> {
    return workplaceId
      ? this.openRows(workplaceId).fetchCount()
      : conflicts().query(Q.where('status', 'open')).fetchCount();
  }

  async findOpenByActionId(workplaceId: WorkplaceId, actionId: string) {
    const [row] = await this.openRows(workplaceId)
      .extend(Q.where('action_id', actionId), Q.take(1))
      .fetch();
    return row ? toRecord(row) : null;
  }

  // Reconnection differs from a stale push. Every unaccepted write must be
  // reviewable, including matching revisions, new keys and scheduled entries.
  async stageReturningDevice(
    workplaceId: WorkplaceId,
    cloudId: string,
    accountId: string,
    accepted: ReadonlyMap<SyncRecordKey, SyncRecord | null>,
    isCurrent: () => boolean,
  ) {
    return database.write(async () => {
      const state = await workplaceSyncStateRepository.findState(workplaceId);
      const rows = await syncOutboxActions()
        .query(Q.where('workplace_id', workplaceId), Q.where('status', Q.oneOf(unappliedStatuses)))
        .fetch();
      const actions = rows.map(readOutboxAction);
      const keys = new Set(actions.flatMap(action => action.writes.map(write => write.recordKey)));
      // Retry from a fresh server snapshot if a local edit arrived during the fetch.
      if (
        state?.cloudWorkplaceId !== cloudId ||
        state.cloudAccountUserId !== accountId ||
        keys.size !== accepted.size ||
        [...keys].some(key => !accepted.has(key)) ||
        actions.some(action => !action.writes.length)
      )
        throw new Error('Pending changes or Space ownership changed during review');
      const existing = new Map(
        (await this.openRows(workplaceId).fetch()).map(row => [row.id, row]),
      );
      const request = emptySyncLoadRequest();
      const revisions: Record<string, number> = {};
      const records: SyncRecordApplyInput[] = [];
      for (const [recordKey, record] of accepted) {
        addRecordKey(request, recordKey);
        if (record) revisions[recordKey] = record.revision;
        records.push(record ?? { recordKey, deleted: true, payload: null });
      }
      const loaded = await loadSyncRecords(workplaceId, request);
      const prepareRevisions = await workplaceSyncStateRepository.prepareEntityRevisionUpserts(
        workplaceId,
        revisions,
      );
      if (!isCurrent()) throw new Error('Account changed during review');
      // Install the cloud version once per key, retaining each individual
      // proposal in the same transaction. Do not advance the pull checkpoint.
      const applied = applySyncRecords({ workplaceId, records, loaded });
      const rebuilds = await balanceRebuildIntentRepository.prepareUpserts(applied.rebuilds);
      const ops: Model[] = [...applied.ops, ...prepareRevisions(), ...rebuilds()];
      for (const [index, action] of actions.entries()) {
        ops.push(
          rows[index].prepareUpdate(row => {
            row.status = 'conflicted';
            row.lastErrorCode = 'returning_device';
            row.nextRetryAt = undefined;
          }),
        );
        for (const write of action.writes) {
          const { recordKey } = write;
          const record = accepted.get(recordKey);
          const prior = existing.get(conflictRowId(workplaceId, action.actionId, recordKey));
          const cloudJournal = journalPayload(record?.payload);
          const localJournal = journalPayload(write.payload);
          const diverged =
            prior?.conflictReason === 'planned_occurrence_diverged' ||
            (cloudJournal &&
              localJournal &&
              convergePlannedOccurrence(cloudJournal, localJournal).kind === 'diverged');
          ops.push(
            prepareOpenConflict({
              workplaceId,
              actionId: action.actionId,
              recordKey,
              existing: prior,
              conflictReason: diverged ? 'planned_occurrence_diverged' : 'returning_device',
              proposed: { deleted: write.deleted, payload: write.payload },
              proposal: {
                acceptedRevision: record?.revision ?? 0,
                acceptedDeleted: record?.deleted ?? true,
                acceptedPayload: record?.payload ?? null,
                proposedBaseRevision: write.baseRevision,
              },
            }),
          );
        }
      }
      await batchPreparedModels(ops);
      return applied.updatedSettings;
    });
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
      const existingById = new Map(
        (await this.openRows(workplaceId).fetch()).map(row => [row.id, row]),
      );
      const decisions = evaluateConflictDecisions(proposals, action);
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
      const { applyInputs, planWrites } = resolveOccurrenceConvergence(
        decisions,
        proposals,
        action,
        loaded,
      );
      const applied = applySyncRecords({ workplaceId, records: applyInputs, loaded });
      const revisions: Record<string, number> = {};
      for (const proposal of proposals) {
        if (proposal.acceptedRevision >= 1)
          revisions[proposal.recordKey] = proposal.acceptedRevision;
      }
      const prepareRevisions = await workplaceSyncStateRepository.prepareEntityRevisionUpserts(
        workplaceId,
        revisions,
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
        ops.push(outbox.prepareDestroyPermanently());
      } else {
        const remaining = action.writes.filter(write =>
          userConflicts.some(decision => decision.proposal.recordKey === write.recordKey),
        );
        ops.push(
          outbox.prepareUpdate(row => {
            row.status = 'conflicted';
            row.lastErrorCode = userConflicts[0]?.proposal.conflictReason;
            row.actionPayloadJson = serializeOutboxActionPayload({ writes: remaining });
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
      }
      if (resubmit.length) {
        const context = await syncOutboxRepository.preloadEnqueueContext([
          { workplaceId, recordKeys: resubmit.map(write => write.recordKey) },
        ]);
        ops.push(
          ...syncOutboxRepository
            .prepareEnqueueBatchSync(
              [{ workplaceId, writes: resubmit, initialErrorCode: 'occurrence_converged' }],
              context,
            )
            .operations(),
        );
      }
      await batchPreparedModels(ops);
      return { userConflict: userConflicts.length > 0 };
    });
  }

  private async assertReviewedScope(
    workplaceId: WorkplaceId,
    rows: SyncConflict[],
    expected: string,
  ): Promise<void> {
    const actionIds = [...new Set(rows.map(row => row.actionId))];
    const actionRows = actionIds.length
      ? await syncOutboxActions()
          .query(
            Q.where('workplace_id', workplaceId),
            Q.where('id', Q.oneOf(actionIds.map(id => `${workplaceId}:${id}`))),
            Q.where('status', Q.oneOf(unappliedStatuses)),
          )
          .fetch()
      : [];
    if (
      conflictScopeFingerprint(rows.map(toRecord), actionRows.map(readOutboxAction)) !== expected
    ) {
      throw new SyncError(
        'conflict_invariant',
        'The affected changes have changed. Review them again before choosing.',
      );
    }
  }

  async applyKeepMine(
    workplaceId: WorkplaceId,
    conflictId: string,
    reviewedScope: string,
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
      const related = (await this.openRows(workplaceId).fetch()).filter(
        item => item.actionId === conflict.actionId,
      );
      await this.assertReviewedScope(workplaceId, related, reviewedScope);
      const [old] = await syncOutboxActions()
        .query(Q.where('id', `${workplaceId}:${conflict.actionId}`))
        .fetch();
      const action = old && readOutboxAction(old);
      const oldWrites = action?.writes ?? [];
      const grouped = hasRecoveryActivity(action);
      const closing = grouped ? related : [row];
      const selected = new Map(closing.map(item => [item.recordKey, toRecord(item)]));
      if (
        grouped &&
        (selected.size !== oldWrites.length ||
          oldWrites.some(write => !selected.has(write.recordKey)))
      ) {
        throw new SyncError(
          'conflict_invariant',
          'Review the complete action before applying changes',
        );
      }
      const blocked = new Set(
        related.filter(item => !selected.has(item.recordKey)).map(item => item.recordKey),
      );
      const remainingBlockedWrites = oldWrites.filter(write => blocked.has(write.recordKey));
      const submissions = [...selected.values()].map(item => {
        if (item.conflictReason === 'planned_occurrence_diverged')
          throw new SyncError(
            'conflict_invariant',
            'Keep mine is not supported for diverged planned occurrences',
          );
        if (!item.proposed)
          throw new SyncError('conflict_invariant', 'Conflict is missing its proposed payload');
        return recordWrite(
          item.recordKey,
          item.proposed.deleted,
          item.proposed.payload,
          item.acceptedRevision > 0 ? item.acceptedRevision : null,
        );
      });
      const writes = [
        ...submissions,
        ...oldWrites.filter(
          write => !selected.has(write.recordKey) && !blocked.has(write.recordKey),
        ),
      ];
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
          },
        ],
        context,
      );
      const prepareRebuilds = await balanceRebuildIntentRepository.prepareUpserts(applied.rebuilds);
      const oldActionOp = old
        ? remainingBlockedWrites.length > 0
          ? old.prepareUpdate(item => {
              item.actionPayloadJson = serializeOutboxActionPayload({
                writes: remainingBlockedWrites,
              });
            })
          : old.prepareDestroyPermanently()
        : null;
      await batchPreparedModels([
        ...applied.ops,
        ...prepareRebuilds(),
        ...(oldActionOp ? [oldActionOp] : []),
        ...replacement.operations(),
        ...closing.map(entry =>
          entry.prepareUpdate(item => {
            item.status = 'resolved_mine';
            item.replacementActionId = replacementId;
          }),
        ),
      ]);
      return {
        ...result,
        conflict: { ...conflict, status: 'resolved_mine', replacementActionId: replacementId },
        newActionId: replacementId,
        rebasedBaseRevisions: Object.fromEntries(
          submissions.map(write => [write.recordKey, write.baseRevision]),
        ),
        updatedSettings: applied.updatedSettings,
      };
    });
  }

  /** Destroys every conflict row for a Workplace without applying accepted cloud payloads. */
  async prepareDestroyWorkplaceConflicts(workplaceId: WorkplaceId): Promise<Model[]> {
    const rows = await conflicts().query(Q.where('workplace_id', workplaceId)).fetch();
    return rows.map(row => row.prepareDestroyPermanently());
  }

  async applyKeepCloud(
    workplaceId: WorkplaceId,
    conflictId: string,
    reviewedScope: string,
  ): Promise<KeepCloudPersistenceResult> {
    return database.write(async () => {
      const row = await this.findRow(workplaceId, conflictId);
      if (row.status !== 'open') {
        return {
          conflict: toRecord(row),
          alreadyResolved: true,
          removedActionIds: [],
        };
      }
      await this.assertReviewedScope(
        workplaceId,
        (await this.openRows(workplaceId).fetch()).filter(item => item.actionId === row.actionId),
        reviewedScope,
      );
      const closed = await this.discardConflictRows(workplaceId, [row], 'resolved_cloud');
      return {
        ...closed,
        conflict: { ...toRecord(row), status: 'resolved_cloud' },
        alreadyResolved: false,
      };
    });
  }

  applyDiscardAllConflicts(
    workplaceId: WorkplaceId,
    reviewedScope: string,
  ): Promise<DiscardConflictsPersistenceResult> {
    return database.write(async () => {
      const rows = await this.openRows(workplaceId).fetch();
      await this.assertReviewedScope(workplaceId, rows, reviewedScope);
      return this.discardConflictRows(workplaceId, rows, 'discarded');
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
      };
    }
    const actionIds = [...new Set(rows.map(row => row.actionId))];
    const related = await this.openRows(workplaceId)
      .extend(Q.where('action_id', Q.oneOf(actionIds)))
      .fetch();
    const closing = [...new Map([...rows, ...related].map(row => [row.id, row])).values()];
    const removed = [...new Set(closing.map(row => row.actionId))];
    const actions = await syncOutboxActions()
      .query(
        Q.where('workplace_id', workplaceId),
        Q.where('id', Q.oneOf(removed.map(actionId => `${workplaceId}:${actionId}`))),
        Q.where('status', Q.oneOf(unappliedStatuses)),
      )
      .fetch();
    const ops: Model[] = [
      ...actions.map(row => row.prepareDestroyPermanently()),
      ...closing.map(row =>
        row.prepareUpdate(item => {
          item.status = status;
        }),
      ),
    ];
    await batchPreparedModels(ops);
    return {
      discardedConflictIds: closing.map(row => row.id),
      removedActionIds: removed,
    };
  }
}

export const syncConflictRepository = new SyncConflictRepository();
