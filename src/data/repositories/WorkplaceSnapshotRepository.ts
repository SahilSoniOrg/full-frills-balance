import { database } from '@/src/data/database/Database';
import SyncOutboxAction from '@/src/data/models/SyncOutboxAction';
import Workplace from '@/src/data/models/Workplace';
import WorkplaceSyncState from '@/src/data/models/WorkplaceSyncState';
import { applySyncRecords } from '@/src/data/repositories/applySyncEntityBundle';
import { balanceRebuildIntentRepository } from '@/src/data/repositories/BalanceRebuildIntentRepository';
import { batchPreparedModels } from '@/src/data/repositories/persistBatch';
import { syncConflictRepository } from '@/src/data/repositories/SyncConflictRepository';
import {
  encodeAccountMatcherRecord,
  encodeAccountRecord,
  encodeAuditLogRecord,
  encodeBudgetRecord,
  encodeJournalRecord,
  encodeOpenItemRecord,
  encodePersonAccountRecord,
  encodePersonRecord,
  encodePlannedPaymentRecord,
  encodeSettlementRecord,
  encodeWorkplaceRecord,
  encodeWorkplaceSettingsRecord,
  isSyncedAuditEntityType,
} from '@/src/data/repositories/syncEntities';
import {
  emptyLoadedSyncRecords,
  loadAllWorkplaceEntities,
} from '@/src/data/repositories/syncEntityStore';
import {
  parseWorkplaceSettingsRow,
  settingsSnapshot,
} from '@/src/data/repositories/workplaceSettingsRow';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { formatRecordKey, splitRecordKey, type SyncRecordKey } from '@/src/domain/sync/keys';
import {
  isSyncPausedReason,
  type SyncMode,
  type SyncPausedReason,
} from '@/src/domain/sync/outboxState';
import type { SyncRecord } from '@/src/domain/sync/recordCodec';
import { SyncError } from '@/src/domain/sync/wire';
import type { SyncWorkplaceSnapshot } from '@/src/services/import/validateSyncSnapshot';
import { WORKPLACE_DATA_TABLES } from '@/src/services/workplace/workplaceDataTables';
import type { AccountId, WorkplaceId } from '@/src/types/ids';
import { generator } from '@/src/utils/idGenerator';
import { Q, type Model } from '@nozbe/watermelondb';

export interface LocalWorkplaceSummary {
  workplaceId: WorkplaceId;
  name: string;
  icon: string;
  defaultCurrencyCode: string;
  cloudWorkplaceId: string | null;
  hasPendingPublish?: boolean;
  syncMode: SyncMode;
  lastAcceptedCheckpoint: number;
  lastSyncedAt: number | null;
  lastSyncError: string | null;
  syncPausedReason: SyncPausedReason;
  cloudDeletionExpiresAt: number | null;
}

function publishedRecord(recordKey: SyncRecordKey, payload: SyncRecord['payload']): SyncRecord {
  const { entityType } = splitRecordKey(recordKey);
  return {
    entityType,
    recordKey,
    revision: 1,
    serverSeq: 1,
    deleted: false,
    payload,
  } as SyncRecord;
}

interface BeginLocalPublishResult {
  pendingPublishId: string;
  isRetry: boolean;
  snapshot: SyncWorkplaceSnapshot;
}

export class WorkplaceSnapshotRepository {
  async listLocalWorkplacesWithSyncState(): Promise<LocalWorkplaceSummary[]> {
    const [workplaces, syncStates] = await Promise.all([
      database.get<Workplace>('workplaces').query().fetch(),
      database.get<WorkplaceSyncState>('workplace_sync_states').query().fetch(),
    ]);
    const stateByWorkplace = new Map(syncStates.map(row => [row.workplaceId, row]));
    return workplaces.map(wp => {
      const state = stateByWorkplace.get(wp.id);
      const rawPausedReason = state?.syncPausedReason;
      return {
        workplaceId: wp.id,
        name: wp.name,
        icon: wp.icon || 'briefcase',
        defaultCurrencyCode: wp.defaultCurrencyCode,
        cloudWorkplaceId: state?.cloudWorkplaceId ?? null,
        hasPendingPublish: Boolean(state?.pendingPublishId),
        syncMode: state?.syncMode === 'automatic' ? 'automatic' : 'off',
        lastAcceptedCheckpoint: state?.lastAcceptedCheckpoint ?? 0,
        lastSyncedAt: state?.lastSyncedAt ?? null,
        lastSyncError: state?.lastSyncError ?? null,
        syncPausedReason: isSyncPausedReason(rawPausedReason) ? rawPausedReason : null,
        cloudDeletionExpiresAt: state?.cloudDeletionExpiresAt ?? null,
      };
    });
  }

  async existsLocally(workplaceId: WorkplaceId): Promise<boolean> {
    const rows = await database
      .get<Workplace>('workplaces')
      .query(Q.where('id', workplaceId))
      .fetch();
    return rows.length > 0;
  }

