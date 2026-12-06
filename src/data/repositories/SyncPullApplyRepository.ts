import { database } from '@/src/data/database/Database';
import SyncOutboxAction from '@/src/data/models/SyncOutboxAction';
import { applySyncEntityBundle } from './applySyncEntityBundle';
import { balanceRebuildIntentRepository } from './BalanceRebuildIntentRepository';
import { prepareSyncConflict, syncConflictRepository } from './SyncConflictRepository';
import {
  readOutboxAction,
  prepareOutboxAcceptanceEffects,
  syncOutboxActions,
  unappliedStatuses,
} from './SyncOutboxRepository';
import {
  collectBundleIds,
  createEmptyEntityIdCollection,
  loadTargetedSyncEntities,
  stageIdempotentAuditLogs,
} from './syncEntityStore';
import {
  loadDuplicateOccurrenceRows,
  stageDuplicateOccurrenceRetirement,
} from './syncOccurrenceRetirement';
import { mergeSyncBundles, selectBundleRoots } from './syncReconcileBundles';
import { workplaceSyncStateRepository } from './WorkplaceSyncStateRepository';
import {
  bundleAggregateKeys,
  formatSyncAggregateKey,
  parseSyncAggregateKey,
  type SyncAggregateKey,
  type SyncOccurrenceResolution,
  type SyncPullEntry,
  type SyncWriteBundle,
} from '@/src/domain/sync/writeBundle';
import { retargetOccurrenceAction } from '@/src/services/planned-payment/plannedOccurrenceConvergence';
import type { SyncOutboxActionRecord } from '@/src/services/sync/outboxContracts';
import type { SyncWorkplaceSettingsPayload } from '@/src/domain/sync/rows';
import type { AccountId, WorkplaceId } from '@/src/types/ids';
import { generator } from '@/src/utils/idGenerator';
import { Q, type Model } from '@nozbe/watermelondb';

function retarget(
  action: SyncOutboxActionRecord,
  resolutions: readonly SyncOccurrenceResolution[],
  revisions: Readonly<Record<string, number>>,
): SyncOutboxActionRecord {
  return resolutions.reduce(
    (current, resolution) =>
      retargetOccurrenceAction(
        current,
        resolution,
        revisions[formatSyncAggregateKey('journal', resolution.canonicalJournalId)],
      ),
    action,
  );
}

function writeRetargeted(row: SyncOutboxAction, action: SyncOutboxActionRecord): void {
  row.primaryAggregateKey = action.primaryAggregateKey;
  row.aggregateKeysJson = JSON.stringify(action.aggregateKeys);
  row.baseRevisionsJson = JSON.stringify(action.baseRevisions);
  row.dependenciesJson = JSON.stringify(action.dependencies);
  row.bundleJson = JSON.stringify(action.bundle);
  row.beforeImagesJson = JSON.stringify(action.beforeImages);
  row.occurrenceClaimsJson = action.occurrenceClaims && JSON.stringify(action.occurrenceClaims);
  row.auditEventsJson = JSON.stringify(action.auditEvents);
}

function retargetChanged(action: SyncOutboxActionRecord, retargeted: SyncOutboxActionRecord) {
  return JSON.stringify(action) !== JSON.stringify(retargeted);
}

export class SyncPullApplyRepository {
  async applyPulledPage(input: {
    workplaceId: WorkplaceId;
    entries: readonly SyncPullEntry[];
    nextSeq: number;
    syncedAt: number;
  }) {
    const { workplaceId, entries, nextSeq, syncedAt } = input;
    let appliedEntryCount = 0;
    let createdConflictCount = 0;
    let updatedSettings: SyncWorkplaceSettingsPayload | null = null;
    const rebuildAccountIds = new Set<AccountId>();
    // Each accepted entry and its checkpoint commit together, so a retry resumes after the last committed entry.
    for (const entry of entries) {
      const result = await database.write(() => this.applyEntry(workplaceId, entry, syncedAt));
      if (!result) continue;
      appliedEntryCount++;
      createdConflictCount += result.createdConflictCount;
      updatedSettings = result.updatedSettings ?? updatedSettings;
      for (const id of result.rebuildAccountIds) rebuildAccountIds.add(id);
    }
    const nextCheckpoint = await database.write(async () => {
      const state = await workplaceSyncStateRepository.findState(workplaceId);
      const at = Math.max(state?.lastAcceptedCheckpoint ?? 0, nextSeq);
      const [prune, prepare] = await Promise.all([
        syncOutboxActions()
          .query(
            Q.where('workplace_id', workplaceId),
            Q.where('status', 'applied'),
            Q.where('server_seq', Q.notEq(null)),
            Q.where('server_seq', Q.lte(at)),
          )
          .fetch(),
        state?.lastAcceptedCheckpoint === at && state.lastSyncedAt === syncedAt
          ? Promise.resolve((): Model[] => [])
          : workplaceSyncStateRepository.prepareAcceptedState(workplaceId, {}, at, {
              lastAcceptedCheckpoint: at,
              lastSyncedAt: syncedAt,
              lastSyncError: null,
              ...(state?.syncPausedReason === 'auth_required' ? { syncPausedReason: null } : {}),
            }),
      ]);
      await database.batch([...prepare(), ...prune.map(row => row.prepareDestroyPermanently())]);
      return at;
    });
    return {
      appliedEntryCount,
      createdConflictCount,
      updatedSettings,
      rebuildAccountIds: [...rebuildAccountIds],
      nextCheckpoint,
    };
  }

