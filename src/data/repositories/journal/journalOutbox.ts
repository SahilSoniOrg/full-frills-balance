import { database } from '@/src/data/database/Database';
import AuditLog from '@/src/data/models/AuditLog';
import Journal from '@/src/data/models/Journal';
import JournalMetadata from '@/src/data/models/JournalMetadata';
import OpenItem from '@/src/data/models/OpenItem';
import PlannedPayment from '@/src/data/models/PlannedPayment';
import SettlementAllocation from '@/src/data/models/SettlementAllocation';
import Transaction from '@/src/data/models/Transaction';
import TransactionInboxRecord from '@/src/data/models/TransactionInboxRecord';
import {
  type EnqueueSyncOutboxActionInput,
  type SyncOutboxWorkplaceContext,
} from '@/src/data/repositories/SyncOutboxRepository';
import {
  prepareOutboxBatchesByWorkplace,
  prepareWorkplaceOutboxBatch,
  prepareWorkplaceOutboxBatchSync,
} from '@/src/data/repositories/syncOutboxBatch';
import { readCaptureMetadata } from '@/src/domain/transaction-intelligence/captureMetadata';
import {
  isEmailAuditChanges,
  serializeSyncAuditEvent,
  serializeSyncInboxRecord,
  serializeSyncJournal,
  serializeSyncJournalMetadata,
  serializeSyncOpenItem,
  serializeSyncPlannedPaymentCursor,
  serializeSyncSettlementAllocation,
  serializeSyncTransaction,
  type SyncInboxRecordPayload,
  type SyncJournalDeletePayload,
  type SyncJournalMergePayload,
  type SyncJournalPlanAttachPayload,
  type SyncJournalRecoverPayload,
  type SyncJournalReversePayload,
  type SyncJournalStatusUpdatePayload,
  type SyncJournalUndoPlanAttachPayload,
  type SyncJournalUpsertPayload,
  type SyncPlannedPaymentOccurrenceSettlePayload,
} from '@/src/services/sync/journalSyncPayload';
import {
  formatSyncAggregateKey,
  type SyncAggregateKey,
  type SyncAuditEventPayload,
} from '@/src/services/sync/outboxContracts';
import type { JournalId, PlannedPaymentId, WorkplaceId } from '@/src/types/ids';
import { Model, Q } from '@nozbe/watermelondb';

export type JournalSyncIntent =
  | {
      kind: 'journal.upsert';
      workplaceId: WorkplaceId;
      journalId: JournalId;
      inboxRecordIds?: readonly string[];
    }
  | {
      kind: 'journal.reverse';
      workplaceId: WorkplaceId;
      originalJournalId: JournalId;
      reversingJournalId: JournalId;
    }
  | {
      kind: 'journal.merge';
      workplaceId: WorkplaceId;
      mergedJournalId: JournalId;
      sourceJournalIds: readonly JournalId[];
      retargetedMetadataIds?: readonly string[];
      inboxRecordIds?: readonly string[];
    }
  | {
      kind: 'journal.plan_attach';
      workplaceId: WorkplaceId;
      captureJournalId: JournalId;
      plannedPaymentId: PlannedPaymentId;
      retiredPlannedJournalId: JournalId;
      mintedPlannedTwinInSession: boolean;
    }
  | {
      kind: 'journal.undo_plan_attach';
      workplaceId: WorkplaceId;
      captureJournalId: JournalId;
      restoredPlannedJournalId: JournalId;
      plannedPaymentId?: PlannedPaymentId;
    }
  | {
      kind: 'journal.delete';
      workplaceId: WorkplaceId;
      journalIds: readonly JournalId[];
    }
  | {
      kind: 'journal.recover';
      workplaceId: WorkplaceId;
      journalIds: readonly JournalId[];
    }
  | {
      kind: 'journal.status_update';
      workplaceId: WorkplaceId;
      journalIds: readonly JournalId[];
    }
  | {
      kind: 'planned_payment.occurrence_settle';
      workplaceId: WorkplaceId;
      plannedPaymentId: PlannedPaymentId;
      occurrenceDay: number;
      journalId?: JournalId;
      retiredPlannedJournalId?: JournalId;
      skippedJournalIds?: readonly JournalId[];
      inboxRecordIds?: readonly string[];
      correlationId?: string;
    };

interface WorkplaceStagedModels {
  journalsById: Map<JournalId, Journal>;
  plannedPaymentsById: Map<PlannedPaymentId, PlannedPayment>;
  transactionsByJournal: Map<JournalId, Transaction[]>;
  metadataByJournal: Map<JournalId, JournalMetadata[]>;
  openItemsByOriginJournal: Map<JournalId, OpenItem[]>;
  allocationsBySettlementJournal: Map<JournalId, SettlementAllocation[]>;
  eligibleInboxById: Map<string, TransactionInboxRecord>;
  eligibleInboxByLinkedJournal: Map<JournalId, TransactionInboxRecord[]>;
  excludedEmailInboxIds: Set<string>;
  auditLogsByJournalId: Map<JournalId, AuditLog[]>;
  auditLogsByInboxId: Map<string, AuditLog[]>;
  auditLogsByPlannedPaymentId: Map<PlannedPaymentId, AuditLog[]>;
}

function emptyWorkplaceModels(): WorkplaceStagedModels {
  return {
    journalsById: new Map(),
    plannedPaymentsById: new Map(),
    transactionsByJournal: new Map(),
    metadataByJournal: new Map(),
    openItemsByOriginJournal: new Map(),
    allocationsBySettlementJournal: new Map(),
    eligibleInboxById: new Map(),
    eligibleInboxByLinkedJournal: new Map(),
    excludedEmailInboxIds: new Set(),
    auditLogsByJournalId: new Map(),
    auditLogsByInboxId: new Map(),
    auditLogsByPlannedPaymentId: new Map(),
  };
}

function appendToMapArray<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const existing = map.get(key);
  if (existing) existing.push(value);
  else map.set(key, [value]);
}

function dedupeById<T extends { id: string }>(items: readonly T[]): T[] {
  return [...new Map(items.map(item => [item.id, item])).values()];
}

