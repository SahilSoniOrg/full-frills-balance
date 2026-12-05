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
import SyncConflict from '@/src/data/models/SyncConflict';
import SyncOutboxAction from '@/src/data/models/SyncOutboxAction';
import Transaction from '@/src/data/models/Transaction';
import TransactionInboxRecord from '@/src/data/models/TransactionInboxRecord';
import Workplace from '@/src/data/models/Workplace';
import WorkplaceSettings from '@/src/data/models/WorkplaceSettings';
import WorkplaceSyncState from '@/src/data/models/WorkplaceSyncState';
import { formatFundingAccountIds } from '@/src/domain/budget/fundingAccountIds';
import {
  balanceRebuildIntentRepository,
  type BalanceRebuildRequest,
} from '@/src/data/repositories/BalanceRebuildIntentRepository';
import { applyJournalMetadataProjections } from '@/src/data/repositories/journal/journalMetadataProjections';
import { syncConflictRepository } from '@/src/data/repositories/SyncConflictRepository';
import { workplaceSettingsRepository } from '@/src/data/repositories/WorkplaceSettingsRepository';
import {
  validateWorkplaceId,
  workplaceSyncStateRepository,
} from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { isConflictEligibleEntityType } from '@/src/services/sync/conflictEntityTypes';
import type {
  SyncAccountMatcherPayload,
  SyncAccountMetadataPayload,
  SyncAccountPayload,
  SyncBudgetPayload,
  SyncBudgetScopePayload,
  SyncPlannedPaymentPayload,
} from '@/src/services/sync/accountSyncPayload';
import type {
  SyncConflictProposalPayload,
  SyncPullChangeEntry,
} from '@/src/services/sync/contracts';
import type {
  SyncInboxRecordPayload,
  SyncJournalMetadataPayload,
  SyncJournalPayload,
  SyncOpenItemPayload,
  SyncSettlementAllocationPayload,
  SyncTransactionPayload,
} from '@/src/services/sync/journalSyncPayload';
import {
  arePostedFinancialEntriesEqual,
  buildOccurrenceIdentityKey,
  extractOccurrenceDay,
  rewriteOutboxActionJournalId,
  type RewrittenOutboxAction,
} from '@/src/services/planned-payment/plannedOccurrenceConvergence';
import {
  formatSyncAggregateKey,
  parseSyncAggregateKey,
  parseSyncCheckpoint,
  splitSyncAggregateKey,
  type SyncActionId,
  type SyncActionKind,
  type SyncAuditEventPayload,
  type SyncHardDeleteTombstone,
} from '@/src/services/sync/outboxContracts';
import type {
  SyncPersonAccountPayload,
  SyncPersonPayload,
} from '@/src/services/sync/personSyncPayload';
import {
  normalizeSyncedWorkplaceSettings,
  type SyncWorkplaceSettingsPayload,
} from '@/src/services/sync/workplaceSettingsSyncPayload';
import type { SyncWorkplacePayload } from '@/src/services/sync/workplaceSyncPayload';
import {
  JournalStatus,
  PlannedPaymentStatus,
  type AccountSubtype,
  type AccountType,
  type AuditAction,
  type AuditEntityType,
  type InboxParseStatus,
  type InboxProcessingStatus,
  type JournalDisplayType,
  type PlannedPaymentInterval,
  type TransactionDirection,
  type TransactionType,
} from '@/src/types/enums';
import type { TransactionChannel } from '@/src/types/domainJournal';
import type { AccountId, JournalId, WorkplaceId } from '@/src/types/ids';
import { generator } from '@/src/utils/idGenerator';
import { Model, Q } from '@nozbe/watermelondb';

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
  timestamps: { createdAt?: number; updatedAt?: number; deletedAt?: number | null },
): void {
  const raw = rawOf(model);
  if (timestamps.createdAt !== undefined) raw.created_at = timestamps.createdAt;
  if (timestamps.updatedAt !== undefined) raw.updated_at = timestamps.updatedAt;
  if (timestamps.deletedAt !== undefined) raw.deleted_at = timestamps.deletedAt;
  raw._status = 'synced';
}

function arrayField<T>(obj: Record<string, unknown>, key: string): T[] {
  const val = obj[key];
  return Array.isArray(val) ? (val as T[]) : [];
}

export interface ApplyPulledPageInput {
  workplaceId: WorkplaceId;
  entries: readonly SyncPullChangeEntry[];
  nextSeq: number;
  syncedAt: number;
}

export interface ApplyPulledPageResult {
  appliedEntryCount: number;
  createdConflictCount: number;
  updatedSettings: SyncWorkplaceSettingsPayload | null;
  rebuildAccountIds: AccountId[];
  nextCheckpoint: number;
}

export interface ApplyPushOccurrenceConvergenceInput {
  workplaceId: WorkplaceId;
  actionId: string;
  canonicalJournalId: string | null;
  duplicateJournalId: string | null;
  plannedPaymentId: string | null;
  nextOccurrence?: number;
  plannedPaymentStatus?: string;
  serverSeq?: number;
  serverAcceptedAt?: number;
  newRevisions?: Record<string, number>;
  syncedAt: number;
}

export interface ApplyPushOccurrenceConvergenceResult {
  retiredDuplicateJournal: boolean;
  rewrittenOutboxActionCount: number;
  rebuildAccountIds: AccountId[];
}

/**
 * Applies a pulled page of strictly ordered server change entries in ONE durable
 * WatermelonDB transaction: entity upserts/tombstones, entity revisions, idempotent
 * audit logs, conflict envelopes for stale unpushed local actions, balance rebuild
 * intents, and checkpoint advancement last in the same batch.
 */
