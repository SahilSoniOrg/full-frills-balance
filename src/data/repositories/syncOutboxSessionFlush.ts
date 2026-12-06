import Account from '@/src/data/models/Account';
import AccountMatcher from '@/src/data/models/AccountMatcher';
import AccountMetadata from '@/src/data/models/AccountMetadata';
import AuditLog from '@/src/data/models/AuditLog';
import Budget from '@/src/data/models/Budget';
import BudgetScope from '@/src/data/models/BudgetScope';
import Journal from '@/src/data/models/Journal';
import OpenItem from '@/src/data/models/OpenItem';
import Person from '@/src/data/models/Person';
import PersonAccount from '@/src/data/models/PersonAccount';
import PlannedPayment from '@/src/data/models/PlannedPayment';
import SettlementAllocation from '@/src/data/models/SettlementAllocation';
import TransactionInboxRecord from '@/src/data/models/TransactionInboxRecord';
import Workplace from '@/src/data/models/Workplace';
import {
  buildAccountOutboxInputsByWorkplaceSync,
  preloadAccountOutboxData,
  type AccountOutboxPreloadWorkplace,
  type AccountSyncIntent,
} from '@/src/data/repositories/account/accountOutbox';
import {
  buildAccountMatcherOutboxInputsByWorkplaceSync,
  type AccountMatcherSyncIntent,
} from '@/src/data/repositories/accountMatcherOutbox';
import {
  buildBudgetOutboxInputsByWorkplaceSync,
  preloadBudgetOutboxData,
  type BudgetOutboxPreloadWorkplace,
  type BudgetSyncIntent,
} from '@/src/data/repositories/budget/budgetOutbox';
import {
  buildJournalOutboxInputsByWorkplaceSync,
  preloadJournalOutboxJournals,
  type JournalSyncIntent,
} from '@/src/data/repositories/journal/journalOutbox';
import { journalIdsFromSyncIntent } from '@/src/data/repositories/journal/journalOutboxNormalization';
import {
  buildPersonOutboxInputsByWorkplaceSync,
  type PersonSyncIntent,
} from '@/src/data/repositories/people/personOutbox';
import {
  buildPlannedPaymentOutboxInputsByWorkplaceSync,
  type PlannedPaymentSyncIntent,
} from '@/src/data/repositories/plannedPaymentOutbox';
import { prepareOutboxBatchesByWorkplaceSync } from '@/src/data/repositories/syncOutboxBatch';
import {
  syncOutboxRepository,
  type EnqueueSyncOutboxActionInput,
  type SyncOutboxWorkplaceContext,
} from '@/src/data/repositories/SyncOutboxRepository';
import { buildInboxRecordOutboxInputsByWorkplaceSync } from '@/src/data/repositories/transactionInbox/inboxOutbox';
import {
  parseWorkplaceSettingsRow,
  workplaceSettingsRepository,
  type WorkplaceSettingsUpdater,
} from '@/src/data/repositories/WorkplaceSettingsRepository';
import type WorkplaceSettings from '@/src/data/models/WorkplaceSettings';
import { preferences } from '@/src/services/preferences';
import { serializeSyncAuditEvent } from '@/src/services/sync/journalSyncPayload';
import { formatSyncAggregateKey } from '@/src/services/sync/outboxContracts';
import { AuditAction } from '@/src/types/enums';
import {
  serializeSyncWorkplace,
  type SyncWorkplaceUpdatePayload,
} from '@/src/services/sync/workplaceSyncPayload';
import {
  buildWorkplaceSettingsOutboxInput,
  normalizeSyncedWorkplaceSettings,
  sanitizeSyncedWorkplaceSettings,
  type SyncedWorkplaceSettings,
} from '@/src/services/sync/workplaceSettingsSyncPayload';
import type { JournalId, PlannedPaymentId, WorkplaceId } from '@/src/types/ids';
import type { Model } from '@nozbe/watermelondb';

