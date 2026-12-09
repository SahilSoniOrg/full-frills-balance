import { database } from '@/src/data/database/Database';
import Account from '@/src/data/models/Account';
import OpenItem from '@/src/data/models/OpenItem';
import PersonAccount from '@/src/data/models/PersonAccount';
import SettlementAllocation from '@/src/data/models/SettlementAllocation';
import { AccountId, JournalId, WorkplaceId } from '@/src/types/ids';
import { Model } from '@nozbe/watermelondb';
import {
  balanceRebuildIntentRepository,
  balanceRebuildKey,
  type BalanceRebuildRequest,
} from './BalanceRebuildIntentRepository';
import type { CaptureSourceObservation } from '@/src/domain/transaction-intelligence/captureMetadata';
import {
  mergeCaptureSources,
  withCaptureSources,
} from '@/src/domain/transaction-intelligence/captureMetadata';
import { syncOutboxRepository } from '@/src/data/repositories/SyncOutboxRepository';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { batchPreparedModels, didAdapterCommit } from '@/src/data/repositories/persistBatch';
import {
  capturingPreparedModels,
  createPreparedRecoveryContext,
  dedupeModelsByIdentity,
  prepareDeferredModelUpdates,
  queueModelDestroyPermanently,
  queueModelMarkAsDeleted,
  queueModelUpdate,
  recoverFailedPreparedModels,
  runWithModelUpdateExpand,
  type DeferredModelUpdate,
  type PreparedRecoveryContext,
} from '@/src/data/repositories/modelUpdateQueue';
import { findWorkplaceSettingsRows } from '@/src/data/repositories/workplaceSettingsRow';
import {
  encodeSyncWrites,
  indexSyncWrites,
  loadSyncWriteRows,
  prepareSettingsWrites,
  syncWriteTargets,
} from '@/src/data/repositories/syncWriteSetBuilder';
import { formatRecordKey } from '@/src/domain/sync/keys';
import type { WorkplaceSettingsUpdater } from '@/src/data/repositories/syncedWorkplaceSettings';
import { preferences } from '@/src/services/preferences';
import { isWorkplacePublishInFlight } from '@/src/data/repositories/workplacePublishLock';
import { SyncError } from '@/src/domain/sync/wire';

export { queueModelDestroyPermanently, queueModelMarkAsDeleted, queueModelUpdate };

declare const accountingWriteSessionBrand: unique symbol;

/** Opaque handle for one atomic accounting write across typed repositories. */
export interface AccountingWriteSession {
  readonly [accountingWriteSessionBrand]: true;
}

interface SessionState {
  operations: (Model | (() => readonly Model[]))[];
  createdAccounts: Account[];
  createdPersonAccounts: PersonAccount[];
  stagedOpenItems: Map<string, OpenItem>;
  peopleJournalDates: Map<JournalId, number>;
  /** Single in-session + durable patch map for persisted open items. */
  openItemPatches: Map<string, { item: OpenItem; patch: Record<string, unknown> }>;
  stagedAllocations: Map<string, SettlementAllocation>;
  inactiveAllocationIds: Set<string>;
  deletedOpenItemIds: Set<string>;
  captureMetadata: Map<JournalId, CaptureMetadataMutation>;
  rebuildIntents: Map<string, BalanceRebuildRequest>;
  workplaceSettingsPatches: Map<WorkplaceId, WorkplaceSettingsUpdater[]>;
  /** Session-owned prepare snapshots; capture binds only around sync prepare windows. */
  recovery: PreparedRecoveryContext;
  /** Set once Watermelon adapter.batch resolves for this session's persist. */
  adapterCommitted: boolean;
  closed: boolean;
}

interface CaptureMetadataMutation {
  workplaceId: WorkplaceId;
  sources: CaptureSourceObservation[];
  hasNonEmailWrite: boolean;
  writers: Map<
    string,
    {
      metadataJson?: string;
      write: (metadataJson: string | undefined) => readonly Model[];
    }
  >;
}

const sessionStates = new WeakMap<AccountingWriteSession, SessionState>();

/**
 * Expand factories with in-memory queued updates so sync preview sees foreign-key
 * changes and later factories see prior writers, without prepareUpdate yet.
 */