export class SyncPullApplyRepository {
  async applyPulledPage(input: ApplyPulledPageInput): Promise<ApplyPulledPageResult> {
    const { workplaceId, entries, nextSeq, syncedAt } = input;
    validateWorkplaceId(workplaceId);
    parseSyncCheckpoint(nextSeq);

    let updatedSettings: SyncWorkplaceSettingsPayload | null = null;
    let createdConflictCount = 0;
    let appliedEntryCount = 0;
    const earliestTxDateByAccount = new Map<AccountId, number>();

    // Collect targeted entity IDs referenced by this pulled page so conflict detection
    // and pull application stay O(batch_size) even on 10,000+ record Workplaces.
    let needWorkplace = false;
    let needSettings = false;
    const accountIds = new Set<string>();
    const accountMetaIds = new Set<string>();
    const clearedMetaAccountIds = new Set<string>();
    const matcherIds = new Set<string>();
    const budgetIds = new Set<string>();
    const budgetScopeIds = new Set<string>();
    const replaceScopeBudgetIds = new Set<string>();
    const planIds = new Set<string>();
    const journalIds = new Set<string>();
    const txIds = new Set<string>();
    const journalMetaIds = new Set<string>();
    const personIds = new Set<string>();
    const personAccountIds = new Set<string>();
    const openItemIds = new Set<string>();
    const settlementIds = new Set<string>();
    const inboxIds = new Set<string>();
    const auditIds = new Set<string>();

    for (const entry of entries) {
      const ent = entry.entities;
      if (ent.workplace) needWorkplace = true;
      if (ent.workplaceSettings) needSettings = true;
      for (const a of arrayField<SyncAccountPayload>(ent, 'accounts')) accountIds.add(a.id);
      for (const m of arrayField<SyncAccountMetadataPayload>(ent, 'accountMetadata'))
        accountMetaIds.add(m.id);
      for (const id of arrayField<string>(ent, 'clearedAccountMetadataAccountIds'))
        clearedMetaAccountIds.add(id);
      for (const id of arrayField<string>(ent, 'removedAccountMetadataIds')) accountMetaIds.add(id);
      for (const m of arrayField<SyncAccountMatcherPayload>(ent, 'accountMatchers'))
        matcherIds.add(m.id);
      for (const b of arrayField<SyncBudgetPayload>(ent, 'budgets')) budgetIds.add(b.id);
      for (const s of arrayField<SyncBudgetScopePayload>(ent, 'budgetScopes'))
        budgetScopeIds.add(s.id);
      for (const id of arrayField<string>(ent, 'replaceBudgetScopeBudgetIds'))
        replaceScopeBudgetIds.add(id);
      for (const id of arrayField<string>(ent, 'removedBudgetScopeIds')) budgetScopeIds.add(id);
      for (const p of arrayField<SyncPlannedPaymentPayload>(ent, 'plannedPayments'))
        planIds.add(p.id);
      for (const j of arrayField<SyncJournalPayload>(ent, 'journals')) journalIds.add(j.id);
      for (const t of arrayField<SyncTransactionPayload>(ent, 'transactions')) txIds.add(t.id);
      for (const m of arrayField<SyncJournalMetadataPayload>(ent, 'journalMetadata'))
        journalMetaIds.add(m.id);
      for (const p of arrayField<SyncPersonPayload>(ent, 'people')) personIds.add(p.id);
      for (const pa of arrayField<SyncPersonAccountPayload>(ent, 'personAccounts'))
        personAccountIds.add(pa.id);
      for (const oi of arrayField<SyncOpenItemPayload>(ent, 'openItems')) openItemIds.add(oi.id);
      for (const sa of arrayField<SyncSettlementAllocationPayload>(ent, 'settlementAllocations'))
        settlementIds.add(sa.id);
      for (const inb of arrayField<SyncInboxRecordPayload>(ent, 'inboxRecords'))
        inboxIds.add(inb.id);
      for (const tomb of entry.tombstones as SyncHardDeleteTombstone[]) {
        if (tomb.entityType === 'budget') {
          budgetIds.add(tomb.entityId);
          replaceScopeBudgetIds.add(tomb.entityId);
        } else if (tomb.entityType === 'account_matcher') {
          matcherIds.add(tomb.entityId);
        }
      }
      for (const aud of entry.auditLogs as SyncAuditEventPayload[]) {
        if (aud?.id) auditIds.add(aud.id);
      }
    }

    const fetchByIds = <T extends Model>(table: string, ids: Set<string>): Promise<T[]> =>
      ids.size === 0
        ? Promise.resolve([])
        : database
            .get<T>(table)
            .query(Q.where('workplace_id', workplaceId), Q.where('id', Q.oneOf([...ids])))
            .fetch();

    const fetchByCol = <T extends Model>(
      table: string,
      col: string,
      ids: Set<string>,
    ): Promise<T[]> =>
      ids.size === 0
        ? Promise.resolve([])
        : database
            .get<T>(table)
            .query(Q.where('workplace_id', workplaceId), Q.where(col, Q.oneOf([...ids])))
            .fetch();

    await database.write(async () => {
      const [
        workplaceRows,
        settingsRows,
        syncStateRows,
        outboxRows,
        conflictRows,
        accountsRows,
        accountMetaByIdRows,
        accountMetaByAccRows,
        matcherRows,
        budgetRows,
        budgetScopeByIdRows,
        budgetScopeByBudgetRows,
        planRows,
        journalRows,
        txRows,
        journalMetaRows,
        peopleRows,
        personAccountRows,
        openItemRows,
        settlementRows,
        inboxRows,
        auditRows,
      ] = await Promise.all([
        needWorkplace
          ? database.get<Workplace>('workplaces').query(Q.where('id', workplaceId)).fetch()
          : Promise.resolve([]),
        needSettings
          ? database
              .get<WorkplaceSettings>('workplace_settings')
              .query(Q.where('workplace_id', workplaceId))
              .fetch()
          : Promise.resolve([]),
        database
          .get<WorkplaceSyncState>('workplace_sync_states')
          .query(Q.where('workplace_id', workplaceId))
          .fetch(),
        database
          .get<SyncOutboxAction>('sync_outbox_actions')
          .query(Q.where('workplace_id', workplaceId), Q.sortBy('sequence_num', Q.asc))
          .fetch(),
        database
          .get<SyncConflict>('sync_conflicts')
          .query(Q.where('workplace_id', workplaceId), Q.where('status', 'open'))
          .fetch(),
        fetchByIds<Account>('accounts', accountIds),
        fetchByIds<AccountMetadata>('account_metadata', accountMetaIds),
        fetchByCol<AccountMetadata>('account_metadata', 'account_id', clearedMetaAccountIds),
        fetchByIds<AccountMatcher>('account_matchers', matcherIds),
        fetchByIds<Budget>('budgets', budgetIds),
        fetchByIds<BudgetScope>('budget_scopes', budgetScopeIds),
        fetchByCol<BudgetScope>('budget_scopes', 'budget_id', replaceScopeBudgetIds),
        fetchByIds<PlannedPayment>('planned_payments', planIds),
        fetchByIds<Journal>('journals', journalIds),
        fetchByIds<Transaction>('transactions', txIds),
        fetchByIds<JournalMetadata>('journal_metadata', journalMetaIds),
        fetchByIds<Person>('people', personIds),
        fetchByIds<PersonAccount>('person_accounts', personAccountIds),
        fetchByIds<OpenItem>('open_items', openItemIds),
        fetchByIds<SettlementAllocation>('settlement_allocations', settlementIds),
        fetchByIds<TransactionInboxRecord>('transaction_inbox_records', inboxIds),
        fetchByIds<AuditLog>('audit_logs', auditIds),
      ]);
      const accountMetaRows = [...accountMetaByIdRows, ...accountMetaByAccRows];
      const budgetScopeRows = [...budgetScopeByIdRows, ...budgetScopeByBudgetRows];

      const currentState = syncStateRows[0];
      const existingOutboxByActionId = new Map(outboxRows.map(row => [row.actionId, row]));
      const existingConflictByActionId = new Map(conflictRows.map(row => [row.actionId, row]));
      const existingAuditIds = new Set(auditRows.map(row => row.id));

      // Entity maps (id -> Model)
      const workplaceRow = workplaceRows[0];
      const settingsRow = settingsRows[0] ?? null;
      const accountById = new Map(accountsRows.map(r => [r.id as string, r]));
      const accountMetaById = new Map(accountMetaRows.map(r => [r.id, r]));
      const matcherById = new Map(matcherRows.map(r => [r.id, r]));
      const budgetById = new Map(budgetRows.map(r => [r.id as string, r]));
      const budgetScopeById = new Map(budgetScopeRows.map(r => [r.id, r]));
      const planById = new Map(planRows.map(r => [r.id as string, r]));
      const journalById = new Map(journalRows.map(r => [r.id as string, r]));
      const txById = new Map(txRows.map(r => [r.id as string, r]));
      const journalMetaById = new Map(journalMetaRows.map(r => [r.id, r]));
      const personById = new Map(peopleRows.map(r => [r.id as string, r]));
      const personAccountById = new Map(personAccountRows.map(r => [r.id as string, r]));
      const openItemById = new Map(openItemRows.map(r => [r.id as string, r]));
      const settlementById = new Map(settlementRows.map(r => [r.id as string, r]));
      const inboxById = new Map(inboxRows.map(r => [r.id, r]));

      // Track final per-row staged ops so updating the same record twice in one page only emits one op.
      const stagedByTableAndId = new Map<string, Model>();
      const stageOp = (table: string, id: string, op: Model) => {
        stagedByTableAndId.set(`${table}:${id}`, op);
      };

      const mergedRevisions: Record<string, number> = {};
      const outboxStatusOverrides = new Map<
        string,
        {
          status: string;
          serverSeq?: number;
          serverAcceptedAt?: number;
          lastErrorCode?: string;
          lastErrorMessage?: string;
          rewritten?: RewrittenOutboxAction;
        }
      >();
      const conflictOps: Model[] = [];

      // Helper to mark an account for balance rebuild
      const markAccountRebuild = (accountId: AccountId, dateMs: number) => {
        const prev = earliestTxDateByAccount.get(accountId);
        if (prev === undefined || dateMs < prev) {
          earliestTxDateByAccount.set(accountId, dateMs);
        }
      };

      // Pre-compute unpushed local actions (pending / in_flight / held)
      const isUnpushed = (row: SyncOutboxAction) => {
        const override = outboxStatusOverrides.get(row.actionId);
        const status = override?.status ?? row.status;
        return status === 'pending' || status === 'in_flight' || status === 'held';
      };

      const orderedEntries = [...entries].sort((a, b) => a.serverSeq - b.serverSeq);

      for (const entry of orderedEntries) {
        if (currentState && entry.serverSeq <= currentState.lastAcceptedCheckpoint) {
          continue;
        }
        appliedEntryCount++;

        for (const [key, rev] of Object.entries(entry.revisions)) {
          mergedRevisions[key] = Math.max(mergedRevisions[key] ?? 0, rev);
        }

        const localMatchingAction = existingOutboxByActionId.get(entry.actionId);
        const isOwnAction = localMatchingAction !== undefined;

        if (isOwnAction) {
          // Mark our own action as applied if we missed the push response.
          if (localMatchingAction.status !== 'applied') {
            outboxStatusOverrides.set(entry.actionId, {
              status: 'applied',
              serverSeq: entry.serverSeq,
              serverAcceptedAt: entry.serverAcceptedAt,
            });
          }
          // Check if there are newer unpushed local edits on any aggregate touched by this entry.
          // If so, do NOT overwrite those newer unpushed local edits!
          const touchedKeys = new Set(Object.keys(entry.revisions));
          const hasNewerUnpushedEdit = outboxRows.some(row => {
            if (row.actionId === entry.actionId) return false;
            if (row.sequenceNum <= localMatchingAction.sequenceNum) return false;
            if (!isUnpushed(row)) return false;
            const rowKeys: string[] = JSON.parse(row.aggregateKeysJson);
            return rowKeys.some(k => touchedKeys.has(k));
          });
          // Always ensure audit logs are idempotently present.
          for (const rawAudit of entry.auditLogs as SyncAuditEventPayload[]) {
            if (!existingAuditIds.has(rawAudit.id)) {
              existingAuditIds.add(rawAudit.id);
              stageOp(
                'audit_logs',
                rawAudit.id,
                database.get<AuditLog>('audit_logs').prepareCreate(row => {
                  row._raw.id = rawAudit.id;
                  row.workplaceId = workplaceId;
                  row.entityType = rawAudit.entityType as AuditEntityType;
                  row.entityId = rawAudit.entityId;
                  row.action = rawAudit.action as AuditAction;
                  row.changes = rawAudit.changes;
                  row.timestamp = rawAudit.timestamp;
                  row.source = rawAudit.source;
                  row.eventType = rawAudit.eventType;
                  row.correlationId = rawAudit.correlationId;
                  setTimestamps(row, { createdAt: rawAudit.createdAt });
                }),
              );
            }
          }
          if (hasNewerUnpushedEdit || localMatchingAction.status === 'applied') {
            // Skip overwriting local book rows since our own edit (or a newer one) is already local.
            continue;
          }
        }

        // For remote entries (not our own actionId), detect competing unpushed local edits.
        if (!isOwnAction) {
          const blockedActionIds = new Set<string>();
          const blockedAggregateKeys = new Set<string>();

          // Pre-index pulled active planned-payment occurrences by canonical
          // (workplaceId, plannedPaymentId, occurrenceDay) identity.
          const pulledJournals = arrayField<SyncJournalPayload>(entry.entities, 'journals');
          const pulledTransactions = arrayField<SyncTransactionPayload>(
            entry.entities,
            'transactions',
          );
          const pulledMetaByJournalId = new Map<string, SyncJournalMetadataPayload>();
          for (const meta of arrayField<SyncJournalMetadataPayload>(
            entry.entities,
            'journalMetadata',
          )) {
            pulledMetaByJournalId.set(meta.journalId, meta);
          }
          const pulledOccurrenceByKey = new Map<
            string,
            {
              journal: SyncJournalPayload;
              transactions: SyncTransactionPayload[];
              occurrenceDay: number;
            }
          >();
          for (const jrn of pulledJournals) {
            if (jrn.plannedPaymentId && jrn.deletedAt === null) {
              const meta = pulledMetaByJournalId.get(jrn.id);
              const occDay = extractOccurrenceDay(jrn.journalDate, meta?.metadataJson);
              const occKey = buildOccurrenceIdentityKey(workplaceId, jrn.plannedPaymentId, occDay);
              pulledOccurrenceByKey.set(occKey, {
                journal: jrn,
                transactions: pulledTransactions.filter(t => t.journalId === jrn.id),
                occurrenceDay: occDay,
              });
            }
          }

          const retiredDupToCanonical = new Map<
            JournalId,
            { canonicalId: JournalId; actionId: SyncActionId }
          >();

          for (const row of outboxRows) {
            if (!isUnpushed(row)) continue;
            if (row.kind === 'audit.append') continue;

            // Rewrite queued dependent actions whose prerequisite duplicate journal was converged.
            if (retiredDupToCanonical.size > 0) {
              for (const [dupId, { canonicalId, actionId: convergedId }] of retiredDupToCanonical) {
                const currentOverride = outboxStatusOverrides.get(row.actionId);
                const rewritten = rewriteOutboxActionJournalId(
                  {
                    actionId: row.actionId as SyncActionId,
                    kind: row.kind as SyncActionKind,
                    primaryAggregateKey: parseSyncAggregateKey(
                      currentOverride?.rewritten?.primaryAggregateKey ?? row.primaryAggregateKey,
                    ),
                    aggregateKeys: (
                      currentOverride?.rewritten?.aggregateKeys ??
                      (JSON.parse(row.aggregateKeysJson) as string[])
                    ).map(parseSyncAggregateKey),
                    dependencies: (
                      currentOverride?.rewritten?.dependencies ??
                      (JSON.parse(row.dependenciesJson) as string[])
                    ).map(parseSyncAggregateKey),
                    baseRevisions:
                      currentOverride?.rewritten?.baseRevisions ??
                      JSON.parse(row.baseRevisionsJson),
                    prerequisiteActionIds:
                      currentOverride?.rewritten?.prerequisiteActionIds ??
                      JSON.parse(row.prerequisiteActionIdsJson),
                    payload: currentOverride?.rewritten?.payload ?? JSON.parse(row.payloadJson),
                    auditEvents:
                      currentOverride?.rewritten?.auditEvents ?? JSON.parse(row.auditEventsJson),
                  },
                  dupId,
                  canonicalId,
                  {
                    canonicalRevision:
                      entry.revisions[formatSyncAggregateKey('journal', canonicalId)],
                    convergedActionId: convergedId,
                  },
                );
                if (rewritten) {
                  outboxStatusOverrides.set(row.actionId, {
                    ...(currentOverride ?? { status: row.status }),
                    rewritten,
                  });
                }
              }
            }

            const currentOverride = outboxStatusOverrides.get(row.actionId);
            const rowKeys: string[] =
              currentOverride?.rewritten?.aggregateKeys ?? JSON.parse(row.aggregateKeysJson);
            const rowBaseRevs: Record<string, number | null> =
              currentOverride?.rewritten?.baseRevisions ?? JSON.parse(row.baseRevisionsJson);
            const rowPayload: Record<string, unknown> =
              currentOverride?.rewritten?.payload ?? JSON.parse(row.payloadJson);

            // Planned payment occurrence convergence on pull before revision_mismatch check.
            if (
              row.kind === 'planned_payment.occurrence_settle' &&
              pulledOccurrenceByKey.size > 0
            ) {
              const localJrn =
                (rowPayload.journal as SyncJournalPayload | undefined) ??
                (rowPayload.captureJournal as SyncJournalPayload | undefined);
              const localPlanId =
                typeof rowPayload.plannedPaymentId === 'string'
                  ? rowPayload.plannedPaymentId
                  : (localJrn?.plannedPaymentId ?? null);
              if (localJrn && localPlanId && localJrn.deletedAt === null) {
                const localMeta = rowPayload.journalMetadata as
                  SyncJournalMetadataPayload | undefined;
                const localOccDay = extractOccurrenceDay(
                  localJrn.journalDate,
                  localMeta?.metadataJson,
                  typeof rowPayload.occurrenceDay === 'number'
                    ? rowPayload.occurrenceDay
                    : undefined,
                );
                const occKey = buildOccurrenceIdentityKey(workplaceId, localPlanId, localOccDay);
                const pulledOcc = pulledOccurrenceByKey.get(occKey);
                if (pulledOcc && pulledOcc.journal.id !== localJrn.id) {
                  const localTxs = Array.isArray(rowPayload.transactions)
                    ? (rowPayload.transactions as SyncTransactionPayload[])
                    : [];
                  const retireLocalDuplicate = async (canonicalId: JournalId) => {
                    const dupJournals = await database
                      .get<Journal>('journals')
                      .query(Q.where('workplace_id', workplaceId), Q.where('id', localJrn.id))
                      .fetch();
                    for (const dj of dupJournals) {
                      if (rawOf(dj).deleted_at == null) {
                        stageOp(
                          'journals',
                          dj.id,
                          dj.prepareUpdate(r => {
                            setTimestamps(r, { updatedAt: syncedAt, deletedAt: syncedAt });
                          }),
                        );
                      }
                    }
                    const dupTxs = await database
                      .get<Transaction>('transactions')
                      .query(
                        Q.where('workplace_id', workplaceId),
                        Q.where('journal_id', localJrn.id),
                      )
                      .fetch();
                    for (const dt of dupTxs) {
                      if (rawOf(dt).deleted_at == null) {
                        if (localJrn.status === JournalStatus.POSTED) {
                          markAccountRebuild(dt.accountId, dt.transactionDate);
                        }
                        stageOp(
                          'transactions',
                          dt.id,
                          dt.prepareUpdate(r => {
                            setTimestamps(r, { updatedAt: syncedAt, deletedAt: syncedAt });
                          }),
                        );
                      }
                    }
                    const dupInbox = await database
                      .get<TransactionInboxRecord>('transaction_inbox_records')
                      .query(
                        Q.where('workplace_id', workplaceId),
                        Q.or(
                          Q.where('linked_journal_id', localJrn.id),
                          Q.where('duplicate_journal_id', localJrn.id),
                        ),
                      )
                      .fetch();
                    for (const inb of dupInbox) {
                      stageOp(
                        'transaction_inbox_records',
                        inb.id,
                        inb.prepareUpdate(r => {
                          if (r.linkedJournalId === localJrn.id) r.linkedJournalId = canonicalId;
                          if (r.duplicateJournalId === localJrn.id)
                            r.duplicateJournalId = canonicalId;
                          setTimestamps(r, { updatedAt: syncedAt });
                        }),
                      );
                    }
                  };

                  // Rules 1 & 2: local PLANNED duplicate or late PLANNED copy
                  if (localJrn.status === JournalStatus.PLANNED) {
                    await retireLocalDuplicate(pulledOcc.journal.id);
                    retiredDupToCanonical.set(localJrn.id, {
                      canonicalId: pulledOcc.journal.id,
                      actionId: row.actionId as SyncActionId,
                    });
                    outboxStatusOverrides.set(row.actionId, {
                      status: 'applied',
                      serverSeq: entry.serverSeq,
                      serverAcceptedAt: entry.serverAcceptedAt,
                    });
                    continue;
                  }

                  // Rules 3, 4, 5: competing POSTED vs accepted POSTED
                  if (
                    localJrn.status === JournalStatus.POSTED &&
                    pulledOcc.journal.status === JournalStatus.POSTED
                  ) {
                    const entriesMatch = arePostedFinancialEntriesEqual(
                      pulledOcc.journal.currencyCode,
                      pulledOcc.transactions,
                      localJrn.currencyCode,
                      localTxs,
                      { leftJournalId: pulledOcc.journal.id, rightJournalId: localJrn.id },
                    );
                    if (entriesMatch) {
                      await retireLocalDuplicate(pulledOcc.journal.id);
                      retiredDupToCanonical.set(localJrn.id, {
                        canonicalId: pulledOcc.journal.id,
                        actionId: row.actionId as SyncActionId,
                      });
                      const localAudits: SyncAuditEventPayload[] = JSON.parse(row.auditEventsJson);
                      const hasExtraEvidence =
                        localAudits.length > 0 ||
                        Boolean(rowPayload.inboxRecord) ||
                        (Array.isArray(rowPayload.inboxRecords) &&
                          rowPayload.inboxRecords.length > 0) ||
                        Boolean(localMeta?.originalSmsId) ||
                        Boolean(localMeta?.referenceNumber);
                      if (!hasExtraEvidence) {
                        outboxStatusOverrides.set(row.actionId, {
                          status: 'applied',
                          serverSeq: entry.serverSeq,
                          serverAcceptedAt: entry.serverAcceptedAt,
                        });
                      }
                      continue;
                    } else {
                      // Diverging POSTED: never leave two active POSTED journals.
                      await retireLocalDuplicate(pulledOcc.journal.id);
                      const canonKey = formatSyncAggregateKey('journal', pulledOcc.journal.id);
                      const conflictId = generator();
                      const proposal: SyncConflictProposalPayload = {
                        conflictId,
                        actionId: row.actionId,
                        workplaceId,
                        aggregateKey: canonKey,
                        entityType: 'journal',
                        entityId: pulledOcc.journal.id,
                        conflictReason: 'planned_occurrence_diverged',
                        acceptedRevision: entry.revisions[canonKey] ?? 1,
                        acceptedSeq: entry.serverSeq,
                        acceptedAt: entry.serverAcceptedAt,
                        acceptedByDeviceId: entry.originDeviceId,
                        acceptedState: entry.entities,
                        proposedBaseRevision: rowBaseRevs[canonKey] ?? null,
                        proposedActionKind: row.kind,
                      };
                      conflictOps.push(
                        syncConflictRepository.prepareUpsertSync(existingConflictByActionId, {
                          workplaceId,
                          proposal,
                          proposedAction: {
                            actionId: row.actionId,
                            kind: row.kind,
                            primaryAggregateKey: row.primaryAggregateKey,
                            aggregateKeys: rowKeys,
                            baseRevisions: rowBaseRevs,
                            dependencies: JSON.parse(row.dependenciesJson),
                            payload: rowPayload,
                            auditEvents: JSON.parse(row.auditEventsJson),
                            clientEditedAt: row.clientEditedAt,
                          },
                        }),
                      );
                      createdConflictCount++;
                      outboxStatusOverrides.set(row.actionId, {
                        status: 'conflicted',
                        lastErrorCode: 'planned_occurrence_diverged',
                        lastErrorMessage:
                          'Competing POSTED entries for the same planned payment occurrence differ',
                      });
                      blockedActionIds.add(row.actionId);
                      for (const k of rowKeys) blockedAggregateKeys.add(k);
                      continue;
                    }
                  }
                }
              }
            }

            const overlappingKey = rowKeys.find(k => {
              if (!(k in entry.revisions)) return false;
              // Two devices settling occurrences of the same planned payment advance
              // planned_payment:<id> monotonically without creating a revision conflict
              // unless the planned payment itself was deleted.
              if (
                row.kind === 'planned_payment.occurrence_settle' &&
                k.startsWith('planned_payment:') &&
                !entry.kind.endsWith('.delete') &&
                entry.tombstones.length === 0
              ) {
                return false;
              }
              return true;
            });
            if (overlappingKey) {
              const incomingRev = entry.revisions[overlappingKey];
              const localBaseRev = rowBaseRevs[overlappingKey] ?? null;
              if (localBaseRev === null || localBaseRev < incomingRev) {
                const { entityType, entityId } = splitSyncAggregateKey(
                  parseSyncAggregateKey(overlappingKey),
                );
                if (!isConflictEligibleEntityType(entityType)) continue;
                const isDeleted =
                  entry.tombstones.length > 0 ||
                  entry.kind.endsWith('.delete') ||
                  entry.kind === 'person_account.unlink';
                const conflictId = generator();
                const proposal: SyncConflictProposalPayload = {
                  conflictId,
                  actionId: row.actionId,
                  workplaceId,
                  aggregateKey: overlappingKey,
                  entityType,
                  entityId,
                  conflictReason: isDeleted ? 'accepted_deletion' : 'revision_mismatch',
                  acceptedRevision: incomingRev,
                  acceptedSeq: entry.serverSeq,
                  acceptedAt: entry.serverAcceptedAt,
                  acceptedByDeviceId: entry.originDeviceId,
                  acceptedState: entry.entities,
                  proposedBaseRevision: localBaseRev,
                  proposedActionKind: row.kind,
                };
                conflictOps.push(
                  syncConflictRepository.prepareUpsertSync(existingConflictByActionId, {
                    workplaceId,
                    proposal,
                    proposedAction: {
                      actionId: row.actionId,
                      kind: row.kind,
                      primaryAggregateKey: row.primaryAggregateKey,
                      aggregateKeys: rowKeys,
                      baseRevisions: rowBaseRevs,
                      dependencies: JSON.parse(row.dependenciesJson),
                      payload: rowPayload,
                      auditEvents: JSON.parse(row.auditEventsJson),
                      clientEditedAt: row.clientEditedAt,
                    },
                  }),
                );
                createdConflictCount++;
                outboxStatusOverrides.set(row.actionId, {
                  status: 'conflicted',
                  lastErrorCode: proposal.conflictReason,
                  lastErrorMessage: `Pulled newer server revision ${incomingRev} for ${overlappingKey}`,
                });
                blockedActionIds.add(row.actionId);
                for (const k of rowKeys) blockedAggregateKeys.add(k);
                continue;
              }
            }

            // Hold dependent actions
            const prereqs: string[] =
              currentOverride?.rewritten?.prerequisiteActionIds ??
              JSON.parse(row.prerequisiteActionIdsJson);
            const deps: string[] =
              currentOverride?.rewritten?.dependencies ?? JSON.parse(row.dependenciesJson);
            if (
              prereqs.some(id => blockedActionIds.has(id)) ||
              deps.some(k => blockedAggregateKeys.has(k)) ||
              rowKeys.some(k => blockedAggregateKeys.has(k))
            ) {
              outboxStatusOverrides.set(row.actionId, {
                ...(currentOverride ?? {}),
                status: 'held',
                lastErrorCode: 'HELD_BY_CONFLICT',
                lastErrorMessage: 'Waiting on conflicted prerequisite action',
              });
              blockedActionIds.add(row.actionId);
              for (const k of rowKeys) blockedAggregateKeys.add(k);
            }
          }
        }

        // Apply entity changes from entry.entities
        const ent = entry.entities;

        if (ent.workplace && typeof ent.workplace === 'object' && workplaceRow) {
          const wp = ent.workplace as SyncWorkplacePayload;
          stageOp(
            'workplaces',
            wp.id,
            workplaceRow.prepareUpdate(row => {
              row.name = wp.name;
              row.icon = wp.icon;
              row.defaultCurrencyCode = wp.defaultCurrencyCode;
              setTimestamps(row, { updatedAt: wp.updatedAt });
            }),
          );
        }

        if (ent.workplaceSettings && typeof ent.workplaceSettings === 'object') {
          const ws = ent.workplaceSettings as SyncWorkplaceSettingsPayload;
          updatedSettings = ws;
          stageOp(
            'workplace_settings',
            workplaceId,
            workplaceSettingsRepository.prepareUpsertSync(
              workplaceId,
              settingsRow,
              normalizeSyncedWorkplaceSettings({
                ...ws,
                automaticTransactionCapture: ws.automaticTransactionCapture ?? undefined,
              }),
            ),
          );
        }

        // Accounts
        const accountsCol = database.get<Account>('accounts');
        for (const acc of arrayField<SyncAccountPayload>(ent, 'accounts')) {
          const existing = accountById.get(acc.id);
          const op = existing
            ? existing.prepareUpdate(row => {
                row.name = acc.name;
                row.accountType = acc.accountType as AccountType;
                row.accountSubtype = (acc.accountSubtype ?? undefined) as
                  AccountSubtype | undefined;
                row.currencyCode = acc.currencyCode;
                row.parentAccountId = acc.parentAccountId ?? undefined;
                row.description = acc.description ?? undefined;
                row.icon = acc.icon ?? undefined;
                row.color = acc.color ?? undefined;
                row.orderNum = acc.orderNum ?? undefined;
                row.reconciledAt =
                  acc.reconciledAt !== null ? new Date(acc.reconciledAt) : undefined;
                row.archivedAt = acc.archivedAt !== null ? new Date(acc.archivedAt) : undefined;
                setTimestamps(row, { updatedAt: acc.updatedAt, deletedAt: acc.deletedAt });
              })
            : accountsCol.prepareCreate(row => {
                row._raw.id = acc.id;
                row.workplaceId = workplaceId;
                row.name = acc.name;
                row.accountType = acc.accountType as AccountType;
                row.accountSubtype = (acc.accountSubtype ?? undefined) as
                  AccountSubtype | undefined;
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
              });
          accountById.set(acc.id, op);
          stageOp('accounts', acc.id, op);
        }

        // Cleared / removed account metadata
        for (const accId of arrayField<string>(ent, 'clearedAccountMetadataAccountIds')) {
          for (const meta of accountMetaById.values()) {
            if (rawOf(meta).account_id === accId) {
              stageOp('account_metadata', meta.id, meta.prepareDestroyPermanently());
              accountMetaById.delete(meta.id);
            }
          }
        }
        for (const metaId of arrayField<string>(ent, 'removedAccountMetadataIds')) {
          const existing = accountMetaById.get(metaId);
          if (existing) {
            stageOp('account_metadata', existing.id, existing.prepareDestroyPermanently());
            accountMetaById.delete(metaId);
          }
        }
        const accMetaCol = database.get<AccountMetadata>('account_metadata');
        for (const meta of arrayField<SyncAccountMetadataPayload>(ent, 'accountMetadata')) {
          const existing = accountMetaById.get(meta.id);
          const op = existing
            ? existing.prepareUpdate(row => {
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
                setTimestamps(row, { updatedAt: meta.updatedAt });
              })
            : accMetaCol.prepareCreate(row => {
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
              });
          accountMetaById.set(meta.id, op);
          stageOp('account_metadata', meta.id, op);
        }

        // Account Matchers
        const matchersCol = database.get<AccountMatcher>('account_matchers');
        for (const matcher of arrayField<SyncAccountMatcherPayload>(ent, 'accountMatchers')) {
          const existing = matcherById.get(matcher.id);
          const op = existing
            ? existing.prepareUpdate(row => {
                row.accountId = matcher.accountId;
                row.definitionJson = matcher.definitionJson;
                row.conditionsKey = matcher.conditionsKey;
                row.isEnabled = matcher.isEnabled;
                row.provenance = matcher.provenance;
                setTimestamps(row, { updatedAt: matcher.updatedAt });
              })
            : matchersCol.prepareCreate(row => {
                row._raw.id = matcher.id;
                row.workplaceId = workplaceId;
                row.accountId = matcher.accountId;
                row.definitionJson = matcher.definitionJson;
                row.conditionsKey = matcher.conditionsKey;
                row.isEnabled = matcher.isEnabled;
                row.provenance = matcher.provenance;
                setTimestamps(row, { createdAt: matcher.createdAt, updatedAt: matcher.updatedAt });
              });
          matcherById.set(matcher.id, op);
          stageOp('account_matchers', matcher.id, op);
        }

        // Budgets & Budget Scopes
        const budgetsCol = database.get<Budget>('budgets');
        for (const budget of arrayField<SyncBudgetPayload>(ent, 'budgets')) {
          const existing = budgetById.get(budget.id);
          const op = existing
            ? existing.prepareUpdate(row => {
                row.name = budget.name;
                row.amount = budget.amount;
                row.currencyCode = budget.currencyCode;
                row.startMonth = budget.startMonth;
                row.intervalType = budget.intervalType;
                row.intervalN = budget.intervalN;
                row.startDate = budget.startDate ?? undefined;
                row.recurrenceDay = budget.recurrenceDay ?? undefined;
                row.recurrenceMonth = budget.recurrenceMonth ?? undefined;
                row.active = budget.active;
                row.assetAccountIds =
                  budget.assetAccountIds.length > 0
                    ? formatFundingAccountIds(budget.assetAccountIds)
                    : undefined;
                setTimestamps(row, { updatedAt: budget.updatedAt });
              })
            : budgetsCol.prepareCreate(row => {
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
              });
          budgetById.set(budget.id, op);
          stageOp('budgets', budget.id, op);
        }
        const incomingScopeIds = new Set(
          arrayField<SyncBudgetScopePayload>(ent, 'budgetScopes').map(s => s.id),
        );
        for (const budgetId of arrayField<string>(ent, 'replaceBudgetScopeBudgetIds')) {
          for (const scope of budgetScopeById.values()) {
            if (rawOf(scope).budget_id === budgetId && !incomingScopeIds.has(scope.id)) {
              stageOp('budget_scopes', scope.id, scope.prepareDestroyPermanently());
              budgetScopeById.delete(scope.id);
            }
          }
        }
        for (const scopeId of arrayField<string>(ent, 'removedBudgetScopeIds')) {
          const existing = budgetScopeById.get(scopeId);
          if (existing) {
            stageOp('budget_scopes', existing.id, existing.prepareDestroyPermanently());
            budgetScopeById.delete(scopeId);
          }
        }
        const scopesCol = database.get<BudgetScope>('budget_scopes');
        for (const scope of arrayField<SyncBudgetScopePayload>(ent, 'budgetScopes')) {
          const existing = budgetScopeById.get(scope.id);
          const op = existing
            ? existing.prepareUpdate(row => {
                rawOf(row).budget_id = scope.budgetId;
                rawOf(row).account_id = scope.accountId;
                setTimestamps(row, { updatedAt: scope.updatedAt });
              })
            : scopesCol.prepareCreate(row => {
                row._raw.id = scope.id;
                row.workplaceId = workplaceId;
                rawOf(row).budget_id = scope.budgetId;
                rawOf(row).account_id = scope.accountId;
                setTimestamps(row, { createdAt: scope.createdAt, updatedAt: scope.updatedAt });
              });
          budgetScopeById.set(scope.id, op);
          stageOp('budget_scopes', scope.id, op);
        }

        // Planned Payments
        const plansCol = database.get<PlannedPayment>('planned_payments');
        for (const plan of arrayField<SyncPlannedPaymentPayload>(ent, 'plannedPayments')) {
          const existing = planById.get(plan.id);
          const op = existing
            ? existing.prepareUpdate(row => {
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
                if (entry.kind === 'planned_payment.occurrence_settle') {
                  // Monotonic cursor advance: never regress nextOccurrence on occurrence settle.
                  const effectiveNext = Math.max(row.nextOccurrence, plan.nextOccurrence);
                  row.nextOccurrence = effectiveNext;
                  if (
                    plan.status === PlannedPaymentStatus.COMPLETED ||
                    (plan.endDate !== null && effectiveNext > plan.endDate)
                  ) {
                    row.status = PlannedPaymentStatus.COMPLETED;
                  } else {
                    row.status = plan.status as PlannedPaymentStatus;
                  }
                } else {
                  row.nextOccurrence = plan.nextOccurrence;
                  row.status = plan.status as PlannedPaymentStatus;
                }
                row.isAutoPost = plan.isAutoPost;
                row.recurrenceDay = plan.recurrenceDay ?? undefined;
                row.recurrenceMonth = plan.recurrenceMonth ?? undefined;
                setTimestamps(row, { updatedAt: plan.updatedAt, deletedAt: plan.deletedAt });
              })
            : plansCol.prepareCreate(row => {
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
              });
          planById.set(plan.id, op);
          stageOp('planned_payments', plan.id, op);
        }

        // Journals
        const journalsCol = database.get<Journal>('journals');
        for (const jrn of arrayField<SyncJournalPayload>(ent, 'journals')) {
          const existing = journalById.get(jrn.id);
          const op = existing
            ? existing.prepareUpdate(row => {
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
                setTimestamps(row, { updatedAt: jrn.updatedAt, deletedAt: jrn.deletedAt });
              })
            : journalsCol.prepareCreate(row => {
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
              });
          journalById.set(jrn.id, op);
          stageOp('journals', jrn.id, op);
        }

        // Transactions (running_balance intentionally excluded; rebuilt locally via intents)
        const txCol = database.get<Transaction>('transactions');
        for (const tx of arrayField<SyncTransactionPayload>(ent, 'transactions')) {
          markAccountRebuild(tx.accountId, tx.transactionDate);
          const existing = txById.get(tx.id);
          if (existing) {
            markAccountRebuild(existing.accountId, existing.transactionDate);
          }
          const op = existing
            ? existing.prepareUpdate(row => {
                row.journalId = tx.journalId;
                row.accountId = tx.accountId;
                row.amount = tx.amount;
                row.transactionType = tx.transactionType as TransactionType;
                row.currencyCode = tx.currencyCode;
                row.transactionDate = tx.transactionDate;
                row.notes = tx.notes ?? undefined;
                row.exchangeRate = tx.exchangeRate ?? undefined;
                setTimestamps(row, { updatedAt: tx.updatedAt, deletedAt: tx.deletedAt });
              })
            : txCol.prepareCreate(row => {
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
                setTimestamps(row, {
                  createdAt: tx.createdAt,
                  updatedAt: tx.updatedAt,
                  deletedAt: tx.deletedAt,
                });
              });
          txById.set(tx.id, op);
          stageOp('transactions', tx.id, op);
        }

        // Journal Metadata
        const jrnMetaCol = database.get<JournalMetadata>('journal_metadata');
        for (const meta of arrayField<SyncJournalMetadataPayload>(ent, 'journalMetadata')) {
          const existing = journalMetaById.get(meta.id);
          const op = existing
            ? existing.prepareUpdate(row => {
                rawOf(row).journal_id = meta.journalId;
                if (meta.importSource !== null) row.importSource = meta.importSource;
                row.originalSmsId = meta.originalSmsId ?? undefined;
                row.metadataJson = meta.metadataJson ?? undefined;
                row.referenceNumber = meta.referenceNumber ?? undefined;
                row.captureReviewState = meta.captureReviewState ?? undefined;
                row.hasHistoricalSmsEvidence = meta.hasHistoricalSmsEvidence ?? undefined;
                applyJournalMetadataProjections(row);
                setTimestamps(row, { updatedAt: meta.updatedAt });
              })
            : jrnMetaCol.prepareCreate(row => {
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
              });
          journalMetaById.set(meta.id, op);
          stageOp('journal_metadata', meta.id, op);
        }

        // People, PersonAccounts, OpenItems, SettlementAllocations
        const peopleCol = database.get<Person>('people');
        for (const person of arrayField<SyncPersonPayload>(ent, 'people')) {
          const existing = personById.get(person.id);
          const op = existing
            ? existing.prepareUpdate(row => {
                row.name = person.name;
                row.notes = person.notes ?? undefined;
                row.icon = (person.icon ?? undefined) as Person['icon'];
                row.color = person.color ?? undefined;
                row.defaultCurrencyCode = person.defaultCurrencyCode ?? undefined;
                row.paymentHandle = person.paymentHandle ?? undefined;
                row.phone = person.phone ?? undefined;
                row.email = person.email ?? undefined;
                row.isPinned = person.isPinned ?? undefined;
                row.archivedAt =
                  person.archivedAt !== null ? new Date(person.archivedAt) : undefined;
                setTimestamps(row, { updatedAt: person.updatedAt, deletedAt: person.deletedAt });
              })
            : peopleCol.prepareCreate(row => {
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
              });
          personById.set(person.id, op);
          stageOp('people', person.id, op);
        }

        const paCol = database.get<PersonAccount>('person_accounts');
        for (const link of arrayField<SyncPersonAccountPayload>(ent, 'personAccounts')) {
          const existing = personAccountById.get(link.id);
          const op = existing
            ? existing.prepareUpdate(row => {
                rawOf(row).person_id = link.personId;
                rawOf(row).account_id = link.accountId;
                setTimestamps(row, { updatedAt: link.updatedAt, deletedAt: link.deletedAt });
              })
            : paCol.prepareCreate(row => {
                row._raw.id = link.id;
                row.workplaceId = workplaceId;
                rawOf(row).person_id = link.personId;
                rawOf(row).account_id = link.accountId;
                setTimestamps(row, {
                  createdAt: link.createdAt,
                  updatedAt: link.updatedAt,
                  deletedAt: link.deletedAt,
                });
              });
          personAccountById.set(link.id, op);
          stageOp('person_accounts', link.id, op);
        }

        const oiCol = database.get<OpenItem>('open_items');
        for (const item of arrayField<SyncOpenItemPayload>(ent, 'openItems')) {
          const existing = openItemById.get(item.id);
          const op = existing
            ? existing.prepareUpdate(row => {
                rawOf(row).person_id = item.personId;
                rawOf(row).originating_journal_id = item.originatingJournalId;
                rawOf(row).account_id = item.accountId;
                row.direction = item.direction;
                row.originalAmount = item.originalAmount;
                row.currencyCode = item.currencyCode;
                setTimestamps(row, { updatedAt: item.updatedAt, deletedAt: item.deletedAt });
              })
            : oiCol.prepareCreate(row => {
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
              });
          openItemById.set(item.id, op);
          stageOp('open_items', item.id, op);
        }

        const saCol = database.get<SettlementAllocation>('settlement_allocations');
        for (const alloc of arrayField<SyncSettlementAllocationPayload>(
          ent,
          'settlementAllocations',
        )) {
          const existing = settlementById.get(alloc.id);
          const op = existing
            ? existing.prepareUpdate(row => {
                rawOf(row).person_id = alloc.personId;
                rawOf(row).open_item_id = alloc.openItemId;
                rawOf(row).settlement_journal_id = alloc.settlementJournalId;
                rawOf(row).account_id = alloc.accountId;
                row.allocationKind = alloc.allocationKind;
                row.amount = alloc.amount;
                row.isActive = alloc.isActive;
                setTimestamps(row, { updatedAt: alloc.updatedAt, deletedAt: alloc.deletedAt });
              })
            : saCol.prepareCreate(row => {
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
              });
          settlementById.set(alloc.id, op);
          stageOp('settlement_allocations', alloc.id, op);
        }

        // Inbox Records
        const inboxCol = database.get<TransactionInboxRecord>('transaction_inbox_records');
        for (const inbox of arrayField<SyncInboxRecordPayload>(ent, 'inboxRecords')) {
          const existing = inboxById.get(inbox.id);
          const op = existing
            ? existing.prepareUpdate(row => {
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
                row.lastScannedAt = inbox.lastScannedAt;
                row.processedAt = inbox.processedAt ?? undefined;
                setTimestamps(row, { updatedAt: inbox.updatedAt });
              })
            : inboxCol.prepareCreate(row => {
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
              });
          inboxById.set(inbox.id, op);
          stageOp('transaction_inbox_records', inbox.id, op);
        }

        // Apply hard-delete tombstones
        for (const rawTomb of entry.tombstones as SyncHardDeleteTombstone[]) {
          if (rawTomb.entityType === 'budget') {
            const existingBudget = budgetById.get(rawTomb.entityId);
            if (existingBudget) {
              stageOp('budgets', existingBudget.id, existingBudget.prepareDestroyPermanently());
              budgetById.delete(rawTomb.entityId);
            }
            for (const scope of budgetScopeById.values()) {
              if (rawOf(scope).budget_id === rawTomb.entityId) {
                stageOp('budget_scopes', scope.id, scope.prepareDestroyPermanently());
                budgetScopeById.delete(scope.id);
              }
            }
          } else if (rawTomb.entityType === 'account_matcher') {
            const existingMatcher = matcherById.get(rawTomb.entityId);
            if (existingMatcher) {
              stageOp(
                'account_matchers',
                existingMatcher.id,
                existingMatcher.prepareDestroyPermanently(),
              );
              matcherById.delete(rawTomb.entityId);
            }
          }
        }

        // Append audit logs idempotently (never enters Conflicts)
        const auditCol = database.get<AuditLog>('audit_logs');
        for (const rawAudit of entry.auditLogs as SyncAuditEventPayload[]) {
          if (!existingAuditIds.has(rawAudit.id)) {
            existingAuditIds.add(rawAudit.id);
            stageOp(
              'audit_logs',
              rawAudit.id,
              auditCol.prepareCreate(row => {
                row._raw.id = rawAudit.id;
                row.workplaceId = workplaceId;
                row.entityType = rawAudit.entityType as AuditEntityType;
                row.entityId = rawAudit.entityId;
                row.action = rawAudit.action as AuditAction;
                row.changes = rawAudit.changes;
                row.timestamp = rawAudit.timestamp;
                row.source = rawAudit.source;
                row.eventType = rawAudit.eventType;
                row.correlationId = rawAudit.correlationId;
                setTimestamps(row, { createdAt: rawAudit.createdAt });
              }),
            );
          }
        }
      }

      const ops: Model[] = [...stagedByTableAndId.values(), ...conflictOps];

      // Outbox status updates (applied / conflicted / held / rewritten) and pruning applied actions up to nextSeq
      for (const row of outboxRows) {
        const override = outboxStatusOverrides.get(row.actionId);
        const effectiveStatus = override?.status ?? row.status;
        const effectiveSeq = override?.serverSeq ?? row.serverSeq ?? null;
        if (effectiveStatus === 'applied' && effectiveSeq !== null && effectiveSeq <= nextSeq) {
          ops.push(row.prepareDestroyPermanently());
        } else if (override) {
          ops.push(
            row.prepareUpdate(item => {
              item.status = override.status;
              if (override.serverSeq !== undefined) {
                item.serverSeq = Math.max(item.serverSeq ?? 0, override.serverSeq);
              }
              if (override.serverAcceptedAt !== undefined) {
                item.serverAcceptedAt = override.serverAcceptedAt;
              }
              if (override.lastErrorCode !== undefined) {
                item.lastErrorCode = override.lastErrorCode;
              }
              if (override.lastErrorMessage !== undefined) {
                item.lastErrorMessage = override.lastErrorMessage;
              }
              if (override.rewritten) {
                item.primaryAggregateKey = override.rewritten.primaryAggregateKey;
                item.aggregateKeysJson = JSON.stringify(override.rewritten.aggregateKeys);
                item.dependenciesJson = JSON.stringify(override.rewritten.dependencies);
                item.baseRevisionsJson = JSON.stringify(override.rewritten.baseRevisions);
                item.prerequisiteActionIdsJson = JSON.stringify(
                  override.rewritten.prerequisiteActionIds,
                );
                item.payloadJson = JSON.stringify(override.rewritten.payload);
                item.auditEventsJson = JSON.stringify(override.rewritten.auditEvents);
              }
            }),
          );
        }
      }

      // Record updated entity revisions
      if (Object.keys(mergedRevisions).length > 0) {
        const prepareRevisions = await workplaceSyncStateRepository.prepareEntityRevisionUpserts(
          workplaceId,
          mergedRevisions,
          nextSeq,
        );
        ops.push(...prepareRevisions());
      }

      // Stage balance rebuild intents for all affected accounts
      const rebuildRequests: BalanceRebuildRequest[] = [];
      for (const [accountId, fromDate] of earliestTxDateByAccount) {
        rebuildRequests.push({ workplaceId, accountId, fromDate });
      }
      if (rebuildRequests.length > 0) {
        const prepareRebuilds =
          await balanceRebuildIntentRepository.prepareUpserts(rebuildRequests);
        ops.push(...prepareRebuilds());
      }

      // Advance checkpoint LAST in this same atomic transaction
      const effectiveCheckpoint = Math.max(currentState?.lastAcceptedCheckpoint ?? 0, nextSeq);
      const stateOp = currentState
        ? currentState.prepareUpdate(row => {
            row.lastAcceptedCheckpoint = effectiveCheckpoint;
            row.lastSyncedAt = syncedAt;
            row.lastSyncError = undefined;
            if (row.syncPausedReason === 'auth_required') {
              row.syncPausedReason = undefined;
            }
          })
        : database.get<WorkplaceSyncState>('workplace_sync_states').prepareCreate(row => {
            row._raw.id = workplaceId;
            row.workplaceId = workplaceId;
            row.cloudWorkplaceId = workplaceId;
            row.syncMode = 'automatic';
            row.lastAcceptedCheckpoint = effectiveCheckpoint;
            row.lastSyncedAt = syncedAt;
          });
      ops.push(stateOp);

      await database.batch(ops);
    });

    return {
      appliedEntryCount,
      createdConflictCount,
      updatedSettings,
      rebuildAccountIds: [...earliestTxDateByAccount.keys()],
      nextCheckpoint: nextSeq,
    };
  }

