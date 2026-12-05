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
import Transaction from '@/src/data/models/Transaction';
import TransactionInboxRecord from '@/src/data/models/TransactionInboxRecord';
import Workplace from '@/src/data/models/Workplace';
import WorkplaceSettings from '@/src/data/models/WorkplaceSettings';
import {
  isRowSoftDeleted,
  prepareSyncedAccount,
  prepareSyncedAccountMatcher,
  prepareSyncedAccountMetadata,
  prepareSyncedAuditLog,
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
  rawOf,
  setTimestamps,
} from '@/src/data/repositories/syncEntityRowPrep';
import { workplaceSettingsRepository } from '@/src/data/repositories/WorkplaceSettingsRepository';
import type {
  SyncAccountMatcherPayload,
  SyncAccountMetadataPayload,
  SyncAccountPayload,
  SyncBudgetPayload,
  SyncBudgetScopePayload,
  SyncPlannedPaymentPayload,
} from '@/src/services/sync/accountSyncPayload';
import type { SyncPullChangeEntry } from '@/src/services/sync/contracts';
import type {
  SyncInboxRecordPayload,
  SyncJournalMetadataPayload,
  SyncJournalPayload,
  SyncOpenItemPayload,
  SyncSettlementAllocationPayload,
  SyncTransactionPayload,
} from '@/src/services/sync/journalSyncPayload';
import {
  splitSyncAggregateKey,
  type SyncAggregateKey,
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
import type { AccountId, WorkplaceId } from '@/src/types/ids';
import { Model, Q } from '@nozbe/watermelondb';

export function arrayField<T>(obj: Record<string, unknown>, key: string): T[] {
  const val = obj[key];
  return Array.isArray(val) ? (val as T[]) : [];
}

export interface SyncEntityIdCollection {
  needWorkplace: boolean;
  needSettings: boolean;
  accountIds: Set<string>;
  accountMetaIds: Set<string>;
  accountMetaAccountIds: Set<string>;
  matcherIds: Set<string>;
  budgetIds: Set<string>;
  budgetScopeIds: Set<string>;
  budgetScopeBudgetIds: Set<string>;
  planIds: Set<string>;
  journalIds: Set<string>;
  journalChildrenJournalIds: Set<string>;
  txIds: Set<string>;
  journalMetaIds: Set<string>;
  personIds: Set<string>;
  personAccountIds: Set<string>;
  openItemIds: Set<string>;
  settlementIds: Set<string>;
  inboxIds: Set<string>;
  inboxLinkedJournalIds: Set<string>;
  auditIds: Set<string>;
}

export interface LoadedSyncEntities {
  workplace: Workplace | null;
  workplaceSettings: WorkplaceSettings | null;
  accountsById: Map<string, Account>;
  accountMetaById: Map<string, AccountMetadata>;
  accountMetaByAccountId: Map<string, AccountMetadata[]>;
  matchersById: Map<string, AccountMatcher>;
  budgetsById: Map<string, Budget>;
  budgetScopesById: Map<string, BudgetScope>;
  budgetScopesByBudgetId: Map<string, BudgetScope[]>;
  plansById: Map<string, PlannedPayment>;
  journalsById: Map<string, Journal>;
  txById: Map<string, Transaction>;
  txByJournalId: Map<string, Transaction[]>;
  journalMetaById: Map<string, JournalMetadata>;
  peopleById: Map<string, Person>;
  personAccountsById: Map<string, PersonAccount>;
  openItemsById: Map<string, OpenItem>;
  openItemsByJournalId: Map<string, OpenItem[]>;
  settlementsById: Map<string, SettlementAllocation>;
  settlementsByJournalId: Map<string, SettlementAllocation[]>;
  inboxById: Map<string, TransactionInboxRecord>;
  inboxByJournalId: Map<string, TransactionInboxRecord[]>;
  existingAuditIds: Set<string>;
}

export function createEmptyEntityIdCollection(): SyncEntityIdCollection {
  return {
    needWorkplace: false,
    needSettings: false,
    accountIds: new Set(),
    accountMetaIds: new Set(),
    accountMetaAccountIds: new Set(),
    matcherIds: new Set(),
    budgetIds: new Set(),
    budgetScopeIds: new Set(),
    budgetScopeBudgetIds: new Set(),
    planIds: new Set(),
    journalIds: new Set(),
    journalChildrenJournalIds: new Set(),
    txIds: new Set(),
    journalMetaIds: new Set(),
    personIds: new Set(),
    personAccountIds: new Set(),
    openItemIds: new Set(),
    settlementIds: new Set(),
    inboxIds: new Set(),
    inboxLinkedJournalIds: new Set(),
    auditIds: new Set(),
  };
}

export function addAggregateKeyToIdCollection(
  ids: SyncEntityIdCollection,
  key: SyncAggregateKey,
  options?: { includeJournalChildren?: boolean },
): void {
  const { entityType, entityId } = splitSyncAggregateKey(key);
  switch (entityType) {
    case 'workplace':
      ids.needWorkplace = true;
      break;
    case 'workplace_settings':
      ids.needSettings = true;
      break;
    case 'account':
      ids.accountIds.add(entityId);
      ids.accountMetaAccountIds.add(entityId);
      break;
    case 'account_matcher':
      ids.matcherIds.add(entityId);
      break;
    case 'budget':
      ids.budgetIds.add(entityId);
      ids.budgetScopeBudgetIds.add(entityId);
      break;
    case 'planned_payment':
      ids.planIds.add(entityId);
      break;
    case 'journal':
      ids.journalIds.add(entityId);
      if (options?.includeJournalChildren) {
        ids.journalChildrenJournalIds.add(entityId);
      }
      break;
    case 'person':
      ids.personIds.add(entityId);
      break;
    case 'person_account':
      ids.personAccountIds.add(entityId);
      break;
    case 'open_item':
      ids.openItemIds.add(entityId);
      break;
    case 'settlement_allocation':
      ids.settlementIds.add(entityId);
      break;
    case 'inbox_record':
      ids.inboxIds.add(entityId);
      break;
    default:
      break;
  }
}

export function collectIdsFromPulledEntries(
  entries: readonly SyncPullChangeEntry[],
  ids: SyncEntityIdCollection,
): void {
  for (const entry of entries) {
    const ent = entry.entities;
    if (ent.workplace) ids.needWorkplace = true;
    if (ent.workplaceSettings) ids.needSettings = true;
    for (const a of arrayField<SyncAccountPayload>(ent, 'accounts')) ids.accountIds.add(a.id);
    for (const m of arrayField<SyncAccountMetadataPayload>(ent, 'accountMetadata'))
      ids.accountMetaIds.add(m.id);
    for (const id of arrayField<string>(ent, 'clearedAccountMetadataAccountIds'))
      ids.accountMetaAccountIds.add(id);
    for (const id of arrayField<string>(ent, 'removedAccountMetadataIds'))
      ids.accountMetaIds.add(id);
    for (const m of arrayField<SyncAccountMatcherPayload>(ent, 'accountMatchers'))
      ids.matcherIds.add(m.id);
    for (const b of arrayField<SyncBudgetPayload>(ent, 'budgets')) ids.budgetIds.add(b.id);
    for (const s of arrayField<SyncBudgetScopePayload>(ent, 'budgetScopes'))
      ids.budgetScopeIds.add(s.id);
    for (const id of arrayField<string>(ent, 'replaceBudgetScopeBudgetIds'))
      ids.budgetScopeBudgetIds.add(id);
    for (const id of arrayField<string>(ent, 'removedBudgetScopeIds')) ids.budgetScopeIds.add(id);
    for (const p of arrayField<SyncPlannedPaymentPayload>(ent, 'plannedPayments'))
      ids.planIds.add(p.id);
    for (const j of arrayField<SyncJournalPayload>(ent, 'journals')) ids.journalIds.add(j.id);
    for (const t of arrayField<SyncTransactionPayload>(ent, 'transactions')) ids.txIds.add(t.id);
    for (const m of arrayField<SyncJournalMetadataPayload>(ent, 'journalMetadata'))
      ids.journalMetaIds.add(m.id);
    for (const p of arrayField<SyncPersonPayload>(ent, 'people')) ids.personIds.add(p.id);
    for (const pa of arrayField<SyncPersonAccountPayload>(ent, 'personAccounts'))
      ids.personAccountIds.add(pa.id);
    for (const oi of arrayField<SyncOpenItemPayload>(ent, 'openItems')) ids.openItemIds.add(oi.id);
    for (const sa of arrayField<SyncSettlementAllocationPayload>(ent, 'settlementAllocations'))
      ids.settlementIds.add(sa.id);
    for (const inb of arrayField<SyncInboxRecordPayload>(ent, 'inboxRecords'))
      ids.inboxIds.add(inb.id);
    for (const tomb of entry.tombstones as SyncHardDeleteTombstone[]) {
      if (tomb.entityType === 'budget') {
        ids.budgetIds.add(tomb.entityId);
        ids.budgetScopeBudgetIds.add(tomb.entityId);
      } else if (tomb.entityType === 'account_matcher') {
        ids.matcherIds.add(tomb.entityId);
      }
    }
    for (const aud of entry.auditLogs as SyncAuditEventPayload[]) {
      if (aud?.id) ids.auditIds.add(aud.id);
    }
  }
}

function groupByKey<T>(
  items: readonly T[],
  keyOf: (item: T) => string | undefined,
): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    if (!key) continue;
    const list = map.get(key);
    if (list) list.push(item);
    else map.set(key, [item]);
  }
  return map;
}