function expandPreparedOperations(state: SessionState): {
  operations: Model[];
  deferred: DeferredModelUpdate[];
  emailOnly: Set<JournalId>;
} {
  const { result, deferred } = runWithModelUpdateExpand(() => {
    const operations = state.operations.flatMap(operation =>
      typeof operation === 'function' ? [...operation()] : [operation],
    );
    const emailOnly = new Set<JournalId>();
    for (const [journalId, mutation] of state.captureMetadata) {
      if (!mutation.hasNonEmailWrite && mutation.writers.size) emailOnly.add(journalId);
      for (const writer of mutation.writers.values()) {
        operations.push(...writer.write(withCaptureSources(writer.metadataJson, mutation.sources)));
      }
    }
    return { operations, emailOnly };
  });
  return { operations: result.operations, deferred, emailOnly: result.emailOnly };
}

function modelsForSyncPreview(expanded: {
  operations: readonly Model[];
  deferred: readonly DeferredModelUpdate[];
}): Model[] {
  const models = dedupeModelsByIdentity(expanded.operations);
  const included = new Set(models);
  for (const update of expanded.deferred) {
    if (!included.has(update.model)) {
      models.push(update.model);
      included.add(update.model);
    }
  }
  return models;
}

function getOpenState(session: AccountingWriteSession): SessionState {
  const state = sessionStates.get(session);
  if (!state || state.closed) {
    throw new Error('Accounting write session is not active');
  }
  return state;
}

async function persistSessionOperations(
  state: SessionState,
  linkedWorkplaceIds: ReadonlySet<WorkplaceId>,
  prepareIntents: (() => Model[]) | undefined,
  settingsRows: Awaited<ReturnType<typeof findWorkplaceSettingsRows>>,
): Promise<void> {
  // Capture binds only around sync prepare windows on the session-owned recovery
  // bag. Restore only when adapter.batch has not committed — never rewind after
  // SQLite success (notify/projection failures are post-commit).
  let expanded: ReturnType<typeof expandPreparedOperations> | null = null;
  let adapterCommitted = false;
  let operations: Model[] | null = null;
  let projectedSettings: ReturnType<typeof prepareSettingsWrites>['projectedSettings'] = [];

  try {
    expanded = capturingPreparedModels(state.recovery, () => expandPreparedOperations(state));

    let loaded: Awaited<ReturnType<typeof loadSyncWriteRows>> | null = null;
    let outboxContext: Awaited<ReturnType<typeof syncOutboxRepository.preloadEnqueueContext>> =
      new Map();
    const allTargetsPreview = indexSyncWrites(modelsForSyncPreview(expanded), expanded.emailOnly);
    const publishTargets = new Set([
      ...syncWriteTargets(allTargetsPreview).workplaceIds,
      ...state.workplaceSettingsPatches.keys(),
    ]);
    for (const workplaceId of publishTargets) {
      if (isWorkplacePublishInFlight(workplaceId)) {
        throw new SyncError(
          'publish_in_progress',
          `Workplace "${workplaceId}" cannot be edited while its snapshot is publishing`,
        );
      }
    }
    // Capture is intentionally unbound during these awaits so unrelated prepare
    // helpers cannot join this session's snapshot map.
    if (linkedWorkplaceIds.size > 0) {
      const preview = indexSyncWrites(
        modelsForSyncPreview(expanded),
        expanded.emailOnly,
        linkedWorkplaceIds,
      );
      const settingsTargets = [...state.workplaceSettingsPatches.keys()]
        .filter(workplaceId => linkedWorkplaceIds.has(workplaceId))
        .map(workplaceId => ({
          workplaceId,
          recordKeys: [formatRecordKey('workplace_settings', workplaceId)],
        }));
      const targets = [...syncWriteTargets(preview).targets, ...settingsTargets];
      if (targets.length > 0) {
        [loaded, outboxContext] = await Promise.all([
          loadSyncWriteRows(preview),
          syncOutboxRepository.preloadEnqueueContext(targets),
        ]);
      }
    }

    const settings = capturingPreparedModels(state.recovery, () => {
      operations = prepareDeferredModelUpdates(expanded!.operations, expanded!.deferred);
      const prepared = prepareSettingsWrites(
        state.workplaceSettingsPatches,
        settingsRows,
        operations,
      );
      operations.push(...prepared.operations);
      if (prepareIntents) operations.push(...prepareIntents());
      if (loaded) {
        const syncedWrites = encodeSyncWrites(
          indexSyncWrites(operations, expanded!.emailOnly, linkedWorkplaceIds, {
            updatedWorkplaces: prepared.updatedWorkplaces,
            settingsOnlyOps: prepared.settingsOnlyOps,
          }),
          loaded,
        );
        if (syncedWrites.length > 0) {
          operations.push(
            ...syncOutboxRepository
              .prepareEnqueueBatchSync(syncedWrites, outboxContext)
              .operations(),
          );
        }
      }
      return prepared;
    });
    projectedSettings = settings.projectedSettings;

    const batch = await batchPreparedModels(operations ?? [], () => {
      // Mark before Database.batch cache/notify so any post-commit throw still
      // sees session-owned durability even when the error value cannot be tagged.
      adapterCommitted = true;
      state.adapterCommitted = true;
    });
    adapterCommitted = batch.adapterCommitted;
    state.adapterCommitted = adapterCommitted;
    for (const { workplaceId, settings: projected } of projectedSettings) {
      preferences.workplace.projectSyncedSettings(workplaceId, projected);
    }
  } catch (error) {
    const committed = adapterCommitted || state.adapterCommitted || didAdapterCommit(error);
    if (committed) {
      state.adapterCommitted = true;
    } else {
      // Prefer final ops; on pre-load / expand failure fall back to expanded ops so
      // staged prepares are abandoned even when `operations` was never assigned.
      recoverFailedPreparedModels(
        state.recovery,
        expanded?.deferred ?? [],
        operations ?? expanded?.operations,
      );
    }
    throw error;
  }
}

