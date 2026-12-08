import {
  addRecordKey,
  emptySyncLoadRequest,
  fetchSyncEntityRows,
  type SyncEntityRows,
} from '@/src/data/repositories/syncEntityStore';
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
import type { EnqueueSyncOutboxActionInput } from '@/src/data/repositories/SyncOutboxRepository';
import {
  dependencyKeysForWrite,
  encodeAccountMatcherRecord,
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
  isEmailAuditChanges,
  isHardDeleted,
  recordWrite,
  serializeSyncAuditEvent,
} from '@/src/data/repositories/syncAggregateRecords';
import {
  parseWorkplaceSettingsRow,
  prepareWorkplaceSettingsAudit,
  prepareWorkplaceSettingsUpdate,
  settingsSnapshot,
} from '@/src/data/repositories/workplaceSettingsRow';
import {
  normalizeSyncedWorkplaceSettings,
  sanitizeSyncedWorkplaceSettings,
  type SyncedWorkplaceSettings,
  type WorkplaceSettingsUpdater,
} from '@/src/data/repositories/syncedWorkplaceSettings';
import { capturePreparedModelSnapshot } from '@/src/data/repositories/modelUpdateQueue';
import {
  formatRecordKey,
  SYNC_RECORD_ENTITY_TYPES,
  type SyncRecordEntityType,
  type SyncRecordKey,
} from '@/src/domain/sync/keys';
import type { SyncAuditEventWrite, SyncRecordWrite } from '@/src/domain/sync/actions';
import { asJournalId, type JournalId, type WorkplaceId } from '@/src/types/ids';
import type { Model } from '@nozbe/watermelondb';

interface Change<T extends Model> {
  model: T;
  destroyed: boolean;
}

interface Draft {
  workplaceId: WorkplaceId;
  dirty: Set<string>;
  audits: SyncAuditEventWrite[];
}

interface Overlays {
  accounts: Map<string, Change<Account>>;
  metadata: Map<string, Change<AccountMetadata>>;
  matchers: Map<string, Change<AccountMatcher>>;
  budgets: Map<string, Change<Budget>>;
  scopes: Map<string, Change<BudgetScope>>;
  plans: Map<string, Change<PlannedPayment>>;
  journals: Map<string, Change<Journal>>;
  transactions: Map<string, Change<Transaction>>;
  journalMetadata: Map<string, Change<JournalMetadata>>;
  people: Map<string, Change<Person>>;
  personAccounts: Map<string, Change<PersonAccount>>;
  openItems: Map<string, Change<OpenItem>>;
  settlements: Map<string, Change<SettlementAllocation>>;
  inbox: Map<string, Change<TransactionInboxRecord>>;
  workplaces: Map<string, Change<Workplace>>;
}

function createDraft(workplaceId: WorkplaceId): Draft {
  return { workplaceId, dirty: new Set(), audits: [] };
}

function createOverlays(): Overlays {
  return {
    accounts: new Map(),
    metadata: new Map(),
    matchers: new Map(),
    budgets: new Map(),
    scopes: new Map(),
    plans: new Map(),
    journals: new Map(),
    transactions: new Map(),
    journalMetadata: new Map(),
    people: new Map(),
    personAccounts: new Map(),
    openItems: new Map(),
    settlements: new Map(),
    inbox: new Map(),
    workplaces: new Map(),
  };
}

function remember<T extends Model>(map: Map<string, Change<T>>, id: string, model: T): void {
  map.set(id, { model, destroyed: isHardDeleted(model) });
}

function live<T extends Model>(rows: readonly T[], changes: Map<string, Change<T>>): T[] {
  const byId = new Map(rows.map(row => [row.id, row]));
  for (const [id, change] of changes) {
    if (change.destroyed) byId.delete(id);
    else byId.set(id, change.model);
  }
  return [...byId.values()];
}

function rootKey(entityType: SyncRecordEntityType, entityId: string): SyncRecordKey {
  return formatRecordKey(entityType, entityId);
}

interface SyncWriteIndex {
  draftsByWorkplace: Map<WorkplaceId, Draft>;
  overlays: Overlays;
}

