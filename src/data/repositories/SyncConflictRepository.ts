import { database } from '@/src/data/database/Database';
import SyncConflict from '@/src/data/models/SyncConflict';
import { applySyncEntityBundle } from './applySyncEntityBundle';
import { balanceRebuildIntentRepository } from './BalanceRebuildIntentRepository';
import {
  collectBundleIds,
  createEmptyEntityIdCollection,
  loadTargetedSyncEntities,
  addAggregateKeyToIdCollection,
  checkAggregateExistsActive,
} from './syncEntityStore';
import { bundleRowIds, mergeSyncBundles, rebaseLocalBundle } from './syncReconcileBundles';
import {
  readOutboxAction,
  syncOutboxActions,
  syncOutboxRepository,
  unappliedStatuses,
} from './SyncOutboxRepository';
import { workplaceSyncStateRepository } from './WorkplaceSyncStateRepository';
import {
  parseSyncActionId,
  parseSyncAggregateKey,
  splitSyncAggregateKey,
  type SyncActionId,
  type SyncBeforeImages,
  type SyncConflictProposal,
  type SyncEntityRows,
  type SyncWriteBundle,
} from '@/src/domain/sync/writeBundle';
import type { SyncOutboxActionRecord } from '@/src/services/sync/outboxContracts';
import {
  SyncConflictInvariantError,
  SyncConflictNotFoundError,
} from '@/src/services/sync/conflictEntityTypes';
import type { SyncWorkplaceSettingsPayload } from '@/src/domain/sync/rows';
import type { AccountId, WorkplaceId } from '@/src/types/ids';
import { generator } from '@/src/utils/idGenerator';
import { Q, type Model } from '@nozbe/watermelondb';

export type SyncConflictStatus = 'open' | 'resolved_cloud' | 'resolved_mine' | 'discarded';
export interface SyncConflictRecord extends SyncConflictProposal {
  workplaceId: WorkplaceId;
  actionId: SyncActionId;
  entityType: ReturnType<typeof splitSyncAggregateKey>['entityType'];
  entityId: string;
  status: SyncConflictStatus;
  replacementActionId: SyncActionId | null;
  replacementAcceptedSeq: number | null;
  proposedAction: SyncOutboxActionRecord;
  createdAt: number;
  updatedAt: number;
}

export interface InvalidatedDependentAction {
  actionId: SyncActionId;
  missingDependencies: SyncOutboxActionRecord['dependencies'];
}
interface ResolutionEffects {
  releasedActionIds: SyncActionId[];
  invalidatedActions: InvalidatedDependentAction[];
  updatedSettings: SyncWorkplaceSettingsPayload | null;
  rebuildAccountIds: AccountId[];
}
export interface KeepCloudPersistenceResult extends ResolutionEffects {
  conflict: SyncConflictRecord;
  alreadyResolved: boolean;
  removedActionIds: SyncActionId[];
  appliedAcceptedState: boolean;
}
export interface DiscardConflictsPersistenceResult extends ResolutionEffects {
  discardedConflictIds: string[];
  removedActionIds: SyncActionId[];
  preservedActionIds: SyncActionId[];
}

const conflicts = () => database.get<SyncConflict>('sync_conflicts');
const emptyBundle = (): SyncWriteBundle => ({ entities: {}, tombstones: [] });
const noEffects = (): ResolutionEffects => ({
  releasedActionIds: [],
  invalidatedActions: [],
  updatedSettings: null,
  rebuildAccountIds: [],
});

function toRecord(row: SyncConflict): SyncConflictRecord {
  const aggregateKey = parseSyncAggregateKey(row.aggregateKey);
  return {
    workplaceId: row.workplaceId,
    conflictId: row.conflictId,
    actionId: parseSyncActionId(row.actionId),
    aggregateKey,
    ...splitSyncAggregateKey(aggregateKey),
    status: row.status as SyncConflictStatus,
    conflictReason: row.conflictReason as SyncConflictProposal['conflictReason'],
    acceptedRevision: row.acceptedRevision,
    acceptedSeq: row.acceptedSeq,
    observedAtSeq: row.observedAtSeq,
    acceptedAt: row.acceptedAt,
    acceptedByDeviceId: row.acceptedByDeviceId ?? null,
    acceptedState: JSON.parse(row.acceptedStateJson),
    proposedBaseRevision: row.proposedBaseRevision ?? null,
    proposedAction: JSON.parse(row.proposedActionJson),
    replacementActionId: row.replacementActionId
      ? parseSyncActionId(row.replacementActionId)
      : null,
    replacementAcceptedSeq: row.replacementAcceptedSeq ?? null,
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
  };
}

