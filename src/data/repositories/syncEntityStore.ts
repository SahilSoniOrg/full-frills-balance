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
import { isRowSoftDeleted } from '@/src/data/repositories/syncAggregateRecords';
import { splitRecordKey, type SyncRecordKey } from '@/src/domain/sync/keys';
import type { WorkplaceId } from '@/src/types/ids';
import { Model, Q } from '@nozbe/watermelondb';

const QUERY_CHUNK = 100;

export interface SyncLoadRequest {
  workplace: boolean;
  accountIds: string[];
  matcherIds: string[];
  budgetIds: string[];
  planIds: string[];
  journalIds: string[];
  personIds: string[];
  personAccountIds: string[];
  openItemIds: string[];
  settlementIds: string[];
  inboxIds: string[];
  auditIds: string[];
}

export interface LoadedSyncRecords {
  workplace: Workplace | null;
  accounts: Map<string, Account>;
  metadataByAccount: Map<string, AccountMetadata[]>;
  matchers: Map<string, AccountMatcher>;
  budgets: Map<string, Budget>;
  scopesByBudget: Map<string, BudgetScope[]>;
  plans: Map<string, PlannedPayment>;
  journals: Map<string, Journal>;
  transactionsByJournal: Map<string, Transaction[]>;
  metadataByJournal: Map<string, JournalMetadata[]>;
  people: Map<string, Person>;
  personAccounts: Map<string, PersonAccount>;
  openItems: Map<string, OpenItem>;
  settlements: Map<string, SettlementAllocation>;
  inbox: Map<string, TransactionInboxRecord>;
  auditsById: Map<string, AuditLog>;
}

export interface SyncEntityRows {
  workplaces: Workplace[];
  accounts: Account[];
  metadata: AccountMetadata[];
  matchers: AccountMatcher[];
  budgets: Budget[];
  scopes: BudgetScope[];
  plans: PlannedPayment[];
  journals: Journal[];
  transactions: Transaction[];
  journalMetadata: JournalMetadata[];
  people: Person[];
  personAccounts: PersonAccount[];
  openItems: OpenItem[];
  settlements: SettlementAllocation[];
  inbox: TransactionInboxRecord[];
  audits: AuditLog[];
}

export function emptySyncLoadRequest(): SyncLoadRequest {
  return {
    workplace: false,
    accountIds: [],
    matcherIds: [],
    budgetIds: [],
    planIds: [],
    journalIds: [],
    personIds: [],
    personAccountIds: [],
    openItemIds: [],
    settlementIds: [],
    inboxIds: [],
    auditIds: [],
  };
}

export function emptyLoadedSyncRecords(): LoadedSyncRecords {
  return {
    workplace: null,
    accounts: new Map(),
    metadataByAccount: new Map(),
    matchers: new Map(),
    budgets: new Map(),
    scopesByBudget: new Map(),
    plans: new Map(),
    journals: new Map(),
    transactionsByJournal: new Map(),
    metadataByJournal: new Map(),
    people: new Map(),
    personAccounts: new Map(),
    openItems: new Map(),
    settlements: new Map(),
    inbox: new Map(),
    auditsById: new Map(),
  };
}

export function addRecordKey(request: SyncLoadRequest, key: SyncRecordKey): void {
  const { entityType, entityId } = splitRecordKey(key);
  switch (entityType) {
    case 'workplace':
    case 'workplace_settings':
      request.workplace = true;
      break;
    case 'account':
      request.accountIds.push(entityId);
      break;
    case 'account_matcher':
      request.matcherIds.push(entityId);
      break;
    case 'budget':
      request.budgetIds.push(entityId);
      break;
    case 'planned_payment':
      request.planIds.push(entityId);
      break;
    case 'journal':
      request.journalIds.push(entityId);
      break;
    case 'person':
      request.personIds.push(entityId);
      break;
    case 'person_account':
      request.personAccountIds.push(entityId);
      break;
    case 'open_item':
      request.openItemIds.push(entityId);
      break;
    case 'settlement_allocation':
      request.settlementIds.push(entityId);
      break;
    case 'inbox_record':
      request.inboxIds.push(entityId);
      break;
    default: {
      const exhaustive: never = entityType;
      throw new Error(`Unsupported sync record ${exhaustive}`);
    }
  }
}

export async function fetchByIds<T extends Model>(
  table: string,
  ids: readonly string[],
): Promise<T[]> {
  const unique = [...new Set(ids)];
  const rows: T[] = [];
  for (let index = 0; index < unique.length; index += QUERY_CHUNK) {
    rows.push(
      ...(await database
        .get<T>(table)
        .query(Q.where('id', Q.oneOf(unique.slice(index, index + QUERY_CHUNK))))
        .fetch()),
    );
  }
  return rows;
}