/**
 * Runs typed repository operations in one WatermelonDB writer. Repositories stage
 * deferred model-operation factories so preparation happens synchronously just
 * before the single batch. Book rows and outbox rows always share one `database.batch`
 * (one SQLite exclusive transaction); adapter chunking is intentionally unavailable.
 * If the callback rejects before expand, no model updates are prepared.
 */
export async function runAccountingWriteSession<T>(
  work: (session: AccountingWriteSession) => Promise<T>,
): Promise<T> {
  return database.write(async () => {
    const session = Object.freeze({}) as AccountingWriteSession;
    const state: SessionState = {
      operations: [],
      createdAccounts: [],
      createdPersonAccounts: [],
      stagedOpenItems: new Map(),
      peopleJournalDates: new Map(),
      openItemPatches: new Map(),
      stagedAllocations: new Map(),
      inactiveAllocationIds: new Set(),
      deletedOpenItemIds: new Set(),
      captureMetadata: new Map(),
      rebuildIntents: new Map(),
      workplaceSettingsPatches: new Map(),
      recovery: createPreparedRecoveryContext(),
      adapterCommitted: false,
      closed: false,
    };
    sessionStates.set(session, state);

    let reachedPersist = false;
    try {
      const result = await work(session);
      const [linkedWorkplaceIds, prepareIntents, settingsRows] = await Promise.all([
        workplaceSyncStateRepository.listOutboxCaptureWorkplaceIds(),
        state.rebuildIntents.size
          ? balanceRebuildIntentRepository.prepareUpserts([...state.rebuildIntents.values()])
          : Promise.resolve(undefined),
        findWorkplaceSettingsRows([...state.workplaceSettingsPatches.keys()]),
      ]);
      reachedPersist = true;
      await persistSessionOperations(state, linkedWorkplaceIds, prepareIntents, settingsRows);
      return result;
    } catch (error) {
      // Persist recovers its own prepare windows (and refuses to rewind after adapter
      // commit). Only abandon eagerly staged models when persist never ran.
      if (!reachedPersist && !state.adapterCommitted && !didAdapterCommit(error)) {
        const staged = state.operations.flatMap(operation =>
          typeof operation === 'function' ? [] : [operation],
        );
        recoverFailedPreparedModels(state.recovery, [], staged);
      }
      throw error;
    } finally {
      state.closed = true;
      sessionStates.delete(session);
    }
  });
}

export function stagePeopleJournalDate(
  session: AccountingWriteSession,
  journalId: JournalId,
  date: number,
) {
  getOpenState(session).peopleJournalDates.set(journalId, date);
}
export function getStagedPeopleJournalDate(session: AccountingWriteSession, journalId: JournalId) {
  return getOpenState(session).peopleJournalDates.get(journalId);
}

