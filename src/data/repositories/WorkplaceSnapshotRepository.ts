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
  serializeSyncAccount,
  serializeSyncAccountMatcher,
  serializeSyncAccountMetadata,
  serializeSyncBudget,
  serializeSyncBudgetScope,
  serializeSyncPlannedPayment,
} from '@/src/services/sync/accountSyncPayload';
import {
  SYNC_CONTRACT_VERSION,
  SyncWorkplaceAlreadyLocalError,
} from '@/src/services/sync/contracts';
import type { SyncWorkplaceSnapshotPayload } from '@/src/services/sync/contractValidator';
import {
  isEmailAuditChanges,
  serializeSyncAuditEvent,
  serializeSyncInboxRecord,
  serializeSyncJournal,
  serializeSyncJournalMetadata,
  serializeSyncOpenItem,
  serializeSyncSettlementAllocation,
  serializeSyncTransaction,
} from '@/src/services/sync/journalSyncPayload';
import {
  serializeSyncPerson,
  serializeSyncPersonAccount,
} from '@/src/services/sync/personSyncPayload';
import { isSyncPausedReason } from '@/src/services/sync/outboxContracts';
import {
  normalizeSyncedWorkplaceSettings,
  serializeSyncWorkplaceSettings,
} from '@/src/services/sync/workplaceSettingsSyncPayload';
import { serializeSyncWorkplace } from '@/src/services/sync/workplaceSyncPayload';
import type { AuditAction, AuditEntityType } from '@/src/types/enums';
import type { WorkplaceId } from '@/src/types/ids';
import { Q, type Model } from '@nozbe/watermelondb';
import { balanceRebuildIntentRepository } from './BalanceRebuildIntentRepository';
import {
  prepareSyncedAccount,
  prepareSyncedAccountMatcher,
  prepareSyncedAccountMetadata,
  prepareSyncedBudget,
  prepareSyncedBudgetScope,
  prepareSyncedInboxRecord,
  prepareSyncedJournal,
  prepareSyncedJournalMetadata,
  prepareSyncedOpenItem,
  prepareSyncedPerson,
  prepareSyncedPersonAccount,
  prepareSyncedPlannedPayment,
  prepareSyncedSettlementAllocation,
  prepareSyncedTransaction,
  setTimestamps,
} from './syncEntityRowPrep';
import { workplaceSettingsRepository } from './WorkplaceSettingsRepository';
import { workplaceSyncStateRepository } from './WorkplaceSyncStateRepository';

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
]);

