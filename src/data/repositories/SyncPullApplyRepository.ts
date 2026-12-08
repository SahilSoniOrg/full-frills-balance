import { database } from '@/src/data/database/Database';
import {
  applySyncRecords,
  prepareMissingAuditLogs,
} from '@/src/data/repositories/applySyncEntityBundle';
import { balanceRebuildIntentRepository } from '@/src/data/repositories/BalanceRebuildIntentRepository';
import { batchPreparedModels } from '@/src/data/repositories/persistBatch';
import {
  syncConflictRepository,
  prepareOpenConflict,
  conflictRowId,
} from '@/src/data/repositories/SyncConflictRepository';
import {
  readOutboxAction,
  serializeOutboxActionPayload,
  syncOutboxActions,
  unappliedStatuses,
} from '@/src/data/repositories/SyncOutboxRepository';
import {
  addRecordKey,
  emptySyncLoadRequest,
  loadSyncRecords,
} from '@/src/data/repositories/syncEntityStore';
import {
  convergePlannedOccurrence,
  reconcileNextOccurrence,
} from '@/src/domain/sync/occurrenceConvergence';
import {
  encodePlannedPaymentRecord,
  recordWrite,
} from '@/src/data/repositories/syncAggregateRecords';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import type { SyncPullEntry, SyncRecordWrite } from '@/src/domain/sync/actions';
import { formatRecordKey, splitRecordKey, type SyncRecordKey } from '@/src/domain/sync/keys';
import type { SyncRecordPayload } from '@/src/domain/sync/recordCodec';
import type {
  SyncJournalPayload,
  SyncPlannedPaymentPayload,
  SyncWorkplaceSettingsPayload,
} from '@/src/domain/sync/records';
import type { SyncOutboxActionRecord } from '@/src/domain/sync/outboxState';
import type { AccountId, WorkplaceId } from '@/src/types/ids';
import { Q, type Model } from '@nozbe/watermelondb';

