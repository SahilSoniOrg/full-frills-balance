import { database } from '@/src/data/database/Database';
import Account from '@/src/data/models/Account';
import AccountMatcher from '@/src/data/models/AccountMatcher';
import AccountMetadata from '@/src/data/models/AccountMetadata';
import AuditLog from '@/src/data/models/AuditLog';
import Budget from '@/src/data/models/Budget';
import BudgetScope from '@/src/data/models/BudgetScope';
import Journal from '@/src/data/models/Journal';
import JournalMetadata from '@/src/data/models/JournalMetadata';
import OpenItem from '@/src/data/models/OpenItem';
import Person from '@/src/data/models/Person';
import PersonAccount from '@/src/data/models/PersonAccount';
import PlannedPayment from '@/src/data/models/PlannedPayment';
import SettlementAllocation from '@/src/data/models/SettlementAllocation';
import SyncOutboxAction from '@/src/data/models/SyncOutboxAction';
import Transaction from '@/src/data/models/Transaction';
import TransactionInboxRecord from '@/src/data/models/TransactionInboxRecord';
import Workplace from '@/src/data/models/Workplace';
import WorkplaceSyncState from '@/src/data/models/WorkplaceSyncState';
import {
  applySyncRecords,
  prepareMissingAuditLogs,
} from '@/src/data/repositories/applySyncEntityBundle';
import { balanceRebuildIntentRepository } from '@/src/data/repositories/BalanceRebuildIntentRepository';
import { batchPreparedModels } from '@/src/data/repositories/persistBatch';
import {
  encodeAccountRecord,
  encodeBudgetRecord,
  encodeInboxRecord,
  encodeJournalRecord,
  encodeOpenItemRecord,
  encodePersonAccountRecord,
  encodePersonRecord,
  encodePlannedPaymentRecord,
  encodeSettlementRecord,
  encodeWorkplaceRecord,
  encodeWorkplaceSettingsRecord,
  encodeAccountMatcherRecord,
  isEmailAuditChanges,
  serializeSyncAuditEvent,
} from '@/src/data/repositories/syncAggregateRecords';
import {
  isLocalOnlyDivergenceOutboxRow,
  isPublishPreservedProposalOutboxRow,
  syncConflictRepository,
} from '@/src/data/repositories/SyncConflictRepository';
import {
  readOutboxAction,
  serializeOutboxActionPayload,
} from '@/src/data/repositories/SyncOutboxRepository';
import { emptyLoadedSyncRecords, groupBy } from '@/src/data/repositories/syncEntityStore';
import {
  parseWorkplaceSettingsRow,
  settingsSnapshot,
} from '@/src/data/repositories/workplaceSettingsRow';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import {
  formatRecordKey,
  parseCloudIncarnationId,
  splitRecordKey,
  type AuthUserId,
  type CloudIncarnationId,
  type DeviceEnrollmentId,
  type SyncRecordKey,
} from '@/src/domain/sync/keys';
import { type PendingPublishSnapshot } from '@/src/domain/sync/pendingPublish';
import type { SyncRecord } from '@/src/domain/sync/recordCodec';
import {
  validateSyncSnapshotIntegrity,
  type SyncWorkplaceSnapshot,
} from '@/src/domain/sync/workplaceSnapshotIntegrity';
import {
  isSyncPausedReason,
  type SyncMode,
  type SyncPausedReason,
} from '@/src/domain/sync/outboxState';
import { SyncError } from '@/src/domain/sync/wire';
import { WORKPLACE_DATA_TABLES } from '@/src/services/workplace/workplaceDataTables';
import type { AccountId, WorkplaceId } from '@/src/types/ids';
import { generator } from '@/src/utils/idGenerator';
import { Q, type Model } from '@nozbe/watermelondb';

const SYNCED_AUDIT_ENTITY_TYPES = new Set<string>([
  'workplace',
  'workplace_settings',
  'account',
  'account_matcher',
  'budget',
  'planned_payment',
  'journal',
  'transaction',
  'person',
  'person_account',
  'open_item',
  'settlement_allocation',
  'transaction_inbox_record',
  'inbox_record',
]);