export function indexSyncWrites(
  operations: readonly Model[],
  emailOnlyJournals: ReadonlySet<JournalId> = new Set(),
  allowedWorkplaces?: ReadonlySet<WorkplaceId>,
  settingsWrites?: {
    updatedWorkplaces: ReadonlySet<WorkplaceId>;
    settingsOnlyOps: ReadonlySet<Model>;
  },
): SyncWriteIndex {
  const overlays = createOverlays();
  const draftsByWorkplace = new Map<WorkplaceId, Draft>();
  const audits: AuditLog[] = [];
  const claim = (workplaceId: WorkplaceId, key: SyncRecordKey) => {
    if (allowedWorkplaces && !allowedWorkplaces.has(workplaceId)) return;
    let draft = draftsByWorkplace.get(workplaceId);
    if (!draft) {
      draft = createDraft(workplaceId);
      draftsByWorkplace.set(workplaceId, draft);
    }
    draft.dirty.add(key);
  };

  for (const model of operations) {
    if (model instanceof AuditLog) {
      if (
        model._preparedState === 'create' &&
        model.source !== 'email' &&
        !isEmailAuditChanges(model.changes)
      ) {
        audits.push(model);
      }
      continue;
    }
    if (model instanceof Workplace) {
      const hasSettingsUpdate = settingsWrites?.updatedWorkplaces.has(model.id) === true;
      const isSettingsOnly = settingsWrites?.settingsOnlyOps.has(model) === true;
      if (model._preparedState === 'create' && !hasSettingsUpdate) continue;
      remember(overlays.workplaces, model.id, model);
      if (!isSettingsOnly && model._preparedState !== 'create') {
        claim(model.id, rootKey('workplace', model.id));
      }
      if (hasSettingsUpdate) {
        claim(model.id, rootKey('workplace_settings', model.id));
      }
      continue;
    }
    if (model instanceof Account) {
      remember(overlays.accounts, model.id, model);
      claim(model.workplaceId, rootKey('account', model.id));
      continue;
    }
    if (model instanceof AccountMetadata) {
      remember(overlays.metadata, model.id, model);
      claim(model.workplaceId, rootKey('account', model.accountId));
      continue;
    }
    if (model instanceof AccountMatcher) {
      remember(overlays.matchers, model.id, model);
      claim(model.workplaceId, rootKey('account_matcher', model.id));
      continue;
    }
    if (model instanceof Budget) {
      remember(overlays.budgets, model.id, model);
      claim(model.workplaceId, rootKey('budget', model.id));
      continue;
    }
    if (model instanceof BudgetScope) {
      remember(overlays.scopes, model.id, model);
      claim(model.workplaceId, rootKey('budget', model.budgetId));
      continue;
    }
    if (model instanceof PlannedPayment) {
      remember(overlays.plans, model.id, model);
      claim(model.workplaceId, rootKey('planned_payment', model.id));
      continue;
    }
    if (model instanceof Journal) {
      remember(overlays.journals, model.id, model);
      claim(model.workplaceId, rootKey('journal', model.id));
      continue;
    }
    if (model instanceof Transaction) {
      remember(overlays.transactions, model.id, model);
      claim(model.workplaceId, rootKey('journal', model.journalId));
      continue;
    }
    if (model instanceof JournalMetadata) {
      if (emailOnlyJournals.has(asJournalId(model.journalId))) continue;
      remember(overlays.journalMetadata, model.id, model);
      claim(model.workplaceId, rootKey('journal', model.journalId));
      continue;
    }
    if (model instanceof OpenItem) {
      remember(overlays.openItems, model.id, model);
      claim(model.workplaceId, rootKey('open_item', model.id));
      continue;
    }
    if (model instanceof SettlementAllocation) {
      remember(overlays.settlements, model.id, model);
      claim(model.workplaceId, rootKey('settlement_allocation', model.id));
      continue;
    }
    if (model instanceof Person) {
      remember(overlays.people, model.id, model);
      claim(model.workplaceId, rootKey('person', model.id));
      continue;
    }
    if (model instanceof PersonAccount) {
      remember(overlays.personAccounts, model.id, model);
      claim(model.workplaceId, rootKey('person_account', model.id));
      continue;
    }
    if (model instanceof TransactionInboxRecord) {
      if (model.channel === 'email') continue;
      remember(overlays.inbox, model.id, model);
      claim(model.workplaceId, rootKey('inbox_record', model.id));
    }
  }

  for (const audit of audits) {
    const entityType =
      audit.entityType === 'transaction_inbox_record' ? 'inbox_record' : audit.entityType;
    if (!isSyncEntity(entityType)) continue;
    const draft = draftsByWorkplace.get(audit.workplaceId);
    if (draft) draft.audits.push(serializeSyncAuditEvent(audit));
  }

  return { draftsByWorkplace, overlays };
}

export function syncWriteTargets(index: SyncWriteIndex): {
  workplaceIds: WorkplaceId[];
  targets: { workplaceId: WorkplaceId; recordKeys: SyncRecordKey[] }[];
} {
  const targets = [...index.draftsByWorkplace.values()].map(draft => ({
    workplaceId: draft.workplaceId,
    recordKeys: [...draft.dirty] as SyncRecordKey[],
  }));
  return { workplaceIds: targets.map(target => target.workplaceId), targets };
}

