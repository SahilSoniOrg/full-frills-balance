import type { SyncRecordEntityType } from '@/src/domain/sync/keys';
import { decodeSyncPayloadOrNull, type SyncRecordPayload } from '@/src/domain/sync/recordCodec';
import type { SyncRecordPayloadMap } from '@/src/domain/sync/records';
import Account from '@/src/data/models/Account';
import AccountMatcher from '@/src/data/models/AccountMatcher';
import AccountMetadata from '@/src/data/models/AccountMetadata';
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
  encodeAccountMatcherRecord,
  encodeAccountRecord,
  encodeBudgetRecord,
  encodeJournalRecord,
  encodeOpenItemRecord,
  encodePersonAccountRecord,
  encodePersonRecord,
  encodePlannedPaymentRecord,
  encodeSettlementRecord,
  encodeWorkplaceRecord,
  encodeWorkplaceSettingsRecord,
} from '@/src/data/repositories/syncAggregateRecords';
import {
  parseWorkplaceSettingsRow,
  settingsSnapshot,
} from '@/src/data/repositories/workplaceSettingsRow';
import type { Model } from '@nozbe/watermelondb';
import {
  prepareSettingsFromPayload,
  prepareSyncedAccount,
  prepareSyncedAccountMatcher,
  prepareSyncedAccountMetadata,
  prepareSyncedBudget,
  prepareSyncedBudgetScope,
  prepareSyncedJournal,
  prepareSyncedJournalMetadata,
  prepareSyncedOpenItem,
  prepareSyncedPerson,
  prepareSyncedPersonAccount,
  prepareSyncedPlannedPayment,
  prepareSyncedSettlement,
  prepareSyncedTransaction,
  prepareSyncedWorkplaceCreate,
  prepareSyncedWorkplaceUpdate,
} from '@/src/data/repositories/syncRecordWriters';
import type { WorkplaceId } from '@/src/types/ids';

export type SyncRequestKey =
  | 'workplace'
  | 'accountIds'
  | 'matcherIds'
  | 'budgetIds'
  | 'planIds'
  | 'journalIds'
  | 'personIds'
  | 'personAccountIds'
  | 'openItemIds'
  | 'settlementIds';

export interface SyncEntityDefinition<K extends SyncRecordEntityType> {
  entityType: K;
  table: string;
  childTables: readonly { table: string; foreignKey: string }[];
  auditEntityTypes: readonly string[];
  requestKey: SyncRequestKey;
  readAggregate(rows: SyncAggregateRows): SyncRecordPayloadMap[K] | null;
  writeAggregate(input: SyncAggregateWriteInput<SyncRecordEntityType>): SyncAggregateWriteResult;
  decodePayload(raw: unknown, deleted: boolean): SyncRecordPayloadMap[K] | null;
}

export interface SyncAggregateRows {
  root: Model | null;
  children: ReadonlyMap<string, readonly Model[]>;
}

export interface SyncAggregateWriteResult {
  ops: Model[];
  rebuilds: { accountId: string; fromDate: number }[];
}

export interface SyncAggregateWriteInput<K extends SyncRecordEntityType> {
  workplaceId: WorkplaceId;
  existing: SyncAggregateRows;
  payload: SyncRecordPayloadMap[K] | null;
  deleted: boolean;
  createWorkplaceIfMissing?: boolean;
}

interface LoadedSyncEntityRows {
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
}

function destroy(ops: Model[], rows: readonly Model[]): void {
  ops.push(...rows.map(row => row.prepareDestroyPermanently()));
}

function childRows<T extends Model>(
  input: SyncAggregateWriteInput<SyncRecordEntityType>,
  table: string,
): T[] {
  return [...childrenOf<T>(input.existing, table)];
}

function trackRebuilds(rows: readonly { accountId: string; transactionDate: number }[]) {
  const byAccount = new Map<string, number>();
  for (const row of rows)
    byAccount.set(
      row.accountId,
      Math.min(byAccount.get(row.accountId) ?? row.transactionDate, row.transactionDate),
    );
  return [...byAccount].map(([accountId, fromDate]) => ({ accountId, fromDate }));
}