export function stageOpenItem(session: AccountingWriteSession, item: OpenItem): void {
  getOpenState(session).stagedOpenItems.set(item.id, item);
}
/**
 * Stage an open-item field patch for both in-session integrity reads and the
 * durable batch write. Callers must not maintain a second override map.
 */
export function stageOpenItemUpdate(
  session: AccountingWriteSession,
  item: OpenItem,
  patch: Record<string, unknown>,
): void {
  const state = getOpenState(session);
  const staged = state.stagedOpenItems.get(item.id);
  if (staged) {
    Object.assign(staged, patch);
    return;
  }
  const current = state.openItemPatches.get(item.id);
  state.openItemPatches.set(item.id, { item, patch: { ...current?.patch, ...patch } });
  if (!current) {
    state.operations.push(() => {
      const update = state.openItemPatches.get(item.id);
      return update
        ? [queueModelUpdate(update.item, record => Object.assign(record, update.patch))]
        : [];
    });
  }
}
export function stageSettlementAllocation(
  session: AccountingWriteSession,
  row: SettlementAllocation,
): void {
  getOpenState(session).stagedAllocations.set(row.id, row);
}
export function stageOpenItemDeletion(
  session: AccountingWriteSession,
  ids: readonly string[],
  deletedAt: Date,
): void {
  const state = getOpenState(session);
  for (const id of ids) {
    state.deletedOpenItemIds.add(id);
    const staged = state.stagedOpenItems.get(id);
    if (staged) {
      staged.deletedAt = deletedAt;
      staged.updatedAt = deletedAt;
    }
  }
}
export function stageAllocationDeactivation(
  session: AccountingWriteSession,
  ids: readonly string[],
  updatedAt: Date,
): void {
  const state = getOpenState(session);
  for (const id of ids) {
    state.inactiveAllocationIds.add(id);
    const staged = state.stagedAllocations.get(id);
    if (staged) {
      staged.isActive = false;
      staged.updatedAt = updatedAt;
    }
  }
}
export function getSessionOpenItems(session: AccountingWriteSession): readonly OpenItem[] {
  const s = getOpenState(session);
  return [...s.stagedOpenItems.values()].filter(
    row => !row.deletedAt && !s.deletedOpenItemIds.has(row.id),
  );
}
export function getSessionOpenItemPatches(
  session: AccountingWriteSession,
): ReadonlyMap<string, { item: OpenItem; patch: Record<string, unknown> }> {
  return getOpenState(session).openItemPatches;
}
export function getSessionAllocations(
  session: AccountingWriteSession,
): readonly SettlementAllocation[] {
  const s = getOpenState(session);
  return [...s.stagedAllocations.values()].filter(
    row => row.isActive && !s.inactiveAllocationIds.has(row.id),
  );
}
export function getSessionInactiveAllocationIds(
  session: AccountingWriteSession,
): ReadonlySet<string> {
  return getOpenState(session).inactiveAllocationIds;
}
export function getSessionDeletedOpenItemIds(session: AccountingWriteSession): ReadonlySet<string> {
  return getOpenState(session).deletedOpenItemIds;
}

/** Stage durable projection work in the same batch as the accounting mutation. */
export function stageBalanceRebuildIntents(
  session: AccountingWriteSession,
  workplaceId: WorkplaceId,
  accountIds: Iterable<AccountId>,
  fromDate: number,
  peopleSettlementJournalDate?: number,
): void {
  const state = getOpenState(session);
  for (const accountId of accountIds) {
    const key = balanceRebuildKey(workplaceId, accountId);
    const current = state.rebuildIntents.get(key);
    if (!current)
      state.rebuildIntents.set(key, {
        workplaceId,
        accountId,
        fromDate,
        peopleSettlementJournalDate,
      });
    else {
      current.fromDate = Math.min(current.fromDate, fromDate);
      if (peopleSettlementJournalDate !== undefined)
        current.peopleSettlementJournalDate = Math.max(
          current.peopleSettlementJournalDate ?? peopleSettlementJournalDate,
          peopleSettlementJournalDate,
        );
    }
  }
}

