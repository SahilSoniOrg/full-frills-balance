import { database } from '@/src/data/database/Database';
import SyncOutboxAction from '@/src/data/models/SyncOutboxAction';
import {
  applySyncRecords,
  prepareMissingAuditLogs,
} from '@/src/data/repositories/applySyncEntityBundle';
import { balanceRebuildIntentRepository } from '@/src/data/repositories/BalanceRebuildIntentRepository';
import { batchPreparedModels } from '@/src/data/repositories/persistBatch';
import {
  conflictRowId,
  prepareOpenConflict,
  syncConflictRepository,
} from '@/src/data/repositories/SyncConflictRepository';
import {
  readOutboxAction,
  syncOutboxActions,
  unappliedStatuses,
} from '@/src/data/repositories/SyncOutboxRepository';
import {
  addRecordKey,
  emptySyncLoadRequest,
  loadSyncRecords,
} from '@/src/data/repositories/syncEntityStore';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import type { SyncAuditEventPayload, SyncRecordKey } from '@/src/domain/sync/keys';
import type { SyncRecord } from '@/src/domain/sync/recordCodec';
import type { SyncWorkplaceSettingsPayload } from '@/src/domain/sync/records';
import type { WorkplaceId } from '@/src/types/ids';
import { Q, type Model } from '@nozbe/watermelondb';

export class SyncPullApplyRepository {
  async applyPulledPage(input: {
    workplaceId: WorkplaceId;
    records: readonly SyncRecord[];
    auditEvents: readonly SyncAuditEventPayload[];
    checkpoint: number;
    syncedAt: number;
  }) {
    const { workplaceId, records, auditEvents, checkpoint, syncedAt } = input;
    return database.write(async () => {
      const state = await workplaceSyncStateRepository.findState(workplaceId);
      if (!state?.cloudWorkplaceId) {
        return {
          appliedRecordCount: 0,
          appliedAuditCount: 0,
          conflictCount: 0,
          updatedSettings: null as SyncWorkplaceSettingsPayload | null,
          rebuildAccountIds: [],
          nextCheckpoint: state?.lastAcceptedCheckpoint ?? 0,
        };
      }

      const cursor = state.lastAcceptedCheckpoint;
      const incomingRecords = records.filter(record => record.serverSeq > cursor);
      const incomingAudits = auditEvents.filter(event => (event.serverSeq ?? 0) > cursor);
      const nextCheckpoint = Math.max(cursor, checkpoint);
      const request = emptySyncLoadRequest();
      for (const record of incomingRecords) addRecordKey(request, record.recordKey);
      request.auditIds.push(...incomingAudits.map(event => event.id));
      const loaded = await loadSyncRecords(workplaceId, request);

      const outboxRows = await syncOutboxActions()
        .query(
          Q.where('workplace_id', workplaceId),
          Q.where('status', Q.oneOf(unappliedStatuses)),
          Q.sortBy('sequence_num', Q.asc),
        )
        .fetch();
      const writersByKey = new Map<
        SyncRecordKey,
        {
          row: SyncOutboxAction;
          action: ReturnType<typeof readOutboxAction>;
          write: ReturnType<typeof readOutboxAction>['writes'][number];
        }
      >();
      for (const row of outboxRows) {
        const action = readOutboxAction(row);
        for (const write of action.writes) {
          if (!writersByKey.has(write.recordKey) && action.status !== 'applied') {
            writersByKey.set(write.recordKey, { row, action, write });
          }
        }
      }
      const existingConflicts = new Map(
        (await syncConflictRepository.openRows(workplaceId).fetch()).map(row => [row.id, row]),
      );
      const revisions: Record<string, number> = {};
      const conflictedRows = new Map<string, SyncOutboxAction>();
      const applyRecords: {
        recordKey: SyncRecordKey;
        deleted: boolean;
        payload: SyncRecord['payload'];
      }[] = [];
      const operations: Model[] = [];
      let conflictCount = 0;
      for (const record of incomingRecords) {
        revisions[record.recordKey] = record.revision;
        const writer = writersByKey.get(record.recordKey);
        if (!writer || writer.write.baseRevision === record.revision) {
          applyRecords.push({
            recordKey: record.recordKey,
            deleted: record.deleted,
            payload: record.payload,
          });
          continue;
        }
        const isInFlightPushEcho =
          writer.action.status === 'in_flight' &&
          record.revision === (writer.write.baseRevision ?? 0) + 1 &&
          writer.write.deleted === record.deleted &&
          (record.deleted ||
            JSON.stringify(writer.write.payload) === JSON.stringify(record.payload));
        applyRecords.push({
          recordKey: record.recordKey,
          deleted: record.deleted,
          payload: record.payload,
        });
        if (isInFlightPushEcho) continue;
        const id = conflictRowId(workplaceId, writer.action.actionId, record.recordKey);
        conflictedRows.set(writer.row.id, writer.row);
        conflictCount += 1;
        operations.push(
          prepareOpenConflict({
            workplaceId,
            actionId: writer.action.actionId,
            recordKey: record.recordKey,
            conflictReason: record.deleted ? 'accepted_deletion' : 'revision_mismatch',
            proposal: {
              acceptedRevision: record.revision,
              acceptedSeq: record.serverSeq,
              acceptedDeleted: record.deleted,
              acceptedPayload: record.deleted ? null : record.payload,
              proposedBaseRevision: writer.write.baseRevision,
            },
            proposed: { deleted: writer.write.deleted, payload: writer.write.payload },
            existing: existingConflicts.get(id),
          }),
        );
      }
      for (const row of conflictedRows.values())
        operations.push(
          row.prepareUpdate(item => {
            item.status = 'conflicted';
            item.nextRetryAt = undefined;
          }),
        );

      const applied = applySyncRecords({ workplaceId, records: applyRecords, loaded });
      const auditOps = prepareMissingAuditLogs(workplaceId, incomingAudits, loaded.auditsById);
      const maxServerSeq = Math.max(
        0,
        ...incomingRecords.map(record => record.serverSeq),
        ...incomingAudits.map(event => event.serverSeq ?? 0),
      );
      const prepareState = await workplaceSyncStateRepository.prepareAcceptedState(
        workplaceId,
        revisions,
        maxServerSeq,
        {
          lastAcceptedCheckpoint: nextCheckpoint,
          lastSyncedAt: syncedAt,
          lastSyncError: null,
          ...(state.syncPausedReason === 'auth_required' ? { syncPausedReason: null } : {}),
        },
      );
      const prune = await database
        .get<SyncOutboxAction>('sync_outbox_actions')
        .query(
          Q.where('workplace_id', workplaceId),
          Q.where('status', 'applied'),
          Q.where('server_seq', Q.notEq(null)),
          Q.where('server_seq', Q.lte(nextCheckpoint)),
        )
        .fetch();
      const prepareRebuilds = await balanceRebuildIntentRepository.prepareUpserts(applied.rebuilds);
      await batchPreparedModels([
        ...operations,
        ...applied.ops,
        ...auditOps,
        ...prepareState(),
        ...prepareRebuilds(),
        ...prune.map(row => row.prepareDestroyPermanently()),
      ]);
      return {
        appliedRecordCount: applyRecords.length,
        appliedAuditCount: incomingAudits.length,
        conflictCount,
        updatedSettings: applied.updatedSettings,
        rebuildAccountIds: applied.rebuilds.map(rebuild => rebuild.accountId),
        nextCheckpoint,
      };
    });
  }
}

export const syncPullApplyRepository = new SyncPullApplyRepository();
