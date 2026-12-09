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
import Workplace from '@/src/data/models/Workplace';
import type { EnqueueSyncOutboxActionInput } from '@/src/data/repositories/SyncOutboxRepository';
import {
  isHardDeleted,
  recordWrite,
  serializeSyncAuditEvent,
} from '@/src/data/repositories/syncAggregateRecords';
import {
  getSyncEntityDefinition,
  readSyncEntityAggregate,
  type SyncAggregateRows,
} from '@/src/data/repositories/syncEntityRegistry';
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
      if (model._preparedState === 'create') audits.push(model);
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
  }

  for (const audit of audits) {
    const entityType = audit.entityType;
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
    ...new Set([...idsFor(dirty, 'workplace'), ...idsFor(dirty, 'workplace_settings')]),
  ];
  return fetchSyncEntityRows(workplaceIds, request);
}

export function encodeSyncWrites(
  index: SyncWriteIndex,
  loaded: LoadedRows,
): EnqueueSyncOutboxActionInput[] {
  const { draftsByWorkplace, overlays } = index;
  const loadedIndex = indexLoadedWriteRows(loaded);
  const overlayChildren = indexOverlayChildren(overlays);
  return [...draftsByWorkplace.values()].flatMap(draft => {
    const writes: SyncRecordWrite[] = [];
    for (const key of draft.dirty) {
      const write = buildWrite(key, overlays, loadedIndex, overlayChildren);
      if (write) writes.push(write);
    }
    if (!writes.length && !draft.audits.length) return [];
    return [
      {
        workplaceId: draft.workplaceId,
        writes,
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

interface IndexedWriteTable {
  byId: Map<string, Model>;
  byForeignKey: Map<string, Model[]>;
}

type LoadedWriteIndex = Record<string, IndexedWriteTable>;
type OverlayChildIndex = Record<string, Map<string, Map<string, Change<Model>>>>;

function indexedTable(rows: readonly Model[], foreignKey?: string): IndexedWriteTable {
  const byId = new Map(rows.map(row => [row.id, row]));
  const byForeignKey = new Map<string, Model[]>();
  if (foreignKey) {
    for (const row of rows) {
      const value = (row._raw as Record<string, unknown>)[foreignKey];
      if (typeof value !== 'string') continue;
      const related = byForeignKey.get(value) ?? [];
      related.push(row);
      byForeignKey.set(value, related);
    }
  }
  return { byId, byForeignKey };
}

function indexLoadedWriteRows(loaded: LoadedRows): LoadedWriteIndex {
  return {
    workplaces: indexedTable(loaded.workplaces),
    accounts: indexedTable(loaded.accounts),
    account_metadata: indexedTable(loaded.metadata, 'account_id'),
    account_matchers: indexedTable(loaded.matchers),
    budgets: indexedTable(loaded.budgets),
    budget_scopes: indexedTable(loaded.scopes, 'budget_id'),
    planned_payments: indexedTable(loaded.plans),
    journals: indexedTable(loaded.journals),
    transactions: indexedTable(loaded.transactions, 'journal_id'),
    journal_metadata: indexedTable(loaded.journalMetadata, 'journal_id'),
    people: indexedTable(loaded.people),
    person_accounts: indexedTable(loaded.personAccounts),
    open_items: indexedTable(loaded.openItems),
    settlement_allocations: indexedTable(loaded.settlements),
  };
}

function indexOverlayChildren(overlays: Overlays): OverlayChildIndex {
  const grouped = (changes: Map<string, Change<Model>>, foreignKey: string) => {
    const result = new Map<string, Map<string, Change<Model>>>();
    for (const [id, change] of changes) {
      const value = (change.model._raw as Record<string, unknown>)[foreignKey];
      if (typeof value !== 'string') continue;
      const rows = result.get(value) ?? new Map<string, Change<Model>>();
      rows.set(id, change);
      result.set(value, rows);
    }
    return result;
  };
  return {
    account_metadata: grouped(overlays.metadata as Map<string, Change<Model>>, 'account_id'),
    budget_scopes: grouped(overlays.scopes as Map<string, Change<Model>>, 'budget_id'),
    transactions: grouped(overlays.transactions as Map<string, Change<Model>>, 'journal_id'),
    journal_metadata: grouped(overlays.journalMetadata as Map<string, Change<Model>>, 'journal_id'),
  };
}

function buildWrite(
  key: string,
  overlays: Overlays,
  loaded: LoadedWriteIndex,
  overlayChildren: OverlayChildIndex,
): SyncRecordWrite | null {
  const separator = key.indexOf(':');
  const entityType = key.slice(0, separator) as SyncRecordEntityType;
  const entityId = key.slice(separator + 1);
  const recordKey = formatRecordKey(entityType, entityId);
  const tables: Record<string, { table: IndexedWriteTable; changes: Map<string, Change<Model>> }> =
    {
      workplaces: {
        table: loaded.workplaces,
        changes: overlays.workplaces as Map<string, Change<Model>>,
      },
      accounts: {
        table: loaded.accounts,
        changes: overlays.accounts as Map<string, Change<Model>>,
      },
      account_metadata: {
        table: loaded.account_metadata,
        changes: overlays.metadata as Map<string, Change<Model>>,
      },
      account_matchers: {
        table: loaded.account_matchers,
        changes: overlays.matchers as Map<string, Change<Model>>,
      },
      budgets: { table: loaded.budgets, changes: overlays.budgets as Map<string, Change<Model>> },
      budget_scopes: {
        table: loaded.budget_scopes,
        changes: overlays.scopes as Map<string, Change<Model>>,
      },
      planned_payments: {
        table: loaded.planned_payments,
        changes: overlays.plans as Map<string, Change<Model>>,
      },
      journals: {
        table: loaded.journals,
        changes: overlays.journals as Map<string, Change<Model>>,
      },
      transactions: {
        table: loaded.transactions,
        changes: overlays.transactions as Map<string, Change<Model>>,
      },
      journal_metadata: {
        table: loaded.journal_metadata,
        changes: overlays.journalMetadata as Map<string, Change<Model>>,
      },
      people: { table: loaded.people, changes: overlays.people as Map<string, Change<Model>> },
      person_accounts: {
        table: loaded.person_accounts,
        changes: overlays.personAccounts as Map<string, Change<Model>>,
      },
      open_items: {
        table: loaded.open_items,
        changes: overlays.openItems as Map<string, Change<Model>>,
      },
      settlement_allocations: {
        table: loaded.settlement_allocations,
        changes: overlays.settlements as Map<string, Change<Model>>,
      },
    };
  const definition = getSyncEntityDefinition(entityType);
  const rootTable = tables[definition.table];
  const rootChange = rootTable.changes.get(entityId);
  const root = rootChange?.model ?? rootTable.table.byId.get(entityId) ?? null;
  if (!root) return null;
  const children = new Map<string, readonly Model[]>();
  for (const child of definition.childTables) {
    const table = tables[child.table];
    const relatedChanges = overlayChildren[child.table]?.get(entityId) ?? new Map();
    const related = live(table.table.byForeignKey.get(entityId) ?? [], relatedChanges);
    children.set(child.table, entityType === 'account' && rootChange?.destroyed ? [] : related);
  }
  const rows: SyncAggregateRows = { root, children };
  const payload = readSyncEntityAggregate(entityType, rows);
  return recordWrite(recordKey, rootChange?.destroyed ?? isHardDeleted(root), payload);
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
