import {
  validatePartialSyncJournal,
  validateSyncInboxRecordPayload,
  validateSyncJournalMetadataPayload,
  validateSyncJournalPayload,
  validateSyncOpenItemPayload,
  validateSyncSettlementAllocationPayload,
  validateSyncTransactionPayload,
} from '@/src/services/sync/contractValidator';
import {
  isRowSoftDeleted,
  prepareSyncedInboxRecord,
  prepareSyncedJournalMetadata,
  prepareSyncedOpenItem,
  prepareSyncedSettlementAllocation,
  setTimestamps,
} from '@/src/data/repositories/syncEntityRowPrep';
import type { LoadedSyncEntities } from '@/src/data/repositories/syncEntityStore';
import { SyncConflictInvariantError } from '@/src/services/sync/conflictEntityTypes';
import {
  sanitizeSyncAuditChanges,
  type SyncJournalMetadataPayload,
  type SyncJournalPayload,
  type SyncOpenItemPayload,
  type SyncSettlementAllocationPayload,
  type SyncTransactionPayload,
} from '@/src/services/sync/journalSyncPayload';
import {
  formatSyncAggregateKey,
  type SyncAggregateKey,
  type SyncAuditEventPayload,
} from '@/src/services/sync/outboxContracts';
import { AuditAction, JournalStatus, TransactionType } from '@/src/types/enums';
import type { WorkplaceId } from '@/src/types/ids';
import { generator } from '@/src/utils/idGenerator';
import type {
  ConflictResolutionContextSnapshot,
  LocalApplySideEffects,
  PreparedKeepMineProposal,
  SyncConflictEntityOperation,
} from './syncConflictEntityOperations';

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function emptySideEffects(): LocalApplySideEffects {
  return {
    ops: [],
    stagedActiveOverrides: new Map(),
    updatedSettings: null,
    rebuildRequests: [],
  };
}

function assertPostedJournalBalanced(
  journal: SyncJournalPayload,
  transactions: readonly SyncTransactionPayload[],
  loaded: LoadedSyncEntities,
): void {
  if (journal.deletedAt !== null || journal.status !== JournalStatus.POSTED) return;
  const activeLines = transactions.filter(t => t.journalId === journal.id && t.deletedAt === null);
  if (activeLines.length < 2) {
    throw new SyncConflictInvariantError(
      `Cannot reinstate or apply POSTED journal ${journal.id} with fewer than 2 active transactions`,
    );
  }
  let balanceDiff = 0;
  for (const line of activeLines) {
    if (line.amount <= 0 || !Number.isFinite(line.amount)) {
      throw new SyncConflictInvariantError(`Invalid transaction amount on journal ${journal.id}`);
    }
    const account = loaded.accountsById.get(line.accountId);
    if (!account || isRowSoftDeleted(account)) {
      throw new SyncConflictInvariantError(
        `Referenced account ${line.accountId} is missing or deleted for journal ${journal.id}`,
      );
    }
    const weighted = line.amount * (line.exchangeRate ?? 1);
    balanceDiff += line.transactionType === TransactionType.DEBIT ? weighted : -weighted;
  }
  if (Math.abs(balanceDiff) > 0.01) {
    throw new SyncConflictInvariantError(
      `POSTED journal ${journal.id} is unbalanced (diff=${balanceDiff.toFixed(4)})`,
    );
  }
}

function assertNoReversalCreationOrUndo(
  conflict: ConflictResolutionContextSnapshot,
  proposedJournal: SyncJournalPayload,
  loaded: LoadedSyncEntities,
): void {
  if (conflict.proposedAction.kind === 'journal.reverse') {
    throw new SyncConflictInvariantError(
      'Creating or undoing a reversal through sync conflict resolution is not supported in Phase 1',
    );
  }
  const existingLocal = loaded.journalsById.get(proposedJournal.id);
  const acceptedJournalRaw = isObject(conflict.acceptedState.journal)
    ? (conflict.acceptedState.journal as Partial<SyncJournalPayload>)
    : Array.isArray(conflict.acceptedState.journals)
      ? (conflict.acceptedState.journals as Partial<SyncJournalPayload>[]).find(
          j => j.id === proposedJournal.id,
        )
      : undefined;

  const baselineOrig =
    acceptedJournalRaw?.originalJournalId ?? existingLocal?.originalJournalId ?? null;
  const baselineRev =
    acceptedJournalRaw?.reversingJournalId ?? existingLocal?.reversingJournalId ?? null;
  if (
    (proposedJournal.originalJournalId ?? null) !== (baselineOrig ?? null) ||
    (proposedJournal.reversingJournalId ?? null) !== (baselineRev ?? null)
  ) {
    throw new SyncConflictInvariantError(
      'Reversal links cannot be created or undone through sync conflict resolution',
    );
  }
}