function childrenOf<T extends Model>(rows: SyncAggregateRows, table: string): readonly T[] {
  return (rows.children.get(table) ?? []) as readonly T[];
}

const child = (table: string, foreignKey: string) => ({ table, foreignKey });

/** Cloud-synced aggregate inventory. Device-local inbox records are intentionally absent. */
export const syncEntityRegistry = {
  workplace: {
    entityType: 'workplace',
    table: 'workplaces',
    childTables: [],
    auditEntityTypes: ['workplace'],
    requestKey: 'workplace',
    readAggregate: rows => (rows.root ? encodeWorkplaceRecord(rows.root as Workplace) : null),
    writeAggregate: input => {
      const ops: Model[] = [];
      const existing = input.existing.root as Workplace | null;
      const payload = input.payload as SyncRecordPayloadMap['workplace'] | null;
      if (input.deleted) {
        if (existing) destroy(ops, [existing]);
      } else if (payload) {
        if (existing)
          ops.push(
            prepareSyncedWorkplaceUpdate(
              existing,
              payload.name,
              payload.icon,
              payload.defaultCurrencyCode,
              payload.updatedAt,
            ),
          );
        else if (input.createWorkplaceIfMissing)
          ops.push(
            prepareSyncedWorkplaceCreate(
              payload.id,
              payload.name,
              payload.icon,
              payload.defaultCurrencyCode,
              payload.createdAt,
              payload.updatedAt,
            ),
          );
      }
      return { ops, rebuilds: [] };
    },
    decodePayload: (raw, deleted) => decodeSyncPayloadOrNull('workplace', raw, deleted),
  },
  workplace_settings: {
    entityType: 'workplace_settings',
    table: 'workplaces',
    childTables: [],
    auditEntityTypes: ['workplace_settings'],
    requestKey: 'workplace',
    readAggregate: rows => {
      const workplace = rows.root as Workplace | null;
      return workplace
        ? encodeWorkplaceSettingsRecord(
            workplace.id,
            parseWorkplaceSettingsRow(workplace, settingsSnapshot(workplace.id)),
          )
        : null;
    },
    writeAggregate: input => {
      const ops: Model[] = [];
      const workplace = input.existing.root as Workplace | null;
      const payload = input.payload as SyncRecordPayloadMap['workplace_settings'] | null;
      if (workplace) {
        if (input.deleted)
          ops.push(
            workplace.prepareUpdate(row => {
              row.settingsJson = undefined;
            }),
          );
        else if (payload) ops.push(prepareSettingsFromPayload(workplace, payload));
      }
      return { ops, rebuilds: [] };
    },
    decodePayload: (raw, deleted) => decodeSyncPayloadOrNull('workplace_settings', raw, deleted),
  },
  account: {
    entityType: 'account',
    table: 'accounts',
    childTables: [child('account_metadata', 'account_id')],
    auditEntityTypes: ['account'],
    requestKey: 'accountIds',
    readAggregate: rows => {
      const account = rows.root as Account | null;
      return account
        ? encodeAccountRecord(
            account,
            childrenOf<AccountMetadata>(rows, 'account_metadata')[0] ?? null,
          )
        : null;
    },
    writeAggregate: input => {
      const ops: Model[] = [];
      const account = input.existing.root as Account | undefined;
      const metadata = childRows<AccountMetadata>(input, 'account_metadata');
      const payload = input.payload as SyncRecordPayloadMap['account'] | null;
      if (input.deleted) {
        if (account) destroy(ops, [account]);
        destroy(ops, metadata);
      } else if (payload) {
        ops.push(prepareSyncedAccount(account, input.workplaceId, payload));
        if (!payload.metadata) destroy(ops, metadata);
        else {
          destroy(
            ops,
            metadata.filter(row => row.id !== payload.metadata?.id),
          );
          ops.push(
            prepareSyncedAccountMetadata(
              metadata.find(row => row.id === payload.metadata?.id),
              input.workplaceId,
              payload.id,
              payload.metadata,
            ),
          );
        }
      }
      return { ops, rebuilds: [] };
    },
    decodePayload: (raw, deleted) => decodeSyncPayloadOrNull('account', raw, deleted),
  },
  account_matcher: {
    entityType: 'account_matcher',
    table: 'account_matchers',
    childTables: [],
    auditEntityTypes: ['account_matcher'],
    requestKey: 'matcherIds',
    readAggregate: rows =>
      rows.root ? encodeAccountMatcherRecord(rows.root as AccountMatcher) : null,
    writeAggregate: input => {
      const ops: Model[] = [];
      const matcher = input.existing.root as AccountMatcher | undefined;
      const payload = input.payload as SyncRecordPayloadMap['account_matcher'] | null;
      if (input.deleted) {
        if (matcher) destroy(ops, [matcher]);
      } else if (payload)
        ops.push(prepareSyncedAccountMatcher(matcher, input.workplaceId, payload));
      return { ops, rebuilds: [] };
    },
    decodePayload: (raw, deleted) => decodeSyncPayloadOrNull('account_matcher', raw, deleted),
  },
  budget: {
    entityType: 'budget',
    table: 'budgets',
    childTables: [child('budget_scopes', 'budget_id')],
    auditEntityTypes: ['budget'],
    requestKey: 'budgetIds',
    readAggregate: rows => {
      const budget = rows.root as Budget | null;
      return budget
        ? encodeBudgetRecord(budget, childrenOf<BudgetScope>(rows, 'budget_scopes'))
        : null;
    },
    writeAggregate: input => {
      const ops: Model[] = [];
      const budget = input.existing.root as Budget | undefined;
      const scopes = childRows<BudgetScope>(input, 'budget_scopes');
      const payload = input.payload as SyncRecordPayloadMap['budget'] | null;
      if (input.deleted) {
        if (budget) destroy(ops, [budget]);
        destroy(ops, scopes);
      } else if (payload) {
        ops.push(prepareSyncedBudget(budget, input.workplaceId, payload));
        const incoming = new Set(payload.scopes.map(scope => scope.id));
        destroy(
          ops,
          scopes.filter(row => !incoming.has(row.id)),
        );
        for (const scope of payload.scopes)
          ops.push(
            prepareSyncedBudgetScope(
              scopes.find(row => row.id === scope.id),
              input.workplaceId,
              payload.id,
              scope,
            ),
          );
      }
      return { ops, rebuilds: [] };
    },
    decodePayload: (raw, deleted) => decodeSyncPayloadOrNull('budget', raw, deleted),
  },
  planned_payment: {
    entityType: 'planned_payment',
    table: 'planned_payments',
    childTables: [],
    auditEntityTypes: ['planned_payment'],
    requestKey: 'planIds',
    readAggregate: rows =>
      rows.root ? encodePlannedPaymentRecord(rows.root as PlannedPayment) : null,
    writeAggregate: input => {
      const ops: Model[] = [];
      const plan = input.existing.root as PlannedPayment | undefined;
      const payload = input.payload as SyncRecordPayloadMap['planned_payment'] | null;
      if (input.deleted) {
        if (plan) destroy(ops, [plan]);
      } else if (payload) ops.push(prepareSyncedPlannedPayment(plan, input.workplaceId, payload));
      return { ops, rebuilds: [] };
    },
    decodePayload: (raw, deleted) => decodeSyncPayloadOrNull('planned_payment', raw, deleted),
  },
  journal: {
    entityType: 'journal',
    table: 'journals',
    childTables: [child('transactions', 'journal_id'), child('journal_metadata', 'journal_id')],
    auditEntityTypes: ['journal', 'transaction'],
    requestKey: 'journalIds',
    readAggregate: rows => {
      const journal = rows.root as Journal | null;
      return journal
        ? encodeJournalRecord(
            journal,
            childrenOf<Transaction>(rows, 'transactions'),
            childrenOf<JournalMetadata>(rows, 'journal_metadata')[0] ?? null,
          )
        : null;
    },
    writeAggregate: input => {
      const ops: Model[] = [];
      const journal = input.existing.root as Journal | undefined;
      const transactions = childRows<Transaction>(input, 'transactions');
      const metadata = childRows<JournalMetadata>(input, 'journal_metadata');
      const payload = input.payload as SyncRecordPayloadMap['journal'] | null;
      if (input.deleted) {
        if (journal) destroy(ops, [journal]);
        destroy(ops, transactions);
        destroy(ops, metadata);
        return { ops, rebuilds: trackRebuilds(transactions) };
      }
      if (!payload) return { ops, rebuilds: [] };
      ops.push(prepareSyncedJournal(journal, input.workplaceId, payload));
      const incoming = new Set(payload.transactions.map(transaction => transaction.id));
      destroy(
        ops,
        transactions.filter(row => !incoming.has(row.id)),
      );
      for (const transaction of payload.transactions)
        ops.push(
          prepareSyncedTransaction(
            transactions.find(row => row.id === transaction.id),
            input.workplaceId,
            payload.id,
            transaction,
          ),
        );
      if (!payload.metadata) destroy(ops, metadata);
      else {
        destroy(
          ops,
          metadata.filter(row => row.id !== payload.metadata?.id),
        );
        ops.push(
          prepareSyncedJournalMetadata(
            metadata.find(row => row.id === payload.metadata?.id),
            input.workplaceId,
            payload.id,
            payload.metadata,
          ),
        );
      }
      return { ops, rebuilds: trackRebuilds([...transactions, ...payload.transactions]) };
    },
    decodePayload: (raw, deleted) => decodeSyncPayloadOrNull('journal', raw, deleted),
  },
  person: {
    entityType: 'person',
    table: 'people',
    childTables: [],
    auditEntityTypes: ['person'],
    requestKey: 'personIds',
    readAggregate: rows => (rows.root ? encodePersonRecord(rows.root as Person) : null),
    writeAggregate: input => {
      const ops: Model[] = [];
      const person = input.existing.root as Person | undefined;
      const payload = input.payload as SyncRecordPayloadMap['person'] | null;
      if (input.deleted) {
        if (person) destroy(ops, [person]);
      } else if (payload) ops.push(prepareSyncedPerson(person, input.workplaceId, payload));
      return { ops, rebuilds: [] };
    },
    decodePayload: (raw, deleted) => decodeSyncPayloadOrNull('person', raw, deleted),
  },
  person_account: {
    entityType: 'person_account',
    table: 'person_accounts',
    childTables: [],
    auditEntityTypes: ['person_account'],
    requestKey: 'personAccountIds',
    readAggregate: rows =>
      rows.root ? encodePersonAccountRecord(rows.root as PersonAccount) : null,
    writeAggregate: input => {
      const ops: Model[] = [];
      const link = input.existing.root as PersonAccount | undefined;
      const payload = input.payload as SyncRecordPayloadMap['person_account'] | null;
      if (input.deleted) {
        if (link) destroy(ops, [link]);
      } else if (payload) ops.push(prepareSyncedPersonAccount(link, input.workplaceId, payload));
      return { ops, rebuilds: [] };
    },
    decodePayload: (raw, deleted) => decodeSyncPayloadOrNull('person_account', raw, deleted),
  },
  open_item: {
    entityType: 'open_item',
    table: 'open_items',
    childTables: [],
    auditEntityTypes: ['open_item'],
    requestKey: 'openItemIds',
    readAggregate: rows => (rows.root ? encodeOpenItemRecord(rows.root as OpenItem) : null),
    writeAggregate: input => {
      const ops: Model[] = [];
      const item = input.existing.root as OpenItem | undefined;
      const payload = input.payload as SyncRecordPayloadMap['open_item'] | null;
      if (input.deleted) {
        if (item) destroy(ops, [item]);
      } else if (payload) ops.push(prepareSyncedOpenItem(item, input.workplaceId, payload));
      return { ops, rebuilds: [] };
    },
    decodePayload: (raw, deleted) => decodeSyncPayloadOrNull('open_item', raw, deleted),
  },
  settlement_allocation: {
    entityType: 'settlement_allocation',
    table: 'settlement_allocations',
    childTables: [],
    auditEntityTypes: ['settlement_allocation'],
    requestKey: 'settlementIds',
    readAggregate: rows =>
      rows.root ? encodeSettlementRecord(rows.root as SettlementAllocation) : null,
    writeAggregate: input => {
      const ops: Model[] = [];
      const allocation = input.existing.root as SettlementAllocation | undefined;
      const payload = input.payload as SyncRecordPayloadMap['settlement_allocation'] | null;
      if (input.deleted) {
        if (allocation) destroy(ops, [allocation]);
      } else if (payload) ops.push(prepareSyncedSettlement(allocation, input.workplaceId, payload));
      return { ops, rebuilds: [] };
    },
    decodePayload: (raw, deleted) => decodeSyncPayloadOrNull('settlement_allocation', raw, deleted),
  },
} satisfies { [K in SyncRecordEntityType]: SyncEntityDefinition<K> };