export interface SyncOutboxPreloadTarget {
  workplaceId: WorkplaceId;
  journalIds?: readonly JournalId[];
}

export interface SessionSyncState {
  preloadTargets: SyncOutboxPreloadTarget[];
  accountIntents: AccountSyncIntent[];
  accountMatcherIntents: AccountMatcherSyncIntent[];
  budgetIntents: BudgetSyncIntent[];
  personIntents: PersonSyncIntent[];
  plannedPaymentIntents: PlannedPaymentSyncIntent[];
  journalIntents: JournalSyncIntent[];
  workplaceSettingsPatches: Map<WorkplaceId, WorkplaceSettingsUpdater[]>;
}

interface PreloadedSessionSyncData {
  emailOnlyCaptureJournalIds: Set<JournalId>;
  accountsByWorkplace: Map<WorkplaceId, AccountOutboxPreloadWorkplace>;
  budgetsByWorkplace: Map<WorkplaceId, BudgetOutboxPreloadWorkplace>;
  journalsByWorkplace: Map<WorkplaceId, Map<JournalId, Journal>>;
  settingsByWorkplace: Map<WorkplaceId, WorkplaceSettings>;
  outboxContext: Map<WorkplaceId, SyncOutboxWorkplaceContext>;
}

interface SessionSyncFlushResult {
  operations: Model[];
  projectedSettings: { workplaceId: WorkplaceId; settings: SyncedWorkplaceSettings }[];
}

export function createSessionSyncState(): SessionSyncState {
  return {
    preloadTargets: [],
    accountIntents: [],
    accountMatcherIntents: [],
    budgetIntents: [],
    personIntents: [],
    plannedPaymentIntents: [],
    journalIntents: [],
    workplaceSettingsPatches: new Map(),
  };
}

function appendWorkplaceUpdateInputs(
  operations: readonly Model[],
  target: Map<WorkplaceId, EnqueueSyncOutboxActionInput[]>,
): void {
  const workplaces = new Map<string, Workplace>();
  const audits: AuditLog[] = [];
  for (const model of operations) {
    if (model instanceof Workplace && model._preparedState === 'update') {
      workplaces.set(model.id, model);
    } else if (
      model instanceof AuditLog &&
      model.entityType === 'workplace' &&
      model.action === AuditAction.UPDATE
    ) {
      audits.push(model);
    }
  }
  if (audits.length === 0) return;
  const now = Date.now();
  for (const auditLog of audits) {
    const workplace = workplaces.get(auditLog.entityId);
    if (!workplace) continue;
    const primaryKey = formatSyncAggregateKey('workplace', workplace.id);
    appendInputsByWorkplace(
      target,
      new Map([
        [
          workplace.id,
          [
            {
              workplaceId: workplace.id,
              kind: 'workplace.update',
              primaryAggregateKey: primaryKey,
              aggregateKeys: [primaryKey],
              dependencies: [],
              payload: {
                workplace: serializeSyncWorkplace(workplace, now),
              } satisfies SyncWorkplaceUpdatePayload,
              auditEvents: [serializeSyncAuditEvent(auditLog, now)],
              clientEditedAt: now,
            },
          ],
        ],
      ]),
    );
  }
}

function appendInputsByWorkplace(
  target: Map<WorkplaceId, EnqueueSyncOutboxActionInput[]>,
  source: ReadonlyMap<WorkplaceId, readonly EnqueueSyncOutboxActionInput[]>,
): void {
  for (const [workplaceId, inputs] of source) {
    const existing = target.get(workplaceId);
    if (existing) existing.push(...inputs);
    else target.set(workplaceId, [...inputs]);
  }
}