function buildJournalReinstatementAuditEvent(
  workplaceId: WorkplaceId,
  journal: SyncJournalPayload,
  conflict: ConflictResolutionContextSnapshot,
  nowMs: number,
  restoredCounts: { transactions: number; openItems: number; settlementAllocations: number },
): SyncAuditEventPayload {
  const changes = sanitizeSyncAuditChanges(
    JSON.stringify({
      schemaVersion: 2,
      action: AuditAction.UPDATE,
      eventType: 'journal.reinstated',
      source: 'sync',
      undoable: false,
      details: {
        conflictId: conflict.conflictId,
        acceptedRevision: conflict.acceptedRevision,
        reinstatedFromDeletion: true,
        restoredTransactions: restoredCounts.transactions,
        restoredOpenItems: restoredCounts.openItems,
        restoredSettlementAllocations: restoredCounts.settlementAllocations,
      },
      after: {
        journalDate: journal.journalDate,
        description: journal.description,
        currencyCode: journal.currencyCode,
        status: journal.status,
        totalAmount: journal.totalAmount,
        transactionCount: journal.transactionCount,
        originalJournalId: journal.originalJournalId,
        reversingJournalId: journal.reversingJournalId,
        deletedAt: null,
      },
    }),
  );
  return {
    id: `aud-reinstate-${generator()}`,
    workplaceId,
    entityType: 'journal',
    entityId: journal.id,
    action: AuditAction.UPDATE,
    changes,
    timestamp: nowMs,
    createdAt: nowMs,
    source: 'sync',
    eventType: 'journal.reinstated',
    correlationId: conflict.conflictId,
  };
}

