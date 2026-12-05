import { database } from '@/src/data/database/Database';
import AuditLog from '@/src/data/models/AuditLog';
import SyncConflict from '@/src/data/models/SyncConflict';
import SyncEntityRevision from '@/src/data/models/SyncEntityRevision';
import SyncOutboxAction from '@/src/data/models/SyncOutboxAction';
import {
  balanceRebuildIntentRepository,
  type BalanceRebuildRequest,
} from '@/src/data/repositories/BalanceRebuildIntentRepository';
import { stageIdempotentAuditLogs } from '@/src/data/repositories/syncEntityStore';
import {
  dedupeRebuildRequests,
  retireDivergedOccurrence,
  revalidateHeldOutboxActions,
  type InvalidatedDependentAction,
} from '@/src/data/repositories/syncConflictHeldOutbox';
import {
  addBlockedAction,
  collectBlockedScopeFromRows,
  createBlockedScope,
  isActionBlockedByScope,
  parseJsonStringArray,
} from '@/src/data/repositories/syncOutboxDependencyGraph';
import { validateWorkplaceId } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import {
  assertConflictEligible,
  SyncConflictAlreadyResolvedError,
  SyncConflictEntityType,
  SyncConflictInvariantError,
  SyncConflictNotFoundError,
} from '@/src/services/sync/conflictEntityTypes';
import type {
  SyncConflictProposalPayload,
  SyncConflictReason,
} from '@/src/services/sync/contracts';
import {
  parseSyncActionId,
  parseSyncActionKind,
  parseSyncAggregateKey,
  splitSyncAggregateKey,
  type SyncActionId,
  type SyncActionKind,
  type SyncAggregateKey,
  type SyncEntityType,
  type SyncOutboxActionRecord,
} from '@/src/services/sync/outboxContracts';
import type { SyncWorkplaceSettingsPayload } from '@/src/services/sync/workplaceSettingsSyncPayload';
import type { AccountId, WorkplaceId } from '@/src/types/ids';
import { generator } from '@/src/utils/idGenerator';
import { Model, Q } from '@nozbe/watermelondb';
import { type Observable } from 'rxjs';
import {
  addAggregateKeyToIdCollection,
  createEmptyIdCollection,
  getConflictEntityOperation,
  loadTargetedConflictEntities,
  type ConflictResolutionContextSnapshot,
  type StoredProposedActionEnvelope,
} from './syncConflictEntityOperations';

export type { InvalidatedDependentAction };

export type SyncConflictStatus = 'open' | 'resolved_cloud' | 'resolved_mine' | 'discarded';

export interface SyncConflictRecord {
  workplaceId: WorkplaceId;
  conflictId: string;
  actionId: SyncActionId;
  aggregateKey: SyncAggregateKey;
  entityType: SyncEntityType;
  entityId: string;
  status: SyncConflictStatus;
  conflictReason: SyncConflictReason;
  acceptedRevision: number;
  acceptedSeq: number;
  acceptedAt: number;
  acceptedByDeviceId: string | null;
  acceptedState: Record<string, unknown>;
  proposedBaseRevision: number | null;
  proposedActionKind: SyncActionKind;
  proposedAction: unknown;
  createdAt: number;
  updatedAt: number;
}

export interface PersistSyncConflictInput {
  workplaceId: WorkplaceId;
  proposal: SyncConflictProposalPayload;
  proposedAction: unknown;
}

export interface KeepCloudPersistenceResult {
  conflict: SyncConflictRecord;
  alreadyResolved: boolean;
  removedActionIds: SyncActionId[];
  releasedActionIds: SyncActionId[];
  invalidatedActions: InvalidatedDependentAction[];
  appliedAcceptedState: boolean;
  updatedSettings: SyncWorkplaceSettingsPayload | null;
  rebuildAccountIds: AccountId[];
}

export interface KeepMinePersistenceResult {
  conflict: SyncConflictRecord;
  alreadyResolved: boolean;
  oldActionId: SyncActionId;
  newActionId: SyncActionId | null;
  rebasedBaseRevisions: Record<string, number | null>;
  releasedActionIds: SyncActionId[];
  invalidatedActions: InvalidatedDependentAction[];
  createdAuditIds: string[];
  updatedSettings: SyncWorkplaceSettingsPayload | null;
  rebuildAccountIds: AccountId[];
}