export class SyncPullApplyRepository {
  async applyPulledPage(input: {
    workplaceId: WorkplaceId;
    entries: readonly SyncPullEntry[];
    checkpoint: number;
    syncedAt: number;
    expectedIncarnationId?: string | null;
  }) {
    const { workplaceId, entries, checkpoint, syncedAt, expectedIncarnationId } = input;
    return database.write(async () => {
      const state = await workplaceSyncStateRepository.findState(workplaceId);
      if (
        !state?.cloudWorkplaceId ||
        (expectedIncarnationId !== undefined && state.cloudIncarnationId !== expectedIncarnationId)
      ) {
        const rebuildAccountIds: AccountId[] = [];
        return {
          appliedEntryCount: 0,
          createdConflictCount: 0,
          updatedSettings: null as SyncWorkplaceSettingsPayload | null,
          rebuildAccountIds,
          nextCheckpoint: state?.lastAcceptedCheckpoint ?? 0,
          staleIncarnation: true as const,
        };
      }
      const cursor = state.lastAcceptedCheckpoint;
      const pending = entries.filter(entry => entry.serverSeq > cursor);
      const nextCheckpoint = Math.max(cursor, checkpoint);
      if (!pending.length && nextCheckpoint === cursor) {
        const rebuildAccountIds: AccountId[] = [];
        return {
          appliedEntryCount: 0,
          createdConflictCount: 0,
          updatedSettings: null as SyncWorkplaceSettingsPayload | null,
          rebuildAccountIds,
          nextCheckpoint: cursor,
          staleIncarnation: false as const,
        };
      }
      const outboxRows = await syncOutboxActions()
        .query(
          Q.where('workplace_id', workplaceId),
          Q.where('status', Q.oneOf(unappliedStatuses)),
          Q.sortBy('sequence_num', Q.asc),
        )
        .fetch();
      const openConflicts = await syncConflictRepository.openRows(workplaceId).fetch();
      const existingConflicts = new Map(openConflicts.map(row => [row.id, row]));
      const request = emptySyncLoadRequest();
      for (const entry of pending) {
        for (const write of entry.writes) addRecordKey(request, write.recordKey);
        request.auditIds.push(...entry.auditEvents.map(event => event.id));
      }
      const loaded = await loadSyncRecords(workplaceId, request);
      const revisions: Record<string, number> = {};
      const ops: Model[] = [];
      const applyByKey = new Map<
        string,
        { recordKey: SyncRecordKey; deleted: boolean; payload: SyncRecordPayload | null }
      >();
      const audits: SyncPullEntry['auditEvents'] = [];
      let createdConflictCount = 0;
      const destroyed = new Set<string>();
      const held = new Set<string>();
      const outboxUpdates = new Map<
        string,
        {
          row: (typeof outboxRows)[number];
          status: 'pending' | 'held' | 'conflicted';
          lastErrorCode?: string;
          actionPayloadJson?: string;
        }
      >();
      const conflictProposals = new Map<string, Parameters<typeof prepareOpenConflict>[0]>();

      for (const entry of pending) {
        for (const write of entry.writes) {
          revisions[write.recordKey] = Math.max(revisions[write.recordKey] ?? 0, write.revision);
        }
        const own = outboxRows.find(row => row.actionId === entry.actionId);
        if (own && !destroyed.has(own.id)) {
          destroyed.add(own.id);
          ops.push(own.prepareDestroyPermanently());
        }
        const applyWrites = entry.writes.map(write => ({ ...write }));
        for (const row of outboxRows) {
          if (row === own || destroyed.has(row.id)) continue;
          const action = readOutboxAction(row);
          const overlaps = action.writes.filter(write =>
            applyWrites.some(incoming => incoming.recordKey === write.recordKey),
          );
          if (!overlaps.length) continue;
          const converged = overlaps.every(write => {
            const incoming = applyWrites.find(item => item.recordKey === write.recordKey);
            return incoming ? converges(action, write, incoming) : false;
          });
          if (converged && action.lastErrorCode !== 'occurrence_converged') {
            const writes = action.writes.flatMap(write => {
              const incoming = applyWrites.find(item => item.recordKey === write.recordKey);
              if (!incoming) return [write];
              const accepted = journalFrom(incoming.payload, incoming.deleted);
              const proposed = journalFrom(write.payload, write.deleted);
              if (!accepted || !proposed) return [write];
              const decision = convergePlannedOccurrence(accepted, proposed);
              if (decision.kind !== 'converged' || decision.redundant) return [];
              const merged = recordWrite(
                write.recordKey,
                false,
                decision.payload,
                incoming.revision,
              );
              const index = applyWrites.findIndex(item => item.recordKey === write.recordKey);
              if (index >= 0) {
                applyWrites[index] = {
                  ...applyWrites[index],
                  deleted: false,
                  payload: decision.payload,
                  revision: incoming.revision,
                };
              }
              const planId = decision.payload.plannedPaymentId;
              const plan = planId ? loaded.plans.get(planId) : undefined;
              if (plan && planId) {
                const cursorNext = reconcileNextOccurrence({
                  durableNextOccurrence: plan.nextOccurrence,
                  acceptedNextOccurrence: planNext(entry, planId),
                  proposedNextOccurrence: planNextFromWrites(action.writes, planId),
                });
                if (cursorNext !== plan.nextOccurrence) {
                  const payload = encodePlannedPaymentRecord(plan, cursorNext);
                  const key = formatRecordKey('planned_payment', planId);
                  applyWrites.push({
                    recordKey: key,
                    revision: incoming.revision,
                    deleted: false,
                    payload,
                  });
                  return [merged, recordWrite(key, false, payload, null)];
                }
              }
              return [merged];
            });
            if (!writes.length && !action.auditEvents.length) {
              destroyed.add(row.id);
              ops.push(row.prepareDestroyPermanently());
            } else {
              outboxUpdates.set(row.id, {
                row,
                status: 'pending',
                lastErrorCode: 'occurrence_converged',
                actionPayloadJson: serializeOutboxActionPayload({
                  writes,
                  dependencies: action.dependencies,
                }),
              });
            }
            continue;
          }
          const errorCode = overlaps.some(write => {
            const incoming = applyWrites.find(candidate => candidate.recordKey === write.recordKey);
            const accepted = incoming && journalFrom(incoming.payload, incoming.deleted);
            const proposed = journalFrom(write.payload, write.deleted);
            return (
              accepted &&
              proposed &&
              convergePlannedOccurrence(accepted, proposed).kind === 'diverged'
            );
          })
            ? 'planned_occurrence_diverged'
            : 'revision_mismatch';
          outboxUpdates.set(row.id, { row, status: 'conflicted', lastErrorCode: errorCode });
          for (const write of overlaps) {
            const incoming = applyWrites.find(item => item.recordKey === write.recordKey);
            if (!incoming) continue;
            const accepted = journalFrom(incoming.payload, incoming.deleted);
            const proposed = journalFrom(write.payload, write.deleted);
            const diverged =
              accepted &&
              proposed &&
              convergePlannedOccurrence(accepted, proposed).kind === 'diverged';
            const id = conflictRowId(workplaceId, action.actionId, write.recordKey);
            if (!conflictProposals.has(id) && !existingConflicts.has(id)) {
              createdConflictCount += 1;
            }
            conflictProposals.set(id, {
              workplaceId,
              actionId: action.actionId,
              recordKey: write.recordKey,
              conflictReason: diverged
                ? 'planned_occurrence_diverged'
                : incoming.deleted
                  ? 'accepted_deletion'
                  : 'revision_mismatch',
              proposal: {
                acceptedRevision: incoming.revision,
                acceptedSeq: entry.serverSeq,
                acceptedDeleted: incoming.deleted,
                acceptedPayload: incoming.deleted ? null : incoming.payload,
                proposedBaseRevision: write.baseRevision,
              },
              proposed: { deleted: write.deleted, payload: write.payload },
              existing: existingConflicts.get(id),
            });
            for (const dependent of outboxRows) {
              if (dependent.id === row.id || destroyed.has(dependent.id) || held.has(dependent.id))
                continue;
              const other = readOutboxAction(dependent);
              if (other.status === 'pending' && other.dependencies.includes(write.recordKey)) {
                held.add(dependent.id);
                if (outboxUpdates.get(dependent.id)?.status !== 'conflicted') {
                  outboxUpdates.set(dependent.id, { row: dependent, status: 'held' });
                }
              }
            }
          }
        }
        for (const write of applyWrites) {
          applyByKey.set(write.recordKey, {
            recordKey: write.recordKey,
            deleted: write.deleted,
            payload: write.payload,
          });
        }
        audits.push(...entry.auditEvents);
      }
      for (const update of outboxUpdates.values()) {
        ops.push(
          update.row.prepareUpdate(item => {
            item.status = update.status;
            item.lastErrorCode = update.lastErrorCode;
            if (update.actionPayloadJson) item.actionPayloadJson = update.actionPayloadJson;
          }),
        );
      }
      for (const proposal of conflictProposals.values()) {
        ops.push(prepareOpenConflict(proposal));
      }
      const applied = applySyncRecords({ workplaceId, records: [...applyByKey.values()], loaded });
      ops.push(...applied.ops, ...prepareMissingAuditLogs(workplaceId, audits, loaded.auditsById));
      const updatedSettings = applied.updatedSettings;
      const rebuilds = new Map(
        applied.rebuilds.map(rebuild => [rebuild.accountId, rebuild.fromDate]),
      );

      const prepareState = await workplaceSyncStateRepository.prepareAcceptedState(
        workplaceId,
        revisions,
        nextCheckpoint,
        {
          lastAcceptedCheckpoint: nextCheckpoint,
          lastSyncedAt: syncedAt,
          lastSyncError: null,
          ...(state?.syncPausedReason === 'auth_required' ? { syncPausedReason: null } : {}),
        },
      );
      const prune = await syncOutboxActions()
        .query(
          Q.where('workplace_id', workplaceId),
          Q.where('status', 'applied'),
          Q.where('server_seq', Q.notEq(null)),
          Q.where('server_seq', Q.lte(nextCheckpoint)),
        )
        .fetch();
      const prepareRebuilds = await balanceRebuildIntentRepository.prepareUpserts(
        [...rebuilds].map(([accountId, fromDate]) => ({
          workplaceId,
          accountId,
          fromDate,
        })),
      );
      await batchPreparedModels([
        ...ops,
        ...prepareState(),
        ...prepareRebuilds(),
        ...prune.filter(row => !destroyed.has(row.id)).map(row => row.prepareDestroyPermanently()),
      ]);
      return {
        appliedEntryCount: pending.length,
        createdConflictCount,
        updatedSettings,
        rebuildAccountIds: [...rebuilds.keys()],
        nextCheckpoint,
        staleIncarnation: false as const,
      };
    });
  }
}

