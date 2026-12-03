import {
  stageJournalSyncIntent,
  stageModelWrite,
  type AccountingWriteSession,
} from '@/src/data/repositories/AccountingWriteSession';
import { auditRepository } from '@/src/data/repositories/AuditRepository';
import { assertExpectedJournalSnapshot } from '@/src/data/repositories/journal/journalAuditGuard';
import Journal from '@/src/data/models/Journal';
import Transaction from '@/src/data/models/Transaction';
import { MetadataKeys } from '@/src/constants/ledger-constants';
import {
  emptyRebuildImpact,
  fetchActiveJournals,
  fetchJournalTransactions,
  findActiveJournal,
  groupTransactionsByJournal,
  journalTables,
  localStartOfDay,
  nextDeletionTimestamp,
  prepareDeleteAudit,
  prepareDeletedAt,
  prepareRestoreAudit,
  rebuildImpactFor,
  toPersistenceLine,
  validateJournal,
} from '@/src/data/repositories/journal/journalPersistenceSupport';
import type {
  JournalPersistenceResult,
  JournalRebuildImpact,
} from '@/src/data/repositories/journal/journalPersistenceTypes';
import { AuditAction, JournalStatus } from '@/src/types/enums';
import { JournalId, PlannedPaymentId, WorkplaceId } from '@/src/types/ids';
import type { BulkDeleteUndoToken } from '@/src/types/domainJournal';
import type { AuditEventMetadata } from '@/src/types/auditEvents';
import { parseJSONRecord } from '@/src/utils/serialization';
import { Q } from '@nozbe/watermelondb';
import {
  guardAndSyncJournalDeleteOrReverseInSession,
  restoreJournalPeopleInSession,
  syncPutJournalPeopleInSession,
} from '@/src/data/repositories/journal/journalPeopleIntegrity';

export interface BulkDeleteResult extends JournalRebuildImpact {
  undoToken: BulkDeleteUndoToken;
}

const NON_POSTED_STATUSES: ReadonlySet<JournalStatus> = new Set([
  JournalStatus.PLANNED,
  JournalStatus.PAUSED,
  JournalStatus.SKIPPED,
]);

function assertReversalPairsDeletedTogether(journals: readonly Journal[]): void {
  const ids = new Set(journals.map(journal => journal.id));
  for (const journal of journals) {
    const pairedId = journal.originalJournalId ?? journal.reversingJournalId;
    if (pairedId && !ids.has(pairedId)) {
      throw new Error('A journal and its reversal must be deleted together.');
    }
  }
}

/** Soft-deletes journals and their active lines with one deletion timestamp and audit each. */
async function stageSoftDelete(
  session: AccountingWriteSession,
  workplaceId: WorkplaceId,
  journals: readonly Journal[],
  auditMetadata?: AuditEventMetadata,
): Promise<{ deletedAt: Date; transactions: Transaction[] }> {
  const allTransactions = await fetchJournalTransactions(
    workplaceId,
    journals.map(journal => journal.id),
    { includeDeleted: true },
  );
  const transactions = allTransactions.filter(transaction => !transaction.deletedAt);
  const transactionsByJournal = groupTransactionsByJournal(transactions);
  const deletedAt = nextDeletionTimestamp([...journals, ...allTransactions]);
  stageModelWrite(session, () => [
    ...journals.map(journal => prepareDeletedAt(journal, deletedAt, deletedAt)),
    ...transactions.map(transaction => prepareDeletedAt(transaction, deletedAt, deletedAt)),
    ...journals.map(journal =>
      prepareDeleteAudit(
        journal,
        transactionsByJournal.get(journal.id) ?? [],
        deletedAt,
        workplaceId,
        auditMetadata,
      ),
    ),
  ]);
  return { deletedAt, transactions };
}

