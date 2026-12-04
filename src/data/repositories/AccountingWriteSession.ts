import { database } from '@/src/data/database/Database';
import Account from '@/src/data/models/Account';
import AccountMatcher from '@/src/data/models/AccountMatcher';
import AccountMetadata from '@/src/data/models/AccountMetadata';
import Budget from '@/src/data/models/Budget';
import BudgetScope from '@/src/data/models/BudgetScope';
import Journal from '@/src/data/models/Journal';
import Person from '@/src/data/models/Person';
import PersonAccount from '@/src/data/models/PersonAccount';
import PlannedPayment from '@/src/data/models/PlannedPayment';
import OpenItem from '@/src/data/models/OpenItem';
import SettlementAllocation from '@/src/data/models/SettlementAllocation';
import TransactionInboxRecord from '@/src/data/models/TransactionInboxRecord';
import { AccountId, JournalId, PlannedPaymentId, WorkplaceId } from '@/src/types/ids';
import type { Model } from '@nozbe/watermelondb';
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
import {
  buildJournalOutboxInputsByWorkplaceSync,
  preloadJournalOutboxJournals,
  type JournalSyncIntent,
} from '@/src/data/repositories/journal/journalOutbox';
import {
  buildAccountOutboxInputsByWorkplaceSync,
  preloadAccountOutboxData,
  type AccountSyncIntent,
} from '@/src/data/repositories/account/accountOutbox';
import {
  buildAccountMatcherOutboxInputsByWorkplaceSync,
  type AccountMatcherSyncIntent,
} from '@/src/data/repositories/accountMatcherOutbox';
import {
  buildBudgetOutboxInputsByWorkplaceSync,
  preloadBudgetOutboxData,
  type BudgetSyncIntent,
} from '@/src/data/repositories/budget/budgetOutbox';
import {
  buildPersonOutboxInputsByWorkplaceSync,
  type PersonSyncIntent,
} from '@/src/data/repositories/people/personOutbox';
import {
  buildPlannedPaymentOutboxInputsByWorkplaceSync,
  type PlannedPaymentSyncIntent,
} from '@/src/data/repositories/plannedPaymentOutbox';
import { buildInboxRecordOutboxInputsByWorkplaceSync } from '@/src/data/repositories/transactionInbox/inboxOutbox';
import { prepareOutboxBatchesByWorkplaceSync } from '@/src/data/repositories/syncOutboxBatch';
import {
  syncOutboxRepository,
  type EnqueueSyncOutboxActionInput,
} from '@/src/data/repositories/SyncOutboxRepository';
import {
  parseWorkplaceSettingsRow,
  workplaceSettingsRepository,
  type WorkplaceSettingsUpdater,
} from '@/src/data/repositories/WorkplaceSettingsRepository';
import { preferences } from '@/src/services/preferences';
import { serializeSyncAuditEvent } from '@/src/services/sync/journalSyncPayload';
import {
  buildWorkplaceSettingsOutboxInput,
  normalizeSyncedWorkplaceSettings,
  sanitizeSyncedWorkplaceSettings,
  type SyncedWorkplaceSettings,
} from '@/src/services/sync/workplaceSettingsSyncPayload';

declare const accountingWriteSessionBrand: unique symbol;

/** Opaque handle for one atomic accounting write across typed repositories. */
export interface AccountingWriteSession {
  readonly [accountingWriteSessionBrand]: true;
}

interface SessionState {
  operations: (Model | (() => readonly Model[]))[];
  syncOutboxPreloadTargets: SyncOutboxPreloadTarget[];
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
  accountSyncIntents: AccountSyncIntent[];
  accountMatcherSyncIntents: AccountMatcherSyncIntent[];
  budgetSyncIntents: BudgetSyncIntent[];
  personSyncIntents: PersonSyncIntent[];
  plannedPaymentSyncIntents: PlannedPaymentSyncIntent[];
  journalSyncIntents: JournalSyncIntent[];
  workplaceSettingsPatches: Map<WorkplaceId, WorkplaceSettingsUpdater[]>;
  closed: boolean;
}