function collectPreloadTargets(params: {
  syncState: SessionSyncState;
  eagerOperations: readonly Model[];
  captureMetadata: ReadonlyMap<
    JournalId,
    { workplaceId: WorkplaceId; hasNonEmailWrite: boolean; writers: ReadonlyMap<string, unknown> }
  >;
  openItemJournalRefs: Iterable<{ workplaceId: WorkplaceId; journalId: JournalId }>;
}): {
  workplaceIds: WorkplaceId[];
  journalIdsByWorkplace: Map<WorkplaceId, Set<JournalId>>;
  emailOnlyCaptureJournalIds: Set<JournalId>;
} {
  const { syncState, eagerOperations, captureMetadata, openItemJournalRefs } = params;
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

  for (const target of syncState.preloadTargets) {
    workplaceIds.add(target.workplaceId);
    for (const journalId of target.journalIds ?? []) {
      addJournalId(target.workplaceId, journalId);
    }
  }
  for (const intent of syncState.accountIntents) workplaceIds.add(intent.workplaceId);
  for (const intent of syncState.accountMatcherIntents) workplaceIds.add(intent.workplaceId);
  for (const intent of syncState.budgetIntents) workplaceIds.add(intent.workplaceId);
  for (const intent of syncState.personIntents) workplaceIds.add(intent.workplaceId);
  for (const intent of syncState.plannedPaymentIntents) workplaceIds.add(intent.workplaceId);
  for (const workplaceId of syncState.workplaceSettingsPatches.keys()) {
    workplaceIds.add(workplaceId);
  }
  for (const intent of syncState.journalIntents) {
    workplaceIds.add(intent.workplaceId);
    for (const journalId of journalIdsFromSyncIntent(intent)) {
      addJournalId(intent.workplaceId, journalId);
    }
  }
  for (const [journalId, mutation] of captureMetadata) {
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
    } else if (model instanceof Workplace) {
      workplaceIds.add(model.id);
    }
  }
  for (const ref of openItemJournalRefs) {
    addJournalId(ref.workplaceId, ref.journalId);
  }

  return {
    workplaceIds: [...workplaceIds],
    journalIdsByWorkplace,
    emailOnlyCaptureJournalIds,
  };
}