export interface LocalWorkplaceSummary {
  workplaceId: WorkplaceId;
  name: string;
  icon: string;
  defaultCurrencyCode: string;
  cloudWorkplaceId: string | null;
  cloudIncarnationId?: string | null;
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

export interface BeginLocalPublishResult {
  pending: PendingPublishSnapshot;
  isRetry: boolean;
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
        cloudIncarnationId: state?.cloudIncarnationId ?? null,
        hasPendingPublish: Boolean(state?.pendingPublishJson),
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

  async readLocalWorkplaceSnapshot(workplaceId: WorkplaceId): Promise<{
    snapshot: SyncWorkplaceSnapshot;
    maxOutboxSequenceNum: number;
  }> {
    return database.read(() => this.readSnapshotData(workplaceId));
  }

  async beginLocalPublishSnapshot(
    workplaceId: WorkplaceId,
    options: { userId: AuthUserId; deviceId: DeviceEnrollmentId },
  ): Promise<BeginLocalPublishResult> {
    return database.write(async () => {
      if (!(await this.existsLocally(workplaceId))) {
        throw new Error(`Local Workplace not found: ${workplaceId}`);
      }
      const existingState = await workplaceSyncStateRepository.findState(workplaceId);
      if (existingState?.cloudWorkplaceId) {
        if (existingState.hasPendingPublish) {
          const prepareClear =
            await workplaceSyncStateRepository.prepareClearStalePendingPublish(workplaceId);
          if (prepareClear) await batchPreparedModels(prepareClear());
        }
        throw new SyncError(
          'already_published',
          `Workplace "${workplaceId}" is already published to cloud sync`,
        );
      }

      const existingPending =
        await workplaceSyncStateRepository.findPendingPublishSnapshot(workplaceId);
      if (existingPending) {
        if (existingPending.userId !== options.userId) {
          throw new SyncError(
            'pending_publish_user_mismatch',
            `Workplace "${workplaceId}" has an interrupted publish belonging to another account`,
          );
        }
        // The request identity belongs to the frozen snapshot. A newly enrolled device may
        // retry it, but must not rewrite who created that idempotent publish operation.
        return { pending: existingPending, isRetry: true };
      }

      const { snapshot, maxOutboxSequenceNum } = await this.readSnapshotData(workplaceId);
      validateSyncSnapshotIntegrity(snapshot);

      const records = [...snapshot.records]
        .sort((left, right) => left.recordKey.localeCompare(right.recordKey))
        .map(record => {
          if (!record.payload) {
            throw new Error(`Missing publish payload for ${record.recordKey}`);
          }
          return {
            recordKey: record.recordKey,
            payload: Object.fromEntries(Object.entries(record.payload)),
          };
        });
      // Preserve nullable audit attribution through the frozen publish snapshot.
      const auditEvents = [...snapshot.auditEvents]
        .sort((left, right) => left.id.localeCompare(right.id))
        .map(event => ({
          id: event.id,
          payload: Object.fromEntries(Object.entries(event.payload)),
          actingUserId: event.actingUserId ?? null,
          originDeviceId: event.originDeviceId ?? null,
        }));

      const priorEntityRevisions =
        await workplaceSyncStateRepository.getEntityRevisions(workplaceId);
      const pending: PendingPublishSnapshot = {
        workplaceId,
        incarnationId: parseCloudIncarnationId(generator()),
        userId: options.userId,
        deviceId: options.deviceId,
        maxIncludedOutboxSeq: maxOutboxSequenceNum,
        records,
        auditEvents,
        priorEntityRevisions,
      };

      const prepared = await workplaceSyncStateRepository.prepareBeginPendingPublish(
        workplaceId,
        pending,
      );
      await batchPreparedModels([
        ...prepared.prepareRevisionOps(),
        prepared.prepareStateOp(),
      ]);
      return { pending, isRetry: false };
    });
  }

  /**
   * Clears the frozen pending publish intent and restores entity revisions captured at
   * begin. Post-freeze local edits, conflicted, and failed outbox rows remain so abort
   * cannot erase divergence.
   */
  async abortPendingPublish(
    workplaceId: WorkplaceId,
    options?: { userId?: AuthUserId; incarnationId?: CloudIncarnationId },
  ): Promise<void> {
    await database.write(async () => {
      const prepared = await workplaceSyncStateRepository.prepareAbortPendingPublishState(
        workplaceId,
        options,
      );
      if (!prepared) return;
      await batchPreparedModels([
        ...prepared.prepareRevisionOps(),
        prepared.prepareStateOp(),
      ]);
    });
  }

