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
  parseWorkplaceSettingsRow,
  workplaceSettingsRepository,
  type WorkplaceSettingsUpdater,
} from '@/src/data/repositories/WorkplaceSettingsRepository';
import type { EnqueueSyncOutboxActionInput } from '@/src/data/repositories/SyncOutboxRepository';
import {
  bundleDependencies,
  bundleAggregateKeys,
  formatSyncAggregateKey,
  tryFormatSyncAggregateKey,
  splitSyncAggregateKey,
  type SyncAggregateKey,
  type SyncAuditEventPayload,
  type SyncBeforeImages,
  type SyncEntityRows,
  type SyncOccurrenceClaim,
  type SyncWriteBundle,
} from '@/src/domain/sync/writeBundle';
import { preferences } from '@/src/services/preferences';
import {
  serializeSyncAccount,
  serializeSyncAccountMatcher,
  serializeSyncAccountMetadata,
  serializeSyncBudget,
  serializeSyncBudgetScope,
  serializeSyncPlannedPayment,
} from '@/src/services/sync/accountSyncPayload';
import {
  isEmailAuditChanges,
  serializeSyncAuditEvent,
  serializeSyncInboxRecord,
  serializeSyncJournal,
  serializeSyncJournalMetadata,
  serializeSyncOpenItem,
  serializeSyncSettlementAllocation,
  serializeSyncTransaction,
} from '@/src/services/sync/journalSyncPayload';
import {
  serializeSyncPerson,
  serializeSyncPersonAccount,
} from '@/src/services/sync/personSyncPayload';
import { serializeSyncWorkplace } from '@/src/services/sync/workplaceSyncPayload';
import {
  extractWorkplaceSettingsAccountDependencies,
  normalizeSyncedWorkplaceSettings,
  sanitizeSyncedWorkplaceSettings,
  serializeSyncWorkplaceSettings,
  toProjectableSyncedSettings,
  type SyncedWorkplaceSettings,
} from '@/src/services/sync/workplaceSettingsSyncPayload';
import { asWorkplaceId, asJournalId, type JournalId, type WorkplaceId } from '@/src/types/ids';
import type { Model } from '@nozbe/watermelondb';

export interface SyncGroup {
  workplaceId: WorkplaceId;
  roots: readonly SyncAggregateKey[];
  occurrenceClaims?: readonly SyncOccurrenceClaim[];
  includesAllWrites?: boolean;
}

type EntityField = keyof SyncEntityRows;
type ListField = Exclude<EntityField, 'workplace' | 'workplaceSettings'>;
type Entities = SyncWriteBundle['entities'];
type Root = ReturnType<typeof identify>;
const key = formatSyncAggregateKey;

function listRow<K extends ListField>(
  model: Model,
  workplaceId: WorkplaceId,
  aggregateKey: SyncAggregateKey,
  field: K,
  payload: SyncEntityRows[K][number],
) {
  return {
    model,
    workplaceId,
    aggregateKey,
    field,
    write(entities: Entities) {
      const rows = entities[field] as SyncEntityRows[K][number][] | undefined;
      if (rows) rows.push(payload);
      else Object.assign(entities, { [field]: [payload] });
    },
  };
}

