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
import type {
  SyncAccountMatcherPayload,
  SyncAccountMetadataPayload,
  SyncAccountPayload,
  SyncBudgetPayload,
  SyncBudgetScopePayload,
  SyncPlannedPaymentPayload,
} from '@/src/services/sync/accountSyncPayload';
import type {
  SyncInboxRecordPayload,
  SyncJournalMetadataPayload,
  SyncJournalPayload,
  SyncOpenItemPayload,
  SyncSettlementAllocationPayload,
  SyncTransactionPayload,
} from '@/src/services/sync/journalSyncPayload';
import type {
  SyncPersonAccountPayload,
  SyncPersonPayload,
} from '@/src/services/sync/personSyncPayload';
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

/** Synced payloads to upsert. Absent or empty lists are skipped. */
export interface SyncEntityBundle {
  workplace?: SyncWorkplacePayload;
  workplaceSettings?: SyncWorkplaceSettingsPayload;
  accounts?: readonly SyncAccountPayload[];
  accountMetadata?: readonly SyncAccountMetadataPayload[];
  accountMatchers?: readonly SyncAccountMatcherPayload[];
  budgets?: readonly SyncBudgetPayload[];
  budgetScopes?: readonly SyncBudgetScopePayload[];
  plannedPayments?: readonly SyncPlannedPaymentPayload[];
  journals?: readonly SyncJournalPayload[];
  transactions?: readonly SyncTransactionPayload[];
  journalMetadata?: readonly SyncJournalMetadataPayload[];
  people?: readonly SyncPersonPayload[];
  personAccounts?: readonly SyncPersonAccountPayload[];
  openItems?: readonly SyncOpenItemPayload[];
  settlementAllocations?: readonly SyncSettlementAllocationPayload[];
  inboxRecords?: readonly SyncInboxRecordPayload[];
}

export interface ApplySyncEntityBundleResult {
  ops: Model[];
  updatedSettings: SyncWorkplaceSettingsPayload | null;
}

export interface ApplySyncEntityBundleParams {
  workplaceId: WorkplaceId;
  bundle: SyncEntityBundle;
  loaded?: SyncEntityBundleLoaded;
  /**
   * Write each prepared row back into `loaded` so a later pull entry updates the
   * staged model. Conflict apply leaves this off and dedupes ops itself.
   */
  rememberPrepared?: boolean;
  /** Snapshot import creates the workplace shell. Pull only updates an existing row. */
  createWorkplaceIfMissing?: boolean;
  onTransaction?: (payload: SyncTransactionPayload, existing: Transaction | undefined) => void;
}

/**
 * Upserts synced entity payloads against already-loaded rows.
 * Pull apply, conflict keep-cloud / keep-mine, and snapshot import share this path.
 * Tombstones, budget-scope replacement, active-override bookkeeping, and outbox
 * enqueue stay with the caller.
 */
export function applySyncEntityBundle(
  params: ApplySyncEntityBundleParams,
): ApplySyncEntityBundleResult {
  const {
    workplaceId,
    bundle,
    loaded,
    rememberPrepared = false,
    createWorkplaceIfMissing = false,
    onTransaction,
  } = params;
  const ops: Model[] = [];
  let updatedSettings: SyncWorkplaceSettingsPayload | null = null;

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

  upsertMany(
    bundle.accounts,
    loaded?.accountsById,
    prepareSyncedAccount,
    workplaceId,
    ops,
    rememberPrepared,
  );
  upsertMany(
    bundle.accountMetadata,
    loaded?.accountMetaById,
    prepareSyncedAccountMetadata,
    workplaceId,
    ops,
    rememberPrepared,
  );
  upsertMany(
    bundle.accountMatchers,
    loaded?.matchersById,
    prepareSyncedAccountMatcher,
    workplaceId,
    ops,
    rememberPrepared,
  );
  upsertMany(
    bundle.budgets,
    loaded?.budgetsById,
    prepareSyncedBudget,
    workplaceId,
    ops,
    rememberPrepared,
  );
  upsertMany(
    bundle.budgetScopes,
    loaded?.budgetScopesById,
    prepareSyncedBudgetScope,
    workplaceId,
    ops,
    rememberPrepared,
  );
  upsertMany(
    bundle.plannedPayments,
    loaded?.plansById,
    prepareSyncedPlannedPayment,
    workplaceId,
    ops,
    rememberPrepared,
  );
  upsertMany(
    bundle.journals,
    loaded?.journalsById,
    prepareSyncedJournal,
    workplaceId,
    ops,
    rememberPrepared,
  );
  upsertMany(
    bundle.transactions,
    loaded?.txById,
    prepareSyncedTransaction,
    workplaceId,
    ops,
    rememberPrepared,
    onTransaction,
  );
  upsertMany(
    bundle.journalMetadata,
    loaded?.journalMetaById,
    prepareSyncedJournalMetadata,
    workplaceId,
    ops,
    rememberPrepared,
  );
  upsertMany(
    bundle.people,
    loaded?.peopleById,
    prepareSyncedPerson,
    workplaceId,
    ops,
    rememberPrepared,
  );
  upsertMany(
    bundle.personAccounts,
    loaded?.personAccountsById,
    prepareSyncedPersonAccount,
    workplaceId,
    ops,
    rememberPrepared,
  );
  upsertMany(
    bundle.openItems,
    loaded?.openItemsById,
    prepareSyncedOpenItem,
    workplaceId,
    ops,
    rememberPrepared,
  );
  upsertMany(
    bundle.settlementAllocations,
    loaded?.settlementsById,
    prepareSyncedSettlementAllocation,
    workplaceId,
    ops,
    rememberPrepared,
  );
  upsertMany(
    bundle.inboxRecords,
    loaded?.inboxById,
    prepareSyncedInboxRecord,
    workplaceId,
    ops,
    rememberPrepared,
  );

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
  rememberPrepared: boolean,
  onItem?: (payload: P, existing: M | undefined) => void,
): void {
  if (!items || items.length === 0) return;
  for (const item of items) {
    const existing = existingById?.get(item.id);
    onItem?.(item, existing);
    const op = prepare(existing, workplaceId, item);
    if (rememberPrepared) existingById?.set(item.id, op);
    ops.push(op);
  }
}
