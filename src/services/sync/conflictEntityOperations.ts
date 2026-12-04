import { database } from '@/src/data/database/Database';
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
import TransactionInboxRecord from '@/src/data/models/TransactionInboxRecord';
import Workplace from '@/src/data/models/Workplace';
import WorkplaceSettings from '@/src/data/models/WorkplaceSettings';
import type { BalanceRebuildRequest } from '@/src/data/repositories/BalanceRebuildIntentRepository';
import { applyJournalMetadataProjections } from '@/src/data/repositories/journal/journalMetadataProjections';
import { workplaceSettingsRepository } from '@/src/data/repositories/WorkplaceSettingsRepository';
import { formatFundingAccountIds } from '@/src/domain/budget/fundingAccountIds';
import type {
  SyncAccountMatcherPayload,
  SyncAccountMetadataPayload,
  SyncAccountPayload,
  SyncBudgetPayload,
  SyncBudgetScopePayload,
  SyncPlannedPaymentPayload,
} from '@/src/services/sync/accountSyncPayload';
import type { SyncConflictReason } from '@/src/services/sync/contracts';
import {
  sanitizeSyncAuditChanges,
  type SyncInboxRecordPayload,
  type SyncJournalMetadataPayload,
  type SyncJournalPayload,
  type SyncOpenItemPayload,
  type SyncSettlementAllocationPayload,
  type SyncTransactionPayload,
} from '@/src/services/sync/journalSyncPayload';
import {
  formatSyncAggregateKey,
  parseSyncAggregateKey,
  splitSyncAggregateKey,
  type SyncActionKind,
  type SyncAggregateKey,
  type SyncAuditEventPayload,
  type SyncBaseRevisions,
  type SyncEntityType,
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
import type { TransactionChannel } from '@/src/types/domainJournal';
import {
  AuditAction,
  JournalStatus,
  TransactionType,
  type AccountSubtype,
  type AccountType,
  type InboxParseStatus,
  type InboxProcessingStatus,
  type JournalDisplayType,
  type PlannedPaymentInterval,
  type PlannedPaymentStatus,
  type TransactionDirection,
} from '@/src/types/enums';
import type { WorkplaceId } from '@/src/types/ids';
import { generator } from '@/src/utils/idGenerator';
import { Model, Q } from '@nozbe/watermelondb';

export const SYNC_CONFLICT_ENTITY_TYPES = [
  'workplace',
  'workplace_settings',
  'account',
  'account_matcher',
  'budget',
  'planned_payment',
  'journal',
  'person',
  'person_account',
  'inbox_record',
] as const;

export type SyncConflictEntityType = (typeof SYNC_CONFLICT_ENTITY_TYPES)[number];

const CONFLICT_ENTITY_SET = new Set<string>(SYNC_CONFLICT_ENTITY_TYPES);

export class SyncConflictError extends Error {
  constructor(
    message: string,
    public readonly code: string,
  ) {
    super(message);
    this.name = 'SyncConflictError';
  }
}

export class SyncConflictNotFoundError extends SyncConflictError {
  constructor(conflictId: string) {
    super(`Sync conflict not found: ${conflictId}`, 'CONFLICT_NOT_FOUND');
    this.name = 'SyncConflictNotFoundError';
  }
}

export class SyncConflictAlreadyResolvedError extends SyncConflictError {
  constructor(conflictId: string, status: string) {
    super(`Sync conflict ${conflictId} is already closed (${status})`, 'CONFLICT_ALREADY_RESOLVED');
    this.name = 'SyncConflictAlreadyResolvedError';
  }
}

export class SyncConflictInvariantError extends SyncConflictError {
  constructor(message: string) {
    super(message, 'CONFLICT_INVARIANT_VIOLATION');
    this.name = 'SyncConflictInvariantError';
  }
}

export function isConflictEligibleEntityType(
  entityType: string,
): entityType is SyncConflictEntityType {
  return CONFLICT_ENTITY_SET.has(entityType);
}

export function assertConflictEligible(
  entityType: string,
  actionKind?: string,
): SyncConflictEntityType {
  if (entityType === 'audit' || actionKind === 'audit.append') {
    throw new SyncConflictInvariantError('Audit logs are append-only and never enter Conflicts');
  }
  if (!isConflictEligibleEntityType(entityType)) {
    throw new SyncConflictInvariantError(`Unsupported conflict entity type: ${entityType}`);
  }
  return entityType;
}

export interface StoredProposedActionEnvelope {
  actionId?: string;
  kind: SyncActionKind;
  primaryAggregateKey?: SyncAggregateKey;
  aggregateKeys?: SyncAggregateKey[];
  baseRevisions?: SyncBaseRevisions;
  dependencies?: SyncAggregateKey[];
  payload: Record<string, unknown>;
  auditEvents?: SyncAuditEventPayload[];
  clientEditedAt?: number;
}

export interface ConflictResolutionContextSnapshot {
  workplaceId: WorkplaceId;
  conflictId: string;
  aggregateKey: SyncAggregateKey;
  entityType: SyncConflictEntityType;
  entityId: string;
  conflictReason: SyncConflictReason;
  acceptedRevision: number;
  acceptedState: Record<string, unknown>;
  proposedActionKind: SyncActionKind;
  proposedAction: StoredProposedActionEnvelope;
}

export interface LoadedConflictEntities {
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
}

export interface EntityIdCollection {
  needWorkplace: boolean;
  needSettings: boolean;
  accountIds: Set<string>;
  accountMetaAccountIds: Set<string>;
  matcherIds: Set<string>;
  budgetIds: Set<string>;
  planIds: Set<string>;
  journalIds: Set<string>;
  personIds: Set<string>;
  personAccountIds: Set<string>;
  openItemIds: Set<string>;
  settlementIds: Set<string>;
  inboxIds: Set<string>;
}

export function createEmptyIdCollection(): EntityIdCollection {
  return {
    needWorkplace: false,
    needSettings: false,
    accountIds: new Set(),
    accountMetaAccountIds: new Set(),
    matcherIds: new Set(),
    budgetIds: new Set(),
    planIds: new Set(),
    journalIds: new Set(),
    personIds: new Set(),
    personAccountIds: new Set(),
    openItemIds: new Set(),
    settlementIds: new Set(),
    inboxIds: new Set(),
  };
}

export function addAggregateKeyToIdCollection(
  ids: EntityIdCollection,
  key: SyncAggregateKey,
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
      break;
    case 'planned_payment':
      ids.planIds.add(entityId);
      break;
    case 'journal':
      ids.journalIds.add(entityId);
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

export async function loadTargetedConflictEntities(
  workplaceId: WorkplaceId,
  ids: EntityIdCollection,
): Promise<LoadedConflictEntities> {
  const fetchByIds = async <T extends Model>(table: string, idSet: Set<string>): Promise<T[]> => {
    if (idSet.size === 0) return [];
    return database
      .get<T>(table)
      .query(Q.where('workplace_id', workplaceId), Q.where('id', Q.oneOf([...idSet])))
      .fetch();
  };

  const fetchByColumn = async <T extends Model>(
    table: string,
    column: string,
    values: Set<string>,
  ): Promise<T[]> => {
    if (values.size === 0) return [];
    return database
      .get<T>(table)
      .query(Q.where('workplace_id', workplaceId), Q.where(column, Q.oneOf([...values])))
      .fetch();
  };

  const [
    workplaceRows,
    settingsRows,
    accountRows,
    accountMetaRows,
    matcherRows,
    budgetRows,
    budgetScopeRows,
    planRows,
    journalRows,
    txRows,
    journalMetaRows,
    personRows,
    personAccountRows,
    openItemsByIdRows,
    openItemsByJrnRows,
    settlementsByIdRows,
    settlementsByJrnRows,
    inboxRows,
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
    fetchByColumn<AccountMetadata>('account_metadata', 'account_id', ids.accountMetaAccountIds),
    fetchByIds<AccountMatcher>('account_matchers', ids.matcherIds),
    fetchByIds<Budget>('budgets', ids.budgetIds),
    fetchByColumn<BudgetScope>('budget_scopes', 'budget_id', ids.budgetIds),
    fetchByIds<PlannedPayment>('planned_payments', ids.planIds),
    fetchByIds<Journal>('journals', ids.journalIds),
    fetchByColumn<Transaction>('transactions', 'journal_id', ids.journalIds),
    fetchByColumn<JournalMetadata>('journal_metadata', 'journal_id', ids.journalIds),
    fetchByIds<Person>('people', ids.personIds),
    fetchByIds<PersonAccount>('person_accounts', ids.personAccountIds),
    fetchByIds<OpenItem>('open_items', ids.openItemIds),
    fetchByColumn<OpenItem>('open_items', 'originating_journal_id', ids.journalIds),
    fetchByIds<SettlementAllocation>('settlement_allocations', ids.settlementIds),
    fetchByColumn<SettlementAllocation>(
      'settlement_allocations',
      'settlement_journal_id',
      ids.journalIds,
    ),
    fetchByIds<TransactionInboxRecord>('transaction_inbox_records', ids.inboxIds),
  ]);

  const accountMetaByAccountId = new Map<string, AccountMetadata[]>();
  for (const row of accountMetaRows) {
    const accId = (row._raw as Record<string, unknown>).account_id as string;
    const list = accountMetaByAccountId.get(accId) ?? [];
    list.push(row);
    accountMetaByAccountId.set(accId, list);
  }

  const budgetScopesByBudgetId = new Map<string, BudgetScope[]>();
  for (const row of budgetScopeRows) {
    const bId = (row._raw as Record<string, unknown>).budget_id as string;
    const list = budgetScopesByBudgetId.get(bId) ?? [];
    list.push(row);
    budgetScopesByBudgetId.set(bId, list);
  }

  const txByJournalId = new Map<string, Transaction[]>();
  for (const row of txRows) {
    const list = txByJournalId.get(row.journalId) ?? [];
    list.push(row);
    txByJournalId.set(row.journalId, list);
  }

  const openItemsById = new Map<string, OpenItem>();
  const openItemsByJournalId = new Map<string, OpenItem[]>();
  for (const row of [...openItemsByIdRows, ...openItemsByJrnRows]) {
    if (!openItemsById.has(row.id)) {
      openItemsById.set(row.id, row);
      const jId = (row._raw as Record<string, unknown>).originating_journal_id as string;
      const list = openItemsByJournalId.get(jId) ?? [];
      list.push(row);
      openItemsByJournalId.set(jId, list);
    }
  }

  const settlementsById = new Map<string, SettlementAllocation>();
  const settlementsByJournalId = new Map<string, SettlementAllocation[]>();
  for (const row of [...settlementsByIdRows, ...settlementsByJrnRows]) {
    if (!settlementsById.has(row.id)) {
      settlementsById.set(row.id, row);
      const jId = (row._raw as Record<string, unknown>).settlement_journal_id as string;
      const list = settlementsByJournalId.get(jId) ?? [];
      list.push(row);
      settlementsByJournalId.set(jId, list);
    }
  }

  return {
    workplace: workplaceRows[0] ?? null,
    workplaceSettings: settingsRows[0] ?? null,
    accountsById: new Map(accountRows.map(r => [r.id as string, r])),
    accountMetaById: new Map(accountMetaRows.map(r => [r.id, r])),
    accountMetaByAccountId,
    matchersById: new Map(matcherRows.map(r => [r.id, r])),
    budgetsById: new Map(budgetRows.map(r => [r.id as string, r])),
    budgetScopesById: new Map(budgetScopeRows.map(r => [r.id, r])),
    budgetScopesByBudgetId,
    plansById: new Map(planRows.map(r => [r.id as string, r])),
    journalsById: new Map(journalRows.map(r => [r.id as string, r])),
    txById: new Map(txRows.map(r => [r.id as string, r])),
    txByJournalId,
    journalMetaById: new Map(journalMetaRows.map(r => [r.id, r])),
    peopleById: new Map(personRows.map(r => [r.id as string, r])),
    personAccountsById: new Map(personAccountRows.map(r => [r.id as string, r])),
    openItemsById,
    openItemsByJournalId,
    settlementsById,
    settlementsByJournalId,
    inboxById: new Map(inboxRows.map(r => [r.id, r])),
  };
}

export interface PreparedKeepMineProposal {
  kind: SyncActionKind;
  primaryAggregateKey: SyncAggregateKey;
  aggregateKeys: SyncAggregateKey[];
  baseRevisions: SyncBaseRevisions;
  dependencies: SyncAggregateKey[];
  payload: Record<string, unknown>;
  auditEvents: SyncAuditEventPayload[];
  localAuditEventsToCreate: SyncAuditEventPayload[];
  clientEditedAt: number;
}

export interface LocalApplySideEffects {
  ops: Model[];
  stagedActiveOverrides: Map<SyncAggregateKey, boolean>;
  updatedSettings: SyncWorkplaceSettingsPayload | null;
  rebuildRequests: BalanceRebuildRequest[];
}

export interface SyncConflictEntityOperation {
  readonly entityType: SyncConflictEntityType;
  readonly supportsDeletionReinstatement: boolean;
  collectTargetIds(
    conflict: ConflictResolutionContextSnapshot,
    ids: EntityIdCollection,
  ): void;
  prepareKeepMineProposal(
    conflict: ConflictResolutionContextSnapshot,
    loaded: LoadedConflictEntities,
    knownRevisions: Readonly<Record<SyncAggregateKey, number>>,
    nowMs: number,
  ): PreparedKeepMineProposal;
  prepareLocalApplyForProposal(
    workplaceId: WorkplaceId,
    proposal: PreparedKeepMineProposal,
    loaded: LoadedConflictEntities,
  ): LocalApplySideEffects;
  prepareLocalApplyForAcceptedState(
    workplaceId: WorkplaceId,
    conflict: ConflictResolutionContextSnapshot,
    loaded: LoadedConflictEntities,
  ): LocalApplySideEffects;
}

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

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function emptySideEffects(): LocalApplySideEffects {
  return {
    ops: [],
    stagedActiveOverrides: new Map(),
    updatedSettings: null,
    rebuildRequests: [],
  };
}

function buildRebasedBaseRevisions(
  conflict: ConflictResolutionContextSnapshot,
  knownRevisions: Readonly<Record<SyncAggregateKey, number>>,
): SyncBaseRevisions {
  const rawBase = conflict.proposedAction.baseRevisions ?? {};
  const next: SyncBaseRevisions = {};
  for (const [key, rev] of Object.entries(rawBase)) {
    const aggKey = parseSyncAggregateKey(key);
    next[aggKey] = rev;
  }
  // Always rebase the conflicted aggregate to the conflict's acceptedRevision (the revision the user reviewed).
  // Never silently jump to a newer unreviewed revision so the server can detect if cloud advanced again.
  next[conflict.aggregateKey] = conflict.acceptedRevision;
  // For other secondary aggregate keys in this action (if any), preserve their known revision if not set.
  for (const key of conflict.proposedAction.aggregateKeys ?? []) {
    if (key !== conflict.aggregateKey && !(key in next)) {
      next[key] = knownRevisions[key] ?? null;
    }
  }
  return next;
}

function baseProposalFields(
  conflict: ConflictResolutionContextSnapshot,
  knownRevisions: Readonly<Record<SyncAggregateKey, number>>,
  nowMs: number,
  overridePayload?: Record<string, unknown>,
  extraAuditEvents: SyncAuditEventPayload[] = [],
): PreparedKeepMineProposal {
  const proposed = conflict.proposedAction;
  const primaryAggregateKey = proposed.primaryAggregateKey ?? conflict.aggregateKey;
  const aggregateKeys = [
    ...new Set([primaryAggregateKey, conflict.aggregateKey, ...(proposed.aggregateKeys ?? [])]),
  ];
  const existingAudits = Array.isArray(proposed.auditEvents) ? proposed.auditEvents : [];
  const auditById = new Map<string, SyncAuditEventPayload>();
  for (const ev of [...existingAudits, ...extraAuditEvents]) {
    if (!auditById.has(ev.id)) auditById.set(ev.id, ev);
  }
  return {
    kind: proposed.kind,
    primaryAggregateKey,
    aggregateKeys,
    baseRevisions: buildRebasedBaseRevisions(conflict, knownRevisions),
    dependencies: [...new Set(proposed.dependencies ?? [])],
    payload: overridePayload ?? cloneJson(proposed.payload),
    auditEvents: [...auditById.values()],
    localAuditEventsToCreate: extraAuditEvents,
    clientEditedAt: nowMs,
  };
}

function isRowDeleted(row: Model | undefined): boolean {
  if (!row) return true;
  const raw = rawOf(row);
  return raw.deleted_at !== null && raw.deleted_at !== undefined;
}

export function checkAggregateExistsActive(
  key: SyncAggregateKey,
  loaded: LoadedConflictEntities,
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
      return !isRowDeleted(loaded.accountsById.get(entityId));
    case 'account_matcher':
      return loaded.matchersById.has(entityId);
    case 'budget':
      return loaded.budgetsById.has(entityId);
    case 'planned_payment':
      return !isRowDeleted(loaded.plansById.get(entityId));
    case 'journal':
      return !isRowDeleted(loaded.journalsById.get(entityId));
    case 'person':
      return !isRowDeleted(loaded.peopleById.get(entityId));
    case 'person_account':
      return !isRowDeleted(loaded.personAccountsById.get(entityId));
    case 'open_item':
      return !isRowDeleted(loaded.openItemsById.get(entityId));
    case 'settlement_allocation': {
      const row = loaded.settlementsById.get(entityId);
      return row !== undefined && !isRowDeleted(row) && row.isActive;
    }
    case 'inbox_record':
      return loaded.inboxById.has(entityId);
    case 'transaction':
      return !isRowDeleted(loaded.txById.get(entityId));
    case 'audit':
      return true;
  }
}