function identify(model: Model) {
  if (model instanceof Workplace) {
    return {
      model,
      workplaceId: model.id,
      aggregateKey: key('workplace', model.id),
      field: 'workplace' as const,
      write: (entities: Entities) => {
        entities.workplace = serializeSyncWorkplace(model);
      },
    };
  }
  if (model instanceof WorkplaceSettings) {
    return {
      model,
      workplaceId: model.workplaceId,
      aggregateKey: key('workplace_settings', model.workplaceId),
      field: 'workplaceSettings' as const,
      write: (entities: Entities) => {
        entities.workplaceSettings = serializeSyncWorkplaceSettings(
          model.workplaceId,
          parseWorkplaceSettingsRow(model),
        );
      },
    };
  }
  if (model instanceof Account)
    return listRow(
      model,
      model.workplaceId,
      key('account', model.id),
      'accounts',
      serializeSyncAccount(model),
    );
  if (model instanceof AccountMetadata)
    return listRow(
      model,
      model.workplaceId,
      key('account', model.accountId),
      'accountMetadata',
      serializeSyncAccountMetadata(model),
    );
  if (model instanceof AccountMatcher)
    return listRow(
      model,
      model.workplaceId,
      key('account_matcher', model.id),
      'accountMatchers',
      serializeSyncAccountMatcher(model),
    );
  if (model instanceof Budget)
    return listRow(
      model,
      model.workplaceId,
      key('budget', model.id),
      'budgets',
      serializeSyncBudget(model),
    );
  if (model instanceof BudgetScope)
    return listRow(
      model,
      model.workplaceId,
      key('budget', model.budgetId),
      'budgetScopes',
      serializeSyncBudgetScope(model),
    );
  if (model instanceof PlannedPayment)
    return listRow(
      model,
      model.workplaceId,
      key('planned_payment', model.id),
      'plannedPayments',
      serializeSyncPlannedPayment(model),
    );
  if (model instanceof Journal)
    return listRow(
      model,
      model.workplaceId,
      key('journal', model.id),
      'journals',
      serializeSyncJournal(model),
    );
  if (model instanceof Transaction)
    return listRow(
      model,
      model.workplaceId,
      key('journal', model.journalId),
      'transactions',
      serializeSyncTransaction(model),
    );
  if (model instanceof JournalMetadata)
    return listRow(
      model,
      model.workplaceId,
      key('journal', model.journalId),
      'journalMetadata',
      serializeSyncJournalMetadata(model),
    );
  if (model instanceof OpenItem)
    return listRow(
      model,
      model.workplaceId,
      key('journal', model.originatingJournalId),
      'openItems',
      serializeSyncOpenItem(model),
    );
  if (model instanceof SettlementAllocation)
    return listRow(
      model,
      model.workplaceId,
      key('journal', model.settlementJournalId),
      'settlementAllocations',
      serializeSyncSettlementAllocation(model),
    );
  if (model instanceof Person)
    return listRow(
      model,
      model.workplaceId,
      key('person', model.id),
      'people',
      serializeSyncPerson(model),
    );
  if (model instanceof PersonAccount)
    return listRow(
      model,
      model.workplaceId,
      key('person_account', model.id),
      'personAccounts',
      serializeSyncPersonAccount(model),
    );
  if (model instanceof TransactionInboxRecord) {
    const payload = serializeSyncInboxRecord(model);
    if (payload)
      return listRow(
        model,
        model.workplaceId,
        key('inbox_record', model.id),
        'inboxRecords',
        payload,
      );
  }
  return undefined;
}

interface Draft {
  workplaceId: WorkplaceId;
  keys: Set<SyncAggregateKey>;
  dirtyKeys: Set<SyncAggregateKey>;
  bundle: SyncWriteBundle;
  beforeImages: SyncBeforeImages;
  auditEvents: SyncAuditEventPayload[];
  occurrenceClaims: SyncOccurrenceClaim[];
}

function createDraft(workplaceId: WorkplaceId): Draft {
  return {
    workplaceId,
    keys: new Set(),
    dirtyKeys: new Set(),
    bundle: { entities: {}, tombstones: [] },
    beforeImages: { entities: {}, created: {} },
    auditEvents: [],
    occurrenceClaims: [],
  };
}