export interface DiscardConflictsPersistenceResult {
  discardedConflictIds: string[];
  removedActionIds: SyncActionId[];
  releasedActionIds: SyncActionId[];
  invalidatedActions: InvalidatedDependentAction[];
  preservedActionIds: SyncActionId[];
  updatedSettings: SyncWorkplaceSettingsPayload | null;
  rebuildAccountIds: AccountId[];
}

const conflicts = () => database.get<SyncConflict>('sync_conflicts');
const outbox = () => database.get<SyncOutboxAction>('sync_outbox_actions');
const revisions = () => database.get<SyncEntityRevision>('sync_entity_revisions');
const audits = () => database.get<AuditLog>('audit_logs');

function prepareRevisionUpsert(
  workplaceId: WorkplaceId,
  existing: SyncEntityRevision | undefined,
  aggregateKey: SyncAggregateKey,
  revision: number,
  serverSeq: number,
): Model {
  if (existing) {
    return existing.prepareUpdate(r => {
      r.revision = Math.max(r.revision, revision);
      r.serverSeq = Math.max(r.serverSeq ?? 0, serverSeq);
    });
  }
  const { entityType, entityId } = splitSyncAggregateKey(aggregateKey);
  return revisions().prepareCreate(r => {
    r._raw.id = `${workplaceId}:${aggregateKey}`;
    r.workplaceId = workplaceId;
    r.aggregateKey = aggregateKey;
    r.entityType = entityType;
    r.entityId = entityId;
    r.revision = revision;
    r.serverSeq = serverSeq;
  });
}

function toRecord(row: SyncConflict): SyncConflictRecord {
  return {
    workplaceId: row.workplaceId,
    conflictId: row.conflictId,
    actionId: row.actionId as SyncActionId,
    aggregateKey: row.aggregateKey as SyncAggregateKey,
    entityType: row.entityType as SyncEntityType,
    entityId: row.entityId,
    status: row.status as SyncConflictStatus,
    conflictReason: row.conflictReason as SyncConflictReason,
    acceptedRevision: row.acceptedRevision,
    acceptedSeq: row.acceptedSeq,
    acceptedAt: row.acceptedAt,
    acceptedByDeviceId: row.acceptedByDeviceId ?? null,
    acceptedState: JSON.parse(row.acceptedStateJson) as Record<string, unknown>,
    proposedBaseRevision: row.proposedBaseRevision ?? null,
    proposedActionKind: row.proposedActionKind as SyncActionKind,
    proposedAction: JSON.parse(row.proposedActionJson),
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
  };
}

function toSnapshot(row: SyncConflict): ConflictResolutionContextSnapshot {
  const entityType = assertConflictEligible(row.entityType, row.proposedActionKind);
  const rawProposed = JSON.parse(row.proposedActionJson) as Record<string, unknown>;
  const proposedAction: StoredProposedActionEnvelope = {
    actionId: typeof rawProposed.actionId === 'string' ? rawProposed.actionId : row.actionId,
    kind: parseSyncActionKind(
      typeof rawProposed.kind === 'string' ? rawProposed.kind : row.proposedActionKind,
    ),
    primaryAggregateKey:
      typeof rawProposed.primaryAggregateKey === 'string'
        ? parseSyncAggregateKey(rawProposed.primaryAggregateKey)
        : parseSyncAggregateKey(row.aggregateKey),
    aggregateKeys: Array.isArray(rawProposed.aggregateKeys)
      ? rawProposed.aggregateKeys.map(parseSyncAggregateKey)
      : [parseSyncAggregateKey(row.aggregateKey)],
    baseRevisions:
      rawProposed.baseRevisions && typeof rawProposed.baseRevisions === 'object'
        ? (rawProposed.baseRevisions as Record<SyncAggregateKey, number | null>)
        : { [parseSyncAggregateKey(row.aggregateKey)]: row.proposedBaseRevision ?? null },
    dependencies: Array.isArray(rawProposed.dependencies)
      ? rawProposed.dependencies.map(parseSyncAggregateKey)
      : [],
    payload:
      rawProposed.payload && typeof rawProposed.payload === 'object'
        ? (rawProposed.payload as Record<string, unknown>)
        : {},
    auditEvents: Array.isArray(rawProposed.auditEvents) ? rawProposed.auditEvents : [],
    clientEditedAt:
      typeof rawProposed.clientEditedAt === 'number' ? rawProposed.clientEditedAt : Date.now(),
  };

  return {
    workplaceId: row.workplaceId,
    conflictId: row.conflictId,
    aggregateKey: parseSyncAggregateKey(row.aggregateKey),
    entityType: entityType as SyncConflictEntityType,
    entityId: row.entityId,
    conflictReason: row.conflictReason as SyncConflictReason,
    acceptedRevision: row.acceptedRevision,
    acceptedState: JSON.parse(row.acceptedStateJson) as Record<string, unknown>,
    proposedActionKind: parseSyncActionKind(row.proposedActionKind),
    proposedAction,
  };
}