  /**
   * Atomically applies a server `planned_occurrence_converged` push outcome:
   * retires the duplicate local journal and its child rows (staging balance rebuilds
   * if it was POSTED), retargets local inbox records, rewrites queued dependent outbox
   * actions to reference `canonicalJournalId`, advances the local planned payment cursor
   * monotonically, upserts entity revisions, and marks/prunes the converged outbox action.
   */
  async applyPushOccurrenceConvergence(
    input: ApplyPushOccurrenceConvergenceInput,
  ): Promise<ApplyPushOccurrenceConvergenceResult> {
    const {
      workplaceId,
      actionId,
      canonicalJournalId,
      duplicateJournalId,
      plannedPaymentId,
      nextOccurrence,
      plannedPaymentStatus,
      serverSeq,
      serverAcceptedAt,
      newRevisions,
      syncedAt,
    } = input;
    validateWorkplaceId(workplaceId);

    let retiredDuplicateJournal = false;
    let rewrittenOutboxActionCount = 0;
    const earliestTxDateByAccount = new Map<AccountId, number>();
    const shouldRetireDup =
      Boolean(duplicateJournalId) &&
      Boolean(canonicalJournalId) &&
      duplicateJournalId !== canonicalJournalId;

    await database.write(async () => {
      const [
        syncStateRows,
        outboxRows,
        dupJournalRows,
        dupTxRows,
        dupOpenItemRows,
        dupSettlementRows,
        dupInboxRows,
        planRows,
      ] = await Promise.all([
        database
          .get<WorkplaceSyncState>('workplace_sync_states')
          .query(Q.where('workplace_id', workplaceId))
          .fetch(),
        database
          .get<SyncOutboxAction>('sync_outbox_actions')
          .query(Q.where('workplace_id', workplaceId), Q.sortBy('sequence_num', Q.asc))
          .fetch(),
        shouldRetireDup
          ? database
              .get<Journal>('journals')
              .query(Q.where('workplace_id', workplaceId), Q.where('id', duplicateJournalId!))
              .fetch()
          : Promise.resolve([]),
        shouldRetireDup
          ? database
              .get<Transaction>('transactions')
              .query(
                Q.where('workplace_id', workplaceId),
                Q.where('journal_id', duplicateJournalId!),
              )
              .fetch()
          : Promise.resolve([]),
        shouldRetireDup
          ? database
              .get<OpenItem>('open_items')
              .query(
                Q.where('workplace_id', workplaceId),
                Q.where('originating_journal_id', duplicateJournalId!),
              )
              .fetch()
          : Promise.resolve([]),
        shouldRetireDup
          ? database
              .get<SettlementAllocation>('settlement_allocations')
              .query(
                Q.where('workplace_id', workplaceId),
                Q.where('settlement_journal_id', duplicateJournalId!),
              )
              .fetch()
          : Promise.resolve([]),
        shouldRetireDup
          ? database
              .get<TransactionInboxRecord>('transaction_inbox_records')
              .query(
                Q.where('workplace_id', workplaceId),
                Q.or(
                  Q.where('linked_journal_id', duplicateJournalId!),
                  Q.where('duplicate_journal_id', duplicateJournalId!),
                ),
              )
              .fetch()
          : Promise.resolve([]),
        plannedPaymentId
          ? database
              .get<PlannedPayment>('planned_payments')
              .query(Q.where('workplace_id', workplaceId), Q.where('id', plannedPaymentId))
              .fetch()
          : Promise.resolve([]),
      ]);

      const currentState = syncStateRows[0];
      const ops: Model[] = [];

      if (shouldRetireDup && canonicalJournalId && duplicateJournalId) {
        const dupJournal = dupJournalRows[0];
        const wasPosted = dupJournal?.status === JournalStatus.POSTED;
        if (dupJournal && rawOf(dupJournal).deleted_at == null) {
          retiredDuplicateJournal = true;
          ops.push(
            dupJournal.prepareUpdate(row => {
              setTimestamps(row, { updatedAt: syncedAt, deletedAt: syncedAt });
            }),
          );
        }
        for (const tx of dupTxRows) {
          if (rawOf(tx).deleted_at == null) {
            if (wasPosted) {
              const prev = earliestTxDateByAccount.get(tx.accountId);
              if (prev === undefined || tx.transactionDate < prev) {
                earliestTxDateByAccount.set(tx.accountId, tx.transactionDate);
              }
            }
            ops.push(
              tx.prepareUpdate(row => {
                setTimestamps(row, { updatedAt: syncedAt, deletedAt: syncedAt });
              }),
            );
          }
        }
        for (const oi of dupOpenItemRows) {
          if (rawOf(oi).deleted_at == null) {
            ops.push(
              oi.prepareUpdate(row => {
                setTimestamps(row, { updatedAt: syncedAt, deletedAt: syncedAt });
              }),
            );
          }
        }
        for (const sa of dupSettlementRows) {
          if (rawOf(sa).deleted_at == null) {
            ops.push(
              sa.prepareUpdate(row => {
                setTimestamps(row, { updatedAt: syncedAt, deletedAt: syncedAt });
              }),
            );
          }
        }
        for (const inb of dupInboxRows) {
          ops.push(
            inb.prepareUpdate(row => {
              if (row.linkedJournalId === duplicateJournalId) {
                row.linkedJournalId = canonicalJournalId as JournalId;
              }
              if (row.duplicateJournalId === duplicateJournalId) {
                row.duplicateJournalId = canonicalJournalId as JournalId;
              }
              setTimestamps(row, { updatedAt: syncedAt });
            }),
          );
        }
      }

      // Monotonic cursor update on the local planned payment.
      const plan = planRows[0];
      if (plan && nextOccurrence !== undefined) {
        const effectiveNext = Math.max(plan.nextOccurrence, nextOccurrence);
        const nextStatus =
          plannedPaymentStatus === PlannedPaymentStatus.COMPLETED ||
          (plan.endDate !== undefined && effectiveNext > plan.endDate)
            ? PlannedPaymentStatus.COMPLETED
            : plan.status;
        if (effectiveNext !== plan.nextOccurrence || nextStatus !== plan.status) {
          ops.push(
            plan.prepareUpdate(row => {
              row.nextOccurrence = effectiveNext;
              row.status = nextStatus;
              setTimestamps(row, { updatedAt: syncedAt });
            }),
          );
        }
      }

      const canonicalRevision =
        canonicalJournalId && newRevisions
          ? newRevisions[formatSyncAggregateKey('journal', canonicalJournalId)]
          : undefined;

      // Mark/prune the converged outbox action and rewrite queued dependent actions.
      for (const row of outboxRows) {
        if (row.actionId === actionId) {
          if (
            serverSeq === undefined ||
            (currentState && serverSeq <= currentState.lastAcceptedCheckpoint)
          ) {
            ops.push(row.prepareDestroyPermanently());
          } else {
            ops.push(
              row.prepareUpdate(item => {
                item.status = 'applied';
                item.serverSeq = Math.max(item.serverSeq ?? 0, serverSeq);
                if (serverAcceptedAt !== undefined) {
                  item.serverAcceptedAt = serverAcceptedAt;
                }
                item.lastErrorCode = undefined;
                item.lastErrorMessage = undefined;
              }),
            );
          }
          continue;
        }

        if (
          shouldRetireDup &&
          canonicalJournalId &&
          duplicateJournalId &&
          (row.status === 'pending' || row.status === 'in_flight' || row.status === 'held')
        ) {
          const rewritten = rewriteOutboxActionJournalId(
            {
              actionId: row.actionId as SyncActionId,
              kind: row.kind as SyncActionKind,
              primaryAggregateKey: parseSyncAggregateKey(row.primaryAggregateKey),
              aggregateKeys: (JSON.parse(row.aggregateKeysJson) as string[]).map(
                parseSyncAggregateKey,
              ),
              dependencies: (JSON.parse(row.dependenciesJson) as string[]).map(
                parseSyncAggregateKey,
              ),
              baseRevisions: JSON.parse(row.baseRevisionsJson),
              prerequisiteActionIds: JSON.parse(row.prerequisiteActionIdsJson),
              payload: JSON.parse(row.payloadJson),
              auditEvents: JSON.parse(row.auditEventsJson),
            },
            duplicateJournalId as JournalId,
            canonicalJournalId as JournalId,
            {
              canonicalRevision,
              convergedActionId: actionId as SyncActionId,
            },
          );
          if (rewritten) {
            rewrittenOutboxActionCount++;
            ops.push(
              row.prepareUpdate(item => {
                item.primaryAggregateKey = rewritten.primaryAggregateKey;
                item.aggregateKeysJson = JSON.stringify(rewritten.aggregateKeys);
                item.dependenciesJson = JSON.stringify(rewritten.dependencies);
                item.baseRevisionsJson = JSON.stringify(rewritten.baseRevisions);
                item.prerequisiteActionIdsJson = JSON.stringify(rewritten.prerequisiteActionIds);
                item.payloadJson = JSON.stringify(rewritten.payload);
                item.auditEventsJson = JSON.stringify(rewritten.auditEvents);
                if (item.status === 'held' && rewritten.prerequisiteActionIds.length === 0) {
                  item.status = 'pending';
                  item.lastErrorCode = undefined;
                  item.lastErrorMessage = undefined;
                }
              }),
            );
          }
        }
      }

      if (newRevisions && Object.keys(newRevisions).length > 0) {
        const prepareRevisions = await workplaceSyncStateRepository.prepareEntityRevisionUpserts(
          workplaceId,
          newRevisions,
          serverSeq ?? currentState?.lastAcceptedCheckpoint ?? 0,
        );
        ops.push(...prepareRevisions());
      }

      if (earliestTxDateByAccount.size > 0) {
        const rebuildRequests: BalanceRebuildRequest[] = [];
        for (const [accountId, fromDate] of earliestTxDateByAccount) {
          rebuildRequests.push({ workplaceId, accountId, fromDate });
        }
        const prepareRebuilds =
          await balanceRebuildIntentRepository.prepareUpserts(rebuildRequests);
        ops.push(...prepareRebuilds());
      }

      if (ops.length > 0) {
        await database.batch(ops);
      }
    });

    return {
      retiredDuplicateJournal,
      rewrittenOutboxActionCount,
      rebuildAccountIds: [...earliestTxDateByAccount.keys()],
    };
  }
}

export const syncPullApplyRepository = new SyncPullApplyRepository();