function journalFrom(
  payload: SyncRecordPayload | null,
  deleted: boolean,
): SyncJournalPayload | null {
  if (deleted || !payload || !('plannedPaymentId' in payload) || !payload.plannedPaymentId) {
    return null;
  }
  return payload as SyncJournalPayload;
}

function converges(
  action: SyncOutboxActionRecord,
  local: SyncRecordWrite,
  incoming: SyncPullEntry['writes'][number],
): boolean {
  if (action.lastErrorCode === 'occurrence_converged') return false;
  const accepted = journalFrom(incoming.payload, incoming.deleted);
  const proposed = journalFrom(local.payload, local.deleted);
  if (!accepted || !proposed) return false;
  return convergePlannedOccurrence(accepted, proposed).kind === 'converged';
}

function planNext(entry: SyncPullEntry, planId: string): number | undefined {
  const write = entry.writes.find(item => {
    const parts = splitRecordKey(item.recordKey);
    return parts.entityType === 'planned_payment' && parts.entityId === planId;
  });
  return write && !write.deleted
    ? (write.payload as SyncPlannedPaymentPayload).nextOccurrence
    : undefined;
}

function planNextFromWrites(
  writes: readonly SyncRecordWrite[],
  planId: string,
): number | undefined {
  const write = writes.find(item => {
    const parts = splitRecordKey(item.recordKey);
    return parts.entityType === 'planned_payment' && parts.entityId === planId;
  });
  return write && !write.deleted
    ? (write.payload as SyncPlannedPaymentPayload).nextOccurrence
    : undefined;
}

export const syncPullApplyRepository = new SyncPullApplyRepository();
