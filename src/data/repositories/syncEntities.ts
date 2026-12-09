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
  prepareSyncedAccount,
  prepareSyncedAccountMatcher,
  prepareSyncedAccountMetadata,
  prepareSyncedAuditLog,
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
} from '@/src/data/repositories/syncRecordWriters';
import {
  serializeSyncWorkplaceSettings,
  type SyncedWorkplaceSettings,
} from '@/src/data/repositories/syncedWorkplaceSettings';
import {
  parseWorkplaceSettingsRow,
  settingsSnapshot,
} from '@/src/data/repositories/workplaceSettingsRow';
import { parseFundingAccountIds } from '@/src/domain/budget/fundingAccountIds';
import type { SyncRecordWrite } from '@/src/domain/sync/actions';
import type { SyncRecordEntityType, SyncRecordKey } from '@/src/domain/sync/keys';
import { encodeSyncRecordPayload } from '@/src/domain/sync/recordCodec';
import type {
  SyncAccountMetadataEmbedded,
  SyncAccountPayload,
  SyncAuditLogPayload,
  SyncBudgetPayload,
  SyncBudgetScopeEmbedded,
  SyncJournalMetadataEmbedded,
  SyncJournalPayload,
  SyncPlannedPaymentPayload,
  SyncRecordPayloadMap,
  SyncTransactionEmbedded,
  SyncWorkplaceSettingsPayload,
} from '@/src/domain/sync/records';
import type { WorkplaceId } from '@/src/types/ids';
import type { Model } from '@nozbe/watermelondb';

export const SYNCED_AUDIT_ENTITY_TYPES = new Set<string>([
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
]);

export function isSyncedAuditEntityType(entityType: string): boolean {
  return SYNCED_AUDIT_ENTITY_TYPES.has(entityType.toLowerCase());
}

export function isHardDeleted(model: Model): boolean {
  return model._preparedState === 'destroyPermanently' || model._preparedState === 'markAsDeleted';
}

function epoch(value: Date | number | null | undefined): number | null {
  if (value == null) return null;
  const ms = value instanceof Date ? value.getTime() : value;
  return Number.isSafeInteger(ms) && ms >= 0 ? ms : null;
}

function requiredEpoch(value: Date | number, label: string): number {
  const ms = epoch(value);
  if (ms == null) throw new Error(`Missing ${label}`);
  return ms;
}

function metadataEmbedded(metadata: AccountMetadata): SyncAccountMetadataEmbedded {
  return {
    id: metadata.id,
    statementDay: metadata.statementDay ?? null,
    dueDay: metadata.dueDay ?? null,
    minimumPaymentAmount: metadata.minimumPaymentAmount ?? null,
    minimumBalanceAmount: metadata.minimumBalanceAmount ?? null,
    creditLimitAmount: metadata.creditLimitAmount ?? null,
    aprBps: metadata.aprBps ?? null,
    emiDay: metadata.emiDay ?? null,
    loanTenureMonths: metadata.loanTenureMonths ?? null,
    autopayEnabled: metadata.autopayEnabled ?? null,
    gracePeriodDays: metadata.gracePeriodDays ?? null,
    payFromAccountId: metadata.payFromAccountId || null,
    minPaymentOnly: metadata.minPaymentOnly ?? null,
    minimumPaymentPercent: metadata.minimumPaymentPercent ?? null,
    notes: metadata.notes ?? null,
    createdAt: requiredEpoch(metadata.createdAt, 'accountMetadata.createdAt'),
    updatedAt: requiredEpoch(metadata.updatedAt, 'accountMetadata.updatedAt'),
  };
}

export function encodeWorkplaceRecord(workplace: Workplace) {
  return encodeSyncRecordPayload('workplace', {
    id: workplace.id,
    name: workplace.name,
    icon: workplace.icon,
    defaultCurrencyCode: workplace.defaultCurrencyCode,
    createdAt: requiredEpoch(workplace.createdAt, 'workplace.createdAt'),
    updatedAt: requiredEpoch(workplace.updatedAt, 'workplace.updatedAt'),
  });
}

