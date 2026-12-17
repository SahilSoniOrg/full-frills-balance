import { database } from '@/src/data/database/Database';
import SyncOutboxAction from '@/src/data/models/SyncOutboxAction';
import Workplace from '@/src/data/models/Workplace';
import WorkplaceSyncState from '@/src/data/models/WorkplaceSyncState';
import { applySyncRecords } from '@/src/data/repositories/applySyncEntityBundle';
import { balanceRebuildIntentRepository } from '@/src/data/repositories/BalanceRebuildIntentRepository';
import { batchPreparedModels } from '@/src/data/repositories/persistBatch';
import { syncOutboxRepository } from '@/src/data/repositories/SyncOutboxRepository';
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
  recordWrite,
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
import type { SyncRecordWrite } from '@/src/domain/sync/actions';
import {
  isSyncPausedReason,
  type SyncMode,
  type SyncPausedReason,
} from '@/src/domain/sync/outboxState';
import { decodeSyncRecord, type SyncRecord } from '@/src/domain/sync/recordCodec';
import { SyncContractValidationError, SyncError } from '@/src/domain/sync/wire';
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
  cloudAccountUserId: string | null;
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
  phase: 'staging' | 'frozen';
  snapshot: SyncWorkplaceSnapshot;
}

function snapshotRecordPayloadKey(record: Pick<SyncRecord, 'deleted' | 'payload'>): string {
  return `${record.deleted ? '1' : '0'}:${stableJson(record.payload)}`;
}

function diffSnapshotWrites(
  baseline: readonly SyncRecord[],
  current: readonly SyncRecord[],
): SyncRecordWrite[] {
  const baselineByKey = new Map(baseline.map(record => [record.recordKey, record]));
  const currentByKey = new Map(current.map(record => [record.recordKey, record]));
  const writes: SyncRecordWrite[] = [];
  for (const record of current) {
    const previous = baselineByKey.get(record.recordKey);
    if (!previous) {
      writes.push(recordWrite(record.recordKey, record.deleted, record.payload, null));
      continue;
    }
    if (snapshotRecordPayloadKey(previous) !== snapshotRecordPayloadKey(record)) {
      writes.push(recordWrite(record.recordKey, record.deleted, record.payload, previous.revision));
    }
  }
  for (const record of baseline) {
    if (!currentByKey.has(record.recordKey)) {
      writes.push(recordWrite(record.recordKey, true, null, record.revision));
    }
  }
  return writes;
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, nested]) => nested !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  return `{${entries.map(([key, nested]) => `${JSON.stringify(key)}:${stableJson(nested)}`).join(',')}}`;
}

const STAGING_MARKER = JSON.stringify({ phase: 'staging' });

function serializeFrozenPublishSnapshot(snapshot: SyncWorkplaceSnapshot): string {
  return JSON.stringify({ phase: 'frozen', records: snapshot.records });
}