export async function stageDelete(
  session: AccountingWriteSession,
  journalId: JournalId,
  workplaceId: WorkplaceId,
  auditMetadata?: AuditEventMetadata,
  expectedCurrent?: Record<string, unknown>,
): Promise<JournalRebuildImpact> {
  const journal = await findActiveJournal(journalId, workplaceId);
  if (!journal) {
    if (expectedCurrent) {
      throw new Error(
        'This journal changed after the selected history entry. Refresh and review the latest change.',
      );
    }
    return emptyRebuildImpact();
  }
  if (expectedCurrent) {
    const currentTransactions = await fetchJournalTransactions(workplaceId, [journalId]);
    assertExpectedJournalSnapshot(expectedCurrent, journal, currentTransactions);
  }
  assertReversalPairsDeletedTogether([journal]);
  const { deletedAt, transactions } = await stageSoftDelete(
    session,
    workplaceId,
    [journal],
    auditMetadata,
  );
  await guardAndSyncJournalDeleteOrReverseInSession({
    session,
    workplaceId,
    journalIds: [journalId],
    action: 'delete',
    deletedAt,
  });
  stageJournalSyncIntent(session, {
    kind: 'journal.delete',
    workplaceId,
    journalIds: [journalId],
  });
  return rebuildImpactFor([journal], transactions);
}

export async function stageBulkDelete(
  session: AccountingWriteSession,
  workplaceId: WorkplaceId,
  journalIds: readonly JournalId[],
): Promise<BulkDeleteResult> {
  const journals = await fetchActiveJournals(workplaceId, [...new Set(journalIds)]);
  if (journals.length === 0) {
    return { ...emptyRebuildImpact(), undoToken: { journals: [], transactions: [] } };
  }
  assertReversalPairsDeletedTogether(journals);
  const { deletedAt, transactions } = await stageSoftDelete(session, workplaceId, journals);
  await guardAndSyncJournalDeleteOrReverseInSession({
    session,
    workplaceId,
    journalIds: journals.map(journal => journal.id),
    action: 'delete',
    deletedAt,
  });
  stageJournalSyncIntent(session, {
    kind: 'journal.delete',
    workplaceId,
    journalIds: journals.map(journal => journal.id),
  });
  return {
    ...rebuildImpactFor(journals, transactions),
    undoToken: {
      journals: journals.map(journal => ({ id: journal.id, deletedAt: deletedAt.getTime() })),
      transactions: transactions.map(transaction => ({
        id: transaction.id,
        journalId: transaction.journalId,
        deletedAt: deletedAt.getTime(),
      })),
    },
  };
}

export async function stageDeleteUnpostedByPlannedPayment(
  session: AccountingWriteSession,
  workplaceId: WorkplaceId,
  plannedPaymentId: PlannedPaymentId,
  scheduledFrom?: number,
): Promise<void> {
  const journals = await journalTables.journals
    .query(
      Q.where('planned_payment_id', plannedPaymentId),
      Q.where('workplace_id', workplaceId),
      Q.where(
        'status',
        Q.oneOf(
          scheduledFrom === undefined
            ? [...NON_POSTED_STATUSES]
            : [JournalStatus.PLANNED, JournalStatus.PAUSED],
        ),
      ),
      ...(scheduledFrom === undefined ? [] : [Q.where('journal_date', Q.gte(scheduledFrom))]),
      Q.where('deleted_at', Q.eq(null)),
    )
    .fetch();
  if (journals.length === 0) return;
  await stageSoftDelete(
    session,
    workplaceId,
    journals,
    scheduledFrom === undefined ? undefined : { source: 'app', undoable: false },
  );
  stageJournalSyncIntent(session, {
    kind: 'journal.delete',
    workplaceId,
    journalIds: journals.map(journal => journal.id),
  });
}