export function encodeWorkplaceSettingsRecord(
  workplaceId: WorkplaceId,
  settings: SyncedWorkplaceSettings,
): SyncWorkplaceSettingsPayload {
  return encodeSyncRecordPayload(
    'workplace_settings',
    serializeSyncWorkplaceSettings(workplaceId, settings),
  );
}

export function encodeAccountRecord(
  account: Account,
  metadata: AccountMetadata | null,
): SyncAccountPayload {
  return encodeSyncRecordPayload('account', {
    id: account.id,
    workplaceId: account.workplaceId,
    name: account.name,
    accountType: account.accountType,
    accountSubtype: account.accountSubtype ?? null,
    currencyCode: account.currencyCode,
    parentAccountId: account.parentAccountId || null,
    description: account.description ?? null,
    icon: account.icon || null,
    color: account.color || null,
    orderNum: account.orderNum ?? null,
    reconciledAt: epoch(account.reconciledAt),
    archivedAt: epoch(account.archivedAt),
    createdAt: requiredEpoch(account.createdAt, 'account.createdAt'),
    updatedAt: requiredEpoch(account.updatedAt, 'account.updatedAt'),
    deletedAt: epoch(account.deletedAt),
    metadata: metadata ? metadataEmbedded(metadata) : null,
  });
}

export function encodeAccountMatcherRecord(matcher: AccountMatcher) {
  return encodeSyncRecordPayload('account_matcher', {
    id: matcher.id,
    workplaceId: matcher.workplaceId,
    accountId: matcher.accountId,
    definitionJson: matcher.definitionJson,
    conditionsKey: matcher.conditionsKey,
    isEnabled: matcher.isEnabled,
    provenance: matcher.provenance,
    createdAt: requiredEpoch(matcher.createdAt, 'accountMatcher.createdAt'),
    updatedAt: requiredEpoch(matcher.updatedAt, 'accountMatcher.updatedAt'),
  });
}

export function encodeBudgetRecord(
  budget: Budget,
  scopes: readonly BudgetScope[],
): SyncBudgetPayload {
  return encodeSyncRecordPayload('budget', {
    id: budget.id,
    workplaceId: budget.workplaceId,
    name: budget.name,
    amount: budget.amount,
    currencyCode: budget.currencyCode,
    startMonth: budget.startMonth,
    intervalType: budget.intervalType,
    intervalN: budget.intervalN,
    startDate: budget.startDate ?? null,
    recurrenceDay: budget.recurrenceDay ?? null,
    recurrenceMonth: budget.recurrenceMonth ?? null,
    active: budget.active,
    assetAccountIds: parseFundingAccountIds(budget.assetAccountIds),
    scopes: scopes.map((scope): SyncBudgetScopeEmbedded => ({
      id: scope.id,
      accountId: scope.accountId,
      createdAt: requiredEpoch(scope.createdAt, 'budgetScope.createdAt'),
      updatedAt: requiredEpoch(scope.updatedAt, 'budgetScope.updatedAt'),
    })),
    createdAt: requiredEpoch(budget.createdAt, 'budget.createdAt'),
    updatedAt: requiredEpoch(budget.updatedAt, 'budget.updatedAt'),
  });
}

export function encodePlannedPaymentRecord(
  payment: PlannedPayment,
  nextOccurrence = payment.nextOccurrence,
): SyncPlannedPaymentPayload {
  return encodeSyncRecordPayload('planned_payment', {
    id: payment.id,
    workplaceId: payment.workplaceId,
    name: payment.name,
    description: payment.description ?? null,
    amount: payment.amount,
    currencyCode: payment.currencyCode,
    fxMode: payment.fxMode ?? null,
    destinationAmount: payment.destinationAmount ?? null,
    fromAccountId: payment.fromAccountId,
    toAccountId: payment.toAccountId || null,
    intervalN: payment.intervalN,
    intervalType: payment.intervalType,
    startDate: payment.startDate,
    endDate: payment.endDate ?? null,
    nextOccurrence,
    status: payment.status,
    isAutoPost: payment.isAutoPost,
    recurrenceDay: payment.recurrenceDay ?? null,
    recurrenceMonth: payment.recurrenceMonth ?? null,
    createdAt: requiredEpoch(payment.createdAt, 'plannedPayment.createdAt'),
    updatedAt: requiredEpoch(payment.updatedAt, 'plannedPayment.updatedAt'),
    deletedAt: epoch(payment.deletedAt),
  });
}