function parsePendingPublishSnapshot(
  raw: string | undefined,
): { phase: 'staging' } | { phase: 'frozen'; snapshot: SyncWorkplaceSnapshot } {
  if (!raw) {
    throw new SyncContractValidationError('Pending publish snapshot is missing');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new SyncContractValidationError('Pending publish snapshot is corrupt');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new SyncContractValidationError('Pending publish snapshot is corrupt');
  }
  const record = parsed as { phase?: unknown; records?: unknown };
  if (record.phase === 'staging') return { phase: 'staging' };
  if (record.phase === 'frozen' && Array.isArray(record.records)) {
    return {
      phase: 'frozen',
      snapshot: { records: record.records.map(decodeSyncRecord) },
    };
  }
  throw new SyncContractValidationError('Pending publish snapshot is corrupt');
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
        cloudAccountUserId: state?.cloudAccountUserId ?? null,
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

  async beginLocalPublishSnapshot(
    workplaceId: WorkplaceId,
    cloudAccountUserId: string,
    chunkSize = Infinity,
  ): Promise<BeginLocalPublishResult> {
    return database.write(async (): Promise<BeginLocalPublishResult> => {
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

      const isRetry = existingState?.hasPendingPublish ?? false;
      if (isRetry && existingState?.cloudAccountUserId !== cloudAccountUserId) {
        throw new Error(
          existingState?.cloudAccountUserId
            ? 'Pending publication belongs to a different cloud account.'
            : 'Pending publication has an unknown cloud account and requires reconciliation.',
        );
      }
      const pendingRow = isRetry
        ? (
            await database
              .get<WorkplaceSyncState>('workplace_sync_states')
              .query(Q.where('workplace_id', workplaceId))
              .fetch()
          )[0]
        : undefined;
      const pendingPublishId = isRetry ? pendingRow?.pendingPublishId : generator();
      if (!pendingPublishId) throw new Error('Pending publish id disappeared');

      const saved = isRetry
        ? parsePendingPublishSnapshot(pendingRow?.pendingPublishSnapshotJson)
        : null;
      if (saved?.phase === 'frozen') {
        const keys = new Set(saved.snapshot.records.map(record => record.recordKey));
        if (
          keys.size !== saved.snapshot.records.length ||
          !keys.has(formatRecordKey('workplace', workplaceId))
        ) {
          throw new SyncContractValidationError('Invalid frozen workplace snapshot');
        }
        return { pendingPublishId, isRetry, phase: saved.phase, snapshot: saved.snapshot };
      }

      const snapshot = await this.readSnapshotData(workplaceId);
      const phase = snapshot.records.length > chunkSize ? 'staging' : 'frozen';
      const snapshotJson =
        phase === 'staging' ? STAGING_MARKER : serializeFrozenPublishSnapshot(snapshot);
      const prepared = await workplaceSyncStateRepository.prepareBeginPendingPublish(
        workplaceId,
        pendingPublishId,
        snapshotJson,
        cloudAccountUserId,
      );
      await batchPreparedModels([...prepared.prepareRevisionOps(), prepared.prepareStateOp()]);
      return {
        pendingPublishId,
        isRetry,
        phase,
        snapshot,
      };
    });
  }

  async freezeStagedPublish(
    workplaceId: WorkplaceId,
    pending: BeginLocalPublishResult,
  ): Promise<void> {
    await database.write(async () => {
      const row = await database.get<WorkplaceSyncState>('workplace_sync_states').find(workplaceId);
      if (row.pendingPublishId !== pending.pendingPublishId) {
        throw new Error('Publication was cancelled while staging');
      }
      const parsed = parsePendingPublishSnapshot(row.pendingPublishSnapshotJson);
      if (parsed.phase !== 'staging') {
        throw new Error('Publication was cancelled while staging');
      }
      await row.update(state => {
        state.pendingPublishSnapshotJson = serializeFrozenPublishSnapshot(pending.snapshot);
      });
    });
  }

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
      cloudAccountUserId: string;
      recordKeys: readonly SyncRecordKey[];
      checkpoint: number;
      serverAcceptedAt: number;
      recoveryBaseline?: readonly SyncRecord[];
    },
  ): Promise<boolean> {
    const committed = await database.write(async () => {
      if (!(await this.existsLocally(workplaceId))) return false;
      const revisions = Object.fromEntries(params.recordKeys.map(key => [key, 1]));
      const prepared = await workplaceSyncStateRepository.prepareCommitPublishedState(
        workplaceId,
        {
          pendingPublishId: params.pendingPublishId,
          cloudAccountUserId: params.cloudAccountUserId,
        },
        revisions,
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
      const recoveryWrites = params.recoveryBaseline
        ? diffSnapshotWrites(
            params.recoveryBaseline,
            (await this.readSnapshotData(workplaceId)).records,
          )
        : [];
      const recovery = syncOutboxRepository.prepareEnqueueBatchSync(
        recoveryWrites.length ? [{ workplaceId, writes: recoveryWrites }] : [],
        new Map(),
      );
      await batchPreparedModels([
        ...prepared.prepareRevisionOps(),
        ...destroyConflicts,
        ...outbox.map(row => row.prepareDestroyPermanently()),
        ...recovery.operations(),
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
      cloudAccountUserId: string;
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
        {
          cloudWorkplaceId: params.cloudWorkplaceId,
          cloudAccountUserId: params.cloudAccountUserId,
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
        ...stray,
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