// --- Entity-specific local apply helpers ---

function stageAccountPayload(
  workplaceId: WorkplaceId,
  acc: SyncAccountPayload,
  loaded: LoadedConflictEntities,
  fx: LocalApplySideEffects,
): void {
  const existing = loaded.accountsById.get(acc.id);
  const op = existing
    ? existing.prepareUpdate(row => {
        row.name = acc.name;
        row.accountType = acc.accountType as AccountType;
        row.accountSubtype = (acc.accountSubtype ?? undefined) as AccountSubtype | undefined;
        row.currencyCode = acc.currencyCode;
        row.parentAccountId = acc.parentAccountId ?? undefined;
        row.description = acc.description ?? undefined;
        row.icon = acc.icon ?? undefined;
        row.color = acc.color ?? undefined;
        row.orderNum = acc.orderNum ?? undefined;
        row.reconciledAt = acc.reconciledAt !== null ? new Date(acc.reconciledAt) : undefined;
        row.archivedAt = acc.archivedAt !== null ? new Date(acc.archivedAt) : undefined;
        setTimestamps(row, { updatedAt: acc.updatedAt, deletedAt: acc.deletedAt });
      })
    : database.get<Account>('accounts').prepareCreate(row => {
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
      });
  fx.ops.push(op);
  fx.stagedActiveOverrides.set(formatSyncAggregateKey('account', acc.id), acc.deletedAt === null);
}