export function prepareSyncConflict(
  action: SyncOutboxActionRecord,
  proposal: SyncConflictProposal,
  existing?: SyncConflict,
): Model {
  const assign = (row: SyncConflict) => {
    row.aggregateKey = proposal.aggregateKey;
    const { entityType, entityId } = splitSyncAggregateKey(proposal.aggregateKey);
    row.entityType = entityType;
    row.entityId = entityId;
    row.conflictReason = proposal.conflictReason;
    row.acceptedRevision = proposal.acceptedRevision;
    row.acceptedSeq = proposal.acceptedSeq;
    row.observedAtSeq = proposal.observedAtSeq;
    row.acceptedAt = proposal.acceptedAt;
    row.acceptedByDeviceId = proposal.acceptedByDeviceId ?? undefined;
    row.acceptedStateJson = JSON.stringify(proposal.acceptedState);
    row.proposedBaseRevision = proposal.proposedBaseRevision ?? undefined;
  };
  if (existing) return existing.prepareUpdate(assign);
  return conflicts().prepareCreate(row => {
    row._raw.id = `${action.workplaceId}:${proposal.conflictId}`;
    row.workplaceId = action.workplaceId;
    row.conflictId = proposal.conflictId;
    row.actionId = action.actionId;
    row.proposedActionJson = JSON.stringify(action);
    row.status = 'open';
    assign(row);
  });
}

export class SyncConflictRepository {
  private async findRow(workplaceId: WorkplaceId, conflictId: string): Promise<SyncConflict> {
    const [row] = await conflicts()
      .query(Q.where('workplace_id', workplaceId), Q.where('conflict_id', conflictId), Q.take(1))
      .fetch();
    if (!row) throw new SyncConflictNotFoundError('Sync conflict was not found');
    return row;
  }