export async function preloadSessionSyncData(params: {
  syncState: SessionSyncState;
  eagerOperations: readonly Model[];
  captureMetadata: ReadonlyMap<
    JournalId,
    { workplaceId: WorkplaceId; hasNonEmailWrite: boolean; writers: ReadonlyMap<string, unknown> }
  >;
  openItemJournalRefs: Iterable<{ workplaceId: WorkplaceId; journalId: JournalId }>;
}): Promise<PreloadedSessionSyncData> {
  const { workplaceIds, journalIdsByWorkplace, emailOnlyCaptureJournalIds } =
    collectPreloadTargets(params);
  const settingsWorkplaceIds = [...params.syncState.workplaceSettingsPatches.keys()];

  const [
    accountsByWorkplace,
    budgetsByWorkplace,
    journalsByWorkplace,
    settingsByWorkplace,
    outboxContext,
  ] = await Promise.all([
    workplaceIds.length > 0
      ? preloadAccountOutboxData({
          intents: params.syncState.accountIntents,
          eagerOperations: params.eagerOperations,
        })
      : Promise.resolve(new Map()),
    workplaceIds.length > 0
      ? preloadBudgetOutboxData({
          intents: params.syncState.budgetIntents,
          eagerOperations: params.eagerOperations,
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

  return {
    emailOnlyCaptureJournalIds,
    accountsByWorkplace,
    budgetsByWorkplace,
    journalsByWorkplace,
    settingsByWorkplace,
    outboxContext,
  };
}

export function flushSessionSyncOutboxSync(params: {
  syncState: SessionSyncState;
  preloaded: PreloadedSessionSyncData;
  operations: readonly Model[];
}): SessionSyncFlushResult {
  const { syncState, preloaded, operations } = params;

  const { inputsByWorkplace: personInputs, claimedAccountIds: personClaimedAccountIds } =
    buildPersonOutboxInputsByWorkplaceSync({
      intents: syncState.personIntents,
      operations,
    });
  const {
    inputsByWorkplace: accountInputs,
    claimedJournalIds: accountClaimedJournalIds,
    claimedPlannedPaymentIds: accountClaimedPlannedPaymentIds,
    claimedBudgetIds: accountClaimedBudgetIds,
    claimedAccountMatcherIds: accountClaimedAccountMatcherIds,
  } = buildAccountOutboxInputsByWorkplaceSync({
    intents: syncState.accountIntents,
    operations,
    preloadedByWorkplace: preloaded.accountsByWorkplace,
    outboxContextByWorkplace: preloaded.outboxContext,
    claimedAccountIds: personClaimedAccountIds,
  });
  const accountMatcherInputs = buildAccountMatcherOutboxInputsByWorkplaceSync({
    intents: syncState.accountMatcherIntents,
    operations,
    claimedAccountMatcherIds: accountClaimedAccountMatcherIds,
  });
  const budgetInputs = buildBudgetOutboxInputsByWorkplaceSync({
    intents: syncState.budgetIntents,
    operations,
    preloadedByWorkplace: preloaded.budgetsByWorkplace,
    claimedBudgetIds: accountClaimedBudgetIds,
  });

  const claimedPlannedPaymentIds = new Set<PlannedPaymentId>(accountClaimedPlannedPaymentIds);
  for (const intent of syncState.journalIntents) {
    if (intent.kind === 'planned_payment.occurrence_settle') {
      claimedPlannedPaymentIds.add(intent.plannedPaymentId);
    }
  }
  const {
    inputsByWorkplace: plannedPaymentInputs,
    bundledDeletedJournalIds: plannedPaymentBundledDeletedJournalIds,
  } = buildPlannedPaymentOutboxInputsByWorkplaceSync({
    intents: syncState.plannedPaymentIntents,
    operations,
    claimedPlannedPaymentIds,
  });

  const claimedJournalIds = new Set<JournalId>([
    ...accountClaimedJournalIds,
    ...plannedPaymentBundledDeletedJournalIds,
  ]);
  const journalInputs = buildJournalOutboxInputsByWorkplaceSync({
    intents: syncState.journalIntents,
    operations,
    emailOnlyCaptureJournalIds: preloaded.emailOnlyCaptureJournalIds,
    claimedJournalIds,
    preloadedJournalsByWorkplace: preloaded.journalsByWorkplace,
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
  appendInputsByWorkplace(combinedInputs, accountInputs);
  appendInputsByWorkplace(combinedInputs, accountMatcherInputs);
  appendInputsByWorkplace(combinedInputs, budgetInputs);
  appendInputsByWorkplace(combinedInputs, personInputs);
  appendInputsByWorkplace(combinedInputs, plannedPaymentInputs);
  appendInputsByWorkplace(combinedInputs, journalInputs);
  appendInputsByWorkplace(combinedInputs, inboxRecordInputs);
  appendWorkplaceUpdateInputs(operations, combinedInputs);

  const extraOps: Model[] = [];
  const projectedSettings: { workplaceId: WorkplaceId; settings: SyncedWorkplaceSettings }[] = [];
  for (const [workplaceId, updaters] of syncState.workplaceSettingsPatches) {
    const existingRow = preloaded.settingsByWorkplace.get(workplaceId);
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
    extraOps.push(
      workplaceSettingsRepository.prepareUpsertSync(workplaceId, existingRow, current),
      auditLog,
    );
    appendInputsByWorkplace(
      combinedInputs,
      new Map([
        [
          workplaceId,
          [
            buildWorkplaceSettingsOutboxInput(workplaceId, current, {
              auditEvents: [serializeSyncAuditEvent(auditLog)],
            }),
          ],
        ],
      ]),
    );
    projectedSettings.push({ workplaceId, settings: current });
  }

  extraOps.push(...prepareOutboxBatchesByWorkplaceSync(combinedInputs, preloaded.outboxContext));
  return { operations: extraOps, projectedSettings };
}