/** Restores a deleted journal only when its posted entries still satisfy current rules. */
export async function stageRecover(
  session: AccountingWriteSession,
  journalId: JournalId,
  workplaceId: WorkplaceId,
  auditMetadata?: AuditEventMetadata,
  expectedCurrent?: Record<string, unknown>,
): Promise<JournalPersistenceResult> {
  let journal: Journal;
  try {
    journal = await journalTables.journals.find(journalId);
  } catch {
    throw new Error('Journal not found');
  }
  if (journal.workplaceId !== workplaceId) throw new Error('Journal not found');

  const previousDeletedAt = journal.deletedAt;
  const transactions = await fetchJournalTransactions(workplaceId, [journalId], {
    includeDeleted: true,
  });
  const restoreTransactions = transactions.filter(
    transaction =>
      transaction.deletedAt &&
      previousDeletedAt &&
      transaction.deletedAt.getTime() === previousDeletedAt.getTime(),
  );
  if (expectedCurrent) {
    assertExpectedJournalSnapshot(expectedCurrent, journal, restoreTransactions);
  }
  const resultingTransactions = [
    ...transactions.filter(transaction => !transaction.deletedAt),
    ...restoreTransactions,
  ];
  await validateJournal({
    currencyCode: journal.currencyCode,
    status: journal.status,
    workplaceId,
    session,
    transactions: resultingTransactions.map(toPersistenceLine),
  });
  if (previousDeletedAt) {
    await restoreJournalPeopleInSession(
      session,
      workplaceId,
      [journalId],
      previousDeletedAt.getTime(),
    );
  }

  const now = new Date();
  stageModelWrite(session, () => [
    prepareDeletedAt(journal, undefined, now),
    ...restoreTransactions.map(transaction => prepareDeletedAt(transaction, undefined, now)),
    prepareRestoreAudit(journalId, previousDeletedAt, now, workplaceId, auditMetadata),
  ]);
  stageJournalSyncIntent(session, {
    kind: 'journal.recover',
    workplaceId,
    journalIds: [journalId],
  });

  return {
    journal,
    ...rebuildImpactFor([journal], resultingTransactions),
    status: journal.status,
  };
}

/** Restores exactly one bulk-delete operation after validating each resulting journal. */
export async function stageBulkRestore(
  session: AccountingWriteSession,
  workplaceId: WorkplaceId,
  token: BulkDeleteUndoToken,
): Promise<JournalRebuildImpact> {
  const journalIds = token.journals.map(item => item.id);
  const transactionIds = token.transactions.map(item => item.id);
  const journalIdSet = new Set(journalIds);
  const transactionIdSet = new Set(transactionIds);
  const deletedAt = token.journals[0]?.deletedAt ?? token.transactions[0]?.deletedAt;
  if (
    token.journals.length === 0 ||
    journalIdSet.size !== journalIds.length ||
    transactionIdSet.size !== transactionIds.length ||
    token.journals.some(item => item.deletedAt !== deletedAt) ||
    token.transactions.some(
      item => item.deletedAt !== deletedAt || !journalIdSet.has(item.journalId),
    )
  ) {
    throw new Error('Undo token does not match the journal delete operation');
  }

  const [journals, allTransactions] = await Promise.all([
    journalTables.journals
      .query(Q.where('id', Q.oneOf(journalIds)), Q.where('workplace_id', workplaceId))
      .fetch(),
    fetchJournalTransactions(workplaceId, journalIds, { includeDeleted: true }),
  ]);
  const journalById = new Map(journals.map(journal => [journal.id, journal]));
  const transactionById = new Map(
    allTransactions.map(transaction => [transaction.id, transaction]),
  );
  const tokenTransactions = token.transactions.map(expected => transactionById.get(expected.id));
  const deletedTransactions = allTransactions.filter(
    transaction => transaction.deletedAt?.getTime() === deletedAt,
  );
  if (
    journals.length !== token.journals.length ||
    token.journals.some(
      expected => journalById.get(expected.id)?.deletedAt?.getTime() !== expected.deletedAt,
    ) ||
    tokenTransactions.some(
      (transaction, index) =>
        !transaction ||
        transaction.deletedAt?.getTime() !== token.transactions[index].deletedAt ||
        transaction.journalId !== token.transactions[index].journalId,
    ) ||
    deletedTransactions.length !== token.transactions.length ||
    deletedTransactions.some(transaction => !transactionIdSet.has(transaction.id))
  ) {
    throw new Error('Undo token does not match the journal delete operation');
  }

  const resultingTransactionsByJournal = groupTransactionsByJournal(
    allTransactions.filter(
      transaction => transactionIdSet.has(transaction.id) || !transaction.deletedAt,
    ),
  );
  for (const expected of token.journals) {
    const journal = journalById.get(expected.id)!;
    await validateJournal({
      currencyCode: journal.currencyCode,
      status: journal.status,
      workplaceId,
      session,
      transactions: (resultingTransactionsByJournal.get(journal.id) ?? []).map(toPersistenceLine),
    });
  }

  await restoreJournalPeopleInSession(session, workplaceId, journalIds, deletedAt!);
  const previousDeletedAtById = new Map(journals.map(journal => [journal.id, journal.deletedAt]));
  const now = new Date();
  stageModelWrite(session, () => [
    ...journals.map(journal => prepareDeletedAt(journal, undefined, now)),
    ...tokenTransactions.map(transaction => prepareDeletedAt(transaction!, undefined, now)),
    ...journals.map(journal =>
      prepareRestoreAudit(journal.id, previousDeletedAtById.get(journal.id), now, workplaceId),
    ),
  ]);
  stageJournalSyncIntent(session, {
    kind: 'journal.recover',
    workplaceId,
    journalIds,
  });

  return rebuildImpactFor(journals, [...resultingTransactionsByJournal.values()].flat());
}

