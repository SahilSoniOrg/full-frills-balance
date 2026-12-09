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
import { capturePreparedModelSnapshot } from '@/src/data/repositories/modelUpdateQueue';
import {
  getSyncEntityDefinition,
  isHardDeleted,
  isSyncedAuditEntityType,
  readSyncEntityAggregate,
  recordWrite,
  type SyncAggregateRows,
} from '@/src/data/repositories/syncEntities';
import {
  addRecordKey,
  emptySyncLoadRequest,
  fetchSyncEntityRows,
  type SyncEntityRows,
} from '@/src/data/repositories/syncEntityStore';
import {
  normalizeSyncedWorkplaceSettings,
  sanitizeSyncedWorkplaceSettings,
  type SyncedWorkplaceSettings,
  type WorkplaceSettingsUpdater,
} from '@/src/data/repositories/syncedWorkplaceSettings';
import {
  parseWorkplaceSettingsRow,
  prepareWorkplaceSettingsAudit,
  prepareWorkplaceSettingsUpdate,
  settingsSnapshot,
} from '@/src/data/repositories/workplaceSettingsRow';
import type { SyncRecordWrite } from '@/src/domain/sync/actions';
import {
  formatRecordKey,
  type SyncRecordEntityType,
  type SyncRecordKey,
} from '@/src/domain/sync/keys';
import { asJournalId, type JournalId, type WorkplaceId } from '@/src/types/ids';
import type { Model } from '@nozbe/watermelondb';

interface Change {
  model: Model;
  destroyed: boolean;
}

type TableChanges = Map<string, Change>;
type Overlays = Map<string, TableChanges>;

interface Draft {
  workplaceId: WorkplaceId;
  dirty: Set<string>;
}

const CHILD_FOREIGN_KEYS: Record<string, string> = {
  account_metadata: 'account_id',
  budget_scopes: 'budget_id',
  transactions: 'journal_id',
  journal_metadata: 'journal_id',
};

function remember(overlays: Overlays, model: Model): void {
  let changes = overlays.get(model.table);
  if (!changes) {
    changes = new Map();
    overlays.set(model.table, changes);
  }
  changes.set(model.id, { model, destroyed: isHardDeleted(model) });
}