function collectModelsByWorkplace(
  operations: readonly Model[],
): Map<WorkplaceId, WorkplaceStagedModels> {
  const byWorkplace = new Map<WorkplaceId, WorkplaceStagedModels>();
  const ensure = (workplaceId: WorkplaceId): WorkplaceStagedModels => {
    let bucket = byWorkplace.get(workplaceId);
    if (!bucket) {
      bucket = emptyWorkplaceModels();
      byWorkplace.set(workplaceId, bucket);
    }
    return bucket;
  };

  for (const model of operations) {
    if (model instanceof Journal) {
      ensure(model.workplaceId).journalsById.set(model.id, model);
    } else if (model instanceof PlannedPayment) {
      ensure(model.workplaceId).plannedPaymentsById.set(model.id, model);
    } else if (model instanceof Transaction) {
      appendToMapArray(ensure(model.workplaceId).transactionsByJournal, model.journalId, model);
    } else if (model instanceof JournalMetadata) {
      appendToMapArray(ensure(model.workplaceId).metadataByJournal, model.journalId, model);
    } else if (model instanceof OpenItem) {
      appendToMapArray(
        ensure(model.workplaceId).openItemsByOriginJournal,
        model.originatingJournalId,
        model,
      );
    } else if (model instanceof SettlementAllocation) {
      appendToMapArray(
        ensure(model.workplaceId).allocationsBySettlementJournal,
        model.settlementJournalId,
        model,
      );
    } else if (model instanceof TransactionInboxRecord) {
      const bucket = ensure(model.workplaceId);
      if (model.channel === 'email') {
        bucket.excludedEmailInboxIds.add(model.id);
      } else if (model.channel === 'sms' || model.channel === 'voice') {
        bucket.eligibleInboxById.set(model.id, model);
        if (model.linkedJournalId) {
          appendToMapArray(bucket.eligibleInboxByLinkedJournal, model.linkedJournalId, model);
        }
      }
    } else if (model instanceof AuditLog) {
      const bucket = ensure(model.workplaceId);
      if (model.entityType === 'journal') {
        appendToMapArray(bucket.auditLogsByJournalId, model.entityId as JournalId, model);
      } else if (model.entityType === 'transaction_inbox_record') {
        appendToMapArray(bucket.auditLogsByInboxId, model.entityId, model);
      } else if (model.entityType === 'planned_payment') {
        appendToMapArray(
          bucket.auditLogsByPlannedPaymentId,
          model.entityId as PlannedPaymentId,
          model,
        );
      }
    }
  }

  return byWorkplace;
}

function hasJournalRelevantModels(
  bucket: WorkplaceStagedModels,
  emailOnlyCaptureJournalIds: ReadonlySet<JournalId>,
): boolean {
  if (
    bucket.journalsById.size > 0 ||
    bucket.transactionsByJournal.size > 0 ||
    bucket.openItemsByOriginJournal.size > 0 ||
    bucket.allocationsBySettlementJournal.size > 0 ||
    bucket.eligibleInboxByLinkedJournal.size > 0
  ) {
    return true;
  }
  for (const journalId of bucket.metadataByJournal.keys()) {
    if (!emailOnlyCaptureJournalIds.has(journalId)) return true;
  }
  return false;
}

function collectClaimedJournalIds(intents: readonly JournalSyncIntent[]): Set<JournalId> {
  const claimed = new Set<JournalId>();
  for (const intent of intents) {
    switch (intent.kind) {
      case 'journal.upsert':
        claimed.add(intent.journalId);
        break;
      case 'journal.reverse':
        claimed.add(intent.originalJournalId);
        claimed.add(intent.reversingJournalId);
        break;
      case 'journal.merge':
        claimed.add(intent.mergedJournalId);
        for (const id of intent.sourceJournalIds) claimed.add(id);
        break;
      case 'journal.plan_attach':
        claimed.add(intent.captureJournalId);
        claimed.add(intent.retiredPlannedJournalId);
        break;
      case 'journal.undo_plan_attach':
        claimed.add(intent.captureJournalId);
        claimed.add(intent.restoredPlannedJournalId);
        break;
      case 'journal.delete':
      case 'journal.recover':
      case 'journal.status_update':
        for (const id of intent.journalIds) claimed.add(id);
        break;
      case 'planned_payment.occurrence_settle':
        if (intent.journalId) claimed.add(intent.journalId);
        if (intent.retiredPlannedJournalId) claimed.add(intent.retiredPlannedJournalId);
        for (const id of intent.skippedJournalIds ?? []) claimed.add(id);
        break;
    }
  }
  return claimed;
}

function normalizeIntents(
  intents: readonly JournalSyncIntent[],
  bucket: WorkplaceStagedModels,
  emailOnlyCaptureJournalIds: ReadonlySet<JournalId>,
  claimedJournalIds: ReadonlySet<JournalId> = new Set(),
): JournalSyncIntent[] {
  const absorbedTwinIds = new Set<JournalId>(claimedJournalIds);
  const occurrenceSettleByJournal = new Map<
    JournalId,
    Extract<JournalSyncIntent, { kind: 'planned_payment.occurrence_settle' }>
  >();
  const settledPlanAttaches = new Set<string>();
  const settledSkippedIds = new Set<JournalId>();

  for (const intent of intents) {
    if (intent.kind === 'journal.plan_attach' && intent.mintedPlannedTwinInSession) {
      absorbedTwinIds.add(intent.retiredPlannedJournalId);
    } else if (intent.kind === 'planned_payment.occurrence_settle') {
      const cloned: Extract<JournalSyncIntent, { kind: 'planned_payment.occurrence_settle' }> = {
        ...intent,
        ...(intent.inboxRecordIds ? { inboxRecordIds: [...intent.inboxRecordIds] } : {}),
      };
      if (cloned.retiredPlannedJournalId) {
        absorbedTwinIds.add(cloned.retiredPlannedJournalId);
      }
      if (cloned.journalId) {
        occurrenceSettleByJournal.set(cloned.journalId, cloned);
        if (cloned.retiredPlannedJournalId) {
          settledPlanAttaches.add(`${cloned.journalId}:${cloned.retiredPlannedJournalId}`);
        }
      }
      for (const skippedId of cloned.skippedJournalIds ?? []) {
        settledSkippedIds.add(skippedId);
      }
    }
  }

  const normalized: JournalSyncIntent[] = [];
  const upsertsByJournal = new Map<
    JournalId,
    Extract<JournalSyncIntent, { kind: 'journal.upsert' }>
  >();

  for (const intent of intents) {
    if (intent.kind === 'journal.upsert') {
      if (absorbedTwinIds.has(intent.journalId)) continue;
      const settled = occurrenceSettleByJournal.get(intent.journalId);
      if (settled) {
        const mergedInboxIds = [
          ...new Set([...(settled.inboxRecordIds ?? []), ...(intent.inboxRecordIds ?? [])]),
        ];
        if (mergedInboxIds.length) settled.inboxRecordIds = mergedInboxIds;
        continue;
      }
      const existing = upsertsByJournal.get(intent.journalId);
      if (existing) {
        const mergedInboxIds = [
          ...new Set([...(existing.inboxRecordIds ?? []), ...(intent.inboxRecordIds ?? [])]),
        ];
        upsertsByJournal.set(intent.journalId, {
          ...existing,
          ...(mergedInboxIds.length ? { inboxRecordIds: mergedInboxIds } : {}),
        });
      } else {
        upsertsByJournal.set(intent.journalId, intent);
      }
      continue;
    }
    if (
      intent.kind === 'journal.plan_attach' &&
      settledPlanAttaches.has(`${intent.captureJournalId}:${intent.retiredPlannedJournalId}`)
    ) {
      continue;
    }
    if (intent.kind === 'journal.delete' && claimedJournalIds.size > 0) {
      const remainingIds = intent.journalIds.filter(id => !claimedJournalIds.has(id));
      if (remainingIds.length === 0) continue;
      normalized.push({ ...intent, journalIds: remainingIds });
      continue;
    }
    if (intent.kind === 'journal.status_update' && settledSkippedIds.size > 0) {
      const remainingIds = intent.journalIds.filter(id => !settledSkippedIds.has(id));
      if (remainingIds.length === 0) continue;
      normalized.push({ ...intent, journalIds: remainingIds });
      continue;
    }
    if (intent.kind === 'planned_payment.occurrence_settle') {
      normalized.push(
        (intent.journalId ? occurrenceSettleByJournal.get(intent.journalId) : undefined) ?? intent,
      );
      continue;
    }
    normalized.push(intent);
  }

  const ordered: JournalSyncIntent[] = [...upsertsByJournal.values(), ...normalized];
  const claimed = collectClaimedJournalIds(ordered);
  for (const id of claimedJournalIds) claimed.add(id);

  const implicitJournalIds = new Set<JournalId>([
    ...bucket.journalsById.keys(),
    ...bucket.transactionsByJournal.keys(),
    ...bucket.openItemsByOriginJournal.keys(),
    ...bucket.allocationsBySettlementJournal.keys(),
    ...bucket.eligibleInboxByLinkedJournal.keys(),
  ]);
  for (const journalId of bucket.metadataByJournal.keys()) {
    if (!emailOnlyCaptureJournalIds.has(journalId)) {
      implicitJournalIds.add(journalId);
    }
  }

  for (const journalId of implicitJournalIds) {
    if (claimed.has(journalId)) continue;
    const workplaceId =
      bucket.journalsById.get(journalId)?.workplaceId ??
      bucket.transactionsByJournal.get(journalId)?.[0]?.workplaceId ??
      bucket.metadataByJournal.get(journalId)?.[0]?.workplaceId ??
      bucket.openItemsByOriginJournal.get(journalId)?.[0]?.workplaceId ??
      bucket.allocationsBySettlementJournal.get(journalId)?.[0]?.workplaceId ??
      bucket.eligibleInboxByLinkedJournal.get(journalId)?.[0]?.workplaceId;
    if (!workplaceId) continue;
    ordered.push({ kind: 'journal.upsert', workplaceId, journalId });
    claimed.add(journalId);
  }

  return ordered;
}