function dedupeModels<T extends Model>(...groups: readonly (readonly T[])[]): T[] {
  const byId = new Map<string, T>();
  for (const group of groups) {
    for (const row of group) {
      if (!byId.has(row.id)) byId.set(row.id, row);
    }
  }
  return [...byId.values()];
}

export async function loadTargetedSyncEntities(
  workplaceId: WorkplaceId,
  ids: SyncEntityIdCollection,
): Promise<LoadedSyncEntities> {
  const fetchByIds = <T extends Model>(table: string, idSet: Set<string>): Promise<T[]> =>
    idSet.size === 0
      ? Promise.resolve([])
      : database
          .get<T>(table)
          .query(Q.where('workplace_id', workplaceId), Q.where('id', Q.oneOf([...idSet])))
          .fetch();

  const fetchByCol = <T extends Model>(
    table: string,
    column: string,
    values: Set<string>,
  ): Promise<T[]> =>
    values.size === 0
      ? Promise.resolve([])
      : database
          .get<T>(table)
          .query(Q.where('workplace_id', workplaceId), Q.where(column, Q.oneOf([...values])))
          .fetch();

  const [
    workplaceRows,
    settingsRows,
    accountRows,
    accountMetaByIdRows,
    accountMetaByAccRows,
    matcherRows,
    budgetRows,
    budgetScopeByIdRows,
    budgetScopeByBudgetRows,
    planRows,
    journalRows,
    txByIdRows,
    txByJrnRows,
    journalMetaByIdRows,
    journalMetaByJrnRows,
    personRows,
    personAccountRows,
    openItemsByIdRows,
    openItemsByJrnRows,
    settlementsByIdRows,
    settlementsByJrnRows,
    inboxByIdRows,
    inboxByLinkedJrnRows,
    auditRows,
  ] = await Promise.all([
    ids.needWorkplace
      ? database.get<Workplace>('workplaces').query(Q.where('id', workplaceId)).fetch()
      : Promise.resolve([]),
    ids.needSettings
      ? database
          .get<WorkplaceSettings>('workplace_settings')
          .query(Q.where('workplace_id', workplaceId))
          .fetch()
      : Promise.resolve([]),
    fetchByIds<Account>('accounts', ids.accountIds),
    fetchByIds<AccountMetadata>('account_metadata', ids.accountMetaIds),
    fetchByCol<AccountMetadata>('account_metadata', 'account_id', ids.accountMetaAccountIds),
    fetchByIds<AccountMatcher>('account_matchers', ids.matcherIds),
    fetchByIds<Budget>('budgets', ids.budgetIds),
    fetchByIds<BudgetScope>('budget_scopes', ids.budgetScopeIds),
    fetchByCol<BudgetScope>('budget_scopes', 'budget_id', ids.budgetScopeBudgetIds),
    fetchByIds<PlannedPayment>('planned_payments', ids.planIds),
    fetchByIds<Journal>('journals', ids.journalIds),
    fetchByIds<Transaction>('transactions', ids.txIds),
    fetchByCol<Transaction>('transactions', 'journal_id', ids.journalChildrenJournalIds),
    fetchByIds<JournalMetadata>('journal_metadata', ids.journalMetaIds),
    fetchByCol<JournalMetadata>('journal_metadata', 'journal_id', ids.journalChildrenJournalIds),
    fetchByIds<Person>('people', ids.personIds),
    fetchByIds<PersonAccount>('person_accounts', ids.personAccountIds),
    fetchByIds<OpenItem>('open_items', ids.openItemIds),
    fetchByCol<OpenItem>('open_items', 'originating_journal_id', ids.journalChildrenJournalIds),
    fetchByIds<SettlementAllocation>('settlement_allocations', ids.settlementIds),
    fetchByCol<SettlementAllocation>(
      'settlement_allocations',
      'settlement_journal_id',
      ids.journalChildrenJournalIds,
    ),
    fetchByIds<TransactionInboxRecord>('transaction_inbox_records', ids.inboxIds),
    ids.inboxLinkedJournalIds.size === 0
      ? Promise.resolve([])
      : database
          .get<TransactionInboxRecord>('transaction_inbox_records')
          .query(
            Q.where('workplace_id', workplaceId),
            Q.or(
              Q.where('linked_journal_id', Q.oneOf([...ids.inboxLinkedJournalIds])),
              Q.where('duplicate_journal_id', Q.oneOf([...ids.inboxLinkedJournalIds])),
            ),
          )
          .fetch(),
    fetchByIds<AuditLog>('audit_logs', ids.auditIds),
  ]);

  const accountMetaRows = dedupeModels(accountMetaByIdRows, accountMetaByAccRows);
  const budgetScopeRows = dedupeModels(budgetScopeByIdRows, budgetScopeByBudgetRows);
  const txRows = dedupeModels(txByIdRows, txByJrnRows);
  const journalMetaRows = dedupeModels(journalMetaByIdRows, journalMetaByJrnRows);
  const openItemRows = dedupeModels(openItemsByIdRows, openItemsByJrnRows);
  const settlementRows = dedupeModels(settlementsByIdRows, settlementsByJrnRows);
  const inboxRows = dedupeModels(inboxByIdRows, inboxByLinkedJrnRows);

  const inboxByJournalId = new Map<string, TransactionInboxRecord[]>();
  for (const row of inboxRows) {
    for (const jId of new Set([row.linkedJournalId, row.duplicateJournalId])) {
      if (!jId) continue;
      const list = inboxByJournalId.get(jId);
      if (list) list.push(row);
      else inboxByJournalId.set(jId, [row]);
    }
  }

  return {
    workplace: workplaceRows[0] ?? null,
    workplaceSettings: settingsRows[0] ?? null,
    accountsById: new Map(accountRows.map(r => [r.id as string, r])),
    accountMetaById: new Map(accountMetaRows.map(r => [r.id, r])),
    accountMetaByAccountId: groupByKey(accountMetaRows, r => rawOf(r).account_id as string),
    matchersById: new Map(matcherRows.map(r => [r.id, r])),
    budgetsById: new Map(budgetRows.map(r => [r.id as string, r])),
    budgetScopesById: new Map(budgetScopeRows.map(r => [r.id, r])),
    budgetScopesByBudgetId: groupByKey(budgetScopeRows, r => rawOf(r).budget_id as string),
    plansById: new Map(planRows.map(r => [r.id as string, r])),
    journalsById: new Map(journalRows.map(r => [r.id as string, r])),
    txById: new Map(txRows.map(r => [r.id as string, r])),
    txByJournalId: groupByKey(txRows, r => r.journalId),
    journalMetaById: new Map(journalMetaRows.map(r => [r.id, r])),
    peopleById: new Map(personRows.map(r => [r.id as string, r])),
    personAccountsById: new Map(personAccountRows.map(r => [r.id, r])),
    openItemsById: new Map(openItemRows.map(r => [r.id, r])),
    openItemsByJournalId: groupByKey(openItemRows, r => rawOf(r).originating_journal_id as string),
    settlementsById: new Map(settlementRows.map(r => [r.id, r])),
    settlementsByJournalId: groupByKey(
      settlementRows,
      r => rawOf(r).settlement_journal_id as string,
    ),
    inboxById: new Map(inboxRows.map(r => [r.id, r])),
    inboxByJournalId,
    existingAuditIds: new Set(auditRows.map(r => r.id)),
  };
}

