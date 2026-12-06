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
import {
  prepareSyncedAccount,
  prepareSyncedAccountMatcher,
  prepareSyncedAccountMetadata,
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
  setTimestamps,
} from '@/src/data/repositories/syncEntityRowPrep';
import { workplaceSettingsRepository } from '@/src/data/repositories/WorkplaceSettingsRepository';
import type { SyncTransactionPayload } from '@/src/domain/sync/rows';
import type { SyncBeforeImages, SyncWriteBundle } from '@/src/domain/sync/writeBundle';
import {
  normalizeSyncedWorkplaceSettings,
  type SyncWorkplaceSettingsPayload,
} from '@/src/services/sync/workplaceSettingsSyncPayload';
import type { SyncWorkplacePayload } from '@/src/services/sync/workplaceSyncPayload';
import type { WorkplaceId } from '@/src/types/ids';
import type { Model } from '@nozbe/watermelondb';

/**
 * Already-loaded rows the applier updates in place. `LoadedSyncEntities` satisfies this.
 * Maps are optional so a fresh snapshot can create every row.
 */
export interface SyncEntityBundleLoaded {
  workplace?: Workplace | null;
  workplaceSettings?: WorkplaceSettings | null;
  accountsById?: Map<string, Account>;
  accountMetaById?: Map<string, AccountMetadata>;
  matchersById?: Map<string, AccountMatcher>;
  budgetsById?: Map<string, Budget>;
  budgetScopesById?: Map<string, BudgetScope>;
  plansById?: Map<string, PlannedPayment>;
  journalsById?: Map<string, Journal>;
  txById?: Map<string, Transaction>;
  journalMetaById?: Map<string, JournalMetadata>;
  peopleById?: Map<string, Person>;
  personAccountsById?: Map<string, PersonAccount>;
  openItemsById?: Map<string, OpenItem>;
  settlementsById?: Map<string, SettlementAllocation>;
  inboxById?: Map<string, TransactionInboxRecord>;
}

export interface ApplySyncEntityBundleResult {
  ops: Model[];
  updatedSettings: SyncWorkplaceSettingsPayload | null;
}

export interface ApplySyncEntityBundleParams {
  workplaceId: WorkplaceId;
  bundle: SyncWriteBundle;
  removeCreated?: SyncBeforeImages['created'];
  loaded?: SyncEntityBundleLoaded;
  /** Snapshot import creates the workplace shell. Pull only updates an existing row. */
  createWorkplaceIfMissing?: boolean;
  onTransaction?: (
    payload: SyncTransactionPayload | undefined,
    existing: Transaction | undefined,
  ) => void;
}