  private async applyEntry(workplaceId: WorkplaceId, entry: SyncPullEntry, syncedAt: number) {
    const state = await workplaceSyncStateRepository.findState(workplaceId);
    if ((state?.lastAcceptedCheckpoint ?? 0) >= entry.serverSeq) return null;
    const ids = createEmptyEntityIdCollection();
    collectBundleIds(entry, ids);
    for (const audit of entry.auditLogs) ids.auditIds.add(audit.id);
    const remoteKeys = new Set([
      ...Object.keys(entry.revisions),
      ...bundleAggregateKeys(workplaceId, entry),
    ]);
    const resolutions = entry.occurrenceResolutions.filter(
      resolution => resolution.proposedJournalId !== resolution.canonicalJournalId,
    );
    const [outbox, openRows, loaded, prepareAccepted, duplicateRows, canonicalRevisions] =
      await Promise.all([
        syncOutboxActions()
          .query(
            Q.where('workplace_id', workplaceId),
            Q.or(
              Q.where('status', Q.oneOf(unappliedStatuses)),
              Q.where('action_id', entry.actionId),
              Q.and(Q.where('status', 'applied'), Q.where('server_seq', Q.lte(entry.serverSeq))),
            ),
            Q.sortBy('sequence_num', Q.asc),
          )
          .fetch(),
        syncConflictRepository.openRows(workplaceId).fetch(),
        loadTargetedSyncEntities(workplaceId, ids),
        workplaceSyncStateRepository.prepareAcceptedState(
          workplaceId,
          entry.revisions,
          entry.serverSeq,
          {
            lastAcceptedCheckpoint: entry.serverSeq,
            lastSyncedAt: syncedAt,
            lastSyncError: null,
            ...(state?.syncPausedReason === 'auth_required' ? { syncPausedReason: null } : {}),
          },
        ),
        Promise.all(
          resolutions.map(resolution =>
            loadDuplicateOccurrenceRows(workplaceId, resolution.proposedJournalId),
          ),
        ),
        workplaceSyncStateRepository.getEntityRevisions(
          workplaceId,
          resolutions.map(resolution =>
            formatSyncAggregateKey('journal', resolution.canonicalJournalId),
          ),
        ),
      ]);
    const existing = new Map(openRows.map(row => [row.actionId, row]));
    const ownRow = outbox.find(row => row.actionId === entry.actionId);
    const ownAction = ownRow && readOutboxAction(ownRow);
    const protectedKeys = new Set<SyncAggregateKey>();
    const conflictedKeys = new Set<SyncAggregateKey>();
    const metadataOwners = new Map(
      [...loaded.accountMetaById.values()].map(row => [row.id, row.accountId]),
    );
    const scopeOwners = new Map(
      [...loaded.budgetScopesById.values()].map(row => [row.id, row.budgetId]),
    );
    const pendingOperations: (() => Model[])[] = [];
    const updatedIds: string[] = [];
    let createdConflictCount = 0;

    for (const row of outbox) {
      if (row === ownRow || row.status === 'applied') {
        pendingOperations.push(() => [row.prepareDestroyPermanently()]);
        continue;
      }
      if (row.status === 'failed_validation') continue;
      const before = readOutboxAction(row);
      const action = retarget(before, resolutions, { ...canonicalRevisions, ...entry.revisions });
      const previous = existing.get(row.actionId);
      const protectedForAction = [
        ...action.aggregateKeys,
        ...(previous ? [parseSyncAggregateKey(previous.aggregateKey)] : []),
      ];
      const touched = protectedForAction.filter(key => remoteKeys.has(key));
      for (const key of action.aggregateKeys) protectedKeys.add(key);
      const alreadyBlocked = [...action.aggregateKeys, ...action.dependencies].some(key =>
        conflictedKeys.has(key),
      );
      const conflictKey = previous
        ? parseSyncAggregateKey(previous.aggregateKey)
        : !alreadyBlocked &&
          touched.find(key => (entry.revisions[key] ?? 0) > (action.baseRevisions[key] ?? 0));
      const ownPredecessor = ownAction && ownAction.sequenceNum < action.sequenceNum;
      if (previous) for (const key of protectedForAction) conflictedKeys.add(key);
      if (conflictKey && touched.length && (!ownPredecessor || previous)) {
        for (const key of protectedForAction) conflictedKeys.add(key);
        const allowed = new Set(protectedForAction);
        const accepted = selectBundleRoots(
          workplaceId,
          entry,
          key => allowed.has(key),
          metadataOwners,
          scopeOwners,
        );
        const recorded = previous
          ? (JSON.parse(previous.acceptedStateJson) as SyncWriteBundle)
          : null;
        const alreadyObserved = previous && previous.observedAtSeq >= entry.serverSeq;
        const acceptedState = recorded
          ? alreadyObserved
            ? mergeSyncBundles(accepted, recorded)
            : mergeSyncBundles(recorded, accepted)
          : accepted;
        updatedIds.push(row.actionId);
        if (!previous) createdConflictCount++;
        pendingOperations.push(() => [
          prepareSyncConflict(
            action,
            {
              conflictId: previous?.conflictId ?? generator(),
              aggregateKey: conflictKey,
              conflictReason:
                (previous?.conflictReason as 'revision_mismatch' | undefined) ??
                (accepted.tombstones.length ? 'accepted_deletion' : 'revision_mismatch'),
              proposedBaseRevision: action.baseRevisions[conflictKey] ?? null,
              acceptedRevision: alreadyObserved
                ? previous.acceptedRevision
                : (entry.revisions[conflictKey] ?? previous?.acceptedRevision ?? 0),
              acceptedSeq:
                alreadyObserved || !(conflictKey in entry.revisions)
                  ? (previous?.acceptedSeq ?? entry.serverSeq)
                  : entry.serverSeq,
              acceptedAt: alreadyObserved ? previous.acceptedAt : entry.serverAcceptedAt,
              acceptedByDeviceId: alreadyObserved
                ? (previous.acceptedByDeviceId ?? null)
                : entry.originDeviceId,
              observedAtSeq: Math.max(previous?.observedAtSeq ?? 0, entry.serverSeq),
              acceptedState,
            },
            previous,
          ),
          row.prepareUpdate(item => {
            writeRetargeted(item, action);
            item.status = 'conflicted';
            item.lastErrorCode = 'REVISION_MISMATCH';
          }),
        ]);
      } else if (resolutions.length && retargetChanged(before, action)) {
        updatedIds.push(row.actionId);
        pendingOperations.push(() => [row.prepareUpdate(item => writeRetargeted(item, action))]);
      }
    }
    const prepareFollowUps = await prepareOutboxAcceptanceEffects(
      workplaceId,
      ownAction
        ? [{ action: ownAction, serverSeq: entry.serverSeq, revisions: entry.revisions }]
        : [],
      updatedIds,
    );
    const bundle = selectBundleRoots(
      workplaceId,
      entry,
      key => !protectedKeys.has(key),
      metadataOwners,
      scopeOwners,
    );
    const rebuilds = new Map<AccountId, number>();
    const rebuild = (accountId: AccountId, date: number) =>
      rebuilds.set(accountId, Math.min(date, rebuilds.get(accountId) ?? date));
    for (const tx of bundle.entities.transactions ?? []) {
      rebuild(tx.accountId, tx.transactionDate);
      const before = loaded.txById.get(tx.id);
      if (before) rebuild(before.accountId, before.transactionDate);
    }
    for (const rows of duplicateRows)
      for (const tx of rows.transactions) rebuild(tx.accountId, tx.transactionDate);
    const prepareRebuilds = await balanceRebuildIntentRepository.prepareUpserts(
      [...rebuilds].map(([accountId, fromDate]) => ({ workplaceId, accountId, fromDate })),
    );

    const applied = applySyncEntityBundle({ workplaceId, bundle, loaded });
    const operations = [...applied.ops];
    const staged = new Set(operations.map(row => `${row.table}:${row.id}`));
    const isUnstaged = (row: Model) => !staged.has(`${row.table}:${row.id}`);
    resolutions.forEach((resolution, index) => {
      const rows = duplicateRows[index];
      stageDuplicateOccurrenceRetirement({
        duplicateJournalId: resolution.proposedJournalId,
        canonicalJournalId: resolution.canonicalJournalId,
        retiredAt: entry.serverAcceptedAt,
        rows: {
          journal: rows.journal && isUnstaged(rows.journal) ? rows.journal : undefined,
          transactions: rows.transactions.filter(isUnstaged),
          openItems: rows.openItems.filter(isUnstaged),
          settlementAllocations: rows.settlementAllocations.filter(isUnstaged),
          inboxRecords: rows.inboxRecords.filter(isUnstaged),
        },
        stageOp: (_table, _id, row) => {
          operations.push(row);
          staged.add(`${row.table}:${row.id}`);
        },
        onRebuildAccount: () => {},
      });
    });
    stageIdempotentAuditLogs(
      workplaceId,
      entry.auditLogs,
      loaded.existingAuditIds,
      (_table, _id, row) => operations.push(row),
    );
    await database.batch([
      ...operations,
      ...pendingOperations.flatMap(prepare => prepare()),
      ...prepareFollowUps(),
      ...prepareRebuilds(),
      ...prepareAccepted(),
    ]);
    return {
      createdConflictCount,
      updatedSettings: applied.updatedSettings,
      rebuildAccountIds: [...rebuilds.keys()],
    };
  }
}

export const syncPullApplyRepository = new SyncPullApplyRepository();