function journalMetadataEmbedded(metadata: JournalMetadata): SyncJournalMetadataEmbedded {
  return {
    id: metadata.id,
    importSource: metadata.importSource === 'email' ? null : metadata.importSource,
    originalSmsId: metadata.originalSmsId ?? null,
    metadataJson: metadata.metadataJson ?? null,
    referenceNumber: metadata.referenceNumber ?? null,
    captureReviewState: metadata.captureReviewState ?? null,
    hasHistoricalSmsEvidence: metadata.hasHistoricalSmsEvidence ?? null,
    createdAt: requiredEpoch(metadata.createdAt, 'journalMetadata.createdAt'),
    updatedAt: requiredEpoch(metadata.updatedAt, 'journalMetadata.updatedAt'),
  };
}

function transactionEmbedded(transaction: Transaction): SyncTransactionEmbedded {
  return {
    id: transaction.id,
    accountId: transaction.accountId,
    amount: transaction.amount,
    transactionType: transaction.transactionType,
    currencyCode: transaction.currencyCode,
    transactionDate: transaction.transactionDate,
    notes: transaction.notes ?? null,
    exchangeRate: transaction.exchangeRate ?? null,
    createdAt: requiredEpoch(transaction.createdAt, 'transaction.createdAt'),
    updatedAt: requiredEpoch(transaction.updatedAt, 'transaction.updatedAt'),
    deletedAt: epoch(transaction.deletedAt),
  };
}

export function encodeJournalRecord(
  journal: Journal,
  transactions: readonly Transaction[],
  metadata: JournalMetadata | null,
): SyncJournalPayload {
  return encodeSyncRecordPayload('journal', {
    id: journal.id,
    workplaceId: journal.workplaceId,
    journalDate: journal.journalDate,
    description: journal.description ?? null,
    notes: journal.notes ?? null,
    currencyCode: journal.currencyCode,
    status: journal.status,
    originalJournalId: journal.originalJournalId ?? null,
    reversingJournalId: journal.reversingJournalId ?? null,
    plannedPaymentId: journal.plannedPaymentId ?? null,
    totalAmount: journal.totalAmount,
    transactionCount: journal.transactionCount,
    displayType: journal.displayType,
    createdAt: requiredEpoch(journal.createdAt, 'journal.createdAt'),
    updatedAt: requiredEpoch(journal.updatedAt, 'journal.updatedAt'),
    deletedAt: epoch(journal.deletedAt),
    transactions: transactions.map(transactionEmbedded),
    metadata: metadata ? journalMetadataEmbedded(metadata) : null,
  });
}

export function encodePersonRecord(person: Person) {
  return encodeSyncRecordPayload('person', {
    id: person.id,
    workplaceId: person.workplaceId,
    name: person.name,
    notes: person.notes ?? null,
    icon: person.icon ?? null,
    color: person.color ?? null,
    defaultCurrencyCode: person.defaultCurrencyCode ?? null,
    paymentHandle: person.paymentHandle ?? null,
    phone: person.phone ?? null,
    email: person.email ?? null,
    isPinned: person.isPinned ?? null,
    archivedAt: epoch(person.archivedAt),
    createdAt: requiredEpoch(person.createdAt, 'person.createdAt'),
    updatedAt: requiredEpoch(person.updatedAt, 'person.updatedAt'),
    deletedAt: epoch(person.deletedAt),
  });
}

export function encodePersonAccountRecord(link: PersonAccount) {
  return encodeSyncRecordPayload('person_account', {
    id: link.id,
    workplaceId: link.workplaceId,
    personId: link.personId,
    accountId: link.accountId,
    createdAt: requiredEpoch(link.createdAt, 'personAccount.createdAt'),
    updatedAt: requiredEpoch(link.updatedAt, 'personAccount.updatedAt'),
    deletedAt: epoch(link.deletedAt),
  });
}