export function applySyncEntityBundle(
  params: ApplySyncEntityBundleParams,
): ApplySyncEntityBundleResult {
  const {
    workplaceId,
    bundle: { entities: bundle, tombstones },
    loaded,
    removeCreated,
    createWorkplaceIfMissing = false,
    onTransaction,
  } = params;
  const ops: Model[] = [];
  let updatedSettings: SyncWorkplaceSettingsPayload | null = null;

  if (loaded) {
    const budgetsDeleted = new Set(
      tombstones.filter(row => row.entityType === 'budget').map(row => row.entityId),
    );
    const accountMetadataCleared = new Set(bundle.clearedAccountMetadataAccountIds);
    const budgetScopesReplaced = new Set(bundle.replaceBudgetScopeBudgetIds);
    const removals: Model[] = [];
    const remove = (
      records: Map<string, Model> | undefined,
      ids: readonly string[] | undefined,
      incoming: readonly { id: string }[] | undefined,
    ) => {
      const kept = new Set(incoming?.map(row => row.id));
      for (const id of new Set(ids)) {
        const row = records?.get(id);
        if (row && !kept.has(id)) removals.push(row);
      }
    };
    remove(loaded.accountsById, removeCreated?.accounts, bundle.accounts);
    remove(
      loaded.accountMetaById,
      [
        ...(removeCreated?.accountMetadata ?? []),
        ...(bundle.removedAccountMetadataIds ?? []),
        ...[...(loaded.accountMetaById?.values() ?? [])]
          .filter(row => accountMetadataCleared.has(row.accountId))
          .map(row => row.id),
      ],
      bundle.accountMetadata,
    );
    remove(
      loaded.matchersById,
      [
        ...(removeCreated?.accountMatchers ?? []),
        ...tombstones.filter(row => row.entityType === 'account_matcher').map(row => row.entityId),
      ],
      bundle.accountMatchers,
    );
    remove(
      loaded.budgetsById,
      [...(removeCreated?.budgets ?? []), ...budgetsDeleted],
      bundle.budgets,
    );
    remove(
      loaded.budgetScopesById,
      [
        ...(removeCreated?.budgetScopes ?? []),
        ...(bundle.removedBudgetScopeIds ?? []),
        ...[...(loaded.budgetScopesById?.values() ?? [])]
          .filter(row => budgetScopesReplaced.has(row.budgetId) || budgetsDeleted.has(row.budgetId))
          .map(row => row.id),
      ],
      bundle.budgetScopes,
    );
    remove(loaded.plansById, removeCreated?.plannedPayments, bundle.plannedPayments);
    remove(loaded.journalsById, removeCreated?.journals, bundle.journals);
    remove(loaded.txById, removeCreated?.transactions, bundle.transactions);
    remove(loaded.journalMetaById, removeCreated?.journalMetadata, bundle.journalMetadata);
    remove(loaded.peopleById, removeCreated?.people, bundle.people);
    remove(loaded.personAccountsById, removeCreated?.personAccounts, bundle.personAccounts);
    remove(loaded.openItemsById, removeCreated?.openItems, bundle.openItems);
    remove(
      loaded.settlementsById,
      removeCreated?.settlementAllocations,
      bundle.settlementAllocations,
    );
    remove(loaded.inboxById, removeCreated?.inboxRecords, bundle.inboxRecords);
    if (
      removeCreated?.workplaceSettings?.length &&
      !bundle.workplaceSettings &&
      loaded.workplaceSettings
    ) {
      removals.push(loaded.workplaceSettings);
    }
    for (const row of removals) {
      if (row instanceof Transaction) onTransaction?.(undefined, row);
      ops.push(row.prepareDestroyPermanently());
    }
  }

  if (bundle.workplace) {
    const existing = loaded?.workplace ?? null;
    if (existing) {
      ops.push(prepareSyncedWorkplaceUpdate(existing, bundle.workplace));
    } else if (createWorkplaceIfMissing) {
      ops.push(prepareSyncedWorkplaceCreate(bundle.workplace));
    }
  }

  if (bundle.workplaceSettings) {
    updatedSettings = bundle.workplaceSettings;
    ops.push(
      prepareSyncedWorkplaceSettingsUpsert(
        workplaceId,
        loaded?.workplaceSettings ?? null,
        bundle.workplaceSettings,
      ),
    );
  }

  upsertMany(bundle.accounts, loaded?.accountsById, prepareSyncedAccount, workplaceId, ops);
  upsertMany(
    bundle.accountMetadata,
    loaded?.accountMetaById,
    prepareSyncedAccountMetadata,
    workplaceId,
    ops,
  );
  upsertMany(
    bundle.accountMatchers,
    loaded?.matchersById,
    prepareSyncedAccountMatcher,
    workplaceId,
    ops,
  );
  upsertMany(bundle.budgets, loaded?.budgetsById, prepareSyncedBudget, workplaceId, ops);
  upsertMany(
    bundle.budgetScopes,
    loaded?.budgetScopesById,
    prepareSyncedBudgetScope,
    workplaceId,
    ops,
  );
  upsertMany(
    bundle.plannedPayments,
    loaded?.plansById,
    prepareSyncedPlannedPayment,
    workplaceId,
    ops,
  );
  upsertMany(bundle.journals, loaded?.journalsById, prepareSyncedJournal, workplaceId, ops);
  upsertMany(
    bundle.transactions,
    loaded?.txById,
    prepareSyncedTransaction,
    workplaceId,
    ops,
    onTransaction,
  );
  upsertMany(
    bundle.journalMetadata,
    loaded?.journalMetaById,
    prepareSyncedJournalMetadata,
    workplaceId,
    ops,
  );
  upsertMany(bundle.people, loaded?.peopleById, prepareSyncedPerson, workplaceId, ops);
  upsertMany(
    bundle.personAccounts,
    loaded?.personAccountsById,
    prepareSyncedPersonAccount,
    workplaceId,
    ops,
  );
  upsertMany(bundle.openItems, loaded?.openItemsById, prepareSyncedOpenItem, workplaceId, ops);
  upsertMany(
    bundle.settlementAllocations,
    loaded?.settlementsById,
    prepareSyncedSettlementAllocation,
    workplaceId,
    ops,
  );
  upsertMany(bundle.inboxRecords, loaded?.inboxById, prepareSyncedInboxRecord, workplaceId, ops);

  return { ops, updatedSettings };
}

function prepareSyncedWorkplaceUpdate(workplace: Workplace, payload: SyncWorkplacePayload): Model {
  return workplace.prepareUpdate(row => {
    row.name = payload.name;
    row.icon = payload.icon;
    row.defaultCurrencyCode = payload.defaultCurrencyCode;
    setTimestamps(row, { updatedAt: payload.updatedAt });
  });
}

function prepareSyncedWorkplaceCreate(payload: SyncWorkplacePayload): Model {
  return database.get<Workplace>('workplaces').prepareCreate(row => {
    row._raw.id = payload.id;
    row.name = payload.name;
    row.icon = payload.icon;
    row.defaultCurrencyCode = payload.defaultCurrencyCode;
    setTimestamps(row, { createdAt: payload.createdAt, updatedAt: payload.updatedAt });
  });
}

function prepareSyncedWorkplaceSettingsUpsert(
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

function upsertMany<P extends { id: string }, M extends Model>(
  items: readonly P[] | undefined,
  existingById: Map<string, M> | undefined,
  prepare: (existing: M | undefined, workplaceId: WorkplaceId, payload: P) => M,
  workplaceId: WorkplaceId,
  ops: Model[],
  onItem?: (payload: P, existing: M | undefined) => void,
): void {
  if (!items || items.length === 0) return;
  for (const item of new Map(items.map(item => [item.id, item])).values()) {
    const existing = existingById?.get(item.id);
    onItem?.(item, existing);
    const op = prepare(existing, workplaceId, item);
    ops.push(op);
  }
}