export interface LocalWorkplaceSummary {
  workplaceId: WorkplaceId;
  name: string;
  icon: string;
  defaultCurrencyCode: string;
  cloudWorkplaceId: string | null;
  syncMode: 'automatic' | 'off';
  lastAcceptedCheckpoint: number;
  lastSyncedAt: number | null;
  lastSyncError: string | null;
  syncPausedReason:
    'update_required' | 'auth_required' | 'deletion_pending' | 'cloud_expired' | null;
  cloudDeletionRequestedAt: number | null;
  cloudDeletionExpiresAt: number | null;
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
      const syncPausedReason = isSyncPausedReason(rawPausedReason) ? rawPausedReason : null;
      return {
        workplaceId: wp.id,
        name: wp.name,
        icon: wp.icon || 'briefcase',
        defaultCurrencyCode: wp.defaultCurrencyCode,
        cloudWorkplaceId: state?.cloudWorkplaceId ?? null,
        syncMode: state?.syncMode === 'automatic' ? 'automatic' : 'off',
        lastAcceptedCheckpoint: state?.lastAcceptedCheckpoint ?? 0,
        lastSyncedAt: state?.lastSyncedAt ?? null,
        lastSyncError: state?.lastSyncError ?? null,
        syncPausedReason,
        cloudDeletionRequestedAt: state?.cloudDeletionRequestedAt ?? null,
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

  /**
   * Reads a local Workplace and all allowlisted books/settings/audit logs into a
   * Phase 1 contract snapshot, plus the highest local outbox sequenceNum observed
   * prior to the read so edits queued after snapshot capture remain pending.
   */
  async readLocalWorkplaceSnapshot(workplaceId: WorkplaceId): Promise<{
    snapshot: SyncWorkplaceSnapshotPayload;
    maxOutboxSequenceNum: number;
  }> {
    const [workplaceRow] = await database
      .get<Workplace>('workplaces')
      .query(Q.where('id', workplaceId))
      .fetch();
    if (!workplaceRow) {
      throw new Error(`Local Workplace not found: ${workplaceId}`);
    }

    const outboxRows = await database
      .get<SyncOutboxAction>('sync_outbox_actions')
      .query(Q.where('workplace_id', workplaceId))
      .fetch();
    const maxOutboxSequenceNum = outboxRows.reduce((max, row) => Math.max(max, row.sequenceNum), 0);

    const [
      settings,
      accounts,
      accountMetadata,
      accountMatchers,
      budgets,
      budgetScopes,
      plannedPayments,
      journals,
      transactions,
      journalMetadata,
      people,
      personAccounts,
      openItems,
      settlementAllocations,
      inboxRecords,
      auditLogs,
    ] = await Promise.all([
      workplaceSettingsRepository.get(workplaceId),
      database.get<Account>('accounts').query(Q.where('workplace_id', workplaceId)).fetch(),
      database
        .get<AccountMetadata>('account_metadata')
        .query(Q.where('workplace_id', workplaceId))
        .fetch(),
      database
        .get<AccountMatcher>('account_matchers')
        .query(Q.where('workplace_id', workplaceId))
        .fetch(),
      database.get<Budget>('budgets').query(Q.where('workplace_id', workplaceId)).fetch(),
      database
        .get<BudgetScope>('budget_scopes')
        .query(Q.where('workplace_id', workplaceId))
        .fetch(),
      database
        .get<PlannedPayment>('planned_payments')
        .query(Q.where('workplace_id', workplaceId))
        .fetch(),
      database.get<Journal>('journals').query(Q.where('workplace_id', workplaceId)).fetch(),
      database.get<Transaction>('transactions').query(Q.where('workplace_id', workplaceId)).fetch(),
      database
        .get<JournalMetadata>('journal_metadata')
        .query(Q.where('workplace_id', workplaceId))
        .fetch(),
      database.get<Person>('people').query(Q.where('workplace_id', workplaceId)).fetch(),
      database
        .get<PersonAccount>('person_accounts')
        .query(Q.where('workplace_id', workplaceId))
        .fetch(),
      database.get<OpenItem>('open_items').query(Q.where('workplace_id', workplaceId)).fetch(),
      database
        .get<SettlementAllocation>('settlement_allocations')
        .query(Q.where('workplace_id', workplaceId))
        .fetch(),
      database
        .get<TransactionInboxRecord>('transaction_inbox_records')
        .query(Q.where('workplace_id', workplaceId))
        .fetch(),
      database.get<AuditLog>('audit_logs').query(Q.where('workplace_id', workplaceId)).fetch(),
    ]);

    const now = Date.now();
    const serializedInbox = inboxRecords
      .map(row => serializeSyncInboxRecord(row, now))
      .filter((item): item is NonNullable<typeof item> => item !== null);

    const serializedAuditLogs = auditLogs
      .filter(
        row =>
          SYNCED_AUDIT_ENTITY_TYPES.has(String(row.entityType).toLowerCase()) &&
          !isEmailAuditChanges(row.changes),
      )
      .map(row => serializeSyncAuditEvent(row, now));

    const snapshot: SyncWorkplaceSnapshotPayload = {
      workplace: serializeSyncWorkplace(workplaceRow, now),
      workplaceSettings: serializeSyncWorkplaceSettings(workplaceId, settings),
      accounts: accounts.map(row => serializeSyncAccount(row, now)),
      accountMetadata: accountMetadata.map(row => serializeSyncAccountMetadata(row, now)),
      accountMatchers: accountMatchers.map(row => serializeSyncAccountMatcher(row, now)),
      budgets: budgets.map(row => serializeSyncBudget(row, now)),
      budgetScopes: budgetScopes.map(row => serializeSyncBudgetScope(row, now)),
      plannedPayments: plannedPayments.map(row => serializeSyncPlannedPayment(row, now)),
      journals: journals.map(row => serializeSyncJournal(row, now)),
      transactions: transactions.map(row => serializeSyncTransaction(row, now)),
      journalMetadata: journalMetadata.map(row => serializeSyncJournalMetadata(row, now)),
      people: people.map(row => serializeSyncPerson(row, now)),
      personAccounts: personAccounts.map(row => serializeSyncPersonAccount(row, now)),
      openItems: openItems.map(row => serializeSyncOpenItem(row, now)),
      settlementAllocations: settlementAllocations.map(row =>
        serializeSyncSettlementAllocation(row, now),
      ),
      transactionInboxRecords: serializedInbox,
      auditLogs: serializedAuditLogs,
    };

    return { snapshot, maxOutboxSequenceNum };
  }

  /**
   * Atomically records cloud enrollment state, initial entity revisions, and prunes
   * pre-publish outbox actions while preserving edits created after snapshot capture.
   */
  async commitPublishedWorkplaceState(
    workplaceId: WorkplaceId,
    params: {
      cloudWorkplaceId: string;
      cloudDeviceEnrollmentId: string;
      checkpoint: number;
      serverAcceptedAt: number;
      revisions: Readonly<Record<string, number>>;
      maxIncludedOutboxSeq: number;
    },
  ): Promise<void> {
    await database.write(async () => {
      const statesCollection = database.get<WorkplaceSyncState>('workplace_sync_states');
      const [existingState] = await statesCollection
        .query(Q.where('workplace_id', workplaceId))
        .fetch();
      const prepareRevisions = await workplaceSyncStateRepository.prepareEntityRevisionUpserts(
        workplaceId,
        params.revisions,
        params.checkpoint,
      );
      const outboxToPrune =
        params.maxIncludedOutboxSeq > 0
          ? await database
              .get<SyncOutboxAction>('sync_outbox_actions')
              .query(
                Q.where('workplace_id', workplaceId),
                Q.where('sequence_num', Q.lte(params.maxIncludedOutboxSeq)),
              )
              .fetch()
          : [];

      const stateOp = existingState
        ? existingState.prepareUpdate(row => {
            row.cloudWorkplaceId = params.cloudWorkplaceId;
            row.cloudDeviceEnrollmentId = params.cloudDeviceEnrollmentId;
            row.syncMode = 'automatic';
            row.contractVersion = SYNC_CONTRACT_VERSION;
            row.lastAcceptedCheckpoint = Math.max(row.lastAcceptedCheckpoint, params.checkpoint);
            row.lastSyncedAt = params.serverAcceptedAt;
            row.lastSyncError = undefined;
            row.syncPausedReason = undefined;
          })
        : statesCollection.prepareCreate(row => {
            row._raw.id = workplaceId;
            row.workplaceId = workplaceId;
            row.cloudWorkplaceId = params.cloudWorkplaceId;
            row.cloudDeviceEnrollmentId = params.cloudDeviceEnrollmentId;
            row.syncMode = 'automatic';
            row.contractVersion = SYNC_CONTRACT_VERSION;
            row.lastAcceptedCheckpoint = params.checkpoint;
            row.lastSyncedAt = params.serverAcceptedAt;
          });

      await database.batch([
        stateOp,
        ...prepareRevisions(),
        ...outboxToPrune.map(row => row.prepareDestroyPermanently()),
      ]);
    });
  }

  /**
   * Atomically commits a validated downloaded cloud Workplace snapshot, sync state,
   * revisions, and balance rebuild intents into WatermelonDB.
   * Never merges into or overwrites an existing local Workplace.
   */
  async commitDownloadedWorkplaceSnapshot(
    snapshot: SyncWorkplaceSnapshotPayload,
    params: {
      checkpoint: number;
      serverSnapshotAt: number;
      revisions: Readonly<Record<string, number>>;
      cloudDeviceEnrollmentId: string;
    },
  ): Promise<{ workplaceId: WorkplaceId; accounts: { id: Account['id']; name: string }[] }> {
    const workplaceId = snapshot.workplace.id;
    if (await this.existsLocally(workplaceId)) {
      throw new SyncWorkplaceAlreadyLocalError(
        `Workplace "${workplaceId}" already exists on this device`,
      );
    }

    const earliestTxDateByAccount = new Map<string, number>();
    for (const tx of snapshot.transactions) {
      const prev = earliestTxDateByAccount.get(tx.accountId);
      if (prev === undefined || tx.transactionDate < prev) {
        earliestTxDateByAccount.set(tx.accountId, tx.transactionDate);
      }
    }

    await database.write(async () => {
      const existing = await database
        .get<Workplace>('workplaces')
        .query(Q.where('id', workplaceId))
        .fetch();
      if (existing.length > 0) {
        throw new SyncWorkplaceAlreadyLocalError(
          `Workplace "${workplaceId}" already exists on this device`,
        );
      }

      const ops: Model[] = [];

      // 1. Workplace shell preserving exact ID and timestamps
      ops.push(
        database.get<Workplace>('workplaces').prepareCreate(row => {
          row._raw.id = snapshot.workplace.id;
          row.name = snapshot.workplace.name;
          row.icon = snapshot.workplace.icon;
          row.defaultCurrencyCode = snapshot.workplace.defaultCurrencyCode;
          setTimestamps(row, {
            createdAt: snapshot.workplace.createdAt,
            updatedAt: snapshot.workplace.updatedAt,
          });
        }),
      );

      // 2. Canonical workplace_settings without enqueuing an outbox action
      ops.push(
        workplaceSettingsRepository.prepareUpsertSync(
          workplaceId,
          null,
          normalizeSyncedWorkplaceSettings({
            ...snapshot.workplaceSettings,
            automaticTransactionCapture:
              snapshot.workplaceSettings.automaticTransactionCapture ?? undefined,
          }),
        ),
      );

      // 3–10. Entity tables via shared syncEntityRowPrep helpers
      for (const acc of snapshot.accounts)
        ops.push(prepareSyncedAccount(undefined, workplaceId, acc));
      for (const meta of snapshot.accountMetadata)
        ops.push(prepareSyncedAccountMetadata(undefined, workplaceId, meta));
      for (const matcher of snapshot.accountMatchers)
        ops.push(prepareSyncedAccountMatcher(undefined, workplaceId, matcher));
      for (const budget of snapshot.budgets)
        ops.push(prepareSyncedBudget(undefined, workplaceId, budget));
      for (const scope of snapshot.budgetScopes)
        ops.push(prepareSyncedBudgetScope(undefined, workplaceId, scope));
      for (const plan of snapshot.plannedPayments)
        ops.push(prepareSyncedPlannedPayment(undefined, workplaceId, plan));
      for (const jrn of snapshot.journals)
        ops.push(prepareSyncedJournal(undefined, workplaceId, jrn));
      for (const tx of snapshot.transactions)
        ops.push(prepareSyncedTransaction(undefined, workplaceId, tx));
      for (const meta of snapshot.journalMetadata)
        ops.push(prepareSyncedJournalMetadata(undefined, workplaceId, meta));
      for (const person of snapshot.people)
        ops.push(prepareSyncedPerson(undefined, workplaceId, person));
      for (const link of snapshot.personAccounts)
        ops.push(prepareSyncedPersonAccount(undefined, workplaceId, link));
      for (const item of snapshot.openItems)
        ops.push(prepareSyncedOpenItem(undefined, workplaceId, item));
      for (const alloc of snapshot.settlementAllocations)
        ops.push(prepareSyncedSettlementAllocation(undefined, workplaceId, alloc));
      for (const inbox of snapshot.transactionInboxRecords)
        ops.push(prepareSyncedInboxRecord(undefined, workplaceId, inbox));

      // 11. Audit Logs preserving exact IDs, timestamps, and historical provenance
      const auditCol = database.get<AuditLog>('audit_logs');
      for (const log of snapshot.auditLogs) {
        ops.push(
          auditCol.prepareCreate(row => {
            row._raw.id = log.id;
            row.workplaceId = workplaceId;
            row.entityType = log.entityType as AuditEntityType;
            row.entityId = log.entityId;
            row.action = log.action as AuditAction;
            row.changes = log.changes;
            row.timestamp = log.timestamp;
            row.source = log.source;
            row.eventType = log.eventType;
            row.correlationId = log.correlationId;
            setTimestamps(row, { createdAt: log.createdAt });
          }),
        );
      }

      // 12. Local sync state + entity revisions + balance rebuild intents
      ops.push(
        database.get<WorkplaceSyncState>('workplace_sync_states').prepareCreate(row => {
          row._raw.id = workplaceId;
          row.workplaceId = workplaceId;
          row.cloudWorkplaceId = workplaceId;
          row.cloudDeviceEnrollmentId = params.cloudDeviceEnrollmentId;
          row.syncMode = 'automatic';
          row.contractVersion = SYNC_CONTRACT_VERSION;
          row.lastAcceptedCheckpoint = params.checkpoint;
          row.lastSyncedAt = params.serverSnapshotAt;
        }),
      );

      const prepareRevisions = await workplaceSyncStateRepository.prepareEntityRevisionUpserts(
        workplaceId,
        params.revisions,
        params.checkpoint,
      );
      ops.push(...prepareRevisions());

      const rebuildRequests = snapshot.accounts
        .filter(acc => acc.deletedAt === null)
        .map(acc => ({
          workplaceId,
          accountId: acc.id,
          fromDate: earliestTxDateByAccount.get(acc.id) ?? 0,
        }));
      if (rebuildRequests.length > 0) {
        const prepareRebuilds =
          await balanceRebuildIntentRepository.prepareUpserts(rebuildRequests);
        ops.push(...prepareRebuilds());
      }

      await database.batch(ops);
    });

    return {
      workplaceId,
      accounts: snapshot.accounts
        .filter(acc => acc.deletedAt === null)
        .map(acc => ({ id: acc.id, name: acc.name })),
    };
  }
}

export const workplaceSnapshotRepository = new WorkplaceSnapshotRepository();