export async function loadSyncWriteRows(index: SyncWriteIndex): Promise<LoadedRows> {
  const dirty = [...index.draftsByWorkplace.values()].flatMap(draft => [...draft.dirty]);
  const request = emptySyncLoadRequest();
  for (const key of dirty) addRecordKey(request, key as SyncRecordKey);
  const workplaceIds = [
    ...new Set([
      ...idsFor(dirty, 'workplace'),
      ...idsFor(dirty, 'workplace_settings'),
    ]),
  ];
  return fetchSyncEntityRows(workplaceIds, request);
}

export function encodeSyncWrites(
  index: SyncWriteIndex,
  loaded: LoadedRows,
): EnqueueSyncOutboxActionInput[] {
  const { draftsByWorkplace, overlays } = index;
  return [...draftsByWorkplace.values()].flatMap(draft => {
    const writes: SyncRecordWrite[] = [];
    for (const key of draft.dirty) {
      const write = buildWrite(key, draft.workplaceId, overlays, loaded);
      if (write) writes.push(write);
    }
    if (!writes.length && !draft.audits.length) return [];
    const own = new Set(writes.map(write => write.recordKey));
    const dependencies = [
      ...new Set(writes.flatMap(write => dependencyKeysForWrite(write))),
    ].filter(key => !own.has(key));
    return [
      {
        workplaceId: draft.workplaceId,
        writes,
        dependencies,
        auditEvents: draft.audits,
      },
    ];
  });
}

const SYNC_ENTITY_TYPES = new Set<string>(SYNC_RECORD_ENTITY_TYPES);

function isSyncEntity(value: string): value is SyncRecordEntityType {
  return SYNC_ENTITY_TYPES.has(value);
}

function idsFor(keys: readonly string[], entityType: SyncRecordEntityType): string[] {
  const prefix = `${entityType}:`;
  return keys.filter(key => key.startsWith(prefix)).map(key => key.slice(prefix.length));
}

type LoadedRows = Omit<SyncEntityRows, 'audits'>;

function buildWrite(
  key: string,
  workplaceId: WorkplaceId,
  overlays: Overlays,
  loaded: LoadedRows,
): SyncRecordWrite | null {
  const separator = key.indexOf(':');
  const entityType = key.slice(0, separator);
  const entityId = key.slice(separator + 1);
  const recordKey = formatRecordKey(entityType as SyncRecordEntityType, entityId);
  switch (entityType) {
    case 'workplace': {
      const workplace = changeOr(overlays.workplaces, entityId, loaded.workplaces);
      return workplace ? recordWrite(recordKey, false, encodeWorkplaceRecord(workplace)) : null;
    }
    case 'workplace_settings': {
      const row = changeOr(overlays.workplaces, entityId, loaded.workplaces);
      if (!row) return null;
      return recordWrite(
        recordKey,
        false,
        encodeWorkplaceSettingsRecord(
          workplaceId,
          parseWorkplaceSettingsRow(row, settingsSnapshot(workplaceId)),
        ),
      );
    }
    case 'account': {
      const account = changeOr(overlays.accounts, entityId, loaded.accounts);
      if (!account) return null;
      const metadata =
        live(
          loaded.metadata.filter(row => row.accountId === entityId),
          new Map(
            [...overlays.metadata].filter(([, change]) => change.model.accountId === entityId),
          ),
        )[0] ?? null;
      return recordWrite(
        recordKey,
        overlays.accounts.get(entityId)?.destroyed === true,
        overlays.accounts.get(entityId)?.destroyed
          ? encodeAccountRecord(account, null)
          : encodeAccountRecord(account, metadata),
      );
    }
    case 'account_matcher': {
      const matcher = changeOr(overlays.matchers, entityId, loaded.matchers);
      if (!matcher) return null;
      const destroyed = overlays.matchers.get(entityId)?.destroyed === true;
      return recordWrite(
        recordKey,
        destroyed,
        destroyed ? null : encodeAccountMatcherRecord(matcher),
      );
    }
    case 'budget': {
      const budget = changeOr(overlays.budgets, entityId, loaded.budgets);
      if (!budget) return null;
      const scopes = live(
        loaded.scopes.filter(row => row.budgetId === entityId),
        new Map([...overlays.scopes].filter(([, change]) => change.model.budgetId === entityId)),
      );
      return recordWrite(
        recordKey,
        overlays.budgets.get(entityId)?.destroyed === true,
        encodeBudgetRecord(budget, scopes),
      );
    }
    case 'planned_payment': {
      const plan = changeOr(overlays.plans, entityId, loaded.plans);
      if (!plan) return null;
      return recordWrite(
        recordKey,
        overlays.plans.get(entityId)?.destroyed === true,
        encodePlannedPaymentRecord(plan),
      );
    }
    case 'journal': {
      const journal = changeOr(overlays.journals, entityId, loaded.journals);
      if (!journal) return null;
      const transactions = live(
        loaded.transactions.filter(row => row.journalId === entityId),
        new Map(
          [...overlays.transactions].filter(([, change]) => change.model.journalId === entityId),
        ),
      );
      const metadata =
        live(
          loaded.journalMetadata.filter(row => row.journalId === entityId),
          new Map(
            [...overlays.journalMetadata].filter(
              ([, change]) => change.model.journalId === entityId,
            ),
          ),
        )[0] ?? null;
      return recordWrite(
        recordKey,
        overlays.journals.get(entityId)?.destroyed === true,
        encodeJournalRecord(journal, transactions, metadata),
      );
    }
    case 'person': {
      const person = changeOr(overlays.people, entityId, loaded.people);
      if (!person) return null;
      return recordWrite(
        recordKey,
        overlays.people.get(entityId)?.destroyed === true,
        encodePersonRecord(person),
      );
    }
    case 'person_account': {
      const link = changeOr(overlays.personAccounts, entityId, loaded.personAccounts);
      if (!link) return null;
      return recordWrite(
        recordKey,
        overlays.personAccounts.get(entityId)?.destroyed === true,
        encodePersonAccountRecord(link),
      );
    }
    case 'open_item': {
      const item = changeOr(overlays.openItems, entityId, loaded.openItems);
      if (!item) return null;
      return recordWrite(
        recordKey,
        overlays.openItems.get(entityId)?.destroyed === true,
        encodeOpenItemRecord(item),
      );
    }
    case 'settlement_allocation': {
      const allocation = changeOr(overlays.settlements, entityId, loaded.settlements);
      if (!allocation) return null;
      return recordWrite(
        recordKey,
        overlays.settlements.get(entityId)?.destroyed === true,
        encodeSettlementRecord(allocation),
      );
    }
    case 'inbox_record': {
      const record = changeOr(overlays.inbox, entityId, loaded.inbox);
      if (!record) return null;
      const payload = encodeInboxRecord(record);
      if (!payload) return null;
      return recordWrite(recordKey, overlays.inbox.get(entityId)?.destroyed === true, payload);
    }
    default:
      return null;
  }
}