export function checkAggregateExistsActive(
  key: SyncAggregateKey,
  loaded: LoadedSyncEntities,
  stagedActiveOverrides: ReadonlyMap<SyncAggregateKey, boolean>,
): boolean {
  const override = stagedActiveOverrides.get(key);
  if (override !== undefined) return override;
  const { entityType, entityId } = splitSyncAggregateKey(key);
  switch (entityType) {
    case 'workplace':
      return loaded.workplace !== null;
    case 'workplace_settings':
      return loaded.workplaceSettings !== null;
    case 'account':
      return !isRowSoftDeleted(loaded.accountsById.get(entityId));
    case 'account_matcher':
      return loaded.matchersById.has(entityId);
    case 'budget':
      return loaded.budgetsById.has(entityId);
    case 'planned_payment':
      return !isRowSoftDeleted(loaded.plansById.get(entityId));
    case 'journal':
      return !isRowSoftDeleted(loaded.journalsById.get(entityId));
    case 'person':
      return !isRowSoftDeleted(loaded.peopleById.get(entityId));
    case 'person_account':
      return !isRowSoftDeleted(loaded.personAccountsById.get(entityId));
    case 'open_item':
      return !isRowSoftDeleted(loaded.openItemsById.get(entityId));
    case 'settlement_allocation': {
      const row = loaded.settlementsById.get(entityId);
      return row !== undefined && !isRowSoftDeleted(row) && row.isActive;
    }
    case 'inbox_record':
      return loaded.inboxById.has(entityId);
    case 'transaction':
      return !isRowSoftDeleted(loaded.txById.get(entityId));
    case 'audit':
      return true;
  }
}