function mergeGroup(
  byRoot: Map<SyncAggregateKey, Draft>,
  draft: Draft,
  roots: readonly SyncAggregateKey[],
  claims: readonly SyncOccurrenceClaim[],
): void {
  for (const root of roots) {
    const previous = byRoot.get(root);
    if (previous && previous !== draft) {
      for (const previousRoot of previous.keys) {
        byRoot.set(previousRoot, draft);
        draft.keys.add(previousRoot);
      }
      draft.occurrenceClaims.push(...previous.occurrenceClaims);
    }
    byRoot.set(root, draft);
    draft.keys.add(root);
  }
  for (const claim of claims) {
    const index = draft.occurrenceClaims.findIndex(
      item =>
        item.plannedPaymentId === claim.plannedPaymentId &&
        item.occurrenceDayMs === claim.occurrenceDayMs,
    );
    if (index === -1) draft.occurrenceClaims.push(claim);
    else if (claim.kind === 'journal' && claim.advanceCursor) draft.occurrenceClaims[index] = claim;
  }
}

export function collectSyncWriteSet(
  operations: readonly Model[],
  beforeImages: WeakMap<Model, Model>,
  groups: readonly SyncGroup[] = [],
  emailOnlyJournals: ReadonlySet<JournalId> = new Set(),
): EnqueueSyncOutboxActionInput[] {
  const roots = new Map<WorkplaceId, Map<SyncAggregateKey, Draft>>();
  const wholeWorkplace = new Map<WorkplaceId, Draft>();
  const drafts = new Set<Draft>();
  const audits: AuditLog[] = [];
  const links = new Map<string, SyncAggregateKey>();
  const scope = (id: WorkplaceId) => {
    let byRoot = roots.get(id);
    if (!byRoot) roots.set(id, (byRoot = new Map()));
    return byRoot;
  };

  for (const group of groups) {
    const draft = wholeWorkplace.get(group.workplaceId) ?? createDraft(group.workplaceId);
    if (group.includesAllWrites) wholeWorkplace.set(group.workplaceId, draft);
    mergeGroup(scope(group.workplaceId), draft, group.roots, group.occurrenceClaims ?? []);
  }

  for (const model of operations) {
    if (model instanceof AuditLog) {
      if (
        model._preparedState === 'create' &&
        model.source !== 'email' &&
        !isEmailAuditChanges(model.changes)
      )
        audits.push(model);
      continue;
    }
    if (model instanceof Workplace && model._preparedState === 'create') continue;
    const row: Root = identify(model);
    if (!row) continue;
    const aggregate = splitSyncAggregateKey(row.aggregateKey);
    if (model instanceof JournalMetadata && emailOnlyJournals.has(asJournalId(aggregate.entityId)))
      continue;
    const workplaceRoots = scope(row.workplaceId);
    const draft =
      wholeWorkplace.get(row.workplaceId) ??
      workplaceRoots.get(row.aggregateKey) ??
      createDraft(row.workplaceId);
    workplaceRoots.set(row.aggregateKey, draft);
    draft.dirtyKeys.add(row.aggregateKey);
    if (model instanceof PersonAccount)
      links.set(
        JSON.stringify([model.workplaceId, model.personId, model.accountId]),
        row.aggregateKey,
      );
    const before = beforeImages.get(model);
    if (before) identify(before)?.write(draft.beforeImages.entities);
    else if (model._preparedState === 'create')
      (draft.beforeImages.created[row.field] ??= []).push(model.id);
    if (model._preparedState === 'destroyPermanently' || model._preparedState === 'markAsDeleted') {
      if (model instanceof AccountMetadata) {
        (draft.bundle.entities.removedAccountMetadataIds ??= []).push(model.id);
      } else if (model instanceof BudgetScope) {
        (draft.bundle.entities.removedBudgetScopeIds ??= []).push(model.id);
      } else if (model instanceof Budget || model instanceof AccountMatcher) {
        draft.bundle.tombstones.push({
          entityType: model instanceof Budget ? 'budget' : 'account_matcher',
          entityId: model.id,
          workplaceId: row.workplaceId,
          deletedAt: Date.now(),
        });
      } else continue;
    } else row.write(draft.bundle.entities);
    drafts.add(draft);
  }

  for (const audit of audits) {
    const changes = audit.parsedChanges;
    const details = changes?.details;
    const account =
      details?.linkedAccountId ??
      details?.unlinkedAccountId ??
      changes?.linkedAccountId ??
      changes?.unlinkedAccountId;
    const link =
      audit.entityType === 'person' && typeof account === 'string'
        ? links.get(JSON.stringify([audit.workplaceId, audit.entityId, account]))
        : undefined;
    const type =
      audit.entityType === 'transaction_inbox_record' ? 'inbox_record' : audit.entityType;
    const root = link ?? tryFormatSyncAggregateKey(type, audit.entityId);
    const workplaceRoots = scope(audit.workplaceId);
    const draft = root ? workplaceRoots.get(root) : undefined;
    if (draft && drafts.has(draft)) draft.auditEvents.push(serializeSyncAuditEvent(audit));
  }

  return [...drafts].map(draft => {
    const bundle = draft.bundle;
    const keys = bundleAggregateKeys(draft.workplaceId, bundle);
    const aggregateKeys = [...new Set([...draft.dirtyKeys, ...keys])];
    const ownKeys = new Set(aggregateKeys);
    for (const row of bundle.entities.openItems ?? []) ownKeys.add(key('open_item', row.id));
    const settings = bundle.entities.workplaceSettings;
    const dependencies = [
      ...new Set([
        ...bundleDependencies(bundle),
        ...(settings
          ? extractWorkplaceSettingsAccountDependencies(toProjectableSyncedSettings(settings))
          : []),
      ]),
    ].filter(dependency => !ownKeys.has(dependency));
    const occurrenceClaims = draft.occurrenceClaims.filter(
      claim =>
        claim.kind === 'no_destination' ||
        bundle.entities.journals?.some(
          journal => journal.id === claim.journalId && journal.deletedAt === null,
        ),
    );
    return {
      workplaceId: draft.workplaceId,
      primaryAggregateKey: aggregateKeys[0],
      aggregateKeys,
      bundle,
      dependencies,
      beforeImages: draft.beforeImages,
      auditEvents: draft.auditEvents,
      ...(occurrenceClaims.length ? { occurrenceClaims } : {}),
    };
  });
}