function changeOr<T extends Model>(
  changes: Map<string, Change<T>>,
  id: string,
  rows: readonly T[],
): T | undefined {
  return changes.get(id)?.model ?? rows.find(row => row.id === id);
}

export function prepareSettingsWrites(
  patches: ReadonlyMap<WorkplaceId, readonly WorkplaceSettingsUpdater[]>,
  existing: ReadonlyMap<WorkplaceId, Workplace>,
  existingOperations: readonly Model[] = [],
) {
  const operations: Model[] = [];
  const projectedSettings: { workplaceId: WorkplaceId; settings: SyncedWorkplaceSettings }[] = [];
  const updatedWorkplaces = new Set<WorkplaceId>();
  const settingsOnlyOps = new Set<Model>();
  const preparedWorkplaces = new Map<WorkplaceId, Workplace>();
  for (const op of existingOperations) {
    if (op instanceof Workplace) preparedWorkplaces.set(op.id, op);
  }
  for (const [workplaceId, updaters] of patches) {
    const preparedWorkplace = preparedWorkplaces.get(workplaceId);
    const row = preparedWorkplace ?? existing.get(workplaceId);
    if (!row) continue;
    const hadSettings = Boolean(row.settingsJson);
    const before = parseWorkplaceSettingsRow(row, settingsSnapshot(workplaceId));
    let settings = before;
    for (const updater of updaters) {
      const patch = typeof updater === 'function' ? updater(settings) : updater;
      if (patch) {
        settings = normalizeSyncedWorkplaceSettings({
          ...settings,
          ...sanitizeSyncedWorkplaceSettings(patch),
        });
      }
    }
    if (JSON.stringify(before) === JSON.stringify(settings)) continue;
    if (preparedWorkplace) {
      // Already prepared/deferred in this batch; snapshot once so pre-commit
      // recovery can undo this in-place settings_json write with the rest.
      capturePreparedModelSnapshot(preparedWorkplace);
      (preparedWorkplace._raw as Record<string, unknown>).settings_json = JSON.stringify(settings);
    } else {
      const updateOp = prepareWorkplaceSettingsUpdate(row, settings);
      settingsOnlyOps.add(updateOp);
      operations.push(updateOp);
    }
    operations.push(prepareWorkplaceSettingsAudit(workplaceId, before, settings, !hadSettings));
    updatedWorkplaces.add(workplaceId);
    projectedSettings.push({ workplaceId, settings });
  }
  return { operations, projectedSettings, updatedWorkplaces, settingsOnlyOps };
}