function collectReferencedJournalIds(intents: readonly JournalSyncIntent[]): JournalId[] {
  const ids = new Set<JournalId>();
  for (const intent of intents) {
    switch (intent.kind) {
      case 'journal.upsert':
        ids.add(intent.journalId);
        break;
      case 'journal.reverse':
        ids.add(intent.originalJournalId);
        ids.add(intent.reversingJournalId);
        break;
      case 'journal.merge':
        ids.add(intent.mergedJournalId);
        for (const id of intent.sourceJournalIds) ids.add(id);
        break;
      case 'journal.plan_attach':
        ids.add(intent.captureJournalId);
        ids.add(intent.retiredPlannedJournalId);
        break;
      case 'journal.undo_plan_attach':
        ids.add(intent.captureJournalId);
        ids.add(intent.restoredPlannedJournalId);
        break;
      case 'journal.delete':
      case 'journal.recover':
      case 'journal.status_update':
        for (const id of intent.journalIds) ids.add(id);
        break;
      case 'planned_payment.occurrence_settle':
        if (intent.journalId) ids.add(intent.journalId);
        if (intent.retiredPlannedJournalId) ids.add(intent.retiredPlannedJournalId);
        for (const id of intent.skippedJournalIds ?? []) ids.add(id);
        break;
    }
  }
  return [...ids];
}

function requireJournal(journals: ReadonlyMap<JournalId, Journal>, journalId: JournalId): Journal {
  const journal = journals.get(journalId);
  if (!journal) throw new Error(`Missing journal ${journalId} for sync outbox serialization`);
  return journal;
}

function collectAuditEvents(
  bucket: WorkplaceStagedModels,
  ownedJournalIds: readonly JournalId[],
  ownedInboxIds: readonly string[],
  now: number,
  plannedPaymentAudit?: { plannedPaymentId: PlannedPaymentId; correlationId?: string },
): SyncAuditEventPayload[] {
  const rawLogs: AuditLog[] = [];
  for (const journalId of ownedJournalIds) {
    rawLogs.push(...(bucket.auditLogsByJournalId.get(journalId) ?? []));
  }
  for (const inboxId of ownedInboxIds) {
    if (bucket.excludedEmailInboxIds.has(inboxId)) continue;
    for (const log of bucket.auditLogsByInboxId.get(inboxId) ?? []) {
      if (!isEmailAuditChanges(log.changes)) rawLogs.push(log);
    }
  }
  if (plannedPaymentAudit) {
    for (const log of bucket.auditLogsByPlannedPaymentId.get(
      plannedPaymentAudit.plannedPaymentId,
    ) ?? []) {
      if (
        !plannedPaymentAudit.correlationId ||
        log.correlationId === plannedPaymentAudit.correlationId
      ) {
        rawLogs.push(log);
      }
    }
  }
  return dedupeById(rawLogs)
    .sort((left, right) => left.timestamp - right.timestamp || left.id.localeCompare(right.id))
    .map(log => serializeSyncAuditEvent(log, now));
}

function collectInboxRecords(
  bucket: WorkplaceStagedModels,
  journalIds: readonly JournalId[],
  explicitIds: readonly string[],
  now: number,
): { models: TransactionInboxRecord[]; payloads: SyncInboxRecordPayload[] } {
  const candidateModels: TransactionInboxRecord[] = [];
  for (const journalId of journalIds) {
    candidateModels.push(...(bucket.eligibleInboxByLinkedJournal.get(journalId) ?? []));
  }
  for (const id of explicitIds) {
    const model = bucket.eligibleInboxById.get(id);
    if (model) candidateModels.push(model);
  }
  const models = dedupeById(candidateModels);
  const payloads = models
    .map(record => serializeSyncInboxRecord(record, now))
    .filter((record): record is SyncInboxRecordPayload => record !== null);
  return { models, payloads };
}

function collectMetadataAccountDependencies(
  metadataRows: readonly JournalMetadata[],
): SyncAggregateKey[] {
  const deps: SyncAggregateKey[] = [];
  for (const row of metadataRows) {
    const capture = readCaptureMetadata(row.metadataJson);
    if (!capture) continue;
    for (const allocation of capture.allocations) {
      deps.push(formatSyncAggregateKey('account', allocation.accountId));
    }
    for (const accountId of capture.uncategorizedAccountIds ?? []) {
      deps.push(formatSyncAggregateKey('account', accountId));
    }
  }
  return deps;
}