  private async readSnapshotData(workplaceId: WorkplaceId): Promise<{
    snapshot: SyncWorkplaceSnapshot;
    maxOutboxSequenceNum: number;
  }> {
    const [workplaceRow] = await database
      .get<Workplace>('workplaces')
      .query(Q.where('id', workplaceId))
      .fetch();
    if (!workplaceRow) throw new Error(`Local Workplace not found: ${workplaceId}`);
    const outboxRows = await database
      .get<SyncOutboxAction>('sync_outbox_actions')
      .query(Q.where('workplace_id', workplaceId))
      .fetch();
    const maxOutboxSequenceNum = outboxRows.reduce((max, row) => Math.max(max, row.sequenceNum), 0);
    const where = Q.where('workplace_id', workplaceId);
    const [
      accounts,
      metadata,
      matchers,
      budgets,
      scopes,
      plans,
      journals,
      transactions,
      journalMetadata,
      people,
      personAccounts,
      openItems,
      settlements,
      inbox,
      audits,
    ] = await Promise.all([
      database.get<Account>('accounts').query(where).fetch(),
      database.get<AccountMetadata>('account_metadata').query(where).fetch(),
      database.get<AccountMatcher>('account_matchers').query(where).fetch(),
      database.get<Budget>('budgets').query(where).fetch(),
      database.get<BudgetScope>('budget_scopes').query(where).fetch(),
      database.get<PlannedPayment>('planned_payments').query(where).fetch(),
      database.get<Journal>('journals').query(where).fetch(),
      database.get<Transaction>('transactions').query(where).fetch(),
      database.get<JournalMetadata>('journal_metadata').query(where).fetch(),
      database.get<Person>('people').query(where).fetch(),
      database.get<PersonAccount>('person_accounts').query(where).fetch(),
      database.get<OpenItem>('open_items').query(where).fetch(),
      database.get<SettlementAllocation>('settlement_allocations').query(where).fetch(),
      database.get<TransactionInboxRecord>('transaction_inbox_records').query(where).fetch(),
      database.get<AuditLog>('audit_logs').query(where).fetch(),
    ]);
    const metadataByAccount = groupBy(metadata, row => row.accountId);
    const scopesByBudget = groupBy(scopes, row => row.budgetId);
    const transactionsByJournal = groupBy(transactions, row => row.journalId);
    const metadataByJournal = groupBy(journalMetadata, row => row.journalId);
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
    for (const account of accounts) {
      records.push(
        publishedRecord(
          formatRecordKey('account', account.id),
          encodeAccountRecord(account, metadataByAccount.get(account.id)?.[0] ?? null),
        ),
      );
    }
    for (const matcher of matchers) {
      records.push(
        publishedRecord(
          formatRecordKey('account_matcher', matcher.id),
          encodeAccountMatcherRecord(matcher),
        ),
      );
    }
    for (const budget of budgets) {
      records.push(
        publishedRecord(
          formatRecordKey('budget', budget.id),
          encodeBudgetRecord(budget, scopesByBudget.get(budget.id) ?? []),
        ),
      );
    }
    for (const plan of plans) {
      records.push(
        publishedRecord(
          formatRecordKey('planned_payment', plan.id),
          encodePlannedPaymentRecord(plan),
        ),
      );
    }
    for (const journal of journals) {
      records.push(
        publishedRecord(
          formatRecordKey('journal', journal.id),
          encodeJournalRecord(
            journal,
            transactionsByJournal.get(journal.id) ?? [],
            metadataByJournal.get(journal.id)?.[0] ?? null,
          ),
        ),
      );
    }
    for (const person of people) {
      records.push(
        publishedRecord(formatRecordKey('person', person.id), encodePersonRecord(person)),
      );
    }
    for (const link of personAccounts) {
      records.push(
        publishedRecord(
          formatRecordKey('person_account', link.id),
          encodePersonAccountRecord(link),
        ),
      );
    }
    for (const item of openItems) {
      records.push(
        publishedRecord(formatRecordKey('open_item', item.id), encodeOpenItemRecord(item)),
      );
    }
    for (const allocation of settlements) {
      records.push(
        publishedRecord(
          formatRecordKey('settlement_allocation', allocation.id),
          encodeSettlementRecord(allocation),
        ),
      );
    }
    for (const record of inbox) {
      const payload = encodeInboxRecord(record);
      if (payload)
        records.push(publishedRecord(formatRecordKey('inbox_record', record.id), payload));
    }
    const auditEvents = audits
      .filter(
        row =>
          SYNCED_AUDIT_ENTITY_TYPES.has(String(row.entityType).toLowerCase()) &&
          !isEmailAuditChanges(row.changes),
      )
      .map(row => serializeSyncAuditEvent(row));
    return { snapshot: { records, auditEvents }, maxOutboxSequenceNum };
  }