  async beginLocalPublishSnapshot(workplaceId: WorkplaceId): Promise<BeginLocalPublishResult> {
    return database.write(async () => {
      if (!(await this.existsLocally(workplaceId))) {
        throw new Error(`Local Workplace not found: ${workplaceId}`);
      }
      const existingState = await workplaceSyncStateRepository.findState(workplaceId);
      if (existingState?.cloudWorkplaceId) {
        throw new SyncError(
          'already_published',
          `Workplace "${workplaceId}" is already published to cloud sync`,
        );
      }

      const snapshot = await this.readSnapshotData(workplaceId);
      const isRetry = existingState?.hasPendingPublish ?? false;
      const pendingPublishId = isRetry ? await this.findPendingPublishId(workplaceId) : generator();
      const prepared = await workplaceSyncStateRepository.prepareBeginPendingPublish(
        workplaceId,
        pendingPublishId,
      );
      await batchPreparedModels([...prepared.prepareRevisionOps(), prepared.prepareStateOp()]);
      return { pendingPublishId, isRetry, snapshot };
    });
  }

  private async findPendingPublishId(workplaceId: WorkplaceId): Promise<string> {
    const row = (
      await database
        .get<WorkplaceSyncState>('workplace_sync_states')
        .query(Q.where('workplace_id', workplaceId))
        .fetch()
    )[0];
    if (!row?.pendingPublishId) throw new Error('Pending publish id disappeared');
    return row.pendingPublishId;
  }

  /**
   * Clears the lightweight pending publish identity after an interrupted request.
   */
  async abortPendingPublish(workplaceId: WorkplaceId, pendingPublishId: string): Promise<void> {
    await database.write(async () => {
      const prepared = await workplaceSyncStateRepository.prepareAbortPendingPublishState(
        workplaceId,
        pendingPublishId,
      );
      if (!prepared) return;
      await batchPreparedModels([prepared.prepareStateOp()]);
    });
  }

  private async readSnapshotData(workplaceId: WorkplaceId): Promise<SyncWorkplaceSnapshot> {
    const loaded = await loadAllWorkplaceEntities(workplaceId);
    if (!loaded.workplace) throw new Error(`Local Workplace not found: ${workplaceId}`);
    const workplaceRow = loaded.workplace;
    const records: SyncRecord[] = [
      publishedRecord(
        formatRecordKey('workplace', workplaceRow.id),
        encodeWorkplaceRecord(workplaceRow),
      ),
      publishedRecord(
        formatRecordKey('workplace_settings', workplaceId),
        encodeWorkplaceSettingsRecord(
          workplaceId,
          parseWorkplaceSettingsRow(workplaceRow, settingsSnapshot(workplaceId)),
        ),
      ),
    ];
    for (const account of loaded.accounts.values()) {
      records.push(
        publishedRecord(
          formatRecordKey('account', account.id),
          encodeAccountRecord(account, loaded.metadataByAccount.get(account.id)?.[0] ?? null),
        ),
      );
    }
    for (const matcher of loaded.matchers.values()) {
      records.push(
        publishedRecord(
          formatRecordKey('account_matcher', matcher.id),
          encodeAccountMatcherRecord(matcher),
        ),
      );
    }
    for (const budget of loaded.budgets.values()) {
      records.push(
        publishedRecord(
          formatRecordKey('budget', budget.id),
          encodeBudgetRecord(budget, loaded.scopesByBudget.get(budget.id) ?? []),
        ),
      );
    }
    for (const plan of loaded.plans.values()) {
      records.push(
        publishedRecord(
          formatRecordKey('planned_payment', plan.id),
          encodePlannedPaymentRecord(plan),
        ),
      );
    }
    for (const journal of loaded.journals.values()) {
      records.push(
        publishedRecord(
          formatRecordKey('journal', journal.id),
          encodeJournalRecord(
            journal,
            loaded.transactionsByJournal.get(journal.id) ?? [],
            loaded.metadataByJournal.get(journal.id)?.[0] ?? null,
          ),
        ),
      );
    }
    for (const person of loaded.people.values()) {
      records.push(
        publishedRecord(formatRecordKey('person', person.id), encodePersonRecord(person)),
      );
    }
    for (const link of loaded.personAccounts.values()) {
      records.push(
        publishedRecord(
          formatRecordKey('person_account', link.id),
          encodePersonAccountRecord(link),
        ),
      );
    }
    for (const item of loaded.openItems.values()) {
      records.push(
        publishedRecord(formatRecordKey('open_item', item.id), encodeOpenItemRecord(item)),
      );
    }
    for (const allocation of loaded.settlements.values()) {
      records.push(
        publishedRecord(
          formatRecordKey('settlement_allocation', allocation.id),
          encodeSettlementRecord(allocation),
        ),
      );
    }
    for (const audit of loaded.auditsById.values()) {
      if (!isSyncedAuditEntityType(String(audit.entityType))) continue;
      records.push(
        publishedRecord(formatRecordKey('audit_log', audit.id), encodeAuditLogRecord(audit)),
      );
    }
    return { records };
  }