function collectPeopleDependencies(
  openItems: readonly OpenItem[],
  allocations: readonly SettlementAllocation[],
): SyncAggregateKey[] {
  const deps: SyncAggregateKey[] = [];
  const ownOpenItemIds = new Set(openItems.map(item => item.id));
  for (const item of openItems) {
    deps.push(formatSyncAggregateKey('person', item.personId));
    deps.push(formatSyncAggregateKey('account', item.accountId));
  }
  for (const allocation of allocations) {
    deps.push(formatSyncAggregateKey('person', allocation.personId));
    deps.push(formatSyncAggregateKey('account', allocation.accountId));
    if (!ownOpenItemIds.has(allocation.openItemId)) {
      deps.push(formatSyncAggregateKey('open_item', allocation.openItemId));
    }
  }
  return deps;
}

function excludeSelfKeys(
  dependencies: readonly SyncAggregateKey[],
  ownKeys: readonly SyncAggregateKey[],
): SyncAggregateKey[] {
  const own = new Set(ownKeys);
  return [...new Set(dependencies)].filter(key => !own.has(key));
}

function buildActionForIntent(params: {
  intent: JournalSyncIntent;
  bucket: WorkplaceStagedModels;
  journals: ReadonlyMap<JournalId, Journal>;
  now: number;
}): EnqueueSyncOutboxActionInput | null {
  const { intent, bucket, journals, now } = params;

  switch (intent.kind) {
    case 'journal.upsert': {
      const journal = requireJournal(journals, intent.journalId);
      const txs = dedupeById(bucket.transactionsByJournal.get(intent.journalId) ?? []);
      const metadataRows = dedupeById(bucket.metadataByJournal.get(intent.journalId) ?? []);
      const openItems = dedupeById(bucket.openItemsByOriginJournal.get(intent.journalId) ?? []);
      const allocations = dedupeById(
        bucket.allocationsBySettlementJournal.get(intent.journalId) ?? [],
      );
      const inbox = collectInboxRecords(
        bucket,
        [intent.journalId],
        intent.inboxRecordIds ?? [],
        now,
      );
      const payload: SyncJournalUpsertPayload = {
        journal: serializeSyncJournal(journal, now),
        transactions: txs.map(tx => serializeSyncTransaction(tx, now)),
        journalMetadata: metadataRows.length
          ? serializeSyncJournalMetadata(metadataRows[metadataRows.length - 1], now)
          : null,
        openItems: openItems.map(item => serializeSyncOpenItem(item, now)),
        settlementAllocations: allocations.map(alloc =>
          serializeSyncSettlementAllocation(alloc, now),
        ),
        inboxRecords: inbox.payloads,
      };
      const primaryKey = formatSyncAggregateKey('journal', intent.journalId);
      const aggregateKeys: SyncAggregateKey[] = [
        primaryKey,
        ...openItems.map(item => formatSyncAggregateKey('open_item', item.id)),
        ...inbox.payloads.map(record => formatSyncAggregateKey('inbox_record', record.id)),
      ];
      const dependencies = excludeSelfKeys(
        [
          ...txs.map(tx => formatSyncAggregateKey('account', tx.accountId)),
          ...collectMetadataAccountDependencies(metadataRows),
          ...(journal.plannedPaymentId
            ? [formatSyncAggregateKey('planned_payment', journal.plannedPaymentId)]
            : []),
          ...collectPeopleDependencies(openItems, allocations),
        ],
        aggregateKeys,
      );
      return {
        workplaceId: intent.workplaceId,
        kind: 'journal.upsert',
        primaryAggregateKey: primaryKey,
        aggregateKeys,
        dependencies,
        payload,
        auditEvents: collectAuditEvents(
          bucket,
          [intent.journalId],
          inbox.models.map(r => r.id),
          now,
        ),
        clientEditedAt: now,
      };
    }

    case 'journal.reverse': {
      const originalJournal = requireJournal(journals, intent.originalJournalId);
      const reversingJournal = requireJournal(journals, intent.reversingJournalId);
      const txs = dedupeById([
        ...(bucket.transactionsByJournal.get(intent.originalJournalId) ?? []),
        ...(bucket.transactionsByJournal.get(intent.reversingJournalId) ?? []),
      ]);
      const metadataRows = dedupeById(
        bucket.metadataByJournal.get(intent.reversingJournalId) ?? [],
      );
      const openItems = dedupeById([
        ...(bucket.openItemsByOriginJournal.get(intent.originalJournalId) ?? []),
        ...(bucket.openItemsByOriginJournal.get(intent.reversingJournalId) ?? []),
      ]);
      const allocations = dedupeById([
        ...(bucket.allocationsBySettlementJournal.get(intent.originalJournalId) ?? []),
        ...(bucket.allocationsBySettlementJournal.get(intent.reversingJournalId) ?? []),
      ]);
      const payload: SyncJournalReversePayload = {
        originalJournal: serializeSyncJournal(originalJournal, now),
        reversingJournal: serializeSyncJournal(reversingJournal, now),
        transactions: txs.map(tx => serializeSyncTransaction(tx, now)),
        journalMetadata: metadataRows.length
          ? serializeSyncJournalMetadata(metadataRows[metadataRows.length - 1], now)
          : null,
        openItems: openItems.map(item => serializeSyncOpenItem(item, now)),
        settlementAllocations: allocations.map(alloc =>
          serializeSyncSettlementAllocation(alloc, now),
        ),
      };
      const primaryKey = formatSyncAggregateKey('journal', intent.originalJournalId);
      const aggregateKeys: SyncAggregateKey[] = [
        primaryKey,
        formatSyncAggregateKey('journal', intent.reversingJournalId),
        ...openItems.map(item => formatSyncAggregateKey('open_item', item.id)),
      ];
      const dependencies = excludeSelfKeys(
        [
          ...txs.map(tx => formatSyncAggregateKey('account', tx.accountId)),
          ...collectMetadataAccountDependencies(metadataRows),
          ...(originalJournal.plannedPaymentId
            ? [formatSyncAggregateKey('planned_payment', originalJournal.plannedPaymentId)]
            : []),
          ...(reversingJournal.plannedPaymentId
            ? [formatSyncAggregateKey('planned_payment', reversingJournal.plannedPaymentId)]
            : []),
          ...collectPeopleDependencies(openItems, allocations),
        ],
        aggregateKeys,
      );
      return {
        workplaceId: intent.workplaceId,
        kind: 'journal.reverse',
        primaryAggregateKey: primaryKey,
        aggregateKeys,
        dependencies,
        payload,
        auditEvents: collectAuditEvents(
          bucket,
          [intent.originalJournalId, intent.reversingJournalId],
          [],
          now,
        ),
        clientEditedAt: now,
      };
    }

    case 'journal.merge': {
      const mergedJournal = requireJournal(journals, intent.mergedJournalId);
      const sourceJournals = intent.sourceJournalIds.map(id => requireJournal(journals, id));
      const allJournalIds = [intent.mergedJournalId, ...intent.sourceJournalIds];
      const txs = dedupeById(
        allJournalIds.flatMap(id => bucket.transactionsByJournal.get(id) ?? []),
      );
      const retargetedIdSet = new Set(intent.retargetedMetadataIds ?? []);
      const allMetadata = dedupeById(
        allJournalIds.flatMap(id => bucket.metadataByJournal.get(id) ?? []),
      );
      const retargetedMetadata = allMetadata.filter(row => retargetedIdSet.has(row.id));
      const newMergedMetadata = allMetadata.filter(
        row => row.journalId === intent.mergedJournalId && !retargetedIdSet.has(row.id),
      );
      const inbox = collectInboxRecords(bucket, allJournalIds, intent.inboxRecordIds ?? [], now);
      const openItems = dedupeById(
        allJournalIds.flatMap(id => bucket.openItemsByOriginJournal.get(id) ?? []),
      );
      const allocations = dedupeById(
        allJournalIds.flatMap(id => bucket.allocationsBySettlementJournal.get(id) ?? []),
      );
      const payload: SyncJournalMergePayload = {
        journal: serializeSyncJournal(mergedJournal, now),
        transactions: txs.map(tx => serializeSyncTransaction(tx, now)),
        journalMetadata: newMergedMetadata.length
          ? serializeSyncJournalMetadata(newMergedMetadata[newMergedMetadata.length - 1], now)
          : null,
        sourceJournals: sourceJournals.map(journal => serializeSyncJournal(journal, now)),
        retargetedMetadata: retargetedMetadata.map(row => serializeSyncJournalMetadata(row, now)),
        inboxRecords: inbox.payloads,
        openItems: openItems.map(item => serializeSyncOpenItem(item, now)),
        settlementAllocations: allocations.map(alloc =>
          serializeSyncSettlementAllocation(alloc, now),
        ),
      };
      const primaryKey = formatSyncAggregateKey('journal', intent.mergedJournalId);
      const aggregateKeys: SyncAggregateKey[] = [
        primaryKey,
        ...intent.sourceJournalIds.map(id => formatSyncAggregateKey('journal', id)),
        ...openItems.map(item => formatSyncAggregateKey('open_item', item.id)),
        ...inbox.payloads.map(record => formatSyncAggregateKey('inbox_record', record.id)),
      ];
      const dependencies = excludeSelfKeys(
        [
          ...txs.map(tx => formatSyncAggregateKey('account', tx.accountId)),
          ...collectMetadataAccountDependencies([...retargetedMetadata, ...newMergedMetadata]),
          ...(mergedJournal.plannedPaymentId
            ? [formatSyncAggregateKey('planned_payment', mergedJournal.plannedPaymentId)]
            : []),
          ...collectPeopleDependencies(openItems, allocations),
        ],
        aggregateKeys,
      );
      return {
        workplaceId: intent.workplaceId,
        kind: 'journal.merge',
        primaryAggregateKey: primaryKey,
        aggregateKeys,
        dependencies,
        payload,
        auditEvents: collectAuditEvents(
          bucket,
          allJournalIds,
          inbox.models.map(r => r.id),
          now,
        ),
        clientEditedAt: now,
      };
    }

    case 'journal.plan_attach': {
      const captureJournal = requireJournal(journals, intent.captureJournalId);
      const retiredPlannedJournal = requireJournal(journals, intent.retiredPlannedJournalId);
      const allJournalIds = [intent.captureJournalId, intent.retiredPlannedJournalId];
      const txs = dedupeById(
        allJournalIds.flatMap(id => bucket.transactionsByJournal.get(id) ?? []),
      );
      const metadataRows = dedupeById(bucket.metadataByJournal.get(intent.captureJournalId) ?? []);
      const openItems = dedupeById(
        allJournalIds.flatMap(id => bucket.openItemsByOriginJournal.get(id) ?? []),
      );
      const allocations = dedupeById(
        allJournalIds.flatMap(id => bucket.allocationsBySettlementJournal.get(id) ?? []),
      );
      const payload: SyncJournalPlanAttachPayload = {
        captureJournal: serializeSyncJournal(captureJournal, now),
        transactions: txs.map(tx => serializeSyncTransaction(tx, now)),
        journalMetadata: metadataRows.length
          ? serializeSyncJournalMetadata(metadataRows[metadataRows.length - 1], now)
          : null,
        retiredPlannedJournal: serializeSyncJournal(retiredPlannedJournal, now),
        openItems: openItems.map(item => serializeSyncOpenItem(item, now)),
        settlementAllocations: allocations.map(alloc =>
          serializeSyncSettlementAllocation(alloc, now),
        ),
      };
      const primaryKey = formatSyncAggregateKey('journal', intent.captureJournalId);
      const aggregateKeys: SyncAggregateKey[] = [
        primaryKey,
        formatSyncAggregateKey('journal', intent.retiredPlannedJournalId),
        ...openItems.map(item => formatSyncAggregateKey('open_item', item.id)),
      ];
      const dependencies = excludeSelfKeys(
        [
          formatSyncAggregateKey('planned_payment', intent.plannedPaymentId),
          ...txs.map(tx => formatSyncAggregateKey('account', tx.accountId)),
          ...collectMetadataAccountDependencies(metadataRows),
          ...collectPeopleDependencies(openItems, allocations),
        ],
        aggregateKeys,
      );
      return {
        workplaceId: intent.workplaceId,
        kind: 'journal.plan_attach',
        primaryAggregateKey: primaryKey,
        aggregateKeys,
        dependencies,
        payload,
        auditEvents: collectAuditEvents(bucket, allJournalIds, [], now),
        clientEditedAt: now,
      };
    }

    case 'journal.undo_plan_attach': {
      const captureJournal = requireJournal(journals, intent.captureJournalId);
      const restoredPlannedJournal = requireJournal(journals, intent.restoredPlannedJournalId);
      const allJournalIds = [intent.captureJournalId, intent.restoredPlannedJournalId];
      const txs = dedupeById(
        allJournalIds.flatMap(id => bucket.transactionsByJournal.get(id) ?? []),
      );
      const metadataRows = dedupeById(bucket.metadataByJournal.get(intent.captureJournalId) ?? []);
      const openItems = dedupeById(
        allJournalIds.flatMap(id => bucket.openItemsByOriginJournal.get(id) ?? []),
      );
      const allocations = dedupeById(
        allJournalIds.flatMap(id => bucket.allocationsBySettlementJournal.get(id) ?? []),
      );
      const payload: SyncJournalUndoPlanAttachPayload = {
        captureJournal: serializeSyncJournal(captureJournal, now),
        transactions: txs.map(tx => serializeSyncTransaction(tx, now)),
        journalMetadata: metadataRows.length
          ? serializeSyncJournalMetadata(metadataRows[metadataRows.length - 1], now)
          : null,
        restoredPlannedJournal: serializeSyncJournal(restoredPlannedJournal, now),
        openItems: openItems.map(item => serializeSyncOpenItem(item, now)),
        settlementAllocations: allocations.map(alloc =>
          serializeSyncSettlementAllocation(alloc, now),
        ),
      };
      const primaryKey = formatSyncAggregateKey('journal', intent.captureJournalId);
      const aggregateKeys: SyncAggregateKey[] = [
        primaryKey,
        formatSyncAggregateKey('journal', intent.restoredPlannedJournalId),
        ...openItems.map(item => formatSyncAggregateKey('open_item', item.id)),
      ];
      const plannedPaymentId = intent.plannedPaymentId ?? restoredPlannedJournal.plannedPaymentId;
      const dependencies = excludeSelfKeys(
        [
          ...(plannedPaymentId
            ? [formatSyncAggregateKey('planned_payment', plannedPaymentId)]
            : []),
          ...txs.map(tx => formatSyncAggregateKey('account', tx.accountId)),
          ...collectMetadataAccountDependencies(metadataRows),
          ...collectPeopleDependencies(openItems, allocations),
        ],
        aggregateKeys,
      );
      return {
        workplaceId: intent.workplaceId,
        kind: 'journal.undo_plan_attach',
        primaryAggregateKey: primaryKey,
        aggregateKeys,
        dependencies,
        payload,
        auditEvents: collectAuditEvents(bucket, allJournalIds, [], now),
        clientEditedAt: now,
      };
    }

    case 'journal.delete': {
      const targetIds = [...new Set(intent.journalIds)];
      if (targetIds.length === 0) return null;
      const targetJournals = targetIds.map(id => requireJournal(journals, id));
      const txs = dedupeById(targetIds.flatMap(id => bucket.transactionsByJournal.get(id) ?? []));
      const openItems = dedupeById(
        targetIds.flatMap(id => bucket.openItemsByOriginJournal.get(id) ?? []),
      );
      const allocations = dedupeById(
        targetIds.flatMap(id => bucket.allocationsBySettlementJournal.get(id) ?? []),
      );
      const payload: SyncJournalDeletePayload = {
        journals: targetJournals.map(journal => serializeSyncJournal(journal, now)),
        transactions: txs.map(tx => serializeSyncTransaction(tx, now)),
        openItems: openItems.map(item => serializeSyncOpenItem(item, now)),
        settlementAllocations: allocations.map(alloc =>
          serializeSyncSettlementAllocation(alloc, now),
        ),
      };
      const aggregateKeys = [
        ...targetIds.map(id => formatSyncAggregateKey('journal', id)),
        ...openItems.map(item => formatSyncAggregateKey('open_item', item.id)),
      ];
      return {
        workplaceId: intent.workplaceId,
        kind: 'journal.delete',
        primaryAggregateKey: aggregateKeys[0],
        aggregateKeys,
        dependencies: [],
        payload,
        auditEvents: collectAuditEvents(bucket, targetIds, [], now),
        clientEditedAt: now,
      };
    }

    case 'journal.recover': {
      const targetIds = [...new Set(intent.journalIds)];
      if (targetIds.length === 0) return null;
      const targetJournals = targetIds.map(id => requireJournal(journals, id));
      const txs = dedupeById(targetIds.flatMap(id => bucket.transactionsByJournal.get(id) ?? []));
      const openItems = dedupeById(
        targetIds.flatMap(id => bucket.openItemsByOriginJournal.get(id) ?? []),
      );
      const allocations = dedupeById(
        targetIds.flatMap(id => bucket.allocationsBySettlementJournal.get(id) ?? []),
      );
      const payload: SyncJournalRecoverPayload = {
        journals: targetJournals.map(journal => serializeSyncJournal(journal, now)),
        transactions: txs.map(tx => serializeSyncTransaction(tx, now)),
        openItems: openItems.map(item => serializeSyncOpenItem(item, now)),
        settlementAllocations: allocations.map(alloc =>
          serializeSyncSettlementAllocation(alloc, now),
        ),
      };
      const aggregateKeys = [
        ...targetIds.map(id => formatSyncAggregateKey('journal', id)),
        ...openItems.map(item => formatSyncAggregateKey('open_item', item.id)),
      ];
      const dependencies = excludeSelfKeys(
        [
          ...txs.map(tx => formatSyncAggregateKey('account', tx.accountId)),
          ...targetJournals.flatMap(journal =>
            journal.plannedPaymentId
              ? [formatSyncAggregateKey('planned_payment', journal.plannedPaymentId)]
              : [],
          ),
          ...collectPeopleDependencies(openItems, allocations),
        ],
        aggregateKeys,
      );
      return {
        workplaceId: intent.workplaceId,
        kind: 'journal.recover',
        primaryAggregateKey: aggregateKeys[0],
        aggregateKeys,
        dependencies,
        payload,
        auditEvents: collectAuditEvents(bucket, targetIds, [], now),
        clientEditedAt: now,
      };
    }

    case 'journal.status_update': {
      const targetIds = [...new Set(intent.journalIds)];
      if (targetIds.length === 0) return null;
      const targetJournals = targetIds.map(id => requireJournal(journals, id));
      const payload: SyncJournalStatusUpdatePayload = {
        journals: targetJournals.map(journal => serializeSyncJournal(journal, now)),
      };
      const aggregateKeys = targetIds.map(id => formatSyncAggregateKey('journal', id));
      const dependencies = excludeSelfKeys(
        targetJournals.flatMap(journal =>
          journal.plannedPaymentId
            ? [formatSyncAggregateKey('planned_payment', journal.plannedPaymentId)]
            : [],
        ),
        aggregateKeys,
      );
      return {
        workplaceId: intent.workplaceId,
        kind: 'journal.status_update',
        primaryAggregateKey: aggregateKeys[0],
        aggregateKeys,
        dependencies,
        payload,
        auditEvents: collectAuditEvents(bucket, targetIds, [], now),
        clientEditedAt: now,
      };
    }

    case 'planned_payment.occurrence_settle': {
      const plannedPayment = bucket.plannedPaymentsById.get(intent.plannedPaymentId) ?? null;
      const requestedSkippedIds = (intent.skippedJournalIds ?? []).filter(
        id => id !== intent.journalId && id !== intent.retiredPlannedJournalId,
      );
      const primaryJournal = intent.journalId
        ? requireJournal(journals, intent.journalId)
        : requestedSkippedIds.length > 0
          ? requireJournal(journals, requestedSkippedIds[0])
          : null;
      const retiredPlannedJournal = intent.retiredPlannedJournalId
        ? requireJournal(journals, intent.retiredPlannedJournalId)
        : null;
      const extraSkippedJournals = intent.journalId
        ? requestedSkippedIds.map(id => requireJournal(journals, id))
        : requestedSkippedIds.slice(1).map(id => requireJournal(journals, id));
      if (
        !primaryJournal &&
        !retiredPlannedJournal &&
        extraSkippedJournals.length === 0 &&
        !plannedPayment
      ) {
        return null;
      }

      const allJournalIds = [
        ...(primaryJournal ? [primaryJournal.id] : []),
        ...(retiredPlannedJournal ? [retiredPlannedJournal.id] : []),
        ...extraSkippedJournals.map(journal => journal.id),
      ];
      const txs = dedupeById(
        allJournalIds.flatMap(id => bucket.transactionsByJournal.get(id) ?? []),
      );
      const metadataRows = primaryJournal
        ? dedupeById(bucket.metadataByJournal.get(primaryJournal.id) ?? [])
        : [];
      const openItems = dedupeById(
        allJournalIds.flatMap(id => bucket.openItemsByOriginJournal.get(id) ?? []),
      );
      const allocations = dedupeById(
        allJournalIds.flatMap(id => bucket.allocationsBySettlementJournal.get(id) ?? []),
      );
      const inbox = collectInboxRecords(bucket, allJournalIds, intent.inboxRecordIds ?? [], now);
      const payload: SyncPlannedPaymentOccurrenceSettlePayload = {
        plannedPaymentId: intent.plannedPaymentId,
        occurrenceDay: intent.occurrenceDay,
        journal: primaryJournal ? serializeSyncJournal(primaryJournal, now) : null,
        retiredPlannedJournal: retiredPlannedJournal
          ? serializeSyncJournal(retiredPlannedJournal, now)
          : null,
        ...(extraSkippedJournals.length > 0
          ? {
              additionalSkippedJournals: extraSkippedJournals.map(journal =>
                serializeSyncJournal(journal, now),
              ),
            }
          : {}),
        transactions: txs.map(tx => serializeSyncTransaction(tx, now)),
        journalMetadata: metadataRows.length
          ? serializeSyncJournalMetadata(metadataRows[metadataRows.length - 1], now)
          : null,
        openItems: openItems.map(item => serializeSyncOpenItem(item, now)),
        settlementAllocations: allocations.map(alloc =>
          serializeSyncSettlementAllocation(alloc, now),
        ),
        inboxRecords: inbox.payloads,
        plannedPayment: plannedPayment
          ? serializeSyncPlannedPaymentCursor(plannedPayment, now)
          : null,
      };
      const primaryKey = primaryJournal
        ? formatSyncAggregateKey('journal', primaryJournal.id)
        : formatSyncAggregateKey('planned_payment', intent.plannedPaymentId);
      const aggregateKeys: SyncAggregateKey[] = [
        primaryKey,
        ...(retiredPlannedJournal
          ? [formatSyncAggregateKey('journal', retiredPlannedJournal.id)]
          : []),
        ...extraSkippedJournals.map(journal => formatSyncAggregateKey('journal', journal.id)),
        ...(plannedPayment
          ? [formatSyncAggregateKey('planned_payment', intent.plannedPaymentId)]
          : []),
        ...openItems.map(item => formatSyncAggregateKey('open_item', item.id)),
        ...inbox.payloads.map(record => formatSyncAggregateKey('inbox_record', record.id)),
      ];
      const dependencies = excludeSelfKeys(
        [
          formatSyncAggregateKey('planned_payment', intent.plannedPaymentId),
          ...txs.map(tx => formatSyncAggregateKey('account', tx.accountId)),
          ...collectMetadataAccountDependencies(metadataRows),
          ...collectPeopleDependencies(openItems, allocations),
        ],
        aggregateKeys,
      );
      return {
        workplaceId: intent.workplaceId,
        kind: 'planned_payment.occurrence_settle',
        primaryAggregateKey: primaryKey,
        aggregateKeys,
        dependencies,
        payload,
        auditEvents: collectAuditEvents(
          bucket,
          allJournalIds,
          inbox.models.map(record => record.id),
          now,
          plannedPayment
            ? {
                plannedPaymentId: intent.plannedPaymentId,
                correlationId: intent.correlationId,
              }
            : undefined,
        ),
        clientEditedAt: now,
      };
    }
  }
}