function buildDivergedOccurrenceKeepMineProposal(params: {
  conflict: ConflictResolutionContextSnapshot;
  journal: SyncJournalPayload;
  transactions: SyncTransactionPayload[];
  openItems: SyncOpenItemPayload[];
  settlementAllocations: SyncSettlementAllocationPayload[];
  payload: Record<string, unknown>;
  loaded: LoadedSyncEntities;
  nowMs: number;
}): PreparedKeepMineProposal {
  const {
    conflict,
    journal,
    transactions,
    openItems,
    settlementAllocations,
    payload,
    loaded,
    nowMs,
  } = params;
  const duplicateJournalId = journal.id;
  const canonicalJournalId = conflict.entityId as SyncJournalPayload['id'];
  journal.id = canonicalJournalId;
  journal.deletedAt = null;
  journal.updatedAt = nowMs;

  const retargetedTxs: SyncTransactionPayload[] = [];
  const incomingTxIds = new Set<string>();
  for (const tx of transactions) {
    const nextTx: SyncTransactionPayload = {
      ...tx,
      journalId: tx.journalId === duplicateJournalId ? canonicalJournalId : tx.journalId,
      updatedAt: nowMs,
    };
    retargetedTxs.push(nextTx);
    incomingTxIds.add(nextTx.id);
  }

  const retiredCanonicalTxIds = new Set<string>();
  const acceptedTxs = Array.isArray(conflict.acceptedState.transactions)
    ? conflict.acceptedState.transactions.map(item => validateSyncTransactionPayload(item))
    : [];
  for (const oldTx of acceptedTxs) {
    if (
      oldTx.journalId === canonicalJournalId &&
      oldTx.deletedAt === null &&
      !incomingTxIds.has(oldTx.id) &&
      !retiredCanonicalTxIds.has(oldTx.id)
    ) {
      retiredCanonicalTxIds.add(oldTx.id);
      retargetedTxs.push({ ...oldTx, deletedAt: nowMs, updatedAt: nowMs });
    }
  }
  for (const localTx of loaded.txByJournalId.get(canonicalJournalId) ?? []) {
    if (
      !isRowSoftDeleted(localTx) &&
      !incomingTxIds.has(localTx.id) &&
      !retiredCanonicalTxIds.has(localTx.id)
    ) {
      retiredCanonicalTxIds.add(localTx.id);
      retargetedTxs.push({
        id: localTx.id,
        workplaceId: conflict.workplaceId,
        journalId: canonicalJournalId,
        accountId: localTx.accountId,
        amount: localTx.amount,
        transactionType: localTx.transactionType,
        currencyCode: localTx.currencyCode,
        transactionDate: localTx.transactionDate,
        notes: localTx.notes ?? null,
        exchangeRate: localTx.exchangeRate ?? null,
        createdAt: localTx.createdAt.getTime(),
        updatedAt: nowMs,
        deletedAt: nowMs,
      });
    }
  }

  const rawMeta = isObject(payload.journalMetadata)
    ? validateSyncJournalMetadataPayload(payload.journalMetadata)
    : null;
  const nextMeta = rawMeta
    ? {
        ...rawMeta,
        journalId:
          rawMeta.journalId === duplicateJournalId ? canonicalJournalId : rawMeta.journalId,
        updatedAt: nowMs,
      }
    : null;
  for (const oi of openItems) {
    if (oi.originatingJournalId === duplicateJournalId) {
      oi.originatingJournalId = canonicalJournalId;
      oi.updatedAt = nowMs;
    }
  }
  for (const sa of settlementAllocations) {
    if (sa.settlementJournalId === duplicateJournalId) {
      sa.settlementJournalId = canonicalJournalId;
      sa.updatedAt = nowMs;
    }
  }
  const inboxRecords = (Array.isArray(payload.inboxRecords) ? payload.inboxRecords : []).map(item =>
    validateSyncInboxRecordPayload(item),
  );
  for (const inb of inboxRecords) {
    if (inb.linkedJournalId === duplicateJournalId) {
      inb.linkedJournalId = canonicalJournalId;
      inb.updatedAt = nowMs;
    }
    if (inb.duplicateJournalId === duplicateJournalId) {
      inb.duplicateJournalId = canonicalJournalId;
      inb.updatedAt = nowMs;
    }
  }

  assertPostedJournalBalanced(journal, retargetedTxs, loaded);

  const canonicalKey = formatSyncAggregateKey('journal', canonicalJournalId);
  const nextAggregateKeys: SyncAggregateKey[] = [
    canonicalKey,
    ...openItems.map(oi => formatSyncAggregateKey('open_item', oi.id)),
    ...inboxRecords.map(inb => formatSyncAggregateKey('inbox_record', inb.id)),
  ];
  const existingAudits = Array.isArray(conflict.proposedAction.auditEvents)
    ? conflict.proposedAction.auditEvents.map(ev =>
        ev.entityType === 'journal' && ev.entityId === duplicateJournalId
          ? { ...ev, entityId: canonicalJournalId }
          : ev,
      )
    : [];

  return {
    kind: 'journal.upsert',
    primaryAggregateKey: canonicalKey,
    aggregateKeys: [...new Set(nextAggregateKeys)],
    baseRevisions: { [canonicalKey]: conflict.acceptedRevision },
    dependencies: [...new Set(conflict.proposedAction.dependencies ?? [])].filter(
      dep => dep !== formatSyncAggregateKey('journal', duplicateJournalId) && dep !== canonicalKey,
    ),
    payload: {
      journal,
      transactions: retargetedTxs,
      journalMetadata: nextMeta,
      openItems,
      settlementAllocations,
      inboxRecords,
    },
    auditEvents: existingAudits,
    localAuditEventsToCreate: [],
    clientEditedAt: nowMs,
  };
}