export function stageIdempotentAuditLogs(
  workplaceId: WorkplaceId,
  auditLogs: readonly SyncAuditEventPayload[],
  existingAuditIds: Set<string>,
  stageOp: (table: string, id: string, op: Model) => void,
): string[] {
  const createdIds: string[] = [];
  for (const rawAudit of auditLogs) {
    if (!existingAuditIds.has(rawAudit.id)) {
      existingAuditIds.add(rawAudit.id);
      createdIds.push(rawAudit.id);
      stageOp('audit_logs', rawAudit.id, prepareSyncedAuditLog(workplaceId, rawAudit));
    }
  }
  return createdIds;
}

export function prepareSyncedWorkplaceUpdate(
  workplace: Workplace,
  payload: SyncWorkplacePayload,
): Model {
  return workplace.prepareUpdate(row => {
    row.name = payload.name;
    row.icon = payload.icon;
    row.defaultCurrencyCode = payload.defaultCurrencyCode;
    setTimestamps(row, { updatedAt: payload.updatedAt });
  });
}

export function prepareSyncedWorkplaceSettingsUpsert(
  workplaceId: WorkplaceId,
  existing: WorkplaceSettings | null,
  payload: SyncWorkplaceSettingsPayload,
): Model {
  return workplaceSettingsRepository.prepareUpsertSync(
    workplaceId,
    existing,
    normalizeSyncedWorkplaceSettings({
      ...payload,
      automaticTransactionCapture: payload.automaticTransactionCapture ?? undefined,
    }),
  );
}

