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
import { formatFundingAccountIds } from '@/src/domain/budget/fundingAccountIds';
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
import {
  normalizeSyncedWorkplaceSettings,
  serializeSyncWorkplaceSettings,
} from '@/src/services/sync/workplaceSettingsSyncPayload';
import { serializeSyncWorkplace } from '@/src/services/sync/workplaceSyncPayload';
import type {
  AccountSubtype,
  AccountType,
  AuditAction,
  AuditEntityType,
  InboxParseStatus,
  InboxProcessingStatus,
  JournalDisplayType,
  JournalStatus,
  PlannedPaymentInterval,
  PlannedPaymentStatus,
  TransactionDirection,
  TransactionType,
} from '@/src/types/enums';
import type { TransactionChannel } from '@/src/types/domainJournal';
import type { WorkplaceId } from '@/src/types/ids';
import { Q, type Model } from '@nozbe/watermelondb';
import { balanceRebuildIntentRepository } from './BalanceRebuildIntentRepository';
import { workplaceSettingsRepository } from './WorkplaceSettingsRepository';
import { workplaceSyncStateRepository } from './WorkplaceSyncStateRepository';
import { applyJournalMetadataProjections } from './journal/journalMetadataProjections';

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

type RawRecord = Record<string, unknown> & {
  id?: string;
  created_at?: number;
  updated_at?: number;
  deleted_at?: number | null;
  _status?: string;
};

function rawOf(model: Model): RawRecord {
  return model._raw as RawRecord;
}