export class SyncConflictRepository {
  prepareUpsertSync(
    existingByActionId: ReadonlyMap<string, SyncConflict>,
    input: PersistSyncConflictInput,
  ): Model {
    validateWorkplaceId(input.workplaceId);
    const { proposal } = input;
    assertConflictEligible(proposal.entityType, proposal.proposedActionKind);

    const existing = existingByActionId.get(proposal.actionId);
    const acceptedStateJson = JSON.stringify(proposal.acceptedState ?? {});
    const proposedActionJson = JSON.stringify(input.proposedAction ?? {});
    const assign = (row: SyncConflict) => {
      row.conflictId = proposal.conflictId;
      row.aggregateKey = proposal.aggregateKey;
      row.entityType = proposal.entityType;
      row.entityId = proposal.entityId;
      row.status = 'open';
      row.conflictReason = proposal.conflictReason;
      row.acceptedRevision = proposal.acceptedRevision;
      row.acceptedSeq = proposal.acceptedSeq;
      row.acceptedAt = proposal.acceptedAt;
      row.acceptedByDeviceId = proposal.acceptedByDeviceId ?? undefined;
      row.acceptedStateJson = acceptedStateJson;
      row.proposedBaseRevision = proposal.proposedBaseRevision ?? undefined;
      row.proposedActionKind = proposal.proposedActionKind;
      row.proposedActionJson = proposedActionJson;
    };

    if (existing) {
      return existing.prepareUpdate(assign);
    }
    return conflicts().prepareCreate(row => {
      row._raw.id = `${input.workplaceId}:${proposal.conflictId}`;
      row.workplaceId = input.workplaceId;
      row.actionId = proposal.actionId;
      assign(row);
    });
  }

  async recordPushConflict(
    workplaceId: WorkplaceId,
    proposal: SyncConflictProposalPayload,
    proposedAction: SyncOutboxActionRecord,
  ): Promise<void> {
    validateWorkplaceId(workplaceId);
    assertConflictEligible(proposal.entityType, proposal.proposedActionKind);

    await database.write(async () => {
      const [existingConflicts, workplaceOutbox] = await Promise.all([
        conflicts()
          .query(Q.where('workplace_id', workplaceId), Q.where('action_id', proposal.actionId))
          .fetch(),
        outbox()
          .query(Q.where('workplace_id', workplaceId), Q.sortBy('sequence_num', Q.asc))
          .fetch(),
      ]);

      const existingByActionId = new Map(existingConflicts.map(row => [row.actionId, row]));
      const ops: Model[] = [
        this.prepareUpsertSync(existingByActionId, { workplaceId, proposal, proposedAction }),
      ];

      const blocked = createBlockedScope(
        [proposal.actionId],
        [proposal.aggregateKey, ...proposedAction.aggregateKeys],
      );

      for (const row of workplaceOutbox) {
        if (row.actionId === proposal.actionId) {
          ops.push(
            row.prepareUpdate(item => {
              item.status = 'conflicted';
              item.lastErrorCode = proposal.conflictReason;
              item.lastErrorMessage = `Conflict on ${proposal.aggregateKey} (${proposal.conflictReason})`;
              item.nextRetryAt = undefined;
            }),
          );
          continue;
        }
        if (row.status !== 'pending' && row.status !== 'in_flight') continue;
        const keys = parseJsonStringArray(row.aggregateKeysJson);
        if (
          isActionBlockedByScope(blocked, {
            prerequisiteActionIds: parseJsonStringArray(row.prerequisiteActionIdsJson),
            dependencies: parseJsonStringArray(row.dependenciesJson),
            aggregateKeys: keys,
          })
        ) {
          addBlockedAction(blocked, row.actionId, keys);
          ops.push(
            row.prepareUpdate(item => {
              item.status = 'held';
              item.lastErrorCode = 'HELD_BY_CONFLICT';
              item.lastErrorMessage = `Waiting on conflict ${proposal.conflictId}`;
            }),
          );
        }
      }

      await database.batch(ops);
    });
  }