/** Preloads Journal rows needed for outbox serialization before model preparation runs. */
export async function preloadJournalOutboxJournals(
  journalIdsByWorkplace: ReadonlyMap<WorkplaceId, ReadonlySet<JournalId>>,
): Promise<Map<WorkplaceId, Map<JournalId, Journal>>> {
  const preloaded = new Map<WorkplaceId, Map<JournalId, Journal>>();
  await Promise.all(
    [...journalIdsByWorkplace].map(async ([workplaceId, idSet]) => {
      const ids = [...idSet];
      if (ids.length === 0) return;
      const fetched = await database.collections
        .get<Journal>('journals')
        .query(Q.where('workplace_id', workplaceId), Q.where('id', Q.oneOf(ids)))
        .fetch();
      preloaded.set(workplaceId, new Map(fetched.map(journal => [journal.id, journal])));
    }),
  );
  return preloaded;
}

/**
 * Synchronously builds per-workplace journal outbox enqueue inputs from preloaded journals
 * and staged session operations so zero awaits run after model preparation.
 */
export function buildJournalOutboxInputsByWorkplaceSync(params: {
  intents: readonly JournalSyncIntent[];
  operations: readonly Model[];
  emailOnlyCaptureJournalIds?: ReadonlySet<JournalId>;
  claimedJournalIds?: ReadonlySet<JournalId>;
  preloadedJournalsByWorkplace?: ReadonlyMap<WorkplaceId, ReadonlyMap<JournalId, Journal>>;
  clientEditedAt?: number;
}): Map<WorkplaceId, EnqueueSyncOutboxActionInput[]> {
  const {
    intents,
    operations,
    emailOnlyCaptureJournalIds = new Set(),
    claimedJournalIds = new Set(),
    preloadedJournalsByWorkplace,
    clientEditedAt,
  } = params;
  const modelsByWorkplace = collectModelsByWorkplace(operations);

  const intentsByWorkplace = new Map<WorkplaceId, JournalSyncIntent[]>();
  for (const intent of intents) {
    appendToMapArray(intentsByWorkplace, intent.workplaceId, intent);
  }
  for (const [workplaceId, bucket] of modelsByWorkplace) {
    if (
      !intentsByWorkplace.has(workplaceId) &&
      hasJournalRelevantModels(bucket, emailOnlyCaptureJournalIds)
    ) {
      intentsByWorkplace.set(workplaceId, []);
    }
  }
  if (intentsByWorkplace.size === 0) return new Map();

  const now = clientEditedAt ?? Date.now();
  const inputsByWorkplace = new Map<WorkplaceId, EnqueueSyncOutboxActionInput[]>();

  for (const [workplaceId, rawIntents] of intentsByWorkplace) {
    const bucket = modelsByWorkplace.get(workplaceId) ?? emptyWorkplaceModels();
    const resolvedIntents = normalizeIntents(
      rawIntents,
      bucket,
      emailOnlyCaptureJournalIds,
      claimedJournalIds,
    );
    if (resolvedIntents.length === 0) continue;

    const journals = new Map<JournalId, Journal>(
      preloadedJournalsByWorkplace?.get(workplaceId) ?? [],
    );
    for (const [id, journal] of bucket.journalsById) {
      journals.set(id, journal);
    }
    const inputs: EnqueueSyncOutboxActionInput[] = [];

    for (const intent of resolvedIntents) {
      const built = buildActionForIntent({ intent, bucket, journals, now });
      if (built) inputs.push(built);
    }
    if (inputs.length > 0) {
      inputsByWorkplace.set(workplaceId, inputs);
    }
  }

  return inputsByWorkplace;
}