function setTimestamps(
  model: Model,
  timestamps: { createdAt: number; updatedAt?: number; deletedAt?: number | null },
): void {
  const raw = rawOf(model);
  raw.created_at = timestamps.createdAt;
  if (timestamps.updatedAt !== undefined) raw.updated_at = timestamps.updatedAt;
  if (timestamps.deletedAt !== undefined) raw.deleted_at = timestamps.deletedAt;
  raw._status = 'synced';
}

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
      const syncPausedReason =
        rawPausedReason === 'update_required' ||
        rawPausedReason === 'auth_required' ||
        rawPausedReason === 'deletion_pending' ||
        rawPausedReason === 'cloud_expired'
          ? rawPausedReason
          : null;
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

      // 3. Accounts
      const accountsCol = database.get<Account>('accounts');
      for (const acc of snapshot.accounts) {
        ops.push(
          accountsCol.prepareCreate(row => {
            row._raw.id = acc.id;
            row.workplaceId = workplaceId;
            row.name = acc.name;
            row.accountType = acc.accountType as AccountType;
            row.accountSubtype = (acc.accountSubtype ?? undefined) as AccountSubtype | undefined;
            row.currencyCode = acc.currencyCode;
            row.parentAccountId = acc.parentAccountId ?? undefined;
            row.description = acc.description ?? undefined;
            row.icon = acc.icon ?? undefined;
            row.color = acc.color ?? undefined;
            row.orderNum = acc.orderNum ?? undefined;
            if (acc.reconciledAt !== null) row.reconciledAt = new Date(acc.reconciledAt);
            if (acc.archivedAt !== null) row.archivedAt = new Date(acc.archivedAt);
            setTimestamps(row, {
              createdAt: acc.createdAt,
              updatedAt: acc.updatedAt,
              deletedAt: acc.deletedAt,
            });
          }),
        );
      }

      // 4. Account Metadata
      const accMetaCol = database.get<AccountMetadata>('account_metadata');
      for (const meta of snapshot.accountMetadata) {
        ops.push(
          accMetaCol.prepareCreate(row => {
            row._raw.id = meta.id;
            row.workplaceId = workplaceId;
            rawOf(row).account_id = meta.accountId;
            row.statementDay = meta.statementDay ?? undefined;
            row.dueDay = meta.dueDay ?? undefined;
            row.minimumPaymentAmount = meta.minimumPaymentAmount ?? undefined;
            row.minimumBalanceAmount = meta.minimumBalanceAmount ?? undefined;
            row.creditLimitAmount = meta.creditLimitAmount ?? undefined;
            row.aprBps = meta.aprBps ?? undefined;
            row.emiDay = meta.emiDay ?? undefined;
            row.loanTenureMonths = meta.loanTenureMonths ?? undefined;
            row.autopayEnabled = meta.autopayEnabled ?? undefined;
            row.gracePeriodDays = meta.gracePeriodDays ?? undefined;
            row.payFromAccountId = meta.payFromAccountId ?? undefined;
            row.minPaymentOnly = meta.minPaymentOnly ?? undefined;
            row.minimumPaymentPercent = meta.minimumPaymentPercent ?? undefined;
            row.notes = meta.notes ?? undefined;
            setTimestamps(row, { createdAt: meta.createdAt, updatedAt: meta.updatedAt });
          }),
        );
      }

      // 5. Account Matchers
      const matchersCol = database.get<AccountMatcher>('account_matchers');
      for (const matcher of snapshot.accountMatchers) {
        ops.push(
          matchersCol.prepareCreate(row => {
            row._raw.id = matcher.id;
            row.workplaceId = workplaceId;
            row.accountId = matcher.accountId;
            row.definitionJson = matcher.definitionJson;
            row.conditionsKey = matcher.conditionsKey;
            row.isEnabled = matcher.isEnabled;
            row.provenance = matcher.provenance;
            setTimestamps(row, { createdAt: matcher.createdAt, updatedAt: matcher.updatedAt });
          }),
        );
      }

      // 6. Budgets & Budget Scopes
      const budgetsCol = database.get<Budget>('budgets');
      for (const budget of snapshot.budgets) {
        ops.push(
          budgetsCol.prepareCreate(row => {
            row._raw.id = budget.id;
            row.workplaceId = workplaceId;
            row.name = budget.name;
            row.amount = budget.amount;
            row.currencyCode = budget.currencyCode;
            row.startMonth = budget.startMonth;
            row.intervalType = budget.intervalType;
            row.intervalN = budget.intervalN;
            if (budget.startDate !== null) row.startDate = budget.startDate;
            row.recurrenceDay = budget.recurrenceDay ?? undefined;
            row.recurrenceMonth = budget.recurrenceMonth ?? undefined;
            row.active = budget.active;
            if (budget.assetAccountIds.length > 0) {
              row.assetAccountIds = formatFundingAccountIds(budget.assetAccountIds);
            }
            setTimestamps(row, { createdAt: budget.createdAt, updatedAt: budget.updatedAt });
          }),
        );
      }
      const scopesCol = database.get<BudgetScope>('budget_scopes');
      for (const scope of snapshot.budgetScopes) {
        ops.push(
          scopesCol.prepareCreate(row => {
            row._raw.id = scope.id;
            row.workplaceId = workplaceId;
            rawOf(row).budget_id = scope.budgetId;
            rawOf(row).account_id = scope.accountId;
            setTimestamps(row, { createdAt: scope.createdAt, updatedAt: scope.updatedAt });
          }),
        );
      }

      // 7. Planned Payments
      const plansCol = database.get<PlannedPayment>('planned_payments');
      for (const plan of snapshot.plannedPayments) {
        ops.push(
          plansCol.prepareCreate(row => {
            row._raw.id = plan.id;
            row.workplaceId = workplaceId;
            row.name = plan.name;
            row.description = plan.description ?? undefined;
            row.amount = plan.amount;
            row.currencyCode = plan.currencyCode;
            row.fxMode = plan.fxMode ?? undefined;
            row.destinationAmount = plan.destinationAmount ?? undefined;
            row.fromAccountId = plan.fromAccountId;
            if (plan.toAccountId !== null) row.toAccountId = plan.toAccountId;
            row.intervalN = plan.intervalN;
            row.intervalType = plan.intervalType as PlannedPaymentInterval;
            row.startDate = plan.startDate;
            row.endDate = plan.endDate ?? undefined;
            row.nextOccurrence = plan.nextOccurrence;
            row.status = plan.status as PlannedPaymentStatus;
            row.isAutoPost = plan.isAutoPost;
            row.recurrenceDay = plan.recurrenceDay ?? undefined;
            row.recurrenceMonth = plan.recurrenceMonth ?? undefined;
            setTimestamps(row, {
              createdAt: plan.createdAt,
              updatedAt: plan.updatedAt,
              deletedAt: plan.deletedAt,
            });
          }),
        );
      }

      // 8. Journals, Transactions (without running_balance), Journal Metadata
      const journalsCol = database.get<Journal>('journals');
      for (const jrn of snapshot.journals) {
        ops.push(
          journalsCol.prepareCreate(row => {
            row._raw.id = jrn.id;
            row.workplaceId = workplaceId;
            row.journalDate = jrn.journalDate;
            row.description = jrn.description ?? undefined;
            row.notes = jrn.notes ?? undefined;
            row.currencyCode = jrn.currencyCode;
            row.status = jrn.status as JournalStatus;
            row.originalJournalId = jrn.originalJournalId ?? undefined;
            row.reversingJournalId = jrn.reversingJournalId ?? undefined;
            row.plannedPaymentId = jrn.plannedPaymentId ?? undefined;
            row.totalAmount = jrn.totalAmount;
            row.transactionCount = jrn.transactionCount;
            row.displayType = jrn.displayType as JournalDisplayType;
            setTimestamps(row, {
              createdAt: jrn.createdAt,
              updatedAt: jrn.updatedAt,
              deletedAt: jrn.deletedAt,
            });
          }),
        );
      }
      const txCol = database.get<Transaction>('transactions');
      for (const tx of snapshot.transactions) {
        ops.push(
          txCol.prepareCreate(row => {
            row._raw.id = tx.id;
            row.workplaceId = workplaceId;
            row.journalId = tx.journalId;
            row.accountId = tx.accountId;
            row.amount = tx.amount;
            row.transactionType = tx.transactionType as TransactionType;
            row.currencyCode = tx.currencyCode;
            row.transactionDate = tx.transactionDate;
            row.notes = tx.notes ?? undefined;
            row.exchangeRate = tx.exchangeRate ?? undefined;
            // runningBalance intentionally omitted; rebuilt locally.
            setTimestamps(row, {
              createdAt: tx.createdAt,
              updatedAt: tx.updatedAt,
              deletedAt: tx.deletedAt,
            });
          }),
        );
      }
      const jrnMetaCol = database.get<JournalMetadata>('journal_metadata');
      for (const meta of snapshot.journalMetadata) {
        ops.push(
          jrnMetaCol.prepareCreate(row => {
            row._raw.id = meta.id;
            row.workplaceId = workplaceId;
            rawOf(row).journal_id = meta.journalId;
            if (meta.importSource !== null) row.importSource = meta.importSource;
            row.originalSmsId = meta.originalSmsId ?? undefined;
            row.metadataJson = meta.metadataJson ?? undefined;
            row.referenceNumber = meta.referenceNumber ?? undefined;
            row.captureReviewState = meta.captureReviewState ?? undefined;
            row.hasHistoricalSmsEvidence = meta.hasHistoricalSmsEvidence ?? undefined;
            applyJournalMetadataProjections(row);
            setTimestamps(row, { createdAt: meta.createdAt, updatedAt: meta.updatedAt });
          }),
        );
      }

      // 9. People, PersonAccounts, OpenItems, SettlementAllocations
      const peopleCol = database.get<Person>('people');
      for (const person of snapshot.people) {
        ops.push(
          peopleCol.prepareCreate(row => {
            row._raw.id = person.id;
            row.workplaceId = workplaceId;
            row.name = person.name;
            row.notes = person.notes ?? undefined;
            row.icon = (person.icon ?? undefined) as Person['icon'];
            row.color = person.color ?? undefined;
            row.defaultCurrencyCode = person.defaultCurrencyCode ?? undefined;
            row.paymentHandle = person.paymentHandle ?? undefined;
            row.phone = person.phone ?? undefined;
            row.email = person.email ?? undefined;
            row.isPinned = person.isPinned ?? undefined;
            if (person.archivedAt !== null) row.archivedAt = new Date(person.archivedAt);
            setTimestamps(row, {
              createdAt: person.createdAt,
              updatedAt: person.updatedAt,
              deletedAt: person.deletedAt,
            });
          }),
        );
      }
      const paCol = database.get<PersonAccount>('person_accounts');
      for (const link of snapshot.personAccounts) {
        ops.push(
          paCol.prepareCreate(row => {
            row._raw.id = link.id;
            row.workplaceId = workplaceId;
            rawOf(row).person_id = link.personId;
            rawOf(row).account_id = link.accountId;
            setTimestamps(row, {
              createdAt: link.createdAt,
              updatedAt: link.updatedAt,
              deletedAt: link.deletedAt,
            });
          }),
        );
      }
      const oiCol = database.get<OpenItem>('open_items');
      for (const item of snapshot.openItems) {
        ops.push(
          oiCol.prepareCreate(row => {
            row._raw.id = item.id;
            row.workplaceId = workplaceId;
            rawOf(row).person_id = item.personId;
            rawOf(row).originating_journal_id = item.originatingJournalId;
            rawOf(row).account_id = item.accountId;
            row.direction = item.direction;
            row.originalAmount = item.originalAmount;
            row.currencyCode = item.currencyCode;
            setTimestamps(row, {
              createdAt: item.createdAt,
              updatedAt: item.updatedAt,
              deletedAt: item.deletedAt,
            });
          }),
        );
      }
      const saCol = database.get<SettlementAllocation>('settlement_allocations');
      for (const alloc of snapshot.settlementAllocations) {
        ops.push(
          saCol.prepareCreate(row => {
            row._raw.id = alloc.id;
            row.workplaceId = workplaceId;
            rawOf(row).person_id = alloc.personId;
            rawOf(row).open_item_id = alloc.openItemId;
            rawOf(row).settlement_journal_id = alloc.settlementJournalId;
            rawOf(row).account_id = alloc.accountId;
            row.allocationKind = alloc.allocationKind;
            row.amount = alloc.amount;
            row.isActive = alloc.isActive;
            setTimestamps(row, {
              createdAt: alloc.createdAt,
              updatedAt: alloc.updatedAt,
              deletedAt: alloc.deletedAt,
            });
          }),
        );
      }

      // 10. Sanitized Transaction Inbox Records (SMS and voice only)
      const inboxCol = database.get<TransactionInboxRecord>('transaction_inbox_records');
      for (const inbox of snapshot.transactionInboxRecords) {
        ops.push(
          inboxCol.prepareCreate(row => {
            row._raw.id = inbox.id;
            row.workplaceId = workplaceId;
            row.channel = inbox.channel as TransactionChannel;
            row.deviceSourceId = inbox.deviceSourceId;
            row.inputDate = inbox.inputDate;
            row.inputFingerprint = inbox.inputFingerprint;
            row.parseStatus = inbox.parseStatus as InboxParseStatus;
            row.parsedAmount = inbox.parsedAmount ?? undefined;
            row.parsedCurrencyCode = inbox.parsedCurrencyCode ?? undefined;
            row.parsedMerchant = inbox.parsedMerchant ?? undefined;
            row.parsedAccountSource = inbox.parsedAccountSource ?? undefined;
            row.referenceNumber = inbox.referenceNumber ?? undefined;
            row.direction = inbox.direction as TransactionDirection;
            row.processingStatus = inbox.processingStatus as InboxProcessingStatus;
            row.linkedJournalId = inbox.linkedJournalId ?? undefined;
            row.duplicateJournalId = inbox.duplicateJournalId ?? undefined;
            row.duplicateConfidence = inbox.duplicateConfidence ?? undefined;
            row.parseConfidence = inbox.parseConfidence ?? undefined;
            row.parseReason = inbox.parseReason ?? undefined;
            row.metadataJson = inbox.metadataJson ?? undefined;
            row.firstSeenAt = inbox.firstSeenAt;
            row.lastScannedAt = inbox.lastScannedAt;
            row.processedAt = inbox.processedAt ?? undefined;
            setTimestamps(row, { createdAt: inbox.createdAt, updatedAt: inbox.updatedAt });
          }),
        );
      }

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