  async commitPublishedWorkplaceState(
    workplaceId: WorkplaceId,
    params: {
      pendingPublishId: string;
      recordKeys: readonly SyncRecordKey[];
      checkpoint: number;
      serverAcceptedAt: number;
    },
  ): Promise<boolean> {
    const committed = await database.write(async () => {
      if (!(await this.existsLocally(workplaceId))) return false;
      const revisions = Object.fromEntries(params.recordKeys.map(key => [key, 1]));
      const prepared = await workplaceSyncStateRepository.prepareCommitPublishedState(
        workplaceId,
        { pendingPublishId: params.pendingPublishId },
        revisions,
        params.checkpoint,
        params.checkpoint,
        {
          syncMode: 'automatic',
          lastSyncedAt: params.serverAcceptedAt,
          lastSyncError: null,
          syncPausedReason: null,
          cloudDeletionExpiresAt: null,
        },
      );
      if (prepared.status !== 'ready') return false;
      const [outbox, destroyConflicts] = await Promise.all([
        database
          .get<SyncOutboxAction>('sync_outbox_actions')
          .query(Q.where('workplace_id', workplaceId))
          .fetch(),
        syncConflictRepository.prepareDestroyWorkplaceConflicts(workplaceId),
      ]);
      await batchPreparedModels([
        ...prepared.prepareRevisionOps(),
        ...destroyConflicts,
        ...outbox.map(row => row.prepareDestroyPermanently()),
        prepared.prepareStateOp(),
      ]);
      return true;
    });
    if (committed) workplaceSyncStateRepository.notifyCloudLinked(workplaceId);
    return committed;
  }

  async commitDownloadedWorkplaceSnapshot(
    snapshot: SyncWorkplaceSnapshot,
    params: {
      cloudWorkplaceId: string;
      checkpoint: number;
      serverAcceptedAt: number;
    },
  ): Promise<{ workplaceId: WorkplaceId; accounts: { id: AccountId; name: string }[] }> {
    const workplace = snapshot.records.find(record => record.entityType === 'workplace');
    if (!workplace || workplace.entityType !== 'workplace' || !workplace.payload) {
      throw new Error('Snapshot is missing its workplace record');
    }
    const workplaceId = workplace.payload.id;
    await database.write(async () => {
      const existing = await database
        .get<Workplace>('workplaces')
        .query(Q.where('id', workplaceId))
        .fetch();
      if (existing.length > 0) {
        throw new SyncError(
          'already_local',
          `Workplace "${workplaceId}" already exists on this device`,
        );
      }
      const stray: Model[] = [];
      for (const { table } of WORKPLACE_DATA_TABLES) {
        stray.push(
          ...(
            await database.get<Model>(table).query(Q.where('workplace_id', workplaceId)).fetch()
          ).map(row => row.prepareDestroyPermanently()),
        );
      }
      if (stray.length) await batchPreparedModels(stray);
      const body = snapshot.records.filter(
        record => record.entityType !== 'workplace' && record.entityType !== 'workplace_settings',
      );
      const shellRecords = snapshot.records.filter(
        record => record.entityType === 'workplace' || record.entityType === 'workplace_settings',
      );
      const applied = applySyncRecords({
        workplaceId,
        records: body.map(record => ({
          recordKey: record.recordKey,
          deleted: record.deleted,
          payload: record.payload,
          actingUserId: record.actingUserId,
          originDeviceId: record.originDeviceId,
        })),
        loaded: emptyLoadedSyncRecords(),
        createWorkplaceIfMissing: false,
      });
      const shell = applySyncRecords({
        workplaceId,
        records: shellRecords.map(record => ({
          recordKey: record.recordKey,
          deleted: record.deleted,
          payload: record.payload,
        })),
        loaded: emptyLoadedSyncRecords(),
        createWorkplaceIfMissing: true,
      });
      const prepareRebuilds = await balanceRebuildIntentRepository.prepareUpserts(applied.rebuilds);
      const revisions = Object.fromEntries(
        snapshot.records
          .filter(record => record.revision >= 1)
          .map(record => [record.recordKey, record.revision]),
      );
      const preparedState = await workplaceSyncStateRepository.prepareDownloadedState(
        workplaceId,
        revisions,
        params.checkpoint,
        {
          cloudWorkplaceId: params.cloudWorkplaceId,
          syncMode: 'automatic',
          lastAcceptedCheckpoint: params.checkpoint,
          lastSyncedAt: params.serverAcceptedAt,
          lastSyncError: null,
          syncPausedReason: null,
        },
      );
      // Commit body, shell, revisions, and sync state together so a crash cannot leave a
      // half-applied download without shell/state linkage.
      await batchPreparedModels([
        ...applied.ops,
        ...prepareRebuilds(),
        ...shell.ops,
        ...preparedState.prepareRevisionOps(),
        preparedState.prepareStateOp(),
      ]);
    });
    workplaceSyncStateRepository.notifyCloudLinked(workplaceId);
    return {
      workplaceId,
      accounts: snapshot.records.flatMap(record =>
        record.entityType === 'account' &&
        !record.deleted &&
        record.payload &&
        record.payload.deletedAt === null
          ? [{ id: record.payload.id, name: record.payload.name }]
          : [],
      ),
    };
  }
}

export const workplaceSnapshotRepository = new WorkplaceSnapshotRepository();