function captureMutationFor(
  session: AccountingWriteSession,
  workplaceId: WorkplaceId,
  journalId: JournalId,
): CaptureMetadataMutation {
  const state = getOpenState(session);
  let mutation = state.captureMetadata.get(journalId);
  if (!mutation) {
    mutation = { workplaceId, sources: [], hasNonEmailWrite: false, writers: new Map() };
    state.captureMetadata.set(journalId, mutation);
  }
  if (mutation.workplaceId !== workplaceId)
    throw new Error('Journal capture metadata Workplace mismatch');
  return mutation;
}

/** The accounting session owns one source accumulator and metadata writer set per journal. */
export function addJournalCaptureSources(
  session: AccountingWriteSession,
  workplaceId: WorkplaceId,
  journalId: JournalId,
  sources: readonly CaptureSourceObservation[],
): void {
  const mutation = captureMutationFor(session, workplaceId, journalId);
  if (sources.some(source => source.channel !== 'email')) {
    mutation.hasNonEmailWrite = true;
  }
  mutation.sources = mergeCaptureSources(mutation.sources, sources);
}

export function hasJournalCaptureMetadataWrite(
  session: AccountingWriteSession,
  workplaceId: WorkplaceId,
  journalId: JournalId,
): boolean {
  const mutation = getOpenState(session).captureMetadata.get(journalId);
  if (!mutation) return false;
  if (mutation.workplaceId !== workplaceId)
    throw new Error('Journal capture metadata Workplace mismatch');
  return mutation.writers.size > 0;
}

export function stageJournalCaptureMetadataWrite(
  session: AccountingWriteSession,
  workplaceId: WorkplaceId,
  journalId: JournalId,
  writerKey: string,
  metadataJson: string | undefined,
  writer: (metadataJson: string | undefined) => readonly Model[],
  options?: { syncEligible?: boolean },
): void {
  const mutation = captureMutationFor(session, workplaceId, journalId);
  if (options?.syncEligible !== false) {
    mutation.hasNonEmailWrite = true;
  }
  mutation.writers.set(writerKey, {
    metadataJson,
    write: writer,
  });
}

/** Stages an allowlisted workplace_settings update + outbox action in the same batch. */
export function stageWorkplaceSettingsPatch(
  session: AccountingWriteSession,
  workplaceId: WorkplaceId,
  updater: WorkplaceSettingsUpdater,
): void {
  const patches = getOpenState(session).workplaceSettingsPatches;
  const existing = patches.get(workplaceId);
  if (existing) existing.push(updater);
  else patches.set(workplaceId, [updater]);
}

/** @internal Called by account persistence after preparing account rows. */
export function stageAccountCreation(
  session: AccountingWriteSession,
  account: Account,
  operations: readonly Model[],
): void {
  const state = getOpenState(session);
  if (state.createdAccounts.some(created => created.id === account.id)) {
    throw new Error(`Account ${account.id} was staged more than once`);
  }
  state.createdAccounts.push(account);
  state.operations.push(...operations);
}

/** @internal Stages model operations for synchronous preparation at session flush. */
export function stageModelWrite(
  session: AccountingWriteSession,
  operations: readonly Model[] | (() => readonly Model[]),
): void {
  const state = getOpenState(session);
  if (typeof operations === 'function') state.operations.push(operations);
  else state.operations.push(...operations);
}

/** @internal Includes not-yet-committed accounts when validating a journal. */
export function getStagedAccounts(
  session: AccountingWriteSession,
  workplaceId: WorkplaceId,
  accountIds?: ReadonlySet<AccountId>,
): readonly Account[] {
  return getOpenState(session).createdAccounts.filter(
    account => account.workplaceId === workplaceId && (!accountIds || accountIds.has(account.id)),
  );
}

/** @internal Tracks not-yet-committed PersonAccount links staged in this session. */
export function stagePersonAccountCreation(
  session: AccountingWriteSession,
  link: PersonAccount,
  operations: readonly Model[],
): void {
  const state = getOpenState(session);
  if (state.createdPersonAccounts.some(created => created.accountId === link.accountId)) {
    throw new Error(`Account ${link.accountId} was already staged for a person in this session`);
  }
  state.createdPersonAccounts.push(link);
  state.operations.push(...operations);
}

/** @internal Includes not-yet-committed PersonAccount links during journal integrity sync. */
export function getStagedPersonAccounts(
  session: AccountingWriteSession,
  workplaceId: WorkplaceId,
): readonly PersonAccount[] {
  return getOpenState(session).createdPersonAccounts.filter(
    link => link.workplaceId === workplaceId,
  );
}