export async function fetchByField<T extends Model>(
  table: string,
  field: string,
  ids: readonly string[],
): Promise<T[]> {
  const unique = [...new Set(ids)];
  const rows: T[] = [];
  for (let index = 0; index < unique.length; index += QUERY_CHUNK) {
    rows.push(
      ...(await database
        .get<T>(table)
        .query(Q.where(field, Q.oneOf(unique.slice(index, index + QUERY_CHUNK))))
        .fetch()),
    );
  }
  return rows;
}

export function groupBy<T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> {
  const grouped = new Map<string, T[]>();
  for (const row of rows) {
    const id = key(row);
    const list = grouped.get(id);
    if (list) list.push(row);
    else grouped.set(id, [row]);
  }
  return grouped;
}

export async function loadSyncRecords(
  workplaceId: WorkplaceId,
  request: SyncLoadRequest,
): Promise<LoadedSyncRecords> {
  const loaded = emptyLoadedSyncRecords();
  const rows = await fetchSyncEntityRows(request.workplace ? [workplaceId] : [], request);
  loaded.workplace = rows.workplaces.find(row => row.id === workplaceId) ?? null;
  for (const row of rows.accounts) loaded.accounts.set(row.id, row);
  loaded.metadataByAccount = groupBy(rows.metadata, row => row.accountId);
  for (const row of rows.matchers) loaded.matchers.set(row.id, row);
  for (const row of rows.budgets) loaded.budgets.set(row.id, row);
  loaded.scopesByBudget = groupBy(rows.scopes, row => row.budgetId);
  for (const row of rows.plans) loaded.plans.set(row.id, row);
  for (const row of rows.journals) loaded.journals.set(row.id, row);
  loaded.transactionsByJournal = groupBy(rows.transactions, row => row.journalId);
  loaded.metadataByJournal = groupBy(rows.journalMetadata, row => row.journalId);
  for (const row of rows.people) loaded.people.set(row.id, row);
  for (const row of rows.personAccounts) loaded.personAccounts.set(row.id, row);
  for (const row of rows.openItems) loaded.openItems.set(row.id, row);
  for (const row of rows.settlements) loaded.settlements.set(row.id, row);
  for (const row of rows.inbox) loaded.inbox.set(row.id, row);
  for (const row of rows.audits) loaded.auditsById.set(row.id, row);
  return loaded;
}

/** Fetch the common sync row set once; consumers can apply their own overlays and grouping. */
export async function fetchSyncEntityRows(
  workplaceIds: readonly string[],
  request: SyncLoadRequest,
): Promise<SyncEntityRows> {
  const [
    workplace,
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
    request.workplace ? fetchByIds<Workplace>('workplaces', workplaceIds) : Promise.resolve([]),
    fetchByIds<Account>('accounts', request.accountIds),
    fetchByField<AccountMetadata>('account_metadata', 'account_id', request.accountIds),
    fetchByIds<AccountMatcher>('account_matchers', request.matcherIds),
    fetchByIds<Budget>('budgets', request.budgetIds),
    fetchByField<BudgetScope>('budget_scopes', 'budget_id', request.budgetIds),
    fetchByIds<PlannedPayment>('planned_payments', request.planIds),
    fetchByIds<Journal>('journals', request.journalIds),
    fetchByField<Transaction>('transactions', 'journal_id', request.journalIds),
    fetchByField<JournalMetadata>('journal_metadata', 'journal_id', request.journalIds),
    fetchByIds<Person>('people', request.personIds),
    fetchByIds<PersonAccount>('person_accounts', request.personAccountIds),
    fetchByIds<OpenItem>('open_items', request.openItemIds),
    fetchByIds<SettlementAllocation>('settlement_allocations', request.settlementIds),
    fetchByIds<TransactionInboxRecord>('transaction_inbox_records', request.inboxIds),
    fetchByIds<AuditLog>('audit_logs', request.auditIds),
  ]);
  return {
    workplaces: workplace,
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
  };
}

export function isLoadedRecordActive(loaded: LoadedSyncRecords, key: SyncRecordKey): boolean {
  const { entityType, entityId } = splitRecordKey(key);
  switch (entityType) {
    case 'workplace':
    case 'workplace_settings':
      return loaded.workplace?.id === entityId;
    case 'account':
      return !isRowSoftDeleted(loaded.accounts.get(entityId));
    case 'account_matcher':
      return loaded.matchers.has(entityId);
    case 'budget':
      return loaded.budgets.has(entityId);
    case 'planned_payment':
      return !isRowSoftDeleted(loaded.plans.get(entityId));
    case 'journal':
      return !isRowSoftDeleted(loaded.journals.get(entityId));
    case 'person':
      return !isRowSoftDeleted(loaded.people.get(entityId));
    case 'person_account':
      return !isRowSoftDeleted(loaded.personAccounts.get(entityId));
    case 'open_item':
      return !isRowSoftDeleted(loaded.openItems.get(entityId));
    case 'settlement_allocation':
      return !isRowSoftDeleted(loaded.settlements.get(entityId));
    case 'inbox_record':
      return loaded.inbox.has(entityId);
    default: {
      const exhaustive: never = entityType;
      return exhaustive;
    }
  }
}