  openRows(workplaceId: WorkplaceId) {
    return conflicts().query(
      Q.where('workplace_id', workplaceId),
      Q.where('status', 'open'),
      Q.where('entity_type', Q.notEq('audit')),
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

  countOpenConflicts(workplaceId: WorkplaceId) {
    return this.openRows(workplaceId).fetchCount();
  }

  async findOpenByActionId(workplaceId: WorkplaceId, actionId: SyncActionId) {
    const [row] = await this.openRows(workplaceId)
      .extend(Q.where('action_id', actionId), Q.take(1))
      .fetch();
    return row ? toRecord(row) : null;
  }

  async findByConflictId(workplaceId: WorkplaceId, conflictId: string) {
    try {
      return toRecord(await this.findRow(workplaceId, conflictId));
    } catch (error) {
      if (error instanceof SyncConflictNotFoundError) return null;
      throw error;
    }
  }

  async recordPushConflict(
    workplaceId: WorkplaceId,
    proposal: SyncConflictProposal,
    action: SyncOutboxActionRecord,
  ) {
    if (splitSyncAggregateKey(proposal.aggregateKey).entityType === 'audit') {
      await syncOutboxRepository.applyBatchTransitions(workplaceId, [
        {
          actionId: action.actionId,
          kind: 'validation_failure',
          code: 'AUDIT_CONFLICT',
        },
      ]);
      return;
    }
    await database.write(async () => {
      const [[outbox], [existing]] = await Promise.all([
        syncOutboxActions()
          .query(Q.where('workplace_id', workplaceId), Q.where('action_id', action.actionId))
          .fetch(),
        this.openRows(workplaceId).extend(Q.where('action_id', action.actionId)).fetch(),
      ]);
      if (
        !outbox ||
        outbox.status === 'applied' ||
        (existing && existing.observedAtSeq > proposal.observedAtSeq)
      )
        return;
      await database.batch(
        prepareSyncConflict(action, proposal, existing),
        outbox.prepareUpdate(row => {
          row.status = 'conflicted';
          row.lastErrorCode = proposal.conflictReason;
        }),
      );
    });
  }

  async applyKeepMine(workplaceId: WorkplaceId, conflictId: string, options?: { nowMs?: number }) {
    return database.write(async () => {
      const row = await this.findRow(workplaceId, conflictId);
      const conflict = toRecord(row);
      const action = conflict.proposedAction;
      const result = {
        ...noEffects(),
        conflict,
        alreadyResolved: row.status !== 'open',
        oldActionId: conflict.actionId,
        newActionId: conflict.replacementActionId,
        rebasedBaseRevisions: {} as SyncOutboxActionRecord['baseRevisions'],
        createdAuditIds: [] as string[],
      };
      if (result.alreadyResolved) return result;
      const [[old], context, prepareRevision] = await Promise.all([
        syncOutboxActions()
          .query(Q.where('workplace_id', workplaceId), Q.where('action_id', conflict.actionId))
          .fetch(),
        syncOutboxRepository.preloadEnqueueContext([workplaceId]),
        workplaceSyncStateRepository.prepareAcceptedState(
          workplaceId,
          conflict.acceptedRevision > 0
            ? { [conflict.aggregateKey]: conflict.acceptedRevision }
            : {},
          conflict.acceptedSeq,
        ),
      ]);
      if (!old) throw new SyncConflictInvariantError('Missing conflicted outbox action');
      const known = context.get(workplaceId)?.knownRevisions ?? {};
      const base = { ...action.baseRevisions };
      for (const key of action.aggregateKeys) base[key] = known[key] ?? base[key] ?? null;
      base[conflict.aggregateKey] =
        Math.max(base[conflict.aggregateKey] ?? 0, conflict.acceptedRevision) || null;
      const created = { ...action.beforeImages.created };
      for (const field of Object.keys(created) as (keyof SyncEntityRows)[]) {
        const accepted = bundleRowIds(conflict.acceptedState.entities, field);
        created[field] = created[field]?.filter(id => !accepted.has(id));
      }
      const replacementId = parseSyncActionId(generator());
      const replacement = syncOutboxRepository.prepareEnqueueBatchSync(
        [
          {
            ...action,
            actionId: replacementId,
            baseRevisions: base,
            clientEditedAt: options?.nowMs ?? Date.now(),
            beforeImages: {
              entities: mergeSyncBundles(
                { entities: action.beforeImages.entities, tombstones: [] },
                conflict.acceptedState,
              ).entities,
              created,
            },
          },
        ],
        new Map([[workplaceId, { maxSequence: old.sequenceNum - 1, knownRevisions: known }]]),
      );
      await database.batch(
        ...prepareRevision(),
        old.prepareDestroyPermanently(),
        ...replacement.operations(),
        row.prepareUpdate(item => {
          item.status = 'resolved_mine';
          item.replacementActionId = replacementId;
        }),
      );
      return {
        ...result,
        conflict: toRecord(row),
        newActionId: replacementId,
        rebasedBaseRevisions: base,
      };
    });
  }

  async applyKeepCloud(
    workplaceId: WorkplaceId,
    conflictId: string,
  ): Promise<KeepCloudPersistenceResult> {
    return database.write(async () => {
      const row = await this.findRow(workplaceId, conflictId);
      if (row.status !== 'open')
        return {
          ...noEffects(),
          conflict: toRecord(row),
          alreadyResolved: true,
          removedActionIds: [],
          appliedAcceptedState: false,
        };
      const result = await this.discardRows(workplaceId, [row], 'resolved_cloud');
      return {
        ...result,
        conflict: toRecord(row),
        alreadyResolved: false,
        appliedAcceptedState: true,
      };
    });
  }

  applyDiscardAllConflicts(workplaceId: WorkplaceId): Promise<DiscardConflictsPersistenceResult> {
    return database.write(async () =>
      this.discardRows(workplaceId, await this.openRows(workplaceId).fetch(), 'discarded'),
    );
  }

  private async discardRows(
    workplaceId: WorkplaceId,
    rows: SyncConflict[],
    status: 'resolved_cloud' | 'discarded',
  ): Promise<DiscardConflictsPersistenceResult> {
    const records = rows.map(toRecord);
    const removed = new Set(records.map(record => record.actionId));
    const actions = await syncOutboxActions()
      .query(
        Q.where('workplace_id', workplaceId),
        Q.where('status', Q.oneOf(unappliedStatuses)),
        Q.sortBy('sequence_num', Q.asc),
      )
      .fetch();
    const active = actions.map(row => ({ row, record: readOutboxAction(row) }));
    const affected = new Set(records.flatMap(conflict => conflict.proposedAction.aggregateKeys));
    const dependent = active.filter(
      ({ record }) =>
        !removed.has(record.actionId) &&
        record.status !== 'conflicted' &&
        [...record.aggregateKeys, ...record.dependencies].some(key => affected.has(key)),
    );
    const revisions: Record<string, number> = {};
    const removeCreated: SyncBeforeImages['created'] = {};
    let bundle = emptyBundle();
    const toRollback = [...records.map(record => record.proposedAction)].sort(
      (left, right) => right.sequenceNum - left.sequenceNum,
    );
    for (const action of toRollback) {
      bundle = mergeSyncBundles(bundle, { entities: action.beforeImages.entities, tombstones: [] });
      for (const field of Object.keys(action.beforeImages.created) as (keyof SyncEntityRows)[]) {
        (removeCreated[field] ??= []).push(...(action.beforeImages.created[field] ?? []));
      }
    }
    for (const conflict of records.sort(
      (left, right) => left.observedAtSeq - right.observedAtSeq,
    )) {
      bundle = mergeSyncBundles(bundle, conflict.acceptedState);
      if (conflict.acceptedRevision) revisions[conflict.aggregateKey] = conflict.acceptedRevision;
    }
    const ids = createEmptyEntityIdCollection();
    collectBundleIds(bundle, ids, removeCreated);
    for (const { record } of dependent) {
      for (const key of record.dependencies) addAggregateKeyToIdCollection(ids, key);
      collectBundleIds(record.bundle, ids);
    }
    const [loaded, prepareAccepted] = await Promise.all([
      loadTargetedSyncEntities(workplaceId, ids),
      workplaceSyncStateRepository.prepareAcceptedState(
        workplaceId,
        revisions,
        Math.max(0, ...records.map(row => row.acceptedSeq)),
      ),
    ]);
    const cloudDeleted = new Set(bundle.tombstones.map(row => `${row.entityType}:${row.entityId}`));
    for (const [entity, entries] of [
      ['account', bundle.entities.accounts],
      ['journal', bundle.entities.journals],
      ['person', bundle.entities.people],
      ['person_account', bundle.entities.personAccounts],
      ['planned_payment', bundle.entities.plannedPayments],
    ] as const)
      for (const row of entries ?? [])
        if (row.deletedAt !== null) cloudDeleted.add(`${entity}:${row.id}`);
    for (const [field, entity] of [
      ['accounts', 'account'],
      ['journals', 'journal'],
      ['people', 'person'],
      ['personAccounts', 'person_account'],
      ['plannedPayments', 'planned_payment'],
      ['budgets', 'budget'],
      ['accountMatchers', 'account_matcher'],
      ['openItems', 'open_item'],
    ] as const) {
      const restored = bundleRowIds(bundle.entities, field);
      for (const id of removeCreated[field] ?? [])
        if (!restored.has(id)) cloudDeleted.add(`${entity}:${id}`);
    }
    const invalidatedActions: InvalidatedDependentAction[] = [];
    const releasedActionIds: SyncActionId[] = [];
    const keep = [];
    let dependentRollback = emptyBundle();
    for (const { row, record } of dependent) {
      const missingDependencies = record.dependencies.filter(
        key => cloudDeleted.has(key) || !checkAggregateExistsActive(key, loaded, new Map()),
      );
      if (missingDependencies.length) {
        invalidatedActions.push({ actionId: record.actionId, missingDependencies });
        dependentRollback = mergeSyncBundles(
          { entities: record.beforeImages.entities, tombstones: [] },
          dependentRollback,
        );
        for (const field of Object.keys(record.beforeImages.created) as (keyof SyncEntityRows)[]) {
          (removeCreated[field] ??= []).push(...(record.beforeImages.created[field] ?? []));
        }
        for (const key of record.aggregateKeys) cloudDeleted.add(key);
      } else {
        keep.push({ row, record });
        if (row.status === 'held') releasedActionIds.push(record.actionId);
      }
    }
    bundle = mergeSyncBundles(dependentRollback, bundle);
    for (const item of keep) {
      const { record } = item;
      const rebased = rebaseLocalBundle(
        record.bundle,
        record.beforeImages.entities,
        bundle.entities,
      );
      record.bundle = rebased.bundle;
      record.beforeImages.entities = rebased.before;
      bundle = mergeSyncBundles(bundle, rebased.bundle);
    }
    const rebuilds = new Map<AccountId, number>();
    const track = (accountId: AccountId, date: number) =>
      rebuilds.set(accountId, Math.min(rebuilds.get(accountId) ?? date, date));
    collectBundleIds(bundle, ids, removeCreated);
    const loadedForApply = invalidatedActions.length
      ? await loadTargetedSyncEntities(workplaceId, ids)
      : loaded;
    for (const tx of bundle.entities.transactions ?? []) track(tx.accountId, tx.transactionDate);
    for (const id of [
      ...(removeCreated.transactions ?? []),
      ...(bundle.entities.transactions ?? []).map(tx => tx.id),
    ]) {
      const tx = loadedForApply.txById.get(id);
      if (tx) track(tx.accountId, tx.transactionDate);
    }
    const prepareRebuilds = await balanceRebuildIntentRepository.prepareUpserts(
      [...rebuilds].map(([accountId, fromDate]) => ({ workplaceId, accountId, fromDate })),
    );
    const applied = applySyncEntityBundle({
      workplaceId,
      bundle,
      loaded: loadedForApply,
      removeCreated,
    });
    const invalidByAction = new Map(invalidatedActions.map(action => [action.actionId, action]));
    const operations = [...applied.ops, ...prepareAccepted(), ...prepareRebuilds()];
    for (const { row, record } of active) {
      const invalid = invalidByAction.get(record.actionId);
      if (removed.has(record.actionId)) operations.push(row.prepareDestroyPermanently());
      else if (invalid)
        operations.push(
          row.prepareUpdate(item => {
            item.status = 'failed_validation';
            item.lastErrorCode = 'MISSING_DEPENDENCY';
            item.lastErrorMessage = invalid.missingDependencies.join(', ');
          }),
        );
    }
    for (const { row, record } of keep)
      operations.push(
        row.prepareUpdate(item => {
          if (item.status === 'held') item.status = 'pending';
          const base = { ...record.baseRevisions };
          for (const key of record.aggregateKeys) if (revisions[key]) base[key] = revisions[key];
          item.baseRevisionsJson = JSON.stringify(base);
          item.bundleJson = JSON.stringify(record.bundle);
          item.beforeImagesJson = JSON.stringify(record.beforeImages);
        }),
      );
    for (const row of rows)
      operations.push(
        row.prepareUpdate(item => {
          item.status = status;
        }),
      );
    await database.batch(operations);
    return {
      discardedConflictIds: rows.map(row => row.conflictId),
      removedActionIds: [...removed],
      releasedActionIds,
      invalidatedActions,
      updatedSettings: applied.updatedSettings,
      preservedActionIds: active
        .filter(({ record }) => !removed.has(record.actionId))
        .map(({ record }) => record.actionId),
      rebuildAccountIds: [...rebuilds.keys()],
    };
  }
}

export const syncConflictRepository = new SyncConflictRepository();