/**
 * Builds per-workplace journal outbox enqueue inputs from session intents and staged operations.
 */
export async function buildJournalOutboxInputsByWorkplace(params: {
  intents: readonly JournalSyncIntent[];
  operations: readonly Model[];
  emailOnlyCaptureJournalIds?: ReadonlySet<JournalId>;
  claimedJournalIds?: ReadonlySet<JournalId>;
  clientEditedAt?: number;
}): Promise<Map<WorkplaceId, EnqueueSyncOutboxActionInput[]>> {
  const {
    intents,
    operations,
    emailOnlyCaptureJournalIds = new Set(),
    claimedJournalIds = new Set(),
  } = params;
  const modelsByWorkplace = collectModelsByWorkplace(operations);
  const intentsByWorkplace = new Map<WorkplaceId, JournalSyncIntent[]>();
  for (const intent of intents) {
    appendToMapArray(intentsByWorkplace, intent.workplaceId, intent);
  }
  for (const [workplaceId, bucket] of modelsByWorkplace) {
    if (
      !intentsByWorkplace.has(workplaceId) &&
      hasJournalRelevantModels(bucket, emailOnlyCaptureJournalIds)
    ) {
      intentsByWorkplace.set(workplaceId, []);
    }
  }
  if (intentsByWorkplace.size === 0) return new Map();

  const missingByWorkplace = new Map<WorkplaceId, ReadonlySet<JournalId>>();
  for (const [workplaceId, rawIntents] of intentsByWorkplace) {
    const bucket = modelsByWorkplace.get(workplaceId) ?? emptyWorkplaceModels();
    const resolvedIntents = normalizeIntents(
      rawIntents,
      bucket,
      emailOnlyCaptureJournalIds,
      claimedJournalIds,
    );
    const required = collectReferencedJournalIds(resolvedIntents).filter(
      id => !bucket.journalsById.has(id),
    );
    if (required.length > 0) missingByWorkplace.set(workplaceId, new Set(required));
  }
  const preloadedJournalsByWorkplace = await preloadJournalOutboxJournals(missingByWorkplace);
  return buildJournalOutboxInputsByWorkplaceSync({
    ...params,
    preloadedJournalsByWorkplace,
  });
}