function reinstateDeletedJournalPayload(params: {
  conflict: ConflictResolutionContextSnapshot;
  journal: SyncJournalPayload;
  transactions: SyncTransactionPayload[];
  openItems: SyncOpenItemPayload[];
  settlementAllocations: SyncSettlementAllocationPayload[];
  loaded: LoadedSyncEntities;
  nowMs: number;
}): SyncAuditEventPayload {
  const { conflict, journal, transactions, openItems, settlementAllocations, loaded, nowMs } =
    params;

  journal.deletedAt = null;
  journal.updatedAt = nowMs;

  const hasActiveLines = transactions.some(t => t.journalId === journal.id && t.deletedAt === null);
  let restoredTxCount = 0;
  for (const tx of transactions) {
    if (tx.journalId === journal.id && (!hasActiveLines || tx.deletedAt === null)) {
      tx.deletedAt = null;
      tx.updatedAt = nowMs;
      restoredTxCount++;
    }
  }

  const restoredOpenItemIds = new Map<string, SyncOpenItemPayload>();
  for (const oi of openItems) {
    if (oi.originatingJournalId === journal.id) {
      const person = loaded.peopleById.get(oi.personId);
      const account = loaded.accountsById.get(oi.accountId);
      if (person && isRowSoftDeleted(person)) {
        throw new SyncConflictInvariantError(
          `Cannot reinstate open item ${oi.id}: person ${oi.personId} is deleted`,
        );
      }
      if (account && isRowSoftDeleted(account)) {
        throw new SyncConflictInvariantError(
          `Cannot reinstate open item ${oi.id}: account ${oi.accountId} is deleted`,
        );
      }
      oi.deletedAt = null;
      oi.updatedAt = nowMs;
      restoredOpenItemIds.set(oi.id, oi);
    }
  }

  const allocTotalsByOpenItem = new Map<string, number>();
  let restoredSettlementCount = 0;
  for (const sa of settlementAllocations) {
    if (sa.settlementJournalId === journal.id) {
      if (sa.amount <= 0 || !Number.isFinite(sa.amount)) {
        throw new SyncConflictInvariantError(`Invalid settlement allocation amount on ${sa.id}`);
      }
      const restoredOi = restoredOpenItemIds.get(sa.openItemId);
      const localOi = loaded.openItemsById.get(sa.openItemId);
      const maxAmount = restoredOi
        ? restoredOi.originalAmount
        : localOi && !isRowSoftDeleted(localOi)
          ? localOi.originalAmount
          : null;
      if (maxAmount === null) {
        throw new SyncConflictInvariantError(
          `Cannot reinstate settlement allocation ${sa.id}: open item ${sa.openItemId} is missing or deleted`,
        );
      }
      const nextTotal = (allocTotalsByOpenItem.get(sa.openItemId) ?? 0) + sa.amount;
      if (nextTotal > maxAmount + 0.01) {
        throw new SyncConflictInvariantError(
          `Settlement allocations exceed open item ${sa.openItemId} original amount`,
        );
      }
      allocTotalsByOpenItem.set(sa.openItemId, nextTotal);
      sa.deletedAt = null;
      sa.isActive = true;
      sa.updatedAt = nowMs;
      restoredSettlementCount++;
    }
  }

  assertPostedJournalBalanced(journal, transactions, loaded);

  return buildJournalReinstatementAuditEvent(conflict.workplaceId, journal, conflict, nowMs, {
    transactions: restoredTxCount,
    openItems: restoredOpenItemIds.size,
    settlementAllocations: restoredSettlementCount,
  });
}