  async applyKeepCloud(
    workplaceId: WorkplaceId,
    conflictId: string,
  ): Promise<KeepCloudPersistenceResult> {
    validateWorkplaceId(workplaceId);
    let result!: KeepCloudPersistenceResult;

    await database.write(async () => {
      const [targetRows, openConflictRows, outboxRows] = await Promise.all([
        conflicts()
          .query(Q.where('workplace_id', workplaceId), Q.where('conflict_id', conflictId))
          .fetch(),
        conflicts().query(Q.where('workplace_id', workplaceId), Q.where('status', 'open')).fetch(),
        outbox()
          .query(Q.where('workplace_id', workplaceId), Q.sortBy('sequence_num', Q.asc))
          .fetch(),
      ]);

      const target = targetRows[0];
      if (!target) throw new SyncConflictNotFoundError(conflictId);
      if (target.status === 'resolved_cloud') {
        result = {
          conflict: toRecord(target),
          alreadyResolved: true,
          removedActionIds: [],
          releasedActionIds: [],
          invalidatedActions: [],
          appliedAcceptedState: false,
          updatedSettings: null,
          rebuildAccountIds: [],
        };
        return;
      }
      if (target.status !== 'open') {
        throw new SyncConflictAlreadyResolvedError(conflictId, target.status);
      }

      const snapshot = toSnapshot(target);
      const entityOp = getConflictEntityOperation(snapshot.entityType, snapshot.proposedActionKind);
      const heldRows = outboxRows.filter(row => row.status === 'held');

      const idCollection = createEmptyIdCollection();
      entityOp.collectTargetIds(snapshot, idCollection);
      addAggregateKeyToIdCollection(idCollection, snapshot.aggregateKey, {
        includeJournalChildren: true,
      });
      for (const held of heldRows) {
        for (const dep of parseJsonStringArray(held.dependenciesJson)) {
          addAggregateKeyToIdCollection(idCollection, parseSyncAggregateKey(dep));
        }
      }

      const [loaded, revRows] = await Promise.all([
        loadTargetedConflictEntities(workplaceId, idCollection),
        revisions()
          .query(
            Q.where('workplace_id', workplaceId),
            Q.where('aggregate_key', snapshot.aggregateKey),
          )
          .fetch(),
      ]);

      const ops: Model[] = [];
      const currentRevRow = revRows[0];
      let appliedAcceptedState = false;
      let updatedSettings: SyncWorkplaceSettingsPayload | null = null;
      const stagedActiveOverrides = new Map<SyncAggregateKey, boolean>();
      const rebuildRequests: BalanceRebuildRequest[] = [];

      if ((currentRevRow?.revision ?? 0) < snapshot.acceptedRevision) {
        const fx = entityOp.prepareLocalApplyForAcceptedState(workplaceId, snapshot, loaded);
        ops.push(...fx.ops);
        for (const [k, v] of fx.stagedActiveOverrides) stagedActiveOverrides.set(k, v);
        updatedSettings = fx.updatedSettings;
        rebuildRequests.push(...fx.rebuildRequests);
        appliedAcceptedState = fx.ops.length > 0;
        ops.push(
          prepareRevisionUpsert(
            workplaceId,
            currentRevRow,
            snapshot.aggregateKey,
            snapshot.acceptedRevision,
            target.acceptedSeq,
          ),
        );
      }

      retireDivergedOccurrence(workplaceId, snapshot, loaded, ops, rebuildRequests, Date.now());
      ops.push(
        target.prepareUpdate(row => {
          row.status = 'resolved_cloud';
        }),
      );

      const removedActionIds: SyncActionId[] = [];
      for (const row of outboxRows) {
        if (row.actionId === target.actionId) {
          ops.push(row.prepareDestroyPermanently());
          removedActionIds.push(parseSyncActionId(row.actionId));
        }
      }

      const blocked = collectBlockedScopeFromRows({
        outboxRows,
        openConflicts: openConflictRows,
        excludeConflictId: target.conflictId,
        excludeActionIds: new Set([target.actionId]),
      });

      const { releasedActionIds, invalidatedActions } = revalidateHeldOutboxActions({
        heldRows,
        blocked,
        loaded,
        stagedActiveOverrides,
        ops,
        missingDepReasonSuffix: 'after conflict resolution',
        rewritePrereqs: oldPrereqs => {
          const nextPrereqs = oldPrereqs.filter(id => id !== target.actionId);
          return { nextPrereqs, changed: nextPrereqs.length !== oldPrereqs.length };
        },
      });

      const dedupedRebuilds = dedupeRebuildRequests(rebuildRequests);
      if (dedupedRebuilds.length > 0) {
        const prepareRebuilds =
          await balanceRebuildIntentRepository.prepareUpserts(dedupedRebuilds);
        ops.push(...prepareRebuilds());
      }

      await database.batch(ops);

      result = {
        conflict: { ...toRecord(target), status: 'resolved_cloud' },
        alreadyResolved: false,
        removedActionIds,
        releasedActionIds,
        invalidatedActions,
        appliedAcceptedState,
        updatedSettings,
        rebuildAccountIds: dedupedRebuilds.map(r => r.accountId),
      };
    });

    return result;
  }