/**
 * Converts session journal intents and staged WatermelonDB operations into durable
 * outbox create operations to commit inside the same `database.batch`.
 */
export async function prepareJournalOutboxOperations(params: {
  intents: readonly JournalSyncIntent[];
  operations: readonly Model[];
  emailOnlyCaptureJournalIds?: ReadonlySet<JournalId>;
  claimedJournalIds?: ReadonlySet<JournalId>;
  clientEditedAt?: number;
}): Promise<() => Model[]> {
  const inputsByWorkplace = await buildJournalOutboxInputsByWorkplace(params);
  return prepareOutboxBatchesByWorkplace(inputsByWorkplace);
}

function buildHistoricalMetadataInputs(
  workplaceId: WorkplaceId,
  metadataModels: readonly JournalMetadata[],
  journalById: ReadonlyMap<JournalId, Journal>,
  now: number,
): EnqueueSyncOutboxActionInput[] {
  const metadataByJournal = new Map<JournalId, JournalMetadata>();
  for (const model of metadataModels) {
    if (model.workplaceId !== workplaceId) continue;
    const previous = metadataByJournal.get(model.journalId);
    if (!previous || model.hasHistoricalSmsEvidence) {
      metadataByJournal.set(model.journalId, model);
    }
  }
  const inputs: EnqueueSyncOutboxActionInput[] = [];
  for (const [journalId, metadata] of metadataByJournal) {
    const journal = journalById.get(journalId);
    if (!journal) continue;
    const payload: SyncJournalUpsertPayload = {
      journal: serializeSyncJournal(journal, now),
      transactions: [],
      journalMetadata: serializeSyncJournalMetadata(metadata, now),
      openItems: [],
      settlementAllocations: [],
      inboxRecords: [],
    };
    inputs.push({
      workplaceId,
      kind: 'journal.upsert',
      primaryAggregateKey: formatSyncAggregateKey('journal', journalId),
      aggregateKeys: [formatSyncAggregateKey('journal', journalId)],
      dependencies: excludeSelfKeys(
        [
          ...collectMetadataAccountDependencies([metadata]),
          ...(journal.plannedPaymentId
            ? [formatSyncAggregateKey('planned_payment', journal.plannedPaymentId)]
            : []),
        ],
        [formatSyncAggregateKey('journal', journalId)],
      ),
      payload,
      auditEvents: [],
      clientEditedAt: now,
    });
  }
  return inputs;
}