export function applyPulledEntryEntities(params: {
  workplaceId: WorkplaceId;
  entry: SyncPullChangeEntry;
  loaded: LoadedSyncEntities;
  stageOp: (table: string, id: string, op: Model) => void;
  onRebuildAccount: (accountId: AccountId, dateMs: number) => void;
}): SyncWorkplaceSettingsPayload | null {
  const { workplaceId, entry, loaded, stageOp, onRebuildAccount } = params;
  const ent = entry.entities;
  let updatedSettings: SyncWorkplaceSettingsPayload | null = null;

  if (ent.workplace && typeof ent.workplace === 'object' && loaded.workplace) {
    const wp = ent.workplace as SyncWorkplacePayload;
    stageOp('workplaces', wp.id, prepareSyncedWorkplaceUpdate(loaded.workplace, wp));
  }

  if (ent.workplaceSettings && typeof ent.workplaceSettings === 'object') {
    const ws = ent.workplaceSettings as SyncWorkplaceSettingsPayload;
    updatedSettings = ws;
    stageOp(
      'workplace_settings',
      workplaceId,
      prepareSyncedWorkplaceSettingsUpsert(workplaceId, loaded.workplaceSettings, ws),
    );
  }

  const upsertList = <P extends { id: string }, M extends Model>(
    key: string,
    table: string,
    map: Map<string, M>,
    prepare: (existing: M | undefined, wpId: WorkplaceId, payload: P) => M,
    onItem?: (payload: P, existing: M | undefined) => void,
  ) => {
    for (const item of arrayField<P>(ent, key)) {
      const existing = map.get(item.id);
      onItem?.(item, existing);
      const op = prepare(existing, workplaceId, item);
      map.set(item.id, op);
      stageOp(table, item.id, op);
    }
  };

  upsertList('accounts', 'accounts', loaded.accountsById, prepareSyncedAccount);

  for (const accId of arrayField<string>(ent, 'clearedAccountMetadataAccountIds')) {
    for (const meta of loaded.accountMetaById.values()) {
      if (rawOf(meta).account_id === accId) {
        stageOp('account_metadata', meta.id, meta.prepareDestroyPermanently());
        loaded.accountMetaById.delete(meta.id);
      }
    }
  }
  for (const metaId of arrayField<string>(ent, 'removedAccountMetadataIds')) {
    const existing = loaded.accountMetaById.get(metaId);
    if (existing) {
      stageOp('account_metadata', existing.id, existing.prepareDestroyPermanently());
      loaded.accountMetaById.delete(metaId);
    }
  }
  upsertList(
    'accountMetadata',
    'account_metadata',
    loaded.accountMetaById,
    prepareSyncedAccountMetadata,
  );
  upsertList(
    'accountMatchers',
    'account_matchers',
    loaded.matchersById,
    prepareSyncedAccountMatcher,
  );
  upsertList('budgets', 'budgets', loaded.budgetsById, prepareSyncedBudget);

  const incomingBudgetScopes = arrayField<SyncBudgetScopePayload>(ent, 'budgetScopes');
  const incomingScopeIds = new Set(incomingBudgetScopes.map(scope => scope.id));
  for (const budgetId of arrayField<string>(ent, 'replaceBudgetScopeBudgetIds')) {
    for (const scope of loaded.budgetScopesById.values()) {
      if (rawOf(scope).budget_id === budgetId && !incomingScopeIds.has(scope.id)) {
        stageOp('budget_scopes', scope.id, scope.prepareDestroyPermanently());
        loaded.budgetScopesById.delete(scope.id);
      }
    }
  }
  for (const scopeId of arrayField<string>(ent, 'removedBudgetScopeIds')) {
    const existing = loaded.budgetScopesById.get(scopeId);
    if (existing) {
      stageOp('budget_scopes', existing.id, existing.prepareDestroyPermanently());
      loaded.budgetScopesById.delete(scopeId);
    }
  }
  upsertList('budgetScopes', 'budget_scopes', loaded.budgetScopesById, prepareSyncedBudgetScope);
  upsertList('plannedPayments', 'planned_payments', loaded.plansById, prepareSyncedPlannedPayment);
  upsertList('journals', 'journals', loaded.journalsById, prepareSyncedJournal);
  upsertList(
    'transactions',
    'transactions',
    loaded.txById,
    prepareSyncedTransaction,
    (tx, existing) => {
      onRebuildAccount(tx.accountId, tx.transactionDate);
      if (existing) {
        onRebuildAccount(existing.accountId, existing.transactionDate);
      }
    },
  );
  upsertList(
    'journalMetadata',
    'journal_metadata',
    loaded.journalMetaById,
    prepareSyncedJournalMetadata,
  );
  upsertList('people', 'people', loaded.peopleById, prepareSyncedPerson);
  upsertList(
    'personAccounts',
    'person_accounts',
    loaded.personAccountsById,
    prepareSyncedPersonAccount,
  );
  upsertList('openItems', 'open_items', loaded.openItemsById, prepareSyncedOpenItem);
  upsertList(
    'settlementAllocations',
    'settlement_allocations',
    loaded.settlementsById,
    prepareSyncedSettlementAllocation,
  );
  upsertList(
    'inboxRecords',
    'transaction_inbox_records',
    loaded.inboxById,
    prepareSyncedInboxRecord,
  );

  for (const rawTomb of entry.tombstones as SyncHardDeleteTombstone[]) {
    if (rawTomb.entityType === 'budget') {
      const existingBudget = loaded.budgetsById.get(rawTomb.entityId);
      if (existingBudget) {
        stageOp('budgets', existingBudget.id, existingBudget.prepareDestroyPermanently());
        loaded.budgetsById.delete(rawTomb.entityId);
      }
      for (const scope of loaded.budgetScopesById.values()) {
        if (rawOf(scope).budget_id === rawTomb.entityId) {
          stageOp('budget_scopes', scope.id, scope.prepareDestroyPermanently());
          loaded.budgetScopesById.delete(scope.id);
        }
      }
    } else if (rawTomb.entityType === 'account_matcher') {
      const existingMatcher = loaded.matchersById.get(rawTomb.entityId);
      if (existingMatcher) {
        stageOp(
          'account_matchers',
          existingMatcher.id,
          existingMatcher.prepareDestroyPermanently(),
        );
        loaded.matchersById.delete(rawTomb.entityId);
      }
    }
  }

  stageIdempotentAuditLogs(
    workplaceId,
    entry.auditLogs as SyncAuditEventPayload[],
    loaded.existingAuditIds,
    stageOp,
  );

  return updatedSettings;
}