export function encodeOpenItemRecord(item: OpenItem) {
  return encodeSyncRecordPayload('open_item', {
    id: item.id,
    workplaceId: item.workplaceId,
    personId: item.personId,
    originatingJournalId: item.originatingJournalId,
    accountId: item.accountId,
    direction: item.direction,
    originalAmount: item.originalAmount,
    currencyCode: item.currencyCode,
    createdAt: requiredEpoch(item.createdAt, 'openItem.createdAt'),
    updatedAt: requiredEpoch(item.updatedAt, 'openItem.updatedAt'),
    deletedAt: epoch(item.deletedAt),
  });
}

export function encodeSettlementRecord(allocation: SettlementAllocation) {
  return encodeSyncRecordPayload('settlement_allocation', {
    id: allocation.id,
    workplaceId: allocation.workplaceId,
    personId: allocation.personId,
    openItemId: allocation.openItemId,
    settlementJournalId: allocation.settlementJournalId,
    accountId: allocation.accountId,
    allocationKind: allocation.allocationKind,
    amount: allocation.amount,
    isActive: allocation.isActive,
    createdAt: requiredEpoch(allocation.createdAt, 'settlement.createdAt'),
    updatedAt: requiredEpoch(allocation.updatedAt, 'settlement.updatedAt'),
    deletedAt: epoch(allocation.deletedAt),
  });
}

export function encodeAuditLogRecord(log: AuditLog): SyncAuditLogPayload {
  return encodeSyncRecordPayload('audit_log', {
    id: log.id,
    workplaceId: log.workplaceId,
    entityType: String(log.entityType),
    entityId: log.entityId,
    action: String(log.action),
    changes: log.changes,
    timestamp: log.timestamp,
    createdAt: requiredEpoch(log.createdAt, 'audit.createdAt'),
    source: log.source,
    eventType: log.eventType,
    correlationId: log.correlationId,
  });
}

export function recordWrite(
  recordKey: SyncRecordKey,
  deleted: boolean,
  payload: SyncRecordWrite['payload'] | null,
  baseRevision: number | null = null,
): SyncRecordWrite {
  return { recordKey, baseRevision, deleted, payload } as SyncRecordWrite;
}

type SyncRequestKey =
  | 'workplace'
  | 'accountIds'
  | 'matcherIds'
  | 'budgetIds'
  | 'planIds'
  | 'journalIds'
  | 'personIds'
  | 'personAccountIds'
  | 'openItemIds'
  | 'settlementIds'
  | 'auditIds';

export interface SyncAggregateRows {
  root: Model | null;
  children: ReadonlyMap<string, readonly Model[]>;
}

interface SyncAggregateWriteResult {
  ops: Model[];
  rebuilds: { accountId: string; fromDate: number }[];
}

interface SyncAggregateWriteInput<K extends SyncRecordEntityType> {
  workplaceId: WorkplaceId;
  existing: SyncAggregateRows;
  payload: SyncRecordPayloadMap[K] | null;
  deleted: boolean;
  actingUserId?: string | null;
  originDeviceId?: string | null;
}

interface SyncEntityDefinition<K extends SyncRecordEntityType> {
  entityType: K;
  table: string;
  childTables: readonly { table: string; foreignKey: string }[];
  requestKey: SyncRequestKey;
  readAggregate(rows: SyncAggregateRows): SyncRecordPayloadMap[K] | null;
  writeAggregate?(input: SyncAggregateWriteInput<SyncRecordEntityType>): SyncAggregateWriteResult;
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
  auditsById: Map<string, AuditLog>;
}

function destroy(ops: Model[], rows: readonly Model[]): void {
  ops.push(...rows.map(row => row.prepareDestroyPermanently()));
}