interface SyncOutboxPreloadTarget {
  workplaceId: WorkplaceId;
  journalIds?: readonly JournalId[];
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

function getOpenState(session: AccountingWriteSession): SessionState {
  const state = sessionStates.get(session);
  if (!state || state.closed) {
    throw new Error('Accounting write session is not active');
  }
  return state;
}

function collectPreloadTargets(
  state: SessionState,
  eagerOperations: readonly Model[],
): {
  workplaceIds: WorkplaceId[];
  journalIdsByWorkplace: Map<WorkplaceId, Set<JournalId>>;
  emailOnlyCaptureJournalIds: Set<JournalId>;
} {
  const workplaceIds = new Set<WorkplaceId>();
  const journalIdsByWorkplace = new Map<WorkplaceId, Set<JournalId>>();
  const emailOnlyCaptureJournalIds = new Set<JournalId>();

  const addJournalId = (workplaceId: WorkplaceId, journalId: JournalId) => {
    workplaceIds.add(workplaceId);
    let ids = journalIdsByWorkplace.get(workplaceId);
    if (!ids) {
      ids = new Set();
      journalIdsByWorkplace.set(workplaceId, ids);
    }
    ids.add(journalId);
  };

  for (const target of state.syncOutboxPreloadTargets) {
    workplaceIds.add(target.workplaceId);
    for (const journalId of target.journalIds ?? []) {
      addJournalId(target.workplaceId, journalId);
    }
  }

  for (const intent of state.accountSyncIntents) {
    workplaceIds.add(intent.workplaceId);
  }
  for (const intent of state.accountMatcherSyncIntents) {
    workplaceIds.add(intent.workplaceId);
  }
  for (const intent of state.budgetSyncIntents) {
    workplaceIds.add(intent.workplaceId);
  }
  for (const intent of state.personSyncIntents) {
    workplaceIds.add(intent.workplaceId);
  }
  for (const intent of state.plannedPaymentSyncIntents) {
    workplaceIds.add(intent.workplaceId);
  }
  for (const workplaceId of state.workplaceSettingsPatches.keys()) {
    workplaceIds.add(workplaceId);
  }
  for (const intent of state.journalSyncIntents) {
    workplaceIds.add(intent.workplaceId);
    switch (intent.kind) {
      case 'journal.upsert':
        addJournalId(intent.workplaceId, intent.journalId);
        break;
      case 'journal.reverse':
        addJournalId(intent.workplaceId, intent.originalJournalId);
        addJournalId(intent.workplaceId, intent.reversingJournalId);
        break;
      case 'journal.merge':
        addJournalId(intent.workplaceId, intent.mergedJournalId);
        for (const id of intent.sourceJournalIds) addJournalId(intent.workplaceId, id);
        break;
      case 'journal.plan_attach':
        addJournalId(intent.workplaceId, intent.captureJournalId);
        addJournalId(intent.workplaceId, intent.retiredPlannedJournalId);
        break;
      case 'journal.undo_plan_attach':
        addJournalId(intent.workplaceId, intent.captureJournalId);
        addJournalId(intent.workplaceId, intent.restoredPlannedJournalId);
        break;
      case 'journal.delete':
      case 'journal.recover':
      case 'journal.status_update':
        for (const id of intent.journalIds) addJournalId(intent.workplaceId, id);
        break;
      case 'planned_payment.occurrence_settle':
        if (intent.journalId) addJournalId(intent.workplaceId, intent.journalId);
        if (intent.retiredPlannedJournalId) {
          addJournalId(intent.workplaceId, intent.retiredPlannedJournalId);
        }
        for (const id of intent.skippedJournalIds ?? []) addJournalId(intent.workplaceId, id);
        break;
    }
  }
  for (const [journalId, mutation] of state.captureMetadata) {
    if (!mutation.hasNonEmailWrite && mutation.writers.size > 0) {
      emailOnlyCaptureJournalIds.add(journalId);
    } else if (mutation.hasNonEmailWrite) {
      addJournalId(mutation.workplaceId, journalId);
    }
  }
  for (const model of eagerOperations) {
    if (
      model instanceof Account ||
      model instanceof AccountMatcher ||
      model instanceof AccountMetadata ||
      model instanceof Budget ||
      model instanceof BudgetScope ||
      model instanceof Person ||
      model instanceof PersonAccount ||
      model instanceof PlannedPayment
    ) {
      workplaceIds.add(model.workplaceId);
    } else if (model instanceof Journal) {
      addJournalId(model.workplaceId, model.id);
    } else if (model instanceof OpenItem) {
      addJournalId(model.workplaceId, model.originatingJournalId);
    } else if (model instanceof SettlementAllocation) {
      addJournalId(model.workplaceId, model.settlementJournalId);
    } else if (model instanceof TransactionInboxRecord && model.channel !== 'email') {
      workplaceIds.add(model.workplaceId);
      if (model.linkedJournalId) {
        addJournalId(model.workplaceId, model.linkedJournalId);
      }
    }
  }
  for (const { item } of state.openItemPatches.values()) {
    addJournalId(item.workplaceId, item.originatingJournalId);
  }
  for (const item of state.stagedOpenItems.values()) {
    addJournalId(item.workplaceId, item.originatingJournalId);
  }
  for (const allocation of state.stagedAllocations.values()) {
    addJournalId(allocation.workplaceId, allocation.settlementJournalId);
  }

  return {
    workplaceIds: [...workplaceIds],
    journalIdsByWorkplace,
    emailOnlyCaptureJournalIds,
  };
}

/**
 * Runs typed repository operations in one WatermelonDB writer. Repositories stage
 * deferred model-operation factories so preparation happens synchronously just
 * before the single batch. If the callback rejects, no model updates are prepared.
 */
export async function runAccountingWriteSession<T>(
  work: (session: AccountingWriteSession) => Promise<T>,
): Promise<T> {
  return database.write(async () => {
    const session = Object.freeze({}) as AccountingWriteSession;
    const state: SessionState = {
      operations: [],
      syncOutboxPreloadTargets: [],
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
      accountSyncIntents: [],
      accountMatcherSyncIntents: [],
      budgetSyncIntents: [],
      personSyncIntents: [],
      plannedPaymentSyncIntents: [],
      journalSyncIntents: [],
      workplaceSettingsPatches: new Map(),
      closed: false,
    };
    sessionStates.set(session, state);

    try {
      const result = await work(session);
      const eagerOperations = state.operations.filter(
        (operation): operation is Model => typeof operation !== 'function',
      );
      const { workplaceIds, journalIdsByWorkplace, emailOnlyCaptureJournalIds } =
        collectPreloadTargets(state, eagerOperations);

      const settingsWorkplaceIds = [...state.workplaceSettingsPatches.keys()];
      const [
        prepareIntents,
        preloadedAccountsByWorkplace,
        preloadedBudgetsByWorkplace,
        preloadedJournalsByWorkplace,
        preloadedSettingsByWorkplace,
        outboxContext,
      ] = await Promise.all([
        state.rebuildIntents.size
          ? balanceRebuildIntentRepository.prepareUpserts([...state.rebuildIntents.values()])
          : Promise.resolve(undefined),
        workplaceIds.length > 0
          ? preloadAccountOutboxData({
              intents: state.accountSyncIntents,
              eagerOperations,
            })
          : Promise.resolve(new Map()),
        workplaceIds.length > 0
          ? preloadBudgetOutboxData({
              intents: state.budgetSyncIntents,
              eagerOperations,
            })
          : Promise.resolve(new Map()),
        journalIdsByWorkplace.size > 0
          ? preloadJournalOutboxJournals(journalIdsByWorkplace)
          : Promise.resolve(new Map()),
        settingsWorkplaceIds.length > 0
          ? workplaceSettingsRepository.findRowsByWorkplaceIds(settingsWorkplaceIds)
          : Promise.resolve(new Map()),
        workplaceIds.length > 0
          ? syncOutboxRepository.preloadEnqueueContext(workplaceIds)
          : Promise.resolve(new Map()),
      ]);

      // All async reads have settled. From here through database.batch(), model
      // preparation and outbox serialization run synchronously without awaiting.
      const operations = state.operations.flatMap(operation =>
        typeof operation === 'function' ? operation() : [operation],
      );
      for (const mutation of state.captureMetadata.values()) {
        for (const writer of mutation.writers.values()) {
          operations.push(
            ...writer.write(withCaptureSources(writer.metadataJson, mutation.sources)),
          );
        }
      }
      const { inputsByWorkplace: personInputs, claimedAccountIds: personClaimedAccountIds } =
        buildPersonOutboxInputsByWorkplaceSync({
          intents: state.personSyncIntents,
          operations,
        });
      const {
        inputsByWorkplace: accountInputs,
        claimedJournalIds: accountClaimedJournalIds,
        claimedPlannedPaymentIds: accountClaimedPlannedPaymentIds,
        claimedBudgetIds: accountClaimedBudgetIds,
        claimedAccountMatcherIds: accountClaimedAccountMatcherIds,
      } = buildAccountOutboxInputsByWorkplaceSync({
        intents: state.accountSyncIntents,
        operations,
        preloadedByWorkplace: preloadedAccountsByWorkplace,
        outboxContextByWorkplace: outboxContext,
        claimedAccountIds: personClaimedAccountIds,
      });
      const accountMatcherInputs = buildAccountMatcherOutboxInputsByWorkplaceSync({
        intents: state.accountMatcherSyncIntents,
        operations,
        claimedAccountMatcherIds: accountClaimedAccountMatcherIds,
      });
      const budgetInputs = buildBudgetOutboxInputsByWorkplaceSync({
        intents: state.budgetSyncIntents,
        operations,
        preloadedByWorkplace: preloadedBudgetsByWorkplace,
        claimedBudgetIds: accountClaimedBudgetIds,
      });
      const claimedPlannedPaymentIds = new Set<PlannedPaymentId>(accountClaimedPlannedPaymentIds);
      for (const intent of state.journalSyncIntents) {
        if (intent.kind === 'planned_payment.occurrence_settle') {
          claimedPlannedPaymentIds.add(intent.plannedPaymentId);
        }
      }
      const {
        inputsByWorkplace: plannedPaymentInputs,
        bundledDeletedJournalIds: plannedPaymentBundledDeletedJournalIds,
      } = buildPlannedPaymentOutboxInputsByWorkplaceSync({
        intents: state.plannedPaymentSyncIntents,
        operations,
        claimedPlannedPaymentIds,
      });
      const claimedJournalIds = new Set<JournalId>([
        ...accountClaimedJournalIds,
        ...plannedPaymentBundledDeletedJournalIds,
      ]);
      const journalInputs = buildJournalOutboxInputsByWorkplaceSync({
        intents: state.journalSyncIntents,
        operations,
        emailOnlyCaptureJournalIds,
        claimedJournalIds,
        preloadedJournalsByWorkplace,
      });
      const claimedInboxRecordIds = new Set<string>();
      for (const inputs of journalInputs.values()) {
        for (const input of inputs) {
          for (const key of input.aggregateKeys ?? []) {
            if (key.startsWith('inbox_record:')) {
              claimedInboxRecordIds.add(key.slice('inbox_record:'.length));
            }
          }
          const payload = input.payload as { inboxRecords?: readonly { id: string }[] } | null;
          for (const row of payload?.inboxRecords ?? []) {
            claimedInboxRecordIds.add(row.id);
          }
        }
      }
      const inboxRecordInputs = buildInboxRecordOutboxInputsByWorkplaceSync({
        operations,
        claimedInboxRecordIds,
      });
      const combinedInputs = new Map<WorkplaceId, EnqueueSyncOutboxActionInput[]>();
      for (const [workplaceId, inputs] of accountInputs) {
        combinedInputs.set(workplaceId, [...inputs]);
      }
      for (const [workplaceId, inputs] of accountMatcherInputs) {
        combinedInputs.set(workplaceId, [...(combinedInputs.get(workplaceId) ?? []), ...inputs]);
      }
      for (const [workplaceId, inputs] of budgetInputs) {
        combinedInputs.set(workplaceId, [...(combinedInputs.get(workplaceId) ?? []), ...inputs]);
      }
      for (const [workplaceId, inputs] of personInputs) {
        combinedInputs.set(workplaceId, [...(combinedInputs.get(workplaceId) ?? []), ...inputs]);
      }
      for (const [workplaceId, inputs] of plannedPaymentInputs) {
        combinedInputs.set(workplaceId, [...(combinedInputs.get(workplaceId) ?? []), ...inputs]);
      }
      for (const [workplaceId, inputs] of journalInputs) {
        combinedInputs.set(workplaceId, [...(combinedInputs.get(workplaceId) ?? []), ...inputs]);
      }
      for (const [workplaceId, inputs] of inboxRecordInputs) {
        combinedInputs.set(workplaceId, [...(combinedInputs.get(workplaceId) ?? []), ...inputs]);
      }
      const projectedSettings: {
        workplaceId: WorkplaceId;
        settings: SyncedWorkplaceSettings;
      }[] = [];
      for (const [workplaceId, updaters] of state.workplaceSettingsPatches) {
        const existingRow = preloadedSettingsByWorkplace.get(workplaceId);
        let current = parseWorkplaceSettingsRow(
          existingRow,
          preferences.workplace.getSnapshot(workplaceId),
        );
        const previous = current;
        let mutated = false;
        for (const updater of updaters) {
          const patch = typeof updater === 'function' ? updater(current) : updater;
          if (!patch) continue;
          current = normalizeSyncedWorkplaceSettings({
            ...current,
            ...sanitizeSyncedWorkplaceSettings(patch),
          });
          mutated = true;
        }
        const serialized = JSON.stringify(current);
        if (!mutated || (existingRow && existingRow.settingsJson === serialized)) continue;
        const auditLog = workplaceSettingsRepository.prepareSettingsAuditLog(
          workplaceId,
          previous,
          current,
          !existingRow,
        );
        operations.push(
          workplaceSettingsRepository.prepareUpsertSync(workplaceId, existingRow, current),
          auditLog,
        );
        combinedInputs.set(workplaceId, [
          ...(combinedInputs.get(workplaceId) ?? []),
          buildWorkplaceSettingsOutboxInput(workplaceId, current, {
            auditEvents: [serializeSyncAuditEvent(auditLog)],
          }),
        ]);
        projectedSettings.push({ workplaceId, settings: current });
      }
      if (prepareIntents) operations.push(...prepareIntents());
      operations.push(...prepareOutboxBatchesByWorkplaceSync(combinedInputs, outboxContext));
      if (operations.length) await database.batch(...operations);
      for (const { workplaceId, settings } of projectedSettings) {
        preferences.workplace.projectSyncedSettings(workplaceId, settings);
      }
      return result;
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
        ? [update.item.prepareUpdate(record => Object.assign(record, update.patch))]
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

/** @internal Stages a durable account sync outbox intent for flush with this session's batch. */
export function stageAccountSyncIntent(
  session: AccountingWriteSession,
  intent: AccountSyncIntent,
): void {
  getOpenState(session).accountSyncIntents.push(intent);
}

export function stageAccountMatcherSyncIntent(
  session: AccountingWriteSession,
  intent: AccountMatcherSyncIntent,
): void {
  getOpenState(session).accountMatcherSyncIntents.push(intent);
}

export function stageBudgetSyncIntent(
  session: AccountingWriteSession,
  intent: BudgetSyncIntent,
): void {
  getOpenState(session).budgetSyncIntents.push(intent);
}

export function stagePersonSyncIntent(
  session: AccountingWriteSession,
  intent: PersonSyncIntent,
): void {
  getOpenState(session).personSyncIntents.push(intent);
}

export function stagePlannedPaymentSyncIntent(
  session: AccountingWriteSession,
  intent: PlannedPaymentSyncIntent,
): void {
  getOpenState(session).plannedPaymentSyncIntents.push(intent);
}

/** @internal Stages a durable journal sync outbox intent for flush with this session's batch. */
export function stageJournalSyncIntent(
  session: AccountingWriteSession,
  intent: JournalSyncIntent,
): void {
  getOpenState(session).journalSyncIntents.push(intent);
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
  syncOutboxPreloadTargets: readonly SyncOutboxPreloadTarget[] = [],
): void {
  const state = getOpenState(session);
  state.syncOutboxPreloadTargets.push(...syncOutboxPreloadTargets);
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