/**
 * Synchronously prepares `journal.upsert` outbox operations for chunked `JournalMetadata`
 * historical updates using preloaded journals and outbox context.
 */
export function prepareHistoricalMetadataOutboxOperationsSync(
  workplaceId: WorkplaceId,
  metadataModels: readonly JournalMetadata[],
  journalById: ReadonlyMap<JournalId, Journal>,
  outboxContext: ReadonlyMap<WorkplaceId, SyncOutboxWorkplaceContext>,
  clientEditedAt?: number,
): Model[] {
  if (metadataModels.length === 0) return [];
  const inputs = buildHistoricalMetadataInputs(
    workplaceId,
    metadataModels,
    journalById,
    clientEditedAt ?? Date.now(),
  );
  if (inputs.length === 0) return [];
  return prepareWorkplaceOutboxBatchSync(workplaceId, inputs, outboxContext)();
}

/**
 * Enqueues `journal.upsert` outbox actions for chunked `JournalMetadata` historical updates
 * inside the caller's active `database.write`.
 */
export async function prepareHistoricalMetadataOutboxOperations(
  workplaceId: WorkplaceId,
  metadataModels: readonly JournalMetadata[],
  clientEditedAt?: number,
): Promise<() => Model[]> {
  if (metadataModels.length === 0) return () => [];

  const now = clientEditedAt ?? Date.now();
  const journalIds = [
    ...new Set(
      metadataModels
        .filter(model => model.workplaceId === workplaceId)
        .map(model => model.journalId),
    ),
  ];
  if (journalIds.length === 0) return () => [];

  const journals = await database.collections
    .get<Journal>('journals')
    .query(Q.where('workplace_id', workplaceId), Q.where('id', Q.oneOf(journalIds)))
    .fetch();
  const journalById = new Map(journals.map(journal => [journal.id, journal]));
  const inputs = buildHistoricalMetadataInputs(workplaceId, metadataModels, journalById, now);

  if (inputs.length === 0) return () => [];
  return prepareWorkplaceOutboxBatch(workplaceId, inputs);
}