function childrenOf<T extends Model>(rows: SyncAggregateRows, table: string): readonly T[] {
  return (rows.children.get(table) ?? []) as readonly T[];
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

const child = (table: string, foreignKey: string) => ({ table, foreignKey });

/** Cloud-synced aggregate inventory. Device-local inbox records are intentionally absent. */
export const syncEntityRegistry: {
  [K in SyncRecordEntityType]: SyncEntityDefinition<K>;
} = {
  workplace: {
    entityType: 'workplace',
    table: 'workplaces',
    childTables: [],
    requestKey: 'workplace',
    readAggregate: rows => (rows.root ? encodeWorkplaceRecord(rows.root as Workplace) : null),
  },
  workplace_settings: {
    entityType: 'workplace_settings',
    table: 'workplaces',
    childTables: [],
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
  },
  account: {
    entityType: 'account',
    table: 'accounts',
    childTables: [child('account_metadata', 'account_id')],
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
  },
  account_matcher: {
    entityType: 'account_matcher',
    table: 'account_matchers',
    childTables: [],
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
  },
  budget: {
    entityType: 'budget',
    table: 'budgets',
    childTables: [child('budget_scopes', 'budget_id')],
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
  },
  planned_payment: {
    entityType: 'planned_payment',
    table: 'planned_payments',
    childTables: [],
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
  },
  journal: {
    entityType: 'journal',
    table: 'journals',
    childTables: [child('transactions', 'journal_id'), child('journal_metadata', 'journal_id')],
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
  },
  person: {
    entityType: 'person',
    table: 'people',
    childTables: [],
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
  },
  person_account: {
    entityType: 'person_account',
    table: 'person_accounts',
    childTables: [],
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
  },
  open_item: {
    entityType: 'open_item',
    table: 'open_items',
    childTables: [],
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
  },
  settlement_allocation: {
    entityType: 'settlement_allocation',
    table: 'settlement_allocations',
    childTables: [],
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
  },
  audit_log: {
    entityType: 'audit_log',
    table: 'audit_logs',
    childTables: [],
    requestKey: 'auditIds',
    readAggregate: rows => (rows.root ? encodeAuditLogRecord(rows.root as AuditLog) : null),
    writeAggregate: input => {
      if (input.deleted || !input.payload) return { ops: [], rebuilds: [] };
      const payload = input.payload as SyncAuditLogPayload;
      const existing = input.existing.root as AuditLog | null;
      if (!existing) {
        return {
          ops: [
            prepareSyncedAuditLog(
              input.workplaceId,
              payload,
              input.actingUserId,
              input.originDeviceId,
            ),
          ],
          rebuilds: [],
        };
      }
      // Null may mean unknown or deleted; only non-null server values fill gaps.
      const actingUserId = existing.actingUserId ?? input.actingUserId ?? null;
      const originDeviceId = existing.originDeviceId ?? input.originDeviceId ?? null;
      if (actingUserId !== existing.actingUserId || originDeviceId !== existing.originDeviceId) {
        return {
          ops: [
            existing.prepareUpdate(row => {
              row.actingUserId = actingUserId;
              row.originDeviceId = originDeviceId;
            }),
          ],
          rebuilds: [],
        };
      }
      return { ops: [], rebuilds: [] };
    },
  },
};

export function getSyncEntityDefinition<E extends SyncRecordEntityType>(
  entityType: E,
): SyncEntityDefinition<E> {
  return syncEntityRegistry[entityType];
}

export function readSyncEntityAggregate<E extends SyncRecordEntityType>(
  entityType: E,
  rows: SyncAggregateRows,
): SyncRecordPayloadMap[E] | null {
  return getSyncEntityDefinition(entityType).readAggregate(rows);
}

export function writeSyncEntityAggregate<E extends SyncRecordEntityType>(
  entityType: E,
  input: SyncAggregateWriteInput<SyncRecordEntityType>,
): SyncAggregateWriteResult {
  const definition = getSyncEntityDefinition(entityType);
  return definition.writeAggregate ? definition.writeAggregate(input) : { ops: [], rebuilds: [] };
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
    audit_logs: loaded.auditsById.get(entityId),
  };
  const root = roots[definition.table] ?? null;
  const related: Record<string, readonly Model[] | undefined> = {
    account_metadata: loaded.metadataByAccount.get(entityId),
    budget_scopes: loaded.scopesByBudget.get(entityId),
    transactions: loaded.transactionsByJournal.get(entityId),
    journal_metadata: loaded.metadataByJournal.get(entityId),
  };
  const children = new Map<string, readonly Model[]>();
  for (const childTable of definition.childTables) {
    children.set(childTable.table, related[childTable.table] ?? []);
  }
  return { root, children };
}
