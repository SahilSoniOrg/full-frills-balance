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
import Workplace from '@/src/data/models/Workplace';
import {
  getSyncEntityDefinition,
  syncEntityRegistry,
} from '@/src/data/repositories/syncEntityRegistry';
import {
  SYNC_RECORD_ENTITY_TYPES,
  splitRecordKey,
  type SyncRecordKey,
} from '@/src/domain/sync/keys';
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
    auditsById: new Map(),
  };
}

export function addRecordKey(request: SyncLoadRequest, key: SyncRecordKey): void {
  const { entityType, entityId } = splitRecordKey(key);
  const requestKey = getSyncEntityDefinition(entityType).requestKey;
  if (requestKey === 'workplace') request.workplace = true;
  else request[requestKey].push(entityId);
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
  for (const row of rows.audits) loaded.auditsById.set(row.id, row);
  return loaded;
}

/** Fetch the common sync row set once; consumers can apply their own overlays and grouping. */
export async function fetchSyncEntityRows(
  workplaceIds: readonly string[],
  request: SyncLoadRequest,
): Promise<SyncEntityRows> {
  const rootIdsByTable = new Map<string, Set<string>>();
  const children = new Map<string, { foreignKey: string; ids: Set<string> }>();
  for (const entityType of SYNC_RECORD_ENTITY_TYPES) {
    const definition = syncEntityRegistry[entityType];
    const ids =
      definition.requestKey === 'workplace'
        ? request.workplace
          ? workplaceIds
          : []
        : request[definition.requestKey];
    const rootIds = rootIdsByTable.get(definition.table) ?? new Set<string>();
    for (const id of ids) rootIds.add(id);
    rootIdsByTable.set(definition.table, rootIds);
    for (const child of definition.childTables) {
      const existing = children.get(child.table) ?? {
        foreignKey: child.foreignKey,
        ids: new Set<string>(),
      };
      for (const id of ids) existing.ids.add(id);
      children.set(child.table, existing);
    }
  }
  const tableNames = new Set([...rootIdsByTable.keys(), ...children.keys()]);
  const tableRows = new Map<string, Model[]>();
  await Promise.all(
    [...tableNames].map(async table => {
      const ids = rootIdsByTable.get(table);
      const child = children.get(table);
      const rows = ids
        ? await fetchByIds<Model>(table, [...ids])
        : child
          ? await fetchByField<Model>(table, child.foreignKey, [...child.ids])
          : [];
      tableRows.set(table, rows);
    }),
  );
  const [audits] = await Promise.all([fetchByIds<AuditLog>('audit_logs', request.auditIds)]);
  const workplace = (tableRows.get('workplaces') ?? []) as Workplace[];
  const accounts = (tableRows.get('accounts') ?? []) as Account[];
  const metadata = (tableRows.get('account_metadata') ?? []) as AccountMetadata[];
  const matchers = (tableRows.get('account_matchers') ?? []) as AccountMatcher[];
  const budgets = (tableRows.get('budgets') ?? []) as Budget[];
  const scopes = (tableRows.get('budget_scopes') ?? []) as BudgetScope[];
  const plans = (tableRows.get('planned_payments') ?? []) as PlannedPayment[];
  const journals = (tableRows.get('journals') ?? []) as Journal[];
  const transactions = (tableRows.get('transactions') ?? []) as Transaction[];
  const journalMetadata = (tableRows.get('journal_metadata') ?? []) as JournalMetadata[];
  const people = (tableRows.get('people') ?? []) as Person[];
  const personAccounts = (tableRows.get('person_accounts') ?? []) as PersonAccount[];
  const openItems = (tableRows.get('open_items') ?? []) as OpenItem[];
  const settlements = (tableRows.get('settlement_allocations') ?? []) as SettlementAllocation[];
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
    audits,
  };
}