function live(rows: readonly Model[], changes: TableChanges): Model[] {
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

export interface SyncWriteIndex {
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
  const overlays: Overlays = new Map();
  const draftsByWorkplace = new Map<WorkplaceId, Draft>();
  const audits: AuditLog[] = [];
  const claim = (workplaceId: WorkplaceId, key: SyncRecordKey) => {
    if (allowedWorkplaces && !allowedWorkplaces.has(workplaceId)) return;
    let draft = draftsByWorkplace.get(workplaceId);
    if (!draft) {
      draft = { workplaceId, dirty: new Set() };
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
      remember(overlays, model);
      if (!isSettingsOnly && model._preparedState !== 'create') {
        claim(model.id, rootKey('workplace', model.id));
      }
      if (hasSettingsUpdate) {
        claim(model.id, rootKey('workplace_settings', model.id));
      }
      continue;
    }
    if (model instanceof Account) {
      remember(overlays, model);
      claim(model.workplaceId, rootKey('account', model.id));
    } else if (model instanceof AccountMetadata) {
      remember(overlays, model);
      claim(model.workplaceId, rootKey('account', model.accountId));
    } else if (model instanceof AccountMatcher) {
      remember(overlays, model);
      claim(model.workplaceId, rootKey('account_matcher', model.id));
    } else if (model instanceof Budget) {
      remember(overlays, model);
      claim(model.workplaceId, rootKey('budget', model.id));
    } else if (model instanceof BudgetScope) {
      remember(overlays, model);
      claim(model.workplaceId, rootKey('budget', model.budgetId));
    } else if (model instanceof PlannedPayment) {
      remember(overlays, model);
      claim(model.workplaceId, rootKey('planned_payment', model.id));
    } else if (model instanceof Journal) {
      remember(overlays, model);
      claim(model.workplaceId, rootKey('journal', model.id));
    } else if (model instanceof Transaction) {
      remember(overlays, model);
      claim(model.workplaceId, rootKey('journal', model.journalId));
    } else if (model instanceof JournalMetadata) {
      if (emailOnlyJournals.has(asJournalId(model.journalId))) continue;
      remember(overlays, model);
      claim(model.workplaceId, rootKey('journal', model.journalId));
    } else if (model instanceof OpenItem) {
      remember(overlays, model);
      claim(model.workplaceId, rootKey('open_item', model.id));
    } else if (model instanceof SettlementAllocation) {
      remember(overlays, model);
      claim(model.workplaceId, rootKey('settlement_allocation', model.id));
    } else if (model instanceof Person) {
      remember(overlays, model);
      claim(model.workplaceId, rootKey('person', model.id));
    } else if (model instanceof PersonAccount) {
      remember(overlays, model);
      claim(model.workplaceId, rootKey('person_account', model.id));
    }
  }

  for (const audit of audits) {
    if (!isSyncedAuditEntityType(String(audit.entityType))) continue;
    const draft = draftsByWorkplace.get(audit.workplaceId);
    if (!draft) continue;
    remember(overlays, audit);
    draft.dirty.add(rootKey('audit_log', audit.id));
  }

  return { draftsByWorkplace, overlays };
}

export function filterSyncWriteIndex(
  index: SyncWriteIndex,
  allowedWorkplaces: ReadonlySet<WorkplaceId>,
): SyncWriteIndex {
  const draftsByWorkplace = new Map<WorkplaceId, Draft>();
  for (const [workplaceId, draft] of index.draftsByWorkplace) {
    if (allowedWorkplaces.has(workplaceId)) draftsByWorkplace.set(workplaceId, draft);
  }
  return { draftsByWorkplace, overlays: index.overlays };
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

export async function loadSyncWriteRows(index: SyncWriteIndex): Promise<SyncEntityRows> {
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
  loaded: SyncEntityRows,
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
    if (!writes.length) return [];
    return [{ workplaceId: draft.workplaceId, writes }];
  });
}

function idsFor(keys: readonly string[], entityType: SyncRecordEntityType): string[] {
  const prefix = `${entityType}:`;
  return keys.filter(key => key.startsWith(prefix)).map(key => key.slice(prefix.length));
}

interface IndexedWriteTable {
  byId: Map<string, Model>;
  byForeignKey: Map<string, Model[]>;
}

type LoadedWriteIndex = Record<string, IndexedWriteTable>;
type OverlayChildIndex = Record<string, Map<string, TableChanges>>;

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

function indexLoadedWriteRows(loaded: SyncEntityRows): LoadedWriteIndex {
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
    audit_logs: indexedTable(loaded.audits),
  };
}

function indexOverlayChildren(overlays: Overlays): OverlayChildIndex {
  const result: OverlayChildIndex = {};
  for (const [table, foreignKey] of Object.entries(CHILD_FOREIGN_KEYS)) {
    const grouped = new Map<string, TableChanges>();
    for (const [id, change] of overlays.get(table) ?? []) {
      const value = (change.model._raw as Record<string, unknown>)[foreignKey];
      if (typeof value !== 'string') continue;
      const rows = grouped.get(value) ?? new Map<string, Change>();
      rows.set(id, change);
      grouped.set(value, rows);
    }
    result[table] = grouped;
  }
  return result;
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
  const definition = getSyncEntityDefinition(entityType);
  const rootChange = overlays.get(definition.table)?.get(entityId);
  const root = rootChange?.model ?? loaded[definition.table].byId.get(entityId) ?? null;
  if (!root) return null;
  const children = new Map<string, readonly Model[]>();
  for (const child of definition.childTables) {
    const base = loaded[child.table].byForeignKey.get(entityId) ?? [];
    const relatedChanges = overlayChildren[child.table]?.get(entityId);
    const related = relatedChanges ? live(base, relatedChanges) : base;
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