  async commitPublishedWorkplaceState(
    workplaceId: WorkplaceId,
    params: {
      cloudWorkplaceId: string;
      incarnationId: CloudIncarnationId;
      userId: AuthUserId;
      checkpoint: number;
      serverAcceptedAt: number;
      recordKeys: readonly SyncRecordKey[];
      maxIncludedOutboxSeq: number;
    },
  ): Promise<boolean> {
    const published = new Set<string>(params.recordKeys);
    const revisions = Object.fromEntries(params.recordKeys.map(key => [key, 1]));
    const committed = await database.write(async () => {
      if (!(await this.existsLocally(workplaceId))) return false;
      const prepared = await workplaceSyncStateRepository.prepareCommitPublishedState(
        workplaceId,
        revisions,
        params.checkpoint,
        { userId: params.userId, incarnationId: params.incarnationId },
        {
          cloudWorkplaceId: params.cloudWorkplaceId,
          cloudIncarnationId: params.incarnationId,
          syncMode: 'automatic',
          lastAcceptedCheckpoint: params.checkpoint,
          lastSyncedAt: params.serverAcceptedAt,
          lastSyncError: null,
          syncPausedReason: null,
          cloudDeletionExpiresAt: null,
        },
      );
      if (prepared.status !== 'ready') return false;
      const outbox = await database
        .get<SyncOutboxAction>('sync_outbox_actions')
        .query(Q.where('workplace_id', workplaceId))
        .fetch();
      // Conflicted proposals are not represented in the snapshot. Keep them as
      // unsent proposals until the user explicitly discards them.
      const destroyConflicts =
        await syncConflictRepository.prepareDestroyWorkplaceConflicts(workplaceId);
      const prune = outbox.filter(
        row =>
          row.sequenceNum <= params.maxIncludedOutboxSeq &&
          !isPublishPreservedProposalOutboxRow(row),
      );
      const retire = syncConflictRepository.prepareRetireProposalRows(
        outbox.filter(row => row.status === 'conflicted'),
      );
      const rebaseStatuses = new Set(['pending', 'held', 'failed_validation']);
      const rebase = outbox
        .filter(
          row =>
            row.sequenceNum > params.maxIncludedOutboxSeq &&
            rebaseStatuses.has(row.status) &&
            !isLocalOnlyDivergenceOutboxRow(row),
        )
        .map(row => {
          const action = readOutboxAction(row);
          const writes = action.writes.map(write =>
            published.has(write.recordKey) ? { ...write, baseRevision: 1 } : write,
          );
          return row.prepareUpdate(record => {
            record.actionPayloadJson = serializeOutboxActionPayload({
              writes,
              dependencies: action.dependencies,
            });
          });
        });
      await batchPreparedModels([
        ...prepared.prepareRevisionOps(),
        ...destroyConflicts,
        ...prune.map(row => row.prepareDestroyPermanently()),
        ...retire,
        ...rebase,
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
      incarnationId: CloudIncarnationId;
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
          cloudWorkplaceId: workplaceId,
          cloudIncarnationId: params.incarnationId,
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
        ...prepareMissingAuditLogs(workplaceId, snapshot.auditEvents, new Map()),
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