function stageAccountMetadataPayload(
  workplaceId: WorkplaceId,
  meta: SyncAccountMetadataPayload,
  loaded: LoadedConflictEntities,
  fx: LocalApplySideEffects,
): void {
  const existing = loaded.accountMetaById.get(meta.id);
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
    : database.get<AccountMetadata>('account_metadata').prepareCreate(row => {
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
  fx.ops.push(op);
}

function stageJournalPayload(
  workplaceId: WorkplaceId,
  jrn: SyncJournalPayload,
  loaded: LoadedConflictEntities,
  fx: LocalApplySideEffects,
): void {
  const existing = loaded.journalsById.get(jrn.id);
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
    : database.get<Journal>('journals').prepareCreate(row => {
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
  fx.ops.push(op);
  fx.stagedActiveOverrides.set(formatSyncAggregateKey('journal', jrn.id), jrn.deletedAt === null);
}

function stageTransactionPayload(
  workplaceId: WorkplaceId,
  tx: SyncTransactionPayload,
  loaded: LoadedConflictEntities,
  fx: LocalApplySideEffects,
): void {
  const existing = loaded.txById.get(tx.id);
  fx.rebuildRequests.push({
    workplaceId,
    accountId: tx.accountId,
    fromDate: tx.transactionDate,
  });
  if (existing && existing.accountId !== tx.accountId) {
    fx.rebuildRequests.push({
      workplaceId,
      accountId: existing.accountId,
      fromDate: existing.transactionDate,
    });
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
    : database.get<Transaction>('transactions').prepareCreate(row => {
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
  fx.ops.push(op);
}

function stageJournalMetadataPayload(
  workplaceId: WorkplaceId,
  meta: SyncJournalMetadataPayload,
  loaded: LoadedConflictEntities,
  fx: LocalApplySideEffects,
): void {
  const existing = loaded.journalMetaById.get(meta.id);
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
    : database.get<JournalMetadata>('journal_metadata').prepareCreate(row => {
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
  fx.ops.push(op);
}

function stageOpenItemPayload(
  workplaceId: WorkplaceId,
  item: SyncOpenItemPayload,
  loaded: LoadedConflictEntities,
  fx: LocalApplySideEffects,
): void {
  const existing = loaded.openItemsById.get(item.id);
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
    : database.get<OpenItem>('open_items').prepareCreate(row => {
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
  fx.ops.push(op);
  fx.stagedActiveOverrides.set(
    formatSyncAggregateKey('open_item', item.id),
    item.deletedAt === null,
  );
}

function stageSettlementAllocationPayload(
  workplaceId: WorkplaceId,
  alloc: SyncSettlementAllocationPayload,
  loaded: LoadedConflictEntities,
  fx: LocalApplySideEffects,
): void {
  const existing = loaded.settlementsById.get(alloc.id);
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
    : database.get<SettlementAllocation>('settlement_allocations').prepareCreate(row => {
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
  fx.ops.push(op);
  fx.stagedActiveOverrides.set(
    formatSyncAggregateKey('settlement_allocation', alloc.id),
    alloc.deletedAt === null && alloc.isActive,
  );
}

function stageInboxRecordPayload(
  workplaceId: WorkplaceId,
  inbox: SyncInboxRecordPayload,
  loaded: LoadedConflictEntities,
  fx: LocalApplySideEffects,
): void {
  const existing = loaded.inboxById.get(inbox.id);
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
    : database.get<TransactionInboxRecord>('transaction_inbox_records').prepareCreate(row => {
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
  fx.ops.push(op);
  fx.stagedActiveOverrides.set(formatSyncAggregateKey('inbox_record', inbox.id), true);
}

function stageBudgetAndScopes(
  workplaceId: WorkplaceId,
  budget: SyncBudgetPayload,
  scopes: readonly SyncBudgetScopePayload[],
  loaded: LoadedConflictEntities,
  fx: LocalApplySideEffects,
): void {
  const existing = loaded.budgetsById.get(budget.id);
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
    : database.get<Budget>('budgets').prepareCreate(row => {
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
  fx.ops.push(op);
  fx.stagedActiveOverrides.set(formatSyncAggregateKey('budget', budget.id), true);

  const incomingScopeIds = new Set(scopes.map(s => s.id));
  for (const oldScope of loaded.budgetScopesByBudgetId.get(budget.id) ?? []) {
    if (!incomingScopeIds.has(oldScope.id)) {
      fx.ops.push(oldScope.prepareDestroyPermanently());
    }
  }
  for (const scope of scopes) {
    const existingScope = loaded.budgetScopesById.get(scope.id);
    const scopeOp = existingScope
      ? existingScope.prepareUpdate(row => {
          rawOf(row).budget_id = scope.budgetId;
          rawOf(row).account_id = scope.accountId;
          setTimestamps(row, { updatedAt: scope.updatedAt });
        })
      : database.get<BudgetScope>('budget_scopes').prepareCreate(row => {
          row._raw.id = scope.id;
          row.workplaceId = workplaceId;
          rawOf(row).budget_id = scope.budgetId;
          rawOf(row).account_id = scope.accountId;
          setTimestamps(row, { createdAt: scope.createdAt, updatedAt: scope.updatedAt });
        });
    fx.ops.push(scopeOp);
  }
}

function stageAccountMatcherPayload(
  workplaceId: WorkplaceId,
  matcher: SyncAccountMatcherPayload,
  loaded: LoadedConflictEntities,
  fx: LocalApplySideEffects,
): void {
  const existing = loaded.matchersById.get(matcher.id);
  const op = existing
    ? existing.prepareUpdate(row => {
        row.accountId = matcher.accountId;
        row.definitionJson = matcher.definitionJson;
        row.conditionsKey = matcher.conditionsKey;
        row.isEnabled = matcher.isEnabled;
        row.provenance = matcher.provenance;
        setTimestamps(row, { updatedAt: matcher.updatedAt });
      })
    : database.get<AccountMatcher>('account_matchers').prepareCreate(row => {
        row._raw.id = matcher.id;
        row.workplaceId = workplaceId;
        row.accountId = matcher.accountId;
        row.definitionJson = matcher.definitionJson;
        row.conditionsKey = matcher.conditionsKey;
        row.isEnabled = matcher.isEnabled;
        row.provenance = matcher.provenance;
        setTimestamps(row, { createdAt: matcher.createdAt, updatedAt: matcher.updatedAt });
      });
  fx.ops.push(op);
  fx.stagedActiveOverrides.set(formatSyncAggregateKey('account_matcher', matcher.id), true);
}

function stagePlannedPaymentPayload(
  workplaceId: WorkplaceId,
  plan: SyncPlannedPaymentPayload,
  loaded: LoadedConflictEntities,
  fx: LocalApplySideEffects,
): void {
  const existing = loaded.plansById.get(plan.id);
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
        row.nextOccurrence = plan.nextOccurrence;
        row.status = plan.status as PlannedPaymentStatus;
        row.isAutoPost = plan.isAutoPost;
        row.recurrenceDay = plan.recurrenceDay ?? undefined;
        row.recurrenceMonth = plan.recurrenceMonth ?? undefined;
        setTimestamps(row, { updatedAt: plan.updatedAt, deletedAt: plan.deletedAt });
      })
    : database.get<PlannedPayment>('planned_payments').prepareCreate(row => {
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
  fx.ops.push(op);
  fx.stagedActiveOverrides.set(
    formatSyncAggregateKey('planned_payment', plan.id),
    plan.deletedAt === null,
  );
}

function stagePersonPayload(
  workplaceId: WorkplaceId,
  person: SyncPersonPayload,
  loaded: LoadedConflictEntities,
  fx: LocalApplySideEffects,
): void {
  const existing = loaded.peopleById.get(person.id);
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
        row.archivedAt = person.archivedAt !== null ? new Date(person.archivedAt) : undefined;
        setTimestamps(row, { updatedAt: person.updatedAt, deletedAt: person.deletedAt });
      })
    : database.get<Person>('people').prepareCreate(row => {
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
  fx.ops.push(op);
  fx.stagedActiveOverrides.set(
    formatSyncAggregateKey('person', person.id),
    person.deletedAt === null,
  );
}

function stagePersonAccountPayload(
  workplaceId: WorkplaceId,
  link: SyncPersonAccountPayload,
  loaded: LoadedConflictEntities,
  fx: LocalApplySideEffects,
): void {
  const existing = loaded.personAccountsById.get(link.id);
  const op = existing
    ? existing.prepareUpdate(row => {
        rawOf(row).person_id = link.personId;
        rawOf(row).account_id = link.accountId;
        setTimestamps(row, { updatedAt: link.updatedAt, deletedAt: link.deletedAt });
      })
    : database.get<PersonAccount>('person_accounts').prepareCreate(row => {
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
  fx.ops.push(op);
  fx.stagedActiveOverrides.set(
    formatSyncAggregateKey('person_account', link.id),
    link.deletedAt === null,
  );
}

// --- Journal accounting invariant & reinstatement validation ---

function assertPostedJournalBalanced(
  journal: SyncJournalPayload,
  transactions: readonly SyncTransactionPayload[],
  loaded: LoadedConflictEntities,
): void {
  if (journal.deletedAt !== null || journal.status !== JournalStatus.POSTED) return;
  const activeLines = transactions.filter(t => t.journalId === journal.id && t.deletedAt === null);
  if (activeLines.length < 2) {
    throw new SyncConflictInvariantError(
      `Cannot reinstate or apply POSTED journal ${journal.id} with fewer than 2 active transactions`,
    );
  }
  let balanceDiff = 0;
  for (const line of activeLines) {
    if (line.amount <= 0 || !Number.isFinite(line.amount)) {
      throw new SyncConflictInvariantError(
        `Invalid transaction amount on journal ${journal.id}`,
      );
    }
    const account = loaded.accountsById.get(line.accountId);
    if (!account || isRowDeleted(account)) {
      throw new SyncConflictInvariantError(
        `Referenced account ${line.accountId} is missing or deleted for journal ${journal.id}`,
      );
    }
    const weighted = line.amount * (line.exchangeRate ?? 1);
    balanceDiff += line.transactionType === TransactionType.DEBIT ? weighted : -weighted;
  }
  if (Math.abs(balanceDiff) > 0.01) {
    throw new SyncConflictInvariantError(
      `POSTED journal ${journal.id} is unbalanced (diff=${balanceDiff.toFixed(4)})`,
    );
  }
}

function assertNoReversalCreationOrUndo(
  conflict: ConflictResolutionContextSnapshot,
  proposedJournal: SyncJournalPayload,
  loaded: LoadedConflictEntities,
): void {
  if (conflict.proposedAction.kind === 'journal.reverse') {
    throw new SyncConflictInvariantError(
      'Creating or undoing a reversal through sync conflict resolution is not supported in Phase 1',
    );
  }
  const existingLocal = loaded.journalsById.get(proposedJournal.id);
  const acceptedJournalRaw = isObject(conflict.acceptedState.journal)
    ? (conflict.acceptedState.journal as Partial<SyncJournalPayload>)
    : Array.isArray(conflict.acceptedState.journals)
      ? (conflict.acceptedState.journals as Partial<SyncJournalPayload>[]).find(
          j => j.id === proposedJournal.id,
        )
      : undefined;

  const baselineOrig = acceptedJournalRaw?.originalJournalId ?? existingLocal?.originalJournalId ?? null;
  const baselineRev = acceptedJournalRaw?.reversingJournalId ?? existingLocal?.reversingJournalId ?? null;
  if (
    (proposedJournal.originalJournalId ?? null) !== (baselineOrig ?? null) ||
    (proposedJournal.reversingJournalId ?? null) !== (baselineRev ?? null)
  ) {
    throw new SyncConflictInvariantError(
      'Reversal links cannot be created or undone through sync conflict resolution',
    );
  }
}

function buildJournalReinstatementAuditEvent(
  workplaceId: WorkplaceId,
  journal: SyncJournalPayload,
  conflict: ConflictResolutionContextSnapshot,
  nowMs: number,
  restoredCounts: {
    transactions: number;
    openItems: number;
    settlementAllocations: number;
  },
): SyncAuditEventPayload {
  const changes = sanitizeSyncAuditChanges(
    JSON.stringify({
      schemaVersion: 2,
      action: AuditAction.UPDATE,
      eventType: 'journal.reinstated',
      source: 'sync',
      undoable: false,
      details: {
        conflictId: conflict.conflictId,
        acceptedRevision: conflict.acceptedRevision,
        reinstatedFromDeletion: true,
        restoredTransactions: restoredCounts.transactions,
        restoredOpenItems: restoredCounts.openItems,
        restoredSettlementAllocations: restoredCounts.settlementAllocations,
      },
      after: {
        journalDate: journal.journalDate,
        description: journal.description,
        currencyCode: journal.currencyCode,
        status: journal.status,
        totalAmount: journal.totalAmount,
        transactionCount: journal.transactionCount,
        originalJournalId: journal.originalJournalId,
        reversingJournalId: journal.reversingJournalId,
        deletedAt: null,
      },
    }),
  );
  return {
    id: `aud-reinstate-${generator()}`,
    workplaceId,
    entityType: 'journal',
    entityId: journal.id,
    action: AuditAction.UPDATE,
    changes,
    timestamp: nowMs,
    createdAt: nowMs,
    source: 'sync',
    eventType: 'journal.reinstated',
    correlationId: conflict.conflictId,
  };
}

// --- Typed Operation Map covering every synced entity aggregate ---

export const SYNC_CONFLICT_ENTITY_OPERATIONS: Record<
  SyncConflictEntityType,
  SyncConflictEntityOperation
> = {
  workplace: {
    entityType: 'workplace',
    supportsDeletionReinstatement: false,
    collectTargetIds(_conflict, ids) {
      ids.needWorkplace = true;
    },
    prepareKeepMineProposal(conflict, _loaded, knownRevisions, nowMs) {
      return baseProposalFields(conflict, knownRevisions, nowMs);
    },
    prepareLocalApplyForProposal(workplaceId, proposal, loaded) {
      const fx = emptySideEffects();
      const wp = proposal.payload.workplace as SyncWorkplacePayload | undefined;
      if (wp && loaded.workplace) {
        fx.ops.push(
          loaded.workplace.prepareUpdate(row => {
            row.name = wp.name;
            row.icon = wp.icon;
            row.defaultCurrencyCode = wp.defaultCurrencyCode;
            setTimestamps(row, { updatedAt: wp.updatedAt });
          }),
        );
        fx.stagedActiveOverrides.set(formatSyncAggregateKey('workplace', workplaceId), true);
      }
      return fx;
    },
    prepareLocalApplyForAcceptedState(workplaceId, conflict, loaded) {
      const fx = emptySideEffects();
      const wp = conflict.acceptedState.workplace as SyncWorkplacePayload | undefined;
      if (wp && loaded.workplace) {
        fx.ops.push(
          loaded.workplace.prepareUpdate(row => {
            row.name = wp.name;
            row.icon = wp.icon;
            row.defaultCurrencyCode = wp.defaultCurrencyCode;
            setTimestamps(row, { updatedAt: wp.updatedAt });
          }),
        );
        fx.stagedActiveOverrides.set(formatSyncAggregateKey('workplace', workplaceId), true);
      }
      return fx;
    },
  },

  workplace_settings: {
    entityType: 'workplace_settings',
    supportsDeletionReinstatement: false,
    collectTargetIds(_conflict, ids) {
      ids.needSettings = true;
    },
    prepareKeepMineProposal(conflict, _loaded, knownRevisions, nowMs) {
      return baseProposalFields(conflict, knownRevisions, nowMs);
    },
    prepareLocalApplyForProposal(workplaceId, proposal, loaded) {
      const fx = emptySideEffects();
      const ws = proposal.payload.workplaceSettings as SyncWorkplaceSettingsPayload | undefined;
      if (ws) {
        fx.updatedSettings = ws;
        fx.ops.push(
          workplaceSettingsRepository.prepareUpsertSync(
            workplaceId,
            loaded.workplaceSettings,
            normalizeSyncedWorkplaceSettings({
              ...ws,
              automaticTransactionCapture: ws.automaticTransactionCapture ?? undefined,
            }),
          ),
        );
        fx.stagedActiveOverrides.set(
          formatSyncAggregateKey('workplace_settings', workplaceId),
          true,
        );
      }
      return fx;
    },
    prepareLocalApplyForAcceptedState(workplaceId, conflict, loaded) {
      const fx = emptySideEffects();
      const ws = conflict.acceptedState.workplaceSettings as
        | SyncWorkplaceSettingsPayload
        | undefined;
      if (ws) {
        fx.updatedSettings = ws;
        fx.ops.push(
          workplaceSettingsRepository.prepareUpsertSync(
            workplaceId,
            loaded.workplaceSettings,
            normalizeSyncedWorkplaceSettings({
              ...ws,
              automaticTransactionCapture: ws.automaticTransactionCapture ?? undefined,
            }),
          ),
        );
        fx.stagedActiveOverrides.set(
          formatSyncAggregateKey('workplace_settings', workplaceId),
          true,
        );
      }
      return fx;
    },
  },

  account: {
    entityType: 'account',
    supportsDeletionReinstatement: true,
    collectTargetIds(conflict, ids) {
      ids.accountIds.add(conflict.entityId);
      ids.accountMetaAccountIds.add(conflict.entityId);
      const payload = conflict.proposedAction.payload;
      if (isObject(payload.account) && typeof payload.account.id === 'string') {
        ids.accountIds.add(payload.account.id);
        ids.accountMetaAccountIds.add(payload.account.id);
      }
      if (Array.isArray(payload.accounts)) {
        for (const a of payload.accounts) {
          if (isObject(a) && typeof a.id === 'string') ids.accountIds.add(a.id);
        }
      }
      if (isObject(payload.openingJournal) && typeof payload.openingJournal.id === 'string') {
        ids.journalIds.add(payload.openingJournal.id);
      }
    },
    prepareKeepMineProposal(conflict, _loaded, knownRevisions, nowMs) {
      const payload = cloneJson(conflict.proposedAction.payload);
      if (conflict.conflictReason === 'accepted_deletion' && isObject(payload.account)) {
        payload.account.deletedAt = null;
        payload.account.updatedAt = nowMs;
      }
      return baseProposalFields(conflict, knownRevisions, nowMs, payload);
    },
    prepareLocalApplyForProposal(workplaceId, proposal, loaded) {
      const fx = emptySideEffects();
      const p = proposal.payload;
      if (isObject(p.account)) {
        const acc = p.account as unknown as SyncAccountPayload;
        stageAccountPayload(workplaceId, acc, loaded, fx);
        if (isObject(p.metadata)) {
          stageAccountMetadataPayload(
            workplaceId,
            p.metadata as unknown as SyncAccountMetadataPayload,
            loaded,
            fx,
          );
        } else if ('metadata' in p && p.metadata === null) {
          for (const meta of loaded.accountMetaByAccountId.get(acc.id) ?? []) {
            fx.ops.push(meta.prepareDestroyPermanently());
          }
        }
      }
      if (Array.isArray(p.accounts)) {
        for (const acc of p.accounts as SyncAccountPayload[]) {
          stageAccountPayload(workplaceId, acc, loaded, fx);
        }
      }
      if (isObject(p.openingBalancesAccount)) {
        stageAccountPayload(
          workplaceId,
          p.openingBalancesAccount as unknown as SyncAccountPayload,
          loaded,
          fx,
        );
      }
      if (isObject(p.openingJournal)) {
        stageJournalPayload(
          workplaceId,
          p.openingJournal as unknown as SyncJournalPayload,
          loaded,
          fx,
        );
      }
      if (Array.isArray(p.openingTransactions)) {
        for (const tx of p.openingTransactions as SyncTransactionPayload[]) {
          stageTransactionPayload(workplaceId, tx, loaded, fx);
        }
      }
      return fx;
    },
    prepareLocalApplyForAcceptedState(workplaceId, conflict, loaded) {
      const fx = emptySideEffects();
      const accepted = conflict.acceptedState;
      const acc = isObject(accepted.account)
        ? (accepted.account as unknown as SyncAccountPayload)
        : Array.isArray(accepted.accounts)
          ? (accepted.accounts as SyncAccountPayload[]).find(a => a.id === conflict.entityId)
          : undefined;
      if (acc) {
        stageAccountPayload(workplaceId, acc, loaded, fx);
      } else if (accepted.deleted === true) {
        const existing = loaded.accountsById.get(conflict.entityId);
        if (existing) {
          fx.ops.push(
            existing.prepareUpdate(row => {
              setTimestamps(row, { deletedAt: conflict.acceptedRevision > 0 ? Date.now() : null });
            }),
          );
        }
        fx.stagedActiveOverrides.set(conflict.aggregateKey, false);
      }
      return fx;
    },
  },

  account_matcher: {
    entityType: 'account_matcher',
    supportsDeletionReinstatement: true,
    collectTargetIds(conflict, ids) {
      ids.matcherIds.add(conflict.entityId);
      const payload = conflict.proposedAction.payload;
      if (isObject(payload.accountMatcher) && typeof payload.accountMatcher.accountId === 'string') {
        ids.accountIds.add(payload.accountMatcher.accountId);
      }
    },
    prepareKeepMineProposal(conflict, loaded, knownRevisions, nowMs) {
      const payload = cloneJson(conflict.proposedAction.payload);
      if (isObject(payload.accountMatcher)) {
        const accountId = payload.accountMatcher.accountId as string;
        const account = loaded.accountsById.get(accountId);
        if (!account || isRowDeleted(account)) {
          throw new SyncConflictInvariantError(
            `Cannot reinstate or apply account matcher ${conflict.entityId}: account ${accountId} is missing or deleted`,
          );
        }
        payload.accountMatcher.updatedAt = nowMs;
      }
      return baseProposalFields(conflict, knownRevisions, nowMs, payload);
    },
    prepareLocalApplyForProposal(workplaceId, proposal, loaded) {
      const fx = emptySideEffects();
      const p = proposal.payload;
      if (proposal.kind === 'account_matcher.delete') {
        const tomb = p.tombstone as { entityId?: string } | undefined;
        const id = tomb?.entityId;
        if (id) {
          const existing = loaded.matchersById.get(id);
          if (existing) fx.ops.push(existing.prepareDestroyPermanently());
          fx.stagedActiveOverrides.set(formatSyncAggregateKey('account_matcher', id), false);
        }
      } else if (isObject(p.accountMatcher)) {
        stageAccountMatcherPayload(
          workplaceId,
          p.accountMatcher as unknown as SyncAccountMatcherPayload,
          loaded,
          fx,
        );
      }
      return fx;
    },
    prepareLocalApplyForAcceptedState(workplaceId, conflict, loaded) {
      const fx = emptySideEffects();
      const accepted = conflict.acceptedState;
      if (accepted.deleted === true) {
        const existing = loaded.matchersById.get(conflict.entityId);
        if (existing) fx.ops.push(existing.prepareDestroyPermanently());
        fx.stagedActiveOverrides.set(conflict.aggregateKey, false);
        return fx;
      }
      const matcher = isObject(accepted.accountMatcher)
        ? (accepted.accountMatcher as unknown as SyncAccountMatcherPayload)
        : Array.isArray(accepted.accountMatchers)
          ? (accepted.accountMatchers as SyncAccountMatcherPayload[]).find(
              m => m.id === conflict.entityId,
            )
          : undefined;
      if (matcher) {
        stageAccountMatcherPayload(workplaceId, matcher, loaded, fx);
      }
      return fx;
    },
  },

  budget: {
    entityType: 'budget',
    supportsDeletionReinstatement: true,
    collectTargetIds(conflict, ids) {
      ids.budgetIds.add(conflict.entityId);
      const payload = conflict.proposedAction.payload;
      if (isObject(payload.budget) && Array.isArray(payload.budget.assetAccountIds)) {
        for (const id of payload.budget.assetAccountIds) {
          if (typeof id === 'string') ids.accountIds.add(id);
        }
      }
      if (Array.isArray(payload.budgetScopes)) {
        for (const s of payload.budgetScopes) {
          if (isObject(s) && typeof s.accountId === 'string') ids.accountIds.add(s.accountId);
        }
      }
    },
    prepareKeepMineProposal(conflict, _loaded, knownRevisions, nowMs) {
      const payload = cloneJson(conflict.proposedAction.payload);
      if (isObject(payload.budget)) {
        payload.budget.updatedAt = nowMs;
      }
      return baseProposalFields(conflict, knownRevisions, nowMs, payload);
    },
    prepareLocalApplyForProposal(workplaceId, proposal, loaded) {
      const fx = emptySideEffects();
      const p = proposal.payload;
      if (proposal.kind === 'budget.delete') {
        const tomb = p.tombstone as { entityId?: string } | undefined;
        const id = tomb?.entityId;
        if (id) {
          const existing = loaded.budgetsById.get(id);
          if (existing) fx.ops.push(existing.prepareDestroyPermanently());
          for (const scope of loaded.budgetScopesByBudgetId.get(id) ?? []) {
            fx.ops.push(scope.prepareDestroyPermanently());
          }
          fx.stagedActiveOverrides.set(formatSyncAggregateKey('budget', id), false);
        }
      } else if (isObject(p.budget)) {
        stageBudgetAndScopes(
          workplaceId,
          p.budget as unknown as SyncBudgetPayload,
          (Array.isArray(p.budgetScopes) ? p.budgetScopes : []) as SyncBudgetScopePayload[],
          loaded,
          fx,
        );
      }
      return fx;
    },
    prepareLocalApplyForAcceptedState(workplaceId, conflict, loaded) {
      const fx = emptySideEffects();
      const accepted = conflict.acceptedState;
      if (accepted.deleted === true) {
        const existing = loaded.budgetsById.get(conflict.entityId);
        if (existing) fx.ops.push(existing.prepareDestroyPermanently());
        for (const scope of loaded.budgetScopesByBudgetId.get(conflict.entityId) ?? []) {
          fx.ops.push(scope.prepareDestroyPermanently());
        }
        fx.stagedActiveOverrides.set(conflict.aggregateKey, false);
        return fx;
      }
      const budget = isObject(accepted.budget)
        ? (accepted.budget as unknown as SyncBudgetPayload)
        : Array.isArray(accepted.budgets)
          ? (accepted.budgets as SyncBudgetPayload[]).find(b => b.id === conflict.entityId)
          : undefined;
      if (budget) {
        const scopes = Array.isArray(accepted.budgetScopes)
          ? (accepted.budgetScopes as SyncBudgetScopePayload[])
          : [];
        stageBudgetAndScopes(workplaceId, budget, scopes, loaded, fx);
      }
      return fx;
    },
  },

  planned_payment: {
    entityType: 'planned_payment',
    supportsDeletionReinstatement: true,
    collectTargetIds(conflict, ids) {
      ids.planIds.add(conflict.entityId);
      const payload = conflict.proposedAction.payload;
      if (isObject(payload.plannedPayment)) {
        if (typeof payload.plannedPayment.fromAccountId === 'string') {
          ids.accountIds.add(payload.plannedPayment.fromAccountId);
        }
        if (typeof payload.plannedPayment.toAccountId === 'string') {
          ids.accountIds.add(payload.plannedPayment.toAccountId);
        }
      }
    },
    prepareKeepMineProposal(conflict, _loaded, knownRevisions, nowMs) {
      const payload = cloneJson(conflict.proposedAction.payload);
      if (conflict.conflictReason === 'accepted_deletion' && isObject(payload.plannedPayment)) {
        payload.plannedPayment.deletedAt = null;
        payload.plannedPayment.updatedAt = nowMs;
      }
      return baseProposalFields(conflict, knownRevisions, nowMs, payload);
    },
    prepareLocalApplyForProposal(workplaceId, proposal, loaded) {
      const fx = emptySideEffects();
      const p = proposal.payload;
      if (isObject(p.plannedPayment)) {
        stagePlannedPaymentPayload(
          workplaceId,
          p.plannedPayment as unknown as SyncPlannedPaymentPayload,
          loaded,
          fx,
        );
      }
      return fx;
    },
    prepareLocalApplyForAcceptedState(workplaceId, conflict, loaded) {
      const fx = emptySideEffects();
      const accepted = conflict.acceptedState;
      const plan = isObject(accepted.plannedPayment)
        ? (accepted.plannedPayment as unknown as SyncPlannedPaymentPayload)
        : Array.isArray(accepted.plannedPayments)
          ? (accepted.plannedPayments as SyncPlannedPaymentPayload[]).find(
              p => p.id === conflict.entityId,
            )
          : undefined;
      if (plan) {
        stagePlannedPaymentPayload(workplaceId, plan, loaded, fx);
      } else if (accepted.deleted === true) {
        const existing = loaded.plansById.get(conflict.entityId);
        if (existing) {
          fx.ops.push(
            existing.prepareUpdate(row => {
              setTimestamps(row, { deletedAt: Date.now() });
            }),
          );
        }
        fx.stagedActiveOverrides.set(conflict.aggregateKey, false);
      }
      return fx;
    },
  },

  journal: {
    entityType: 'journal',
    supportsDeletionReinstatement: true,
    collectTargetIds(conflict, ids) {
      ids.journalIds.add(conflict.entityId);
      const payload = conflict.proposedAction.payload;
      if (isObject(payload.journal) && typeof payload.journal.id === 'string') {
        ids.journalIds.add(payload.journal.id);
      }
      if (Array.isArray(payload.journals)) {
        for (const j of payload.journals) {
          if (isObject(j) && typeof j.id === 'string') ids.journalIds.add(j.id);
        }
      }
      if (Array.isArray(payload.transactions)) {
        for (const t of payload.transactions) {
          if (isObject(t) && typeof t.accountId === 'string') ids.accountIds.add(t.accountId);
        }
      }
      if (Array.isArray(payload.openItems)) {
        for (const oi of payload.openItems) {
          if (isObject(oi) && typeof oi.id === 'string') ids.openItemIds.add(oi.id);
          if (isObject(oi) && typeof oi.personId === 'string') ids.personIds.add(oi.personId);
        }
      }
      if (Array.isArray(payload.settlementAllocations)) {
        for (const sa of payload.settlementAllocations) {
          if (isObject(sa) && typeof sa.id === 'string') ids.settlementIds.add(sa.id);
          if (isObject(sa) && typeof sa.openItemId === 'string') ids.openItemIds.add(sa.openItemId);
          if (isObject(sa) && typeof sa.personId === 'string') ids.personIds.add(sa.personId);
        }
      }
      if (Array.isArray(payload.inboxRecords)) {
        for (const inb of payload.inboxRecords) {
          if (isObject(inb) && typeof inb.id === 'string') ids.inboxIds.add(inb.id);
        }
      }
    },
    prepareKeepMineProposal(conflict, loaded, knownRevisions, nowMs) {
      if (conflict.proposedAction.kind === 'journal.reverse') {
        throw new SyncConflictInvariantError(
          'Creating or undoing a reversal through sync conflict resolution is not supported in Phase 1',
        );
      }
      const payload = cloneJson(conflict.proposedAction.payload);
      const extraAudits: SyncAuditEventPayload[] = [];

      if (isObject(payload.journal)) {
        const journal = payload.journal as unknown as SyncJournalPayload;
        assertNoReversalCreationOrUndo(conflict, journal, loaded);

        const transactions = (
          Array.isArray(payload.transactions) ? payload.transactions : []
        ) as SyncTransactionPayload[];
        const openItems = (
          Array.isArray(payload.openItems) ? payload.openItems : []
        ) as SyncOpenItemPayload[];
        const settlementAllocations = (
          Array.isArray(payload.settlementAllocations) ? payload.settlementAllocations : []
        ) as SyncSettlementAllocationPayload[];

        if (conflict.conflictReason === 'planned_occurrence_diverged' && journal.id !== conflict.entityId) {
          const duplicateJournalId = journal.id;
          const canonicalJournalId = conflict.entityId as SyncJournalPayload['id'];
          journal.id = canonicalJournalId;
          journal.deletedAt = null;
          journal.updatedAt = nowMs;

          const retargetedTxs: SyncTransactionPayload[] = [];
          const incomingTxIds = new Set<string>();
          for (const tx of transactions) {
            const nextTx: SyncTransactionPayload = {
              ...tx,
              journalId: tx.journalId === duplicateJournalId ? canonicalJournalId : tx.journalId,
              updatedAt: nowMs,
            };
            retargetedTxs.push(nextTx);
            incomingTxIds.add(nextTx.id);
          }

          // Soft-delete existing active lines on the canonical journal so line replacement is balanced.
          const retiredCanonicalTxIds = new Set<string>();
          const acceptedTxs = Array.isArray(conflict.acceptedState.transactions)
            ? (conflict.acceptedState.transactions as SyncTransactionPayload[])
            : [];
          for (const oldTx of acceptedTxs) {
            if (
              oldTx.journalId === canonicalJournalId &&
              oldTx.deletedAt === null &&
              !incomingTxIds.has(oldTx.id) &&
              !retiredCanonicalTxIds.has(oldTx.id)
            ) {
              retiredCanonicalTxIds.add(oldTx.id);
              retargetedTxs.push({
                ...oldTx,
                deletedAt: nowMs,
                updatedAt: nowMs,
              });
            }
          }
          for (const localTx of loaded.txByJournalId.get(canonicalJournalId) ?? []) {
            if (
              !isRowDeleted(localTx) &&
              !incomingTxIds.has(localTx.id) &&
              !retiredCanonicalTxIds.has(localTx.id)
            ) {
              retiredCanonicalTxIds.add(localTx.id);
              retargetedTxs.push({
                id: localTx.id,
                workplaceId: conflict.workplaceId,
                journalId: canonicalJournalId,
                accountId: localTx.accountId,
                amount: localTx.amount,
                transactionType: localTx.transactionType,
                currencyCode: localTx.currencyCode,
                transactionDate: localTx.transactionDate,
                notes: localTx.notes ?? null,
                exchangeRate: localTx.exchangeRate ?? null,
                createdAt: localTx.createdAt.getTime(),
                updatedAt: nowMs,
                deletedAt: nowMs,
              });
            }
          }

          const rawMeta = isObject(payload.journalMetadata)
            ? (payload.journalMetadata as unknown as SyncJournalMetadataPayload)
            : null;
          const nextMeta = rawMeta
            ? {
                ...rawMeta,
                journalId:
                  rawMeta.journalId === duplicateJournalId ? canonicalJournalId : rawMeta.journalId,
                updatedAt: nowMs,
              }
            : null;
          for (const oi of openItems) {
            if (oi.originatingJournalId === duplicateJournalId) {
              oi.originatingJournalId = canonicalJournalId;
              oi.updatedAt = nowMs;
            }
          }
          for (const sa of settlementAllocations) {
            if (sa.settlementJournalId === duplicateJournalId) {
              sa.settlementJournalId = canonicalJournalId;
              sa.updatedAt = nowMs;
            }
          }
          const inboxRecords = (
            Array.isArray(payload.inboxRecords) ? payload.inboxRecords : []
          ) as SyncInboxRecordPayload[];
          for (const inb of inboxRecords) {
            if (inb.linkedJournalId === duplicateJournalId) {
              inb.linkedJournalId = canonicalJournalId;
              inb.updatedAt = nowMs;
            }
            if (inb.duplicateJournalId === duplicateJournalId) {
              inb.duplicateJournalId = canonicalJournalId;
              inb.updatedAt = nowMs;
            }
          }

          assertPostedJournalBalanced(journal, retargetedTxs, loaded);

          const canonicalKey = formatSyncAggregateKey('journal', canonicalJournalId);
          const nextAggregateKeys: SyncAggregateKey[] = [
            canonicalKey,
            ...openItems.map(oi => formatSyncAggregateKey('open_item', oi.id)),
            ...inboxRecords.map(inb => formatSyncAggregateKey('inbox_record', inb.id)),
          ];
          const existingAudits = Array.isArray(conflict.proposedAction.auditEvents)
            ? conflict.proposedAction.auditEvents.map(ev =>
                ev.entityType === 'journal' && ev.entityId === duplicateJournalId
                  ? { ...ev, entityId: canonicalJournalId }
                  : ev,
              )
            : [];
          return {
            kind: 'journal.upsert',
            primaryAggregateKey: canonicalKey,
            aggregateKeys: [...new Set(nextAggregateKeys)],
            baseRevisions: { [canonicalKey]: conflict.acceptedRevision },
            dependencies: [...new Set(conflict.proposedAction.dependencies ?? [])].filter(
              dep => dep !== formatSyncAggregateKey('journal', duplicateJournalId) && dep !== canonicalKey,
            ),
            payload: {
              journal,
              transactions: retargetedTxs,
              journalMetadata: nextMeta,
              openItems,
              settlementAllocations,
              inboxRecords,
            },
            auditEvents: existingAudits,
            localAuditEventsToCreate: [],
            clientEditedAt: nowMs,
          };
        }

        if (conflict.conflictReason === 'accepted_deletion') {
          // Reinstate the edited journal and its valid related rows.
          journal.deletedAt = null;
          journal.updatedAt = nowMs;

          // If all proposed transactions are soft-deleted, restore them; if active lines already exist
          // (e.g., an edit that replaced old lines with new lines), keep retired lines soft-deleted
          // and restore/preserve active lines.
          const hasActiveLines = transactions.some(
            t => t.journalId === journal.id && t.deletedAt === null,
          );
          let restoredTxCount = 0;
          for (const tx of transactions) {
            if (tx.journalId === journal.id && (!hasActiveLines || tx.deletedAt === null)) {
              tx.deletedAt = null;
              tx.updatedAt = nowMs;
              restoredTxCount++;
            }
          }

          // Restore valid open items belonging to this journal
          const restoredOpenItemIds = new Map<string, SyncOpenItemPayload>();
          for (const oi of openItems) {
            if (oi.originatingJournalId === journal.id) {
              const person = loaded.peopleById.get(oi.personId);
              const account = loaded.accountsById.get(oi.accountId);
              if (person && isRowDeleted(person)) {
                throw new SyncConflictInvariantError(
                  `Cannot reinstate open item ${oi.id}: person ${oi.personId} is deleted`,
                );
              }
              if (account && isRowDeleted(account)) {
                throw new SyncConflictInvariantError(
                  `Cannot reinstate open item ${oi.id}: account ${oi.accountId} is deleted`,
                );
              }
              oi.deletedAt = null;
              oi.updatedAt = nowMs;
              restoredOpenItemIds.set(oi.id, oi);
            }
          }

          // Restore valid settlement allocations belonging to this journal
          const allocTotalsByOpenItem = new Map<string, number>();
          let restoredSettlementCount = 0;
          for (const sa of settlementAllocations) {
            if (sa.settlementJournalId === journal.id) {
              if (sa.amount <= 0 || !Number.isFinite(sa.amount)) {
                throw new SyncConflictInvariantError(
                  `Invalid settlement allocation amount on ${sa.id}`,
                );
              }
              const restoredOi = restoredOpenItemIds.get(sa.openItemId);
              const localOi = loaded.openItemsById.get(sa.openItemId);
              const maxAmount = restoredOi
                ? restoredOi.originalAmount
                : localOi && !isRowDeleted(localOi)
                  ? localOi.originalAmount
                  : null;
              if (maxAmount === null) {
                throw new SyncConflictInvariantError(
                  `Cannot reinstate settlement allocation ${sa.id}: open item ${sa.openItemId} is missing or deleted`,
                );
              }
              const nextTotal = (allocTotalsByOpenItem.get(sa.openItemId) ?? 0) + sa.amount;
              if (nextTotal > maxAmount + 0.01) {
                throw new SyncConflictInvariantError(
                  `Settlement allocations exceed open item ${sa.openItemId} original amount`,
                );
              }
              allocTotalsByOpenItem.set(sa.openItemId, nextTotal);
              sa.deletedAt = null;
              sa.isActive = true;
              sa.updatedAt = nowMs;
              restoredSettlementCount++;
            }
          }

          // Validate POSTED journal accounting invariants before reinstating
          assertPostedJournalBalanced(journal, transactions, loaded);

          // Append the required reinstatement audit event (preserving prior audit history)
          extraAudits.push(
            buildJournalReinstatementAuditEvent(conflict.workplaceId, journal, conflict, nowMs, {
              transactions: restoredTxCount,
              openItems: restoredOpenItemIds.size,
              settlementAllocations: restoredSettlementCount,
            }),
          );
        } else {
          // Standard Keep mine (e.g. update/update): still validate posted balance invariants
          assertPostedJournalBalanced(journal, transactions, loaded);
        }
      }

      return baseProposalFields(conflict, knownRevisions, nowMs, payload, extraAudits);
    },
    prepareLocalApplyForProposal(workplaceId, proposal, loaded) {
      const fx = emptySideEffects();
      const p = proposal.payload;
      if (isObject(p.journal)) {
        stageJournalPayload(workplaceId, p.journal as unknown as SyncJournalPayload, loaded, fx);
      }
      if (Array.isArray(p.journals)) {
        for (const j of p.journals as SyncJournalPayload[]) {
          stageJournalPayload(workplaceId, j, loaded, fx);
        }
      }
      if (Array.isArray(p.transactions)) {
        for (const tx of p.transactions as SyncTransactionPayload[]) {
          stageTransactionPayload(workplaceId, tx, loaded, fx);
        }
      }
      if (isObject(p.journalMetadata)) {
        stageJournalMetadataPayload(
          workplaceId,
          p.journalMetadata as unknown as SyncJournalMetadataPayload,
          loaded,
          fx,
        );
      }
      if (Array.isArray(p.openItems)) {
        for (const oi of p.openItems as SyncOpenItemPayload[]) {
          stageOpenItemPayload(workplaceId, oi, loaded, fx);
        }
      }
      if (Array.isArray(p.settlementAllocations)) {
        for (const sa of p.settlementAllocations as SyncSettlementAllocationPayload[]) {
          stageSettlementAllocationPayload(workplaceId, sa, loaded, fx);
        }
      }
      if (Array.isArray(p.inboxRecords)) {
        for (const inb of p.inboxRecords as SyncInboxRecordPayload[]) {
          stageInboxRecordPayload(workplaceId, inb, loaded, fx);
        }
      }
      return fx;
    },
    prepareLocalApplyForAcceptedState(workplaceId, conflict, loaded) {
      const fx = emptySideEffects();
      const accepted = conflict.acceptedState;
      const journal = isObject(accepted.journal)
        ? (accepted.journal as unknown as SyncJournalPayload)
        : Array.isArray(accepted.journals)
          ? (accepted.journals as SyncJournalPayload[]).find(j => j.id === conflict.entityId)
          : undefined;
      if (journal) {
        // Only apply full journal payload if it contains required core fields (from pull/server)
        if (typeof journal.currencyCode === 'string' && typeof journal.status === 'string') {
          stageJournalPayload(workplaceId, journal, loaded, fx);
        } else if (journal.deletedAt !== null && journal.deletedAt !== undefined) {
          const existing = loaded.journalsById.get(conflict.entityId);
          if (existing) {
            fx.ops.push(
              existing.prepareUpdate(row => {
                setTimestamps(row, { deletedAt: journal.deletedAt });
              }),
            );
          }
          fx.stagedActiveOverrides.set(conflict.aggregateKey, false);
        }
      }
      if (Array.isArray(accepted.transactions)) {
        for (const tx of accepted.transactions as SyncTransactionPayload[]) {
          stageTransactionPayload(workplaceId, tx, loaded, fx);
        }
      } else if (accepted.deleted === true) {
        const deletedAt =
          (isObject(accepted.journal) && typeof accepted.journal.deletedAt === 'number'
            ? accepted.journal.deletedAt
            : null) ?? Date.now();
        const existing = loaded.journalsById.get(conflict.entityId);
        if (existing) {
          fx.ops.push(
            existing.prepareUpdate(row => {
              setTimestamps(row, { deletedAt });
            }),
          );
        }
        for (const tx of loaded.txByJournalId.get(conflict.entityId) ?? []) {
          fx.rebuildRequests.push({
            workplaceId,
            accountId: tx.accountId,
            fromDate: tx.transactionDate,
          });
          fx.ops.push(
            tx.prepareUpdate(row => {
              setTimestamps(row, { deletedAt });
            }),
          );
        }
        for (const oi of loaded.openItemsByJournalId.get(conflict.entityId) ?? []) {
          fx.ops.push(
            oi.prepareUpdate(row => {
              setTimestamps(row, { deletedAt });
            }),
          );
          fx.stagedActiveOverrides.set(formatSyncAggregateKey('open_item', oi.id), false);
        }
        for (const sa of loaded.settlementsByJournalId.get(conflict.entityId) ?? []) {
          fx.ops.push(
            sa.prepareUpdate(row => {
              row.isActive = false;
              setTimestamps(row, { deletedAt });
            }),
          );
          fx.stagedActiveOverrides.set(
            formatSyncAggregateKey('settlement_allocation', sa.id),
            false,
          );
        }
        fx.stagedActiveOverrides.set(conflict.aggregateKey, false);
      }
      return fx;
    },
  },

  person: {
    entityType: 'person',
    supportsDeletionReinstatement: true,
    collectTargetIds(conflict, ids) {
      ids.personIds.add(conflict.entityId);
      const p = conflict.proposedAction.payload;
      if (isObject(p.personAccount) && typeof p.personAccount.id === 'string') {
        ids.personAccountIds.add(p.personAccount.id);
      }
      if (isObject(p.account) && typeof p.account.id === 'string') {
        ids.accountIds.add(p.account.id);
      }
    },
    prepareKeepMineProposal(conflict, _loaded, knownRevisions, nowMs) {
      const payload = cloneJson(conflict.proposedAction.payload);
      if (conflict.conflictReason === 'accepted_deletion' && isObject(payload.person)) {
        payload.person.deletedAt = null;
        payload.person.updatedAt = nowMs;
      }
      return baseProposalFields(conflict, knownRevisions, nowMs, payload);
    },
    prepareLocalApplyForProposal(workplaceId, proposal, loaded) {
      const fx = emptySideEffects();
      const p = proposal.payload;
      if (isObject(p.account)) {
        stageAccountPayload(workplaceId, p.account as unknown as SyncAccountPayload, loaded, fx);
      }
      if (isObject(p.person)) {
        stagePersonPayload(workplaceId, p.person as unknown as SyncPersonPayload, loaded, fx);
      }
      if (isObject(p.personAccount)) {
        stagePersonAccountPayload(
          workplaceId,
          p.personAccount as unknown as SyncPersonAccountPayload,
          loaded,
          fx,
        );
      }
      return fx;
    },
    prepareLocalApplyForAcceptedState(workplaceId, conflict, loaded) {
      const fx = emptySideEffects();
      const accepted = conflict.acceptedState;
      const person = isObject(accepted.person)
        ? (accepted.person as unknown as SyncPersonPayload)
        : Array.isArray(accepted.people)
          ? (accepted.people as SyncPersonPayload[]).find(p => p.id === conflict.entityId)
          : undefined;
      if (person) {
        stagePersonPayload(workplaceId, person, loaded, fx);
      } else if (accepted.deleted === true) {
        const existing = loaded.peopleById.get(conflict.entityId);
        if (existing) {
          fx.ops.push(
            existing.prepareUpdate(row => {
              setTimestamps(row, { deletedAt: Date.now() });
            }),
          );
        }
        fx.stagedActiveOverrides.set(conflict.aggregateKey, false);
      }
      return fx;
    },
  },

  person_account: {
    entityType: 'person_account',
    supportsDeletionReinstatement: true,
    collectTargetIds(conflict, ids) {
      ids.personAccountIds.add(conflict.entityId);
      const p = conflict.proposedAction.payload;
      if (isObject(p.personAccount)) {
        if (typeof p.personAccount.personId === 'string') ids.personIds.add(p.personAccount.personId);
        if (typeof p.personAccount.accountId === 'string') {
          ids.accountIds.add(p.personAccount.accountId);
        }
      }
    },
    prepareKeepMineProposal(conflict, _loaded, knownRevisions, nowMs) {
      const payload = cloneJson(conflict.proposedAction.payload);
      if (conflict.conflictReason === 'accepted_deletion' && isObject(payload.personAccount)) {
        payload.personAccount.deletedAt = null;
        payload.personAccount.updatedAt = nowMs;
      }
      return baseProposalFields(conflict, knownRevisions, nowMs, payload);
    },
    prepareLocalApplyForProposal(workplaceId, proposal, loaded) {
      const fx = emptySideEffects();
      const p = proposal.payload;
      if (isObject(p.personAccount)) {
        stagePersonAccountPayload(
          workplaceId,
          p.personAccount as unknown as SyncPersonAccountPayload,
          loaded,
          fx,
        );
      }
      return fx;
    },
    prepareLocalApplyForAcceptedState(workplaceId, conflict, loaded) {
      const fx = emptySideEffects();
      const accepted = conflict.acceptedState;
      const link = isObject(accepted.personAccount)
        ? (accepted.personAccount as unknown as SyncPersonAccountPayload)
        : Array.isArray(accepted.personAccounts)
          ? (accepted.personAccounts as SyncPersonAccountPayload[]).find(
              pa => pa.id === conflict.entityId,
            )
          : undefined;
      if (link) {
        stagePersonAccountPayload(workplaceId, link, loaded, fx);
      } else if (accepted.deleted === true) {
        const existing = loaded.personAccountsById.get(conflict.entityId);
        if (existing) {
          fx.ops.push(
            existing.prepareUpdate(row => {
              setTimestamps(row, { deletedAt: Date.now() });
            }),
          );
        }
        fx.stagedActiveOverrides.set(conflict.aggregateKey, false);
      }
      return fx;
    },
  },

  inbox_record: {
    entityType: 'inbox_record',
    supportsDeletionReinstatement: false,
    collectTargetIds(conflict, ids) {
      ids.inboxIds.add(conflict.entityId);
      const p = conflict.proposedAction.payload;
      if (isObject(p.inboxRecord) && typeof p.inboxRecord.linkedJournalId === 'string') {
        ids.journalIds.add(p.inboxRecord.linkedJournalId);
      }
    },
    prepareKeepMineProposal(conflict, _loaded, knownRevisions, nowMs) {
      return baseProposalFields(conflict, knownRevisions, nowMs);
    },
    prepareLocalApplyForProposal(workplaceId, proposal, loaded) {
      const fx = emptySideEffects();
      const p = proposal.payload;
      if (isObject(p.inboxRecord)) {
        stageInboxRecordPayload(
          workplaceId,
          p.inboxRecord as unknown as SyncInboxRecordPayload,
          loaded,
          fx,
        );
      }
      if (isObject(p.journalMetadata)) {
        stageJournalMetadataPayload(
          workplaceId,
          p.journalMetadata as unknown as SyncJournalMetadataPayload,
          loaded,
          fx,
        );
      }
      return fx;
    },
    prepareLocalApplyForAcceptedState(workplaceId, conflict, loaded) {
      const fx = emptySideEffects();
      const accepted = conflict.acceptedState;
      const inbox = isObject(accepted.inboxRecord)
        ? (accepted.inboxRecord as unknown as SyncInboxRecordPayload)
        : Array.isArray(accepted.inboxRecords)
          ? (accepted.inboxRecords as SyncInboxRecordPayload[]).find(
              r => r.id === conflict.entityId,
            )
          : undefined;
      if (inbox && typeof inbox.deviceSourceId === 'string') {
        stageInboxRecordPayload(workplaceId, inbox, loaded, fx);
      } else if (inbox) {
        // Partial acceptedState from push RPC (only status/linkedJournalId/updatedAt)
        const existing = loaded.inboxById.get(conflict.entityId);
        if (existing) {
          fx.ops.push(
            existing.prepareUpdate(row => {
              if (inbox.processingStatus) {
                row.processingStatus = inbox.processingStatus as InboxProcessingStatus;
              }
              if ('linkedJournalId' in inbox) {
                row.linkedJournalId = inbox.linkedJournalId ?? undefined;
              }
              setTimestamps(row, { updatedAt: inbox.updatedAt });
            }),
          );
        }
      }
      return fx;
    },
  },
};

export function getConflictEntityOperation(
  entityType: SyncEntityType | string,
  actionKind?: string,
): SyncConflictEntityOperation {
  const validType = assertConflictEligible(entityType, actionKind);
  return SYNC_CONFLICT_ENTITY_OPERATIONS[validType];
}
