import { database } from '@/src/data/database/Database';
import AuditLog from '@/src/data/models/AuditLog';
import SyncConflict from '@/src/data/models/SyncConflict';
import SyncEntityRevision from '@/src/data/models/SyncEntityRevision';
import SyncOutboxAction from '@/src/data/models/SyncOutboxAction';
import {
  balanceRebuildIntentRepository,
  type BalanceRebuildRequest,
} from '@/src/data/repositories/BalanceRebuildIntentRepository';
import { validateWorkplaceId } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import {
  addAggregateKeyToIdCollection,
  assertConflictEligible,
  checkAggregateExistsActive,
  createEmptyIdCollection,
  getConflictEntityOperation,
  loadTargetedConflictEntities,
  SyncConflictAlreadyResolvedError,
  SyncConflictInvariantError,
  SyncConflictNotFoundError,
  type ConflictResolutionContextSnapshot,
  type StoredProposedActionEnvelope,
  type SyncConflictEntityType,
} from '@/src/services/sync/conflictEntityOperations';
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
import type { AuditAction, AuditEntityType } from '@/src/types/enums';
import type { AccountId, WorkplaceId } from '@/src/types/ids';
import { generator } from '@/src/utils/idGenerator';
import { Model, Q } from '@nozbe/watermelondb';
import { type Observable } from 'rxjs';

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

export interface InvalidatedDependentAction {
  actionId: SyncActionId;
  missingDependency: SyncAggregateKey;
  errorCode: string;
  errorMessage: string;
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

function parseJsonStringArray(raw: string): string[] {
  const parsed: unknown = JSON.parse(raw);
  return Array.isArray(parsed) ? (parsed as string[]) : [];
}

function dedupeRebuildRequests(requests: readonly BalanceRebuildRequest[]): BalanceRebuildRequest[] {
  const earliestByAccount = new Map<AccountId, BalanceRebuildRequest>();
  for (const req of requests) {
    const prev = earliestByAccount.get(req.accountId);
    if (!prev || req.fromDate < prev.fromDate) {
      earliestByAccount.set(req.accountId, req);
    }
  }
  return [...earliestByAccount.values()];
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
    if (existing) {
      return existing.prepareUpdate(row => {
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
      });
    }
    return conflicts().prepareCreate(row => {
      row._raw.id = `${input.workplaceId}:${proposal.conflictId}`;
      row.workplaceId = input.workplaceId;
      row.conflictId = proposal.conflictId;
      row.actionId = proposal.actionId;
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
    });
  }