export function createJournalConflictOperation(deps: {
  baseProposalFields: (
    conflict: ConflictResolutionContextSnapshot,
    knownRevisions: Readonly<Record<SyncAggregateKey, number>>,
    nowMs: number,
    overridePayload?: Record<string, unknown>,
    extraAuditEvents?: SyncAuditEventPayload[],
  ) => PreparedKeepMineProposal;
  stageJournalPayload: (
    workplaceId: WorkplaceId,
    jrn: SyncJournalPayload,
    loaded: LoadedSyncEntities,
    fx: LocalApplySideEffects,
  ) => void;
  stageTransactionPayload: (
    workplaceId: WorkplaceId,
    tx: SyncTransactionPayload,
    loaded: LoadedSyncEntities,
    fx: LocalApplySideEffects,
  ) => void;
}): SyncConflictEntityOperation {
  const { baseProposalFields, stageJournalPayload, stageTransactionPayload } = deps;

  return {
    entityType: 'journal',
    collectTargetIds(conflict, ids) {
      const addJournal = (id: string) => {
        ids.journalIds.add(id);
        ids.journalChildrenJournalIds.add(id);
        ids.inboxLinkedJournalIds.add(id);
      };
      addJournal(conflict.entityId);
      const payload = conflict.proposedAction.payload;
      if (isObject(payload.journal) && typeof payload.journal.id === 'string') {
        addJournal(payload.journal.id);
      }
      if (Array.isArray(payload.journals)) {
        for (const j of payload.journals) {
          if (isObject(j) && typeof j.id === 'string') addJournal(j.id);
        }
      }
      if (Array.isArray(payload.transactions)) {
        for (const t of payload.transactions) {
          if (isObject(t) && typeof t.accountId === 'string') ids.accountIds.add(t.accountId);
        }
      }
      if (Array.isArray(payload.openItems)) {
        for (const oi of payload.openItems) {
          if (isObject(oi) && typeof oi.id === 'string') ids.openItemIds.add(oi.id);
          if (isObject(oi) && typeof oi.personId === 'string') ids.personIds.add(oi.personId);
        }
      }
      if (Array.isArray(payload.settlementAllocations)) {
        for (const sa of payload.settlementAllocations) {
          if (isObject(sa) && typeof sa.id === 'string') ids.settlementIds.add(sa.id);
          if (isObject(sa) && typeof sa.openItemId === 'string') ids.openItemIds.add(sa.openItemId);
          if (isObject(sa) && typeof sa.personId === 'string') ids.personIds.add(sa.personId);
        }
      }
      if (Array.isArray(payload.inboxRecords)) {
        for (const inb of payload.inboxRecords) {
          if (isObject(inb) && typeof inb.id === 'string') ids.inboxIds.add(inb.id);
        }
      }
    },
    prepareKeepMineProposal(conflict, loaded, knownRevisions, nowMs) {
      if (conflict.proposedAction.kind === 'journal.reverse') {
        throw new SyncConflictInvariantError(
          'Creating or undoing a reversal through sync conflict resolution is not supported in Phase 1',
        );
      }
      const payload = cloneJson(conflict.proposedAction.payload);
      const extraAudits: SyncAuditEventPayload[] = [];

      if (isObject(payload.journal)) {
        const journal = validateSyncJournalPayload(payload.journal);
        payload.journal = journal;
        assertNoReversalCreationOrUndo(conflict, journal, loaded);

        const transactions = (Array.isArray(payload.transactions) ? payload.transactions : []).map(
          validateSyncTransactionPayload,
        );
        const openItems = (Array.isArray(payload.openItems) ? payload.openItems : []).map(
          validateSyncOpenItemPayload,
        );
        const settlementAllocations = (
          Array.isArray(payload.settlementAllocations) ? payload.settlementAllocations : []
        ).map(validateSyncSettlementAllocationPayload);

        if (Array.isArray(payload.transactions)) payload.transactions = transactions;
        if (Array.isArray(payload.openItems)) payload.openItems = openItems;
        if (Array.isArray(payload.settlementAllocations)) {
          payload.settlementAllocations = settlementAllocations;
        }

        if (
          conflict.conflictReason === 'planned_occurrence_diverged' &&
          journal.id !== conflict.entityId
        ) {
          return buildDivergedOccurrenceKeepMineProposal({
            conflict,
            journal,
            transactions,
            openItems,
            settlementAllocations,
            payload,
            loaded,
            nowMs,
          });
        }

        if (conflict.conflictReason === 'accepted_deletion') {
          extraAudits.push(
            reinstateDeletedJournalPayload({
              conflict,
              journal,
              transactions,
              openItems,
              settlementAllocations,
              loaded,
              nowMs,
            }),
          );
        } else {
          assertPostedJournalBalanced(journal, transactions, loaded);
        }
      }

      return baseProposalFields(conflict, knownRevisions, nowMs, payload, extraAudits);
    },
    prepareLocalApplyForProposal(workplaceId, proposal, loaded) {
      const fx = emptySideEffects();
      const p = proposal.payload;
      if (isObject(p.journal)) {
        stageJournalPayload(workplaceId, validateSyncJournalPayload(p.journal), loaded, fx);
      }
      if (Array.isArray(p.journals)) {
        for (const j of p.journals.map(validateSyncJournalPayload)) {
          stageJournalPayload(workplaceId, j, loaded, fx);
        }
      }
      if (Array.isArray(p.transactions)) {
        for (const tx of p.transactions.map(validateSyncTransactionPayload)) {
          stageTransactionPayload(workplaceId, tx, loaded, fx);
        }
      }
      if (isObject(p.journalMetadata)) {
        const meta: SyncJournalMetadataPayload = validateSyncJournalMetadataPayload(
          p.journalMetadata,
        );
        fx.ops.push(
          prepareSyncedJournalMetadata(loaded.journalMetaById.get(meta.id), workplaceId, meta),
        );
      }
      if (Array.isArray(p.openItems)) {
        for (const oi of p.openItems.map(validateSyncOpenItemPayload)) {
          fx.ops.push(prepareSyncedOpenItem(loaded.openItemsById.get(oi.id), workplaceId, oi));
          fx.stagedActiveOverrides.set(
            formatSyncAggregateKey('open_item', oi.id),
            oi.deletedAt === null,
          );
        }
      }
      if (Array.isArray(p.settlementAllocations)) {
        for (const sa of p.settlementAllocations.map(validateSyncSettlementAllocationPayload)) {
          fx.ops.push(
            prepareSyncedSettlementAllocation(loaded.settlementsById.get(sa.id), workplaceId, sa),
          );
          fx.stagedActiveOverrides.set(
            formatSyncAggregateKey('settlement_allocation', sa.id),
            sa.deletedAt === null && sa.isActive,
          );
        }
      }
      if (Array.isArray(p.inboxRecords)) {
        for (const inb of p.inboxRecords.map(validateSyncInboxRecordPayload)) {
          fx.ops.push(prepareSyncedInboxRecord(loaded.inboxById.get(inb.id), workplaceId, inb));
          fx.stagedActiveOverrides.set(formatSyncAggregateKey('inbox_record', inb.id), true);
        }
      }
      return fx;
    },
    prepareLocalApplyForAcceptedState(workplaceId, conflict, loaded) {
      const fx = emptySideEffects();
      const accepted = conflict.acceptedState;
      const rawJournal = isObject(accepted.journal)
        ? accepted.journal
        : Array.isArray(accepted.journals)
          ? accepted.journals.find(item => isObject(item) && item.id === conflict.entityId)
          : undefined;
      if (rawJournal) {
        if ('currencyCode' in rawJournal) {
          stageJournalPayload(workplaceId, validateSyncJournalPayload(rawJournal), loaded, fx);
        } else {
          const journal = validatePartialSyncJournal(rawJournal);
          if (journal.id !== conflict.entityId) {
            throw new SyncConflictInvariantError('Journal id mismatch');
          }
          const existing = loaded.journalsById.get(conflict.entityId);
          if (existing) {
            fx.ops.push(
              existing.prepareUpdate(row => {
                if (journal.status !== undefined) row.status = journal.status;
                setTimestamps(row, { deletedAt: journal.deletedAt, updatedAt: journal.updatedAt });
              }),
            );
          }
          if (journal.deletedAt != null) fx.stagedActiveOverrides.set(conflict.aggregateKey, false);
        }
      }
      if (Array.isArray(accepted.transactions)) {
        for (const tx of accepted.transactions.map(validateSyncTransactionPayload)) {
          stageTransactionPayload(workplaceId, tx, loaded, fx);
        }
      } else if (accepted.deleted === true) {
        const deletedAt =
          (isObject(accepted.journal) && typeof accepted.journal.deletedAt === 'number'
            ? accepted.journal.deletedAt
            : null) ?? Date.now();
        const existing = loaded.journalsById.get(conflict.entityId);
        if (existing) {
          fx.ops.push(existing.prepareUpdate(row => setTimestamps(row, { deletedAt })));
        }
        for (const tx of loaded.txByJournalId.get(conflict.entityId) ?? []) {
          fx.rebuildRequests.push({
            workplaceId,
            accountId: tx.accountId,
            fromDate: tx.transactionDate,
          });
          fx.ops.push(tx.prepareUpdate(row => setTimestamps(row, { deletedAt })));
        }
        for (const oi of loaded.openItemsByJournalId.get(conflict.entityId) ?? []) {
          fx.ops.push(oi.prepareUpdate(row => setTimestamps(row, { deletedAt })));
          fx.stagedActiveOverrides.set(formatSyncAggregateKey('open_item', oi.id), false);
        }
        for (const sa of loaded.settlementsByJournalId.get(conflict.entityId) ?? []) {
          fx.ops.push(
            sa.prepareUpdate(row => {
              row.isActive = false;
              setTimestamps(row, { deletedAt });
            }),
          );
          fx.stagedActiveOverrides.set(
            formatSyncAggregateKey('settlement_allocation', sa.id),
            false,
          );
        }
        fx.stagedActiveOverrides.set(conflict.aggregateKey, false);
      }
      return fx;
    },
  };
}