export async function preloadSettingsWrites(workplaceIds: readonly WorkplaceId[]) {
  return workplaceIds.length
    ? workplaceSettingsRepository.findRowsByWorkplaceIds(workplaceIds)
    : new Map<WorkplaceId, WorkplaceSettings>();
}

export function prepareSettingsWrites(
  patches: ReadonlyMap<WorkplaceId, readonly WorkplaceSettingsUpdater[]>,
  existing: ReadonlyMap<WorkplaceId, WorkplaceSettings>,
) {
  const operations: Model[] = [];
  const projectedSettings: { workplaceId: WorkplaceId; settings: SyncedWorkplaceSettings }[] = [];
  for (const [workplaceId, updaters] of patches) {
    const row = existing.get(workplaceId);
    const before = parseWorkplaceSettingsRow(row, preferences.workplace.getSnapshot(workplaceId));
    let settings = before;
    for (const updater of updaters) {
      const patch = typeof updater === 'function' ? updater(settings) : updater;
      if (patch)
        settings = normalizeSyncedWorkplaceSettings({
          ...settings,
          ...sanitizeSyncedWorkplaceSettings(patch),
        });
    }
    if (JSON.stringify(before) === JSON.stringify(settings)) continue;
    operations.push(
      workplaceSettingsRepository.prepareUpsertSync(workplaceId, row, settings),
      workplaceSettingsRepository.prepareSettingsAuditLog(workplaceId, before, settings, !row),
    );
    projectedSettings.push({ workplaceId, settings });
  }
  return { operations, projectedSettings };
}

export async function listLocalSyncWorkplaceIds(): Promise<WorkplaceId[]> {
  return (await database.get<Workplace>('workplaces').query().fetchIds()).map(id =>
    asWorkplaceId(id),
  );
}