  async applyKeepMine(
    workplaceId: WorkplaceId,
    conflictId: string,
    options?: { newActionId?: SyncActionId; nowMs?: number },
  ): Promise<KeepMinePersistenceResult> {
    validateWorkplaceId(workplaceId);
    const nowMs = options?.nowMs ?? Date.now();
    let result!: KeepMinePersistenceResult;

    await database.write(async () => {
      const [targetRows, openConflictRows, outboxRows] = await Promise.all([
        conflicts()
          .query(Q.where('workplace_id', workplaceId), Q.where('conflict_id', conflictId))
          .fetch(),
        conflicts().query(Q.where('workplace_id', workplaceId), Q.where('status', 'open')).fetch(),
        outbox()
          .query(Q.where('workplace_id', workplaceId), Q.sortBy('sequence_num', Q.asc))
          .fetch(),
      ]);

      const target = targetRows[0];
      if (!target) throw new SyncConflictNotFoundError(conflictId);
      if (target.status === 'resolved_mine') {
        result = {
          conflict: toRecord(target),
          alreadyResolved: true,
          oldActionId: parseSyncActionId(target.actionId),
          newActionId: null,
          rebasedBaseRevisions: {},
          releasedActionIds: [],
          invalidatedActions: [],
          createdAuditIds: [],
          updatedSettings: null,
          rebuildAccountIds: [],
        };
        return;
      }
      if (target.status !== 'open') {
        throw new SyncConflictAlreadyResolvedError(conflictId, target.status);
      }

      const newActionId = parseSyncActionId(options?.newActionId ?? generator());
      if (newActionId === target.actionId) {
        throw new SyncConflictInvariantError(
          'Keep mine must generate a new actionId and cannot reuse the conflicted actionId',
        );
      }

      const snapshot = toSnapshot(target);
      const entityOp = getConflictEntityOperation(snapshot.entityType, snapshot.proposedActionKind);
      const heldRows = outboxRows.filter(row => row.status === 'held');

      const idCollection = createEmptyIdCollection();
      entityOp.collectTargetIds(snapshot, idCollection);
      addAggregateKeyToIdCollection(idCollection, snapshot.aggregateKey, {
        includeJournalChildren: true,
      });
      for (const dep of snapshot.proposedAction.dependencies ?? []) {
        addAggregateKeyToIdCollection(idCollection, dep);
      }
      for (const held of heldRows) {
        for (const dep of parseJsonStringArray(held.dependenciesJson)) {
          addAggregateKeyToIdCollection(idCollection, parseSyncAggregateKey(dep));
        }
      }

      const revisionKeysToFetch = [
        ...new Set([snapshot.aggregateKey, ...(snapshot.proposedAction.aggregateKeys ?? [])]),
      ];

      const [loaded, revRows] = await Promise.all([
        loadTargetedConflictEntities(workplaceId, idCollection),
        revisions()
          .query(
            Q.where('workplace_id', workplaceId),
            Q.where('aggregate_key', Q.oneOf(revisionKeysToFetch)),
          )
          .fetch(),
      ]);

      const knownRevisions: Record<SyncAggregateKey, number> = {};
      for (const r of revRows) {
        knownRevisions[parseSyncAggregateKey(r.aggregateKey)] = r.revision;
      }

      const prepared = entityOp.prepareKeepMineProposal(snapshot, loaded, knownRevisions, nowMs);
      const fx = entityOp.prepareLocalApplyForProposal(workplaceId, prepared, loaded);
      const ops: Model[] = [...fx.ops];

      retireDivergedOccurrence(workplaceId, snapshot, loaded, ops, fx.rebuildRequests, nowMs);

      let createdAuditIds: string[] = [];
      if (prepared.localAuditEventsToCreate.length > 0) {
        const candidateIds = prepared.localAuditEventsToCreate.map(a => a.id);
        const existingAudits = await audits()
          .query(Q.where('workplace_id', workplaceId), Q.where('id', Q.oneOf(candidateIds)))
          .fetch();
        createdAuditIds = stageIdempotentAuditLogs(
          workplaceId,
          prepared.localAuditEventsToCreate,
          new Set(existingAudits.map(a => a.id)),
          (_table, _id, op) => ops.push(op),
        );
      }

      ops.push(
        target.prepareUpdate(row => {
          row.status = 'resolved_mine';
        }),
      );

      for (const row of outboxRows) {
        if (row.actionId === target.actionId) {
          ops.push(row.prepareDestroyPermanently());
        }
      }

      let nextSeq = outboxRows.reduce((max, row) => Math.max(max, row.sequenceNum), 0) + 1;
      const newActionSeq = nextSeq++;
      ops.push(
        outbox().prepareCreate(row => {
          row._raw.id = `${workplaceId}:${newActionId}`;
          row.workplaceId = workplaceId;
          row.actionId = newActionId;
          row.sequenceNum = newActionSeq;
          row.kind = prepared.kind;
          row.status = 'pending';
          row.primaryAggregateKey = prepared.primaryAggregateKey;
          row.aggregateKeysJson = JSON.stringify(prepared.aggregateKeys);
          row.baseRevisionsJson = JSON.stringify(prepared.baseRevisions);
          row.dependenciesJson = JSON.stringify(prepared.dependencies);
          row.prerequisiteActionIdsJson = JSON.stringify([]);
          row.payloadJson = JSON.stringify(prepared.payload);
          row.auditEventsJson = JSON.stringify(prepared.auditEvents);
          row.clientEditedAt = prepared.clientEditedAt;
          row.attemptCount = 0;
        }),
      );

      const blocked = collectBlockedScopeFromRows({
        outboxRows,
        openConflicts: openConflictRows,
        excludeConflictId: target.conflictId,
        excludeActionIds: new Set([target.actionId]),
      });

      const { releasedActionIds, invalidatedActions } = revalidateHeldOutboxActions({
        heldRows,
        blocked,
        loaded,
        stagedActiveOverrides: fx.stagedActiveOverrides,
        ops,
        missingDepReasonSuffix: 'after conflict resolution',
        rewritePrereqs: oldPrereqs => {
          const dependedOnReplaced = oldPrereqs.includes(target.actionId);
          const nextPrereqs = [
            ...new Set(oldPrereqs.map(id => (id === target.actionId ? newActionId : id))),
          ];
          return { nextPrereqs, changed: dependedOnReplaced, dependedOnReplaced };
        },
        reorderForNewAction: {
          newActionKeys: new Set<string>(prepared.aggregateKeys),
          allocateSeq: () => nextSeq++,
        },
      });

      const dedupedRebuilds = dedupeRebuildRequests(fx.rebuildRequests);
      if (dedupedRebuilds.length > 0) {
        const prepareRebuilds =
          await balanceRebuildIntentRepository.prepareUpserts(dedupedRebuilds);
        ops.push(...prepareRebuilds());
      }

      await database.batch(ops);

      result = {
        conflict: { ...toRecord(target), status: 'resolved_mine' },
        alreadyResolved: false,
        oldActionId: parseSyncActionId(target.actionId),
        newActionId,
        rebasedBaseRevisions: { ...prepared.baseRevisions },
        releasedActionIds,
        invalidatedActions,
        createdAuditIds,
        updatedSettings: fx.updatedSettings,
        rebuildAccountIds: dedupedRebuilds.map(r => r.accountId),
      };
    });

    return result;
  }