  /**
   * Atomically persists a conflict envelope returned from push, marks the offending outbox
   * action conflicted, and holds any pending outbox actions that depend on it so unrelated
   * actions continue syncing.
   */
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
        this.prepareUpsertSync(existingByActionId, {
          workplaceId,
          proposal,
          proposedAction,
        }),
      ];

      const blockedActionIds = new Set<string>([proposal.actionId]);
      const blockedAggregateKeys = new Set<string>([
        proposal.aggregateKey,
        ...proposedAction.aggregateKeys,
      ]);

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
        const prereqs = parseJsonStringArray(row.prerequisiteActionIdsJson);
        const deps = parseJsonStringArray(row.dependenciesJson);
        const keys = parseJsonStringArray(row.aggregateKeysJson);
        const dependsOnBlocked =
          prereqs.some(id => blockedActionIds.has(id)) ||
          deps.some(key => blockedAggregateKeys.has(key)) ||
          keys.some(key => blockedAggregateKeys.has(key));
        if (dependsOnBlocked) {
          blockedActionIds.add(row.actionId);
          for (const key of keys) blockedAggregateKeys.add(key);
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

  /**
   * Atomically resolves one conflict by keeping the newest accepted cloud state:
   * closes the conflict (`resolved_cloud`), deletes its conflicted proposal action,
   * never overwrites a newer cloud revision with an older `acceptedState`, and
   * revalidates dependent held actions in one database write.
   */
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
        conflicts()
          .query(Q.where('workplace_id', workplaceId), Q.where('status', 'open'))
          .fetch(),
        outbox()
          .query(Q.where('workplace_id', workplaceId), Q.sortBy('sequence_num', Q.asc))
          .fetch(),
      ]);

      const target = targetRows[0];
      if (!target) {
        throw new SyncConflictNotFoundError(conflictId);
      }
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
      addAggregateKeyToIdCollection(idCollection, snapshot.aggregateKey);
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
      const currentLocalRevision = currentRevRow?.revision ?? 0;

      // Never overwrite a newer cloud revision with the conflict's older acceptedState.
      let appliedAcceptedState = false;
      let updatedSettings: SyncWorkplaceSettingsPayload | null = null;
      const stagedActiveOverrides = new Map<SyncAggregateKey, boolean>();
      const rebuildRequests: BalanceRebuildRequest[] = [];

      if (currentLocalRevision < snapshot.acceptedRevision) {
        const fx = entityOp.prepareLocalApplyForAcceptedState(workplaceId, snapshot, loaded);
        ops.push(...fx.ops);
        for (const [k, v] of fx.stagedActiveOverrides) stagedActiveOverrides.set(k, v);
        updatedSettings = fx.updatedSettings;
        rebuildRequests.push(...fx.rebuildRequests);
        appliedAcceptedState = fx.ops.length > 0;

        // Advance local revision record to acceptedRevision (never regressing).
        const { entityType, entityId } = splitSyncAggregateKey(snapshot.aggregateKey);
        if (currentRevRow) {
          ops.push(
            currentRevRow.prepareUpdate(r => {
              r.revision = Math.max(r.revision, snapshot.acceptedRevision);
              r.serverSeq = Math.max(r.serverSeq ?? 0, target.acceptedSeq);
            }),
          );
        } else {
          ops.push(
            revisions().prepareCreate(r => {
              r._raw.id = `${workplaceId}:${snapshot.aggregateKey}`;
              r.workplaceId = workplaceId;
              r.aggregateKey = snapshot.aggregateKey;
              r.entityType = entityType;
              r.entityId = entityId;
              r.revision = snapshot.acceptedRevision;
              r.serverSeq = target.acceptedSeq;
            }),
          );
        }
      }

      // For planned_occurrence_diverged, ensure any local duplicate journal is retired so
      // two active POSTED journals never remain for one occurrence.
      if (snapshot.conflictReason === 'planned_occurrence_diverged') {
        const proposedJrn = snapshot.proposedAction.payload.journal as
          | { id?: string }
          | undefined;
        const dupId = typeof proposedJrn?.id === 'string' ? proposedJrn.id : null;
        if (dupId && dupId !== snapshot.entityId) {
          const dupJrn = loaded.journalsById.get(dupId);
          const dupRaw = dupJrn?._raw as { deleted_at?: number | null } | undefined;
          if (dupJrn && (dupRaw?.deleted_at === null || dupRaw?.deleted_at === undefined)) {
            const retiredAt = Date.now();
            ops.push(
              dupJrn.prepareUpdate(row => {
                const raw = row._raw as Record<string, unknown>;
                raw.deleted_at = retiredAt;
                raw.updated_at = retiredAt;
                raw._status = 'synced';
              }),
            );
            for (const tx of loaded.txByJournalId.get(dupId) ?? []) {
              const txRaw = tx._raw as { deleted_at?: number | null };
              if (txRaw.deleted_at === null || txRaw.deleted_at === undefined) {
                rebuildRequests.push({
                  workplaceId,
                  accountId: tx.accountId,
                  fromDate: tx.transactionDate,
                });
                ops.push(
                  tx.prepareUpdate(row => {
                    const raw = row._raw as Record<string, unknown>;
                    raw.deleted_at = retiredAt;
                    raw.updated_at = retiredAt;
                    raw._status = 'synced';
                  }),
                );
              }
            }
          }
        }
      }

      // Close conflict
      ops.push(
        target.prepareUpdate(row => {
          row.status = 'resolved_cloud';
        }),
      );

      // Remove conflicted proposal action
      const removedActionIds: SyncActionId[] = [];
      for (const row of outboxRows) {
        if (row.actionId === target.actionId) {
          ops.push(row.prepareDestroyPermanently());
          removedActionIds.push(parseSyncActionId(row.actionId));
        }
      }

      // Compute remaining blocked sets from other open conflicts / conflicted / failed_validation actions
      const blockedActionIds = new Set<string>();
      const blockedAggregateKeys = new Set<string>();
      for (const openConflict of openConflictRows) {
        if (openConflict.conflictId === target.conflictId) continue;
        blockedActionIds.add(openConflict.actionId);
        blockedAggregateKeys.add(openConflict.aggregateKey);
      }
      for (const row of outboxRows) {
        if (row.actionId === target.actionId) continue;
        if (row.status === 'conflicted' || row.status === 'failed_validation') {
          blockedActionIds.add(row.actionId);
          for (const k of parseJsonStringArray(row.aggregateKeysJson)) blockedAggregateKeys.add(k);
        }
      }

      // Revalidate held actions
      const releasedActionIds: SyncActionId[] = [];
      const invalidatedActions: InvalidatedDependentAction[] = [];

      for (const held of heldRows) {
        const oldPrereqs = parseJsonStringArray(held.prerequisiteActionIdsJson);
        const nextPrereqs = oldPrereqs.filter(id => id !== target.actionId);
        const prereqsChanged = nextPrereqs.length !== oldPrereqs.length;
        const deps = parseJsonStringArray(held.dependenciesJson).map(parseSyncAggregateKey);
        const keys = parseJsonStringArray(held.aggregateKeysJson);

        const stillBlocked =
          nextPrereqs.some(id => blockedActionIds.has(id)) ||
          deps.some(k => blockedAggregateKeys.has(k)) ||
          keys.some(k => blockedAggregateKeys.has(k));

        if (stillBlocked) {
          blockedActionIds.add(held.actionId);
          for (const k of keys) blockedAggregateKeys.add(k);
          if (prereqsChanged) {
            ops.push(
              held.prepareUpdate(item => {
                item.prerequisiteActionIdsJson = JSON.stringify(nextPrereqs);
              }),
            );
          }
          continue;
        }

        const missingDep = deps.find(
          dep => !checkAggregateExistsActive(dep, loaded, stagedActiveOverrides),
        );
        if (missingDep) {
          const errorCode = 'DEPENDENCY_MISSING_AFTER_RESOLUTION';
          const errorMessage = `Required record ${missingDep} no longer exists after conflict resolution`;
          blockedActionIds.add(held.actionId);
          for (const k of keys) blockedAggregateKeys.add(k);
          ops.push(
            held.prepareUpdate(item => {
              item.status = 'failed_validation';
              item.prerequisiteActionIdsJson = JSON.stringify(nextPrereqs);
              item.lastErrorCode = errorCode;
              item.lastErrorMessage = errorMessage;
              item.nextRetryAt = undefined;
            }),
          );
          invalidatedActions.push({
            actionId: parseSyncActionId(held.actionId),
            missingDependency: missingDep,
            errorCode,
            errorMessage,
          });
        } else {
          ops.push(
            held.prepareUpdate(item => {
              item.status = 'pending';
              item.prerequisiteActionIdsJson = JSON.stringify(nextPrereqs);
              item.lastErrorCode = undefined;
              item.lastErrorMessage = undefined;
              item.nextRetryAt = undefined;
            }),
          );
          releasedActionIds.push(parseSyncActionId(held.actionId));
        }
      }

      const dedupedRebuilds = dedupeRebuildRequests(rebuildRequests);
      if (dedupedRebuilds.length > 0) {
        const prepareRebuilds = await balanceRebuildIntentRepository.prepareUpserts(dedupedRebuilds);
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

  /**
   * Atomically resolves one conflict by keeping the user's local proposal:
   * creates a brand-new `actionId` rebased to `conflict.acceptedRevision`, removes
   * the old conflicted action, closes the conflict (`resolved_mine`), applies local
   * entity state and any reinstatement audit event, and revalidates/reorders dependent
   * held actions in one database write.
   */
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
        conflicts()
          .query(Q.where('workplace_id', workplaceId), Q.where('status', 'open'))
          .fetch(),
        outbox()
          .query(Q.where('workplace_id', workplaceId), Q.sortBy('sequence_num', Q.asc))
          .fetch(),
      ]);

      const target = targetRows[0];
      if (!target) {
        throw new SyncConflictNotFoundError(conflictId);
      }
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
      addAggregateKeyToIdCollection(idCollection, snapshot.aggregateKey);
      for (const dep of snapshot.proposedAction.dependencies ?? []) {
        addAggregateKeyToIdCollection(idCollection, dep);
      }
      for (const held of heldRows) {
        for (const dep of parseJsonStringArray(held.dependenciesJson)) {
          addAggregateKeyToIdCollection(idCollection, parseSyncAggregateKey(dep));
        }
      }

      const revisionKeysToFetch = [
        ...new Set([
          snapshot.aggregateKey,
          ...(snapshot.proposedAction.aggregateKeys ?? []),
        ]),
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

      // Build validated, rebased Keep mine proposal (including journal deletion reinstatement + audit event)
      const prepared = entityOp.prepareKeepMineProposal(snapshot, loaded, knownRevisions, nowMs);

      // Apply proposal to local books atomically
      const fx = entityOp.prepareLocalApplyForProposal(workplaceId, prepared, loaded);
      const ops: Model[] = [...fx.ops];

      // For planned_occurrence_diverged Keep mine, retire any local duplicate journal ID so
      // only the single canonical occurrence journal remains active.
      if (snapshot.conflictReason === 'planned_occurrence_diverged') {
        const proposedJrn = snapshot.proposedAction.payload.journal as
          | { id?: string }
          | undefined;
        const dupId = typeof proposedJrn?.id === 'string' ? proposedJrn.id : null;
        if (dupId && dupId !== snapshot.entityId) {
          const dupJrn = loaded.journalsById.get(dupId);
          const dupRaw = dupJrn?._raw as { deleted_at?: number | null } | undefined;
          if (dupJrn && (dupRaw?.deleted_at === null || dupRaw?.deleted_at === undefined)) {
            ops.push(
              dupJrn.prepareUpdate(row => {
                const raw = row._raw as Record<string, unknown>;
                raw.deleted_at = nowMs;
                raw.updated_at = nowMs;
                raw._status = 'synced';
              }),
            );
            for (const tx of loaded.txByJournalId.get(dupId) ?? []) {
              const txRaw = tx._raw as { deleted_at?: number | null };
              if (txRaw.deleted_at === null || txRaw.deleted_at === undefined) {
                fx.rebuildRequests.push({
                  workplaceId,
                  accountId: tx.accountId,
                  fromDate: tx.transactionDate,
                });
                ops.push(
                  tx.prepareUpdate(row => {
                    const raw = row._raw as Record<string, unknown>;
                    raw.deleted_at = nowMs;
                    raw.updated_at = nowMs;
                    raw._status = 'synced';
                  }),
                );
              }
            }
          }
        }
      }

      // Persist any new reinstatement audit events idempotently (deduplicated by ID)
      const createdAuditIds: string[] = [];
      if (prepared.localAuditEventsToCreate.length > 0) {
        const candidateIds = prepared.localAuditEventsToCreate.map(a => a.id);
        const existingAudits = await audits()
          .query(Q.where('workplace_id', workplaceId), Q.where('id', Q.oneOf(candidateIds)))
          .fetch();
        const existingAuditIds = new Set(existingAudits.map(a => a.id));
        const auditCol = audits();
        for (const ev of prepared.localAuditEventsToCreate) {
          if (existingAuditIds.has(ev.id)) continue;
          existingAuditIds.add(ev.id);
          createdAuditIds.push(ev.id);
          ops.push(
            auditCol.prepareCreate(row => {
              row._raw.id = ev.id;
              row.workplaceId = workplaceId;
              row.entityType = ev.entityType as AuditEntityType;
              row.entityId = ev.entityId;
              row.action = ev.action as AuditAction;
              row.changes = ev.changes;
              row.timestamp = ev.timestamp;
              row.source = ev.source;
              row.eventType = ev.eventType;
              row.correlationId = ev.correlationId;
              const raw = row._raw as Record<string, unknown>;
              raw.created_at = ev.createdAt;
              raw._status = 'synced';
            }),
          );
        }
      }

      // Close conflict
      ops.push(
        target.prepareUpdate(row => {
          row.status = 'resolved_mine';
        }),
      );

      // Remove old conflicted outbox action
      for (const row of outboxRows) {
        if (row.actionId === target.actionId) {
          ops.push(row.prepareDestroyPermanently());
        }
      }

      // Enqueue new actionId with strictly higher sequenceNum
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

      // Recompute remaining blocked actions from other open conflicts
      const blockedActionIds = new Set<string>();
      const blockedAggregateKeys = new Set<string>();
      for (const openConflict of openConflictRows) {
        if (openConflict.conflictId === target.conflictId) continue;
        blockedActionIds.add(openConflict.actionId);
        blockedAggregateKeys.add(openConflict.aggregateKey);
      }
      for (const row of outboxRows) {
        if (row.actionId === target.actionId) continue;
        if (row.status === 'conflicted' || row.status === 'failed_validation') {
          blockedActionIds.add(row.actionId);
          for (const k of parseJsonStringArray(row.aggregateKeysJson)) blockedAggregateKeys.add(k);
        }
      }

      const newActionKeys = new Set<string>(prepared.aggregateKeys);
      const releasedActionIds: SyncActionId[] = [];
      const invalidatedActions: InvalidatedDependentAction[] = [];

      for (const held of heldRows) {
        const oldPrereqs = parseJsonStringArray(held.prerequisiteActionIdsJson);
        const dependedOnOld = oldPrereqs.includes(target.actionId);
        const nextPrereqs = [
          ...new Set(oldPrereqs.map(id => (id === target.actionId ? newActionId : id))),
        ];
        const deps = parseJsonStringArray(held.dependenciesJson).map(parseSyncAggregateKey);
        const keys = parseJsonStringArray(held.aggregateKeysJson);

        const stillBlocked =
          nextPrereqs.some(id => blockedActionIds.has(id)) ||
          deps.some(k => blockedAggregateKeys.has(k)) ||
          keys.some(k => blockedAggregateKeys.has(k));

        if (stillBlocked) {
          blockedActionIds.add(held.actionId);
          for (const k of keys) blockedAggregateKeys.add(k);
          if (dependedOnOld) {
            ops.push(
              held.prepareUpdate(item => {
                item.prerequisiteActionIdsJson = JSON.stringify(nextPrereqs);
              }),
            );
          }
          continue;
        }

        const missingDep = deps.find(
          dep => !checkAggregateExistsActive(dep, loaded, fx.stagedActiveOverrides),
        );
        if (missingDep) {
          const errorCode = 'DEPENDENCY_MISSING_AFTER_RESOLUTION';
          const errorMessage = `Required record ${missingDep} no longer exists after conflict resolution`;
          blockedActionIds.add(held.actionId);
          for (const k of keys) blockedAggregateKeys.add(k);
          ops.push(
            held.prepareUpdate(item => {
              item.status = 'failed_validation';
              item.prerequisiteActionIdsJson = JSON.stringify(nextPrereqs);
              item.lastErrorCode = errorCode;
              item.lastErrorMessage = errorMessage;
              item.nextRetryAt = undefined;
            }),
          );
          invalidatedActions.push({
            actionId: parseSyncActionId(held.actionId),
            missingDependency: missingDep,
            errorCode,
            errorMessage,
          });
        } else {
          // Ensure dependent held actions push strictly AFTER newActionId in sequenceNum order.
          const dependsOnNewAction =
            dependedOnOld ||
            deps.some(k => newActionKeys.has(k)) ||
            keys.some(k => newActionKeys.has(k));
          const updatedSeq = dependsOnNewAction ? nextSeq++ : held.sequenceNum;
          ops.push(
            held.prepareUpdate(item => {
              item.status = 'pending';
              item.sequenceNum = updatedSeq;
              item.prerequisiteActionIdsJson = JSON.stringify(nextPrereqs);
              item.lastErrorCode = undefined;
              item.lastErrorMessage = undefined;
              item.nextRetryAt = undefined;
            }),
          );
          releasedActionIds.push(parseSyncActionId(held.actionId));
        }
      }

      const dedupedRebuilds = dedupeRebuildRequests(fx.rebuildRequests);
      if (dedupedRebuilds.length > 0) {
        const prepareRebuilds = await balanceRebuildIntentRepository.prepareUpserts(dedupedRebuilds);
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

  /**
   * Atomically closes all open conflicts (`discarded`), removes ONLY their conflicted
   * proposal actions, preserves unrelated conflict-free outbox actions, keeps the
   * newest accepted cloud state, and revalidates dependent held actions in one write.
   */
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

      const snapshots = openConflictRows.map(row => ({
        row,
        snapshot: toSnapshot(row),
      }));
      const heldRows = outboxRows.filter(row => row.status === 'held');

      const idCollection = createEmptyIdCollection();
      const conflictAggregateKeys = new Set<SyncAggregateKey>();
      for (const { snapshot } of snapshots) {
        const entityOp = getConflictEntityOperation(
          snapshot.entityType,
          snapshot.proposedActionKind,
        );
        entityOp.collectTargetIds(snapshot, idCollection);
        addAggregateKeyToIdCollection(idCollection, snapshot.aggregateKey);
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
      const appliedRevByKey = new Map<string, number>(revRows.map(r => [r.aggregateKey, r.revision]));

      const ops: Model[] = [];
      const stagedEntityOps = new Map<string, Model>();
      const stagedActiveOverrides = new Map<SyncAggregateKey, boolean>();
      const rebuildRequests: BalanceRebuildRequest[] = [];
      let updatedSettings: SyncWorkplaceSettingsPayload | null = null;

      // Close all open conflicts and apply acceptedState only where localRevision < acceptedRevision
      const discardedConflictIds: string[] = [];
      const discardedActionIds = new Set<string>();
      const revUpdatesByKey = new Map<string, { revision: number; serverSeq: number }>();

      for (const { row, snapshot } of snapshots) {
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
        const existingRev = revRowByKey.get(key);
        if (existingRev) {
          ops.push(
            existingRev.prepareUpdate(r => {
              r.revision = Math.max(r.revision, revInfo.revision);
              r.serverSeq = Math.max(r.serverSeq ?? 0, revInfo.serverSeq);
            }),
          );
        } else {
          const { entityType, entityId } = splitSyncAggregateKey(parseSyncAggregateKey(key));
          ops.push(
            revisions().prepareCreate(r => {
              r._raw.id = `${workplaceId}:${key}`;
              r.workplaceId = workplaceId;
              r.aggregateKey = key;
              r.entityType = entityType;
              r.entityId = entityId;
              r.revision = revInfo.revision;
              r.serverSeq = revInfo.serverSeq;
            }),
          );
        }
      }

      // Discard ONLY conflicted proposal actions; preserve unrelated conflict-free outbox actions
      const removedActionIds: SyncActionId[] = [];
      const preservedActionIds: SyncActionId[] = [];
      const blockedActionIds = new Set<string>();
      const blockedAggregateKeys = new Set<string>();

      for (const row of outboxRows) {
        if (discardedActionIds.has(row.actionId)) {
          ops.push(row.prepareDestroyPermanently());
          removedActionIds.push(parseSyncActionId(row.actionId));
          continue;
        }
        preservedActionIds.push(parseSyncActionId(row.actionId));
        if (row.status === 'failed_validation' || row.status === 'conflicted') {
          blockedActionIds.add(row.actionId);
          for (const k of parseJsonStringArray(row.aggregateKeysJson)) blockedAggregateKeys.add(k);
        }
      }

      // Revalidate held actions
      const releasedActionIds: SyncActionId[] = [];
      const invalidatedActions: InvalidatedDependentAction[] = [];

      for (const held of heldRows) {
        if (discardedActionIds.has(held.actionId)) continue;
        const oldPrereqs = parseJsonStringArray(held.prerequisiteActionIdsJson);
        const nextPrereqs = oldPrereqs.filter(id => !discardedActionIds.has(id));
        const prereqsChanged = nextPrereqs.length !== oldPrereqs.length;
        const deps = parseJsonStringArray(held.dependenciesJson).map(parseSyncAggregateKey);
        const keys = parseJsonStringArray(held.aggregateKeysJson);

        const stillBlocked =
          nextPrereqs.some(id => blockedActionIds.has(id)) ||
          deps.some(k => blockedAggregateKeys.has(k)) ||
          keys.some(k => blockedAggregateKeys.has(k));

        if (stillBlocked) {
          blockedActionIds.add(held.actionId);
          for (const k of keys) blockedAggregateKeys.add(k);
          if (prereqsChanged) {
            ops.push(
              held.prepareUpdate(item => {
                item.prerequisiteActionIdsJson = JSON.stringify(nextPrereqs);
              }),
            );
          }
          continue;
        }

        const missingDep = deps.find(
          dep => !checkAggregateExistsActive(dep, loaded, stagedActiveOverrides),
        );
        if (missingDep) {
          const errorCode = 'DEPENDENCY_MISSING_AFTER_RESOLUTION';
          const errorMessage = `Required record ${missingDep} no longer exists after discarding conflicts`;
          blockedActionIds.add(held.actionId);
          for (const k of keys) blockedAggregateKeys.add(k);
          ops.push(
            held.prepareUpdate(item => {
              item.status = 'failed_validation';
              item.prerequisiteActionIdsJson = JSON.stringify(nextPrereqs);
              item.lastErrorCode = errorCode;
              item.lastErrorMessage = errorMessage;
              item.nextRetryAt = undefined;
            }),
          );
          invalidatedActions.push({
            actionId: parseSyncActionId(held.actionId),
            missingDependency: missingDep,
            errorCode,
            errorMessage,
          });
        } else {
          ops.push(
            held.prepareUpdate(item => {
              item.status = 'pending';
              item.prerequisiteActionIdsJson = JSON.stringify(nextPrereqs);
              item.lastErrorCode = undefined;
              item.lastErrorMessage = undefined;
              item.nextRetryAt = undefined;
            }),
          );
          releasedActionIds.push(parseSyncActionId(held.actionId));
        }
      }

      const dedupedRebuilds = dedupeRebuildRequests(rebuildRequests);
      if (dedupedRebuilds.length > 0) {
        const prepareRebuilds = await balanceRebuildIntentRepository.prepareUpserts(dedupedRebuilds);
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