export function getSyncEntityDefinition<E extends SyncRecordEntityType>(
  entityType: E,
): (typeof syncEntityRegistry)[E] {
  return syncEntityRegistry[entityType];
}

export function readSyncEntityAggregate<E extends SyncRecordEntityType>(
  entityType: E,
  rows: SyncAggregateRows,
): SyncRecordPayload | null {
  return getSyncEntityDefinition(entityType).readAggregate(rows);
}

export function writeSyncEntityAggregate<E extends SyncRecordEntityType>(
  entityType: E,
  input: SyncAggregateWriteInput<SyncRecordEntityType>,
): SyncAggregateWriteResult {
  return getSyncEntityDefinition(entityType).writeAggregate(input);
}

export function syncAggregateRowsFromLoaded(
  entityType: SyncRecordEntityType,
  entityId: string,
  loaded: LoadedSyncEntityRows,
): SyncAggregateRows {
  const definition = getSyncEntityDefinition(entityType);
  const roots: Record<string, Model | null | undefined> = {
    workplaces: loaded.workplace?.id === entityId ? loaded.workplace : null,
    accounts: loaded.accounts.get(entityId),
    account_matchers: loaded.matchers.get(entityId),
    budgets: loaded.budgets.get(entityId),
    planned_payments: loaded.plans.get(entityId),
    journals: loaded.journals.get(entityId),
    people: loaded.people.get(entityId),
    person_accounts: loaded.personAccounts.get(entityId),
    open_items: loaded.openItems.get(entityId),
    settlement_allocations: loaded.settlements.get(entityId),
  };
  const root = roots[definition.table] ?? null;
  const related: Record<string, readonly Model[] | undefined> = {
    account_metadata: loaded.metadataByAccount.get(entityId),
    budget_scopes: loaded.scopesByBudget.get(entityId),
    transactions: loaded.transactionsByJournal.get(entityId),
    journal_metadata: loaded.metadataByJournal.get(entityId),
  };
  const children = new Map<string, readonly Model[]>();
  for (const child of definition.childTables) {
    children.set(child.table, related[child.table] ?? []);
  }
  return { root, children };
}

/** The entity switch ends here so callers keep the payload type matched to its key. */
export function decodeSyncEntityPayload<E extends SyncRecordEntityType>(
  entityType: E,
  raw: unknown,
  deleted: boolean,
): SyncRecordPayloadMap[E] | null {
  return getSyncEntityDefinition(entityType).decodePayload(raw, deleted) as
    SyncRecordPayloadMap[E] | null;
}

export type { SyncRecordPayload };