  async applyDiscardAllConflicts(
    workplaceId: WorkplaceId,
  ): Promise<DiscardConflictsPersistenceResult> {
    validateWorkplaceId(workplaceId);
    let result!: DiscardConflictsPersistenceResult;

    await database.write(async () => {
      const [openConflictRows, outboxRows] = await Promise.all([
        conflicts()
          .query(
            Q.where('workplace_id', workplaceId),
            Q.where('status', 'open'),
            Q.sortBy('created_at', Q.asc),
          )
          .fetch(),
        outbox()
          .query(Q.where('workplace_id', workplaceId), Q.sortBy('sequence_num', Q.asc))
          .fetch(),
      ]);

      if (openConflictRows.length === 0) {
        result = {
          discardedConflictIds: [],
          removedActionIds: [],
          releasedActionIds: [],
          invalidatedActions: [],
          preservedActionIds: outboxRows.map(row => parseSyncActionId(row.actionId)),
          updatedSettings: null,
          rebuildAccountIds: [],
        };
        return;
      }

      const snapshots = openConflictRows.map(row => ({ row, snapshot: toSnapshot(row) }));
      const heldRows = outboxRows.filter(row => row.status === 'held');

      const idCollection = createEmptyIdCollection();
      const conflictAggregateKeys = new Set<SyncAggregateKey>();
      for (const { snapshot } of snapshots) {
        const entityOp = getConflictEntityOperation(
          snapshot.entityType,
          snapshot.proposedActionKind,
        );
        entityOp.collectTargetIds(snapshot, idCollection);
        addAggregateKeyToIdCollection(idCollection, snapshot.aggregateKey, {
          includeJournalChildren: true,
        });
        conflictAggregateKeys.add(snapshot.aggregateKey);
      }
      for (const held of heldRows) {
        for (const dep of parseJsonStringArray(held.dependenciesJson)) {
          addAggregateKeyToIdCollection(idCollection, parseSyncAggregateKey(dep));
        }
      }

      const [loaded, revRows] = await Promise.all([
        loadTargetedConflictEntities(workplaceId, idCollection),
        revisions()
          .query(
            Q.where('workplace_id', workplaceId),
            Q.where('aggregate_key', Q.oneOf([...conflictAggregateKeys])),
          )
          .fetch(),
      ]);

      const revRowByKey = new Map(revRows.map(r => [r.aggregateKey, r]));
      const appliedRevByKey = new Map<string, number>(
        revRows.map(r => [r.aggregateKey, r.revision]),
      );

      const ops: Model[] = [];
      const stagedEntityOps = new Map<string, Model>();
      const stagedActiveOverrides = new Map<SyncAggregateKey, boolean>();
      const rebuildRequests: BalanceRebuildRequest[] = [];
      let updatedSettings: SyncWorkplaceSettingsPayload | null = null;

      const discardedConflictIds: string[] = [];
      const discardedActionIds = new Set<string>();
      const revUpdatesByKey = new Map<SyncAggregateKey, { revision: number; serverSeq: number }>();
      const retiredDuplicateIds = new Set<string>();

      for (const { row, snapshot } of snapshots) {
        const proposedJournal = snapshot.proposedAction.payload.journal as
          { id?: string } | undefined;
        if (proposedJournal?.id && !retiredDuplicateIds.has(proposedJournal.id)) {
          retireDivergedOccurrence(workplaceId, snapshot, loaded, ops, rebuildRequests, Date.now());
          if (snapshot.conflictReason === 'planned_occurrence_diverged') {
            retiredDuplicateIds.add(proposedJournal.id);
          }
        }
        discardedConflictIds.push(row.conflictId);
        discardedActionIds.add(row.actionId);
        ops.push(
          row.prepareUpdate(item => {
            item.status = 'discarded';
          }),
        );

        const currentRev = appliedRevByKey.get(snapshot.aggregateKey) ?? 0;
        if (currentRev < snapshot.acceptedRevision) {
          const entityOp = getConflictEntityOperation(
            snapshot.entityType,
            snapshot.proposedActionKind,
          );
          const fx = entityOp.prepareLocalApplyForAcceptedState(workplaceId, snapshot, loaded);
          for (const op of fx.ops) {
            stagedEntityOps.set(`${op.table}:${op.id}`, op);
          }
          for (const [k, v] of fx.stagedActiveOverrides) stagedActiveOverrides.set(k, v);
          if (fx.updatedSettings) updatedSettings = fx.updatedSettings;
          rebuildRequests.push(...fx.rebuildRequests);

          appliedRevByKey.set(snapshot.aggregateKey, snapshot.acceptedRevision);
          const prevUpdate = revUpdatesByKey.get(snapshot.aggregateKey);
          revUpdatesByKey.set(snapshot.aggregateKey, {
            revision: Math.max(prevUpdate?.revision ?? 0, snapshot.acceptedRevision),
            serverSeq: Math.max(prevUpdate?.serverSeq ?? 0, row.acceptedSeq),
          });
        }
      }

      ops.push(...stagedEntityOps.values());
      for (const [key, revInfo] of revUpdatesByKey) {
        ops.push(
          prepareRevisionUpsert(
            workplaceId,
            revRowByKey.get(key),
            key,
            revInfo.revision,
            revInfo.serverSeq,
          ),
        );
      }

      const removedActionIds: SyncActionId[] = [];
      const preservedActionIds: SyncActionId[] = [];
      for (const row of outboxRows) {
        if (discardedActionIds.has(row.actionId)) {
          ops.push(row.prepareDestroyPermanently());
          removedActionIds.push(parseSyncActionId(row.actionId));
        } else {
          preservedActionIds.push(parseSyncActionId(row.actionId));
        }
      }

      const blocked = collectBlockedScopeFromRows({
        outboxRows,
        excludeActionIds: discardedActionIds,
      });

      const { releasedActionIds, invalidatedActions } = revalidateHeldOutboxActions({
        heldRows,
        blocked,
        loaded,
        stagedActiveOverrides,
        ops,
        missingDepReasonSuffix: 'after discarding conflicts',
        skipActionIds: discardedActionIds,
        rewritePrereqs: oldPrereqs => {
          const nextPrereqs = oldPrereqs.filter(id => !discardedActionIds.has(id));
          return { nextPrereqs, changed: nextPrereqs.length !== oldPrereqs.length };
        },
      });

      const dedupedRebuilds = dedupeRebuildRequests(rebuildRequests);
      if (dedupedRebuilds.length > 0) {
        const prepareRebuilds =
          await balanceRebuildIntentRepository.prepareUpserts(dedupedRebuilds);
        ops.push(...prepareRebuilds());
      }

      await database.batch(ops);

      result = {
        discardedConflictIds,
        removedActionIds,
        releasedActionIds,
        invalidatedActions,
        preservedActionIds,
        updatedSettings,
        rebuildAccountIds: dedupedRebuilds.map(r => r.accountId),
      };
    });

    return result;
  }