/** Reverts a posted or skipped journal to its planned state atomically. */
export async function stageRevertToPlanned(
  session: AccountingWriteSession,
  journalId: JournalId,
  workplaceId: WorkplaceId,
  auditMetadata?: AuditEventMetadata,
  expectedCurrent?: Record<string, unknown>,
): Promise<JournalPersistenceResult> {
  const journal = await findActiveJournal(journalId, workplaceId);
  if (!journal) throw new Error('Journal not found');
  if (expectedCurrent) {
    const currentTransactions = await fetchJournalTransactions(workplaceId, [journalId]);
    assertExpectedJournalSnapshot(expectedCurrent, journal, currentTransactions);
  }
  const previousStatus = journal.status;
  if (previousStatus !== JournalStatus.POSTED && previousStatus !== JournalStatus.SKIPPED) {
    throw new Error(
      `Cannot revert journal with status ${previousStatus}. Only POSTED or SKIPPED journals can be reverted.`,
    );
  }

  if (journal.plannedPaymentId) {
    const plannedPayment = await journalTables.plannedPayments
      .query(
        Q.where('id', journal.plannedPaymentId),
        Q.where('workplace_id', workplaceId),
        Q.where('deleted_at', Q.eq(null)),
      )
      .fetch();
    if (plannedPayment.length === 0) {
      throw new Error('Cannot revert to scheduled because the planned payment was deleted.');
    }
  }

  const currentJournalDate = journal.journalDate;
  const [metadata] = await journalTables.metadata
    .query(Q.where('journal_id', journalId), Q.where('workplace_id', workplaceId))
    .fetch();
  const storedDate = metadata?.metadataJson
    ? parseJSONRecord(metadata.metadataJson)[MetadataKeys.ORIGINAL_PLANNED_DATE]
    : undefined;
  const revertTime =
    typeof storedDate === 'number' && Number.isFinite(storedDate)
      ? storedDate
      : localStartOfDay(currentJournalDate);
  const transactions = await fetchJournalTransactions(workplaceId, [journalId]);
  await syncPutJournalPeopleInSession({
    session,
    workplaceId,
    journalId,
    status: JournalStatus.PLANNED,
    accountsById: new Map(),
    beforeTransactions: transactions,
    newLines: [],
    journalDate: revertTime,
    previousJournalDate: currentJournalDate,
    previousStatus: journal.status,
  });
  const now = new Date();

  stageModelWrite(session, () => [
    journal.prepareUpdate(record => {
      record.status = JournalStatus.PLANNED;
      record.journalDate = revertTime;
      record.updatedAt = now;
    }),
    ...transactions.map(transaction =>
      transaction.prepareUpdate(record => {
        record.transactionDate = revertTime;
        record.updatedAt = now;
      }),
    ),
    auditRepository.prepareLog(
      {
        entityType: 'journal',
        entityId: journalId,
        eventType: auditMetadata?.eventType ?? 'journal.reverted_to_planned',
        source: auditMetadata?.source,
        correlationId: auditMetadata?.correlationId,
        revertsLogId: auditMetadata?.revertsLogId,
        undoable: auditMetadata?.undoable,
        action: AuditAction.UPDATE,
        changes: {
          before: { status: previousStatus, journalDate: currentJournalDate },
          after: { status: JournalStatus.PLANNED, journalDate: revertTime },
        },
      },
      workplaceId,
    ),
  ]);
  stageJournalSyncIntent(session, {
    kind: 'journal.upsert',
    workplaceId,
    journalId,
  });

  return {
    journal,
    affectedAccountIds: new Set(transactions.map(transaction => transaction.accountId)),
    rebuildFromDate: Math.min(currentJournalDate, revertTime),
    previousStatus,
    status: JournalStatus.PLANNED,
  };
}

export async function stageNonPostedStatuses(
  session: AccountingWriteSession,
  workplaceId: WorkplaceId,
  updates: readonly {
    journalId: JournalId;
    status: JournalStatus;
    expectedStatus?: JournalStatus;
  }[],
  auditMetadata?: AuditEventMetadata,
): Promise<void> {
  const ids = updates.map(update => update.journalId);
  if (new Set(ids).size !== ids.length) {
    throw new Error('A journal can only receive one planned-status update per session');
  }

  const validatedUpdates: {
    journal: Journal;
    previousStatus: JournalStatus;
    status: JournalStatus;
    updatedAt: Date;
  }[] = [];
  for (const update of updates) {
    if (!NON_POSTED_STATUSES.has(update.status)) {
      throw new Error(`Unsupported non-posted journal status: ${update.status}`);
    }
    const journal = await findActiveJournal(update.journalId, workplaceId);
    if (!journal) throw new Error(`Journal ${update.journalId} not found`);
    if (update.expectedStatus !== undefined && journal.status !== update.expectedStatus) {
      throw new Error(
        `Journal ${update.journalId} changed from ${update.expectedStatus} to ${journal.status}`,
      );
    }
    if (!NON_POSTED_STATUSES.has(journal.status)) {
      throw new Error(`Cannot change planned status for journal in ${journal.status} status`);
    }
    if (journal.status === update.status) continue;

    validatedUpdates.push({
      journal,
      previousStatus: journal.status,
      status: update.status,
      updatedAt: new Date(),
    });
  }
  stageModelWrite(session, () =>
    validatedUpdates.flatMap(({ journal, previousStatus, status, updatedAt }) => [
      journal.prepareUpdate(record => {
        record.status = status;
        record.updatedAt = updatedAt;
      }),
      auditRepository.prepareLog(
        {
          entityType: 'journal',
          entityId: journal.id,
          eventType: auditMetadata?.eventType ?? 'journal.status_changed',
          action: AuditAction.UPDATE,
          source: auditMetadata?.source,
          correlationId: auditMetadata?.correlationId,
          revertsLogId: auditMetadata?.revertsLogId,
          undoable: auditMetadata?.undoable,
          changes: {
            before: { status: previousStatus },
            after: { status },
          },
        },
        workplaceId,
      ),
    ]),
  );
  if (validatedUpdates.length > 0) {
    stageJournalSyncIntent(session, {
      kind: 'journal.status_update',
      workplaceId,
      journalIds: validatedUpdates.map(update => update.journal.id),
    });
  }
}