  async findByConflictId(
    workplaceId: WorkplaceId,
    conflictId: string,
  ): Promise<SyncConflictRecord | null> {
    validateWorkplaceId(workplaceId);
    const rows = await conflicts()
      .query(Q.where('workplace_id', workplaceId), Q.where('conflict_id', conflictId))
      .fetch();
    return rows[0] ? toRecord(rows[0]) : null;
  }

  async findOpenByActionId(
    workplaceId: WorkplaceId,
    actionId: SyncActionId,
  ): Promise<SyncConflictRecord | null> {
    validateWorkplaceId(workplaceId);
    const rows = await conflicts()
      .query(
        Q.where('workplace_id', workplaceId),
        Q.where('action_id', actionId),
        Q.where('status', 'open'),
      )
      .fetch();
    return rows[0] ? toRecord(rows[0]) : null;
  }

  async listConflicts(
    workplaceId: WorkplaceId,
    options?: { statuses?: readonly SyncConflictStatus[] },
  ): Promise<SyncConflictRecord[]> {
    validateWorkplaceId(workplaceId);
    const clauses = [Q.where('workplace_id', workplaceId)];
    if (options?.statuses && options.statuses.length > 0) {
      clauses.push(Q.where('status', Q.oneOf([...options.statuses])));
    }
    const rows = await conflicts()
      .query(...clauses, Q.sortBy('created_at', Q.asc))
      .fetch();
    return rows.map(toRecord);
  }

  async listOpenConflicts(workplaceId: WorkplaceId): Promise<SyncConflictRecord[]> {
    return this.listConflicts(workplaceId, { statuses: ['open'] });
  }

  async countOpenConflicts(workplaceId: WorkplaceId): Promise<number> {
    validateWorkplaceId(workplaceId);
    return conflicts()
      .query(Q.where('workplace_id', workplaceId), Q.where('status', 'open'))
      .fetchCount();
  }

  observeOpenConflictCount(workplaceId: WorkplaceId): Observable<number> {
    validateWorkplaceId(workplaceId);
    return conflicts()
      .query(Q.where('workplace_id', workplaceId), Q.where('status', 'open'))
      .observeCount(false);
  }
}

export const syncConflictRepository = new SyncConflictRepository();
