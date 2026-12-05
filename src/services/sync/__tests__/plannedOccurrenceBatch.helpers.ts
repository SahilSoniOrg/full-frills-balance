import {
  arePostedFinancialEntriesEqual,
  buildOccurrenceIdentityKey,
  mergeNonConflictingJournalMetadata,
  reconcilePlannedPaymentCursor,
  type CursorReconciliationResult,
  type PlannedPaymentCursorState,
} from '@/src/services/planned-payment/plannedOccurrenceConvergence';
import { JournalStatus } from '@/src/types/enums';
import type { JournalId, PlannedPaymentId, WorkplaceId } from '@/src/types/ids';
import type {
  SyncInboxRecordPayload,
  SyncJournalMetadataPayload,
  SyncJournalPayload,
  SyncTransactionPayload,
} from '../journalSyncPayload';
import type { SyncAuditEventPayload } from '../outboxContracts';

export interface BatchOccurrenceRecord {
  workplaceId: WorkplaceId;
  plannedPaymentId: PlannedPaymentId;
  occurrenceDay: number;
  journal: SyncJournalPayload;
  transactions: readonly SyncTransactionPayload[];
  journalMetadata?: SyncJournalMetadataPayload | null;
  inboxRecords?: readonly SyncInboxRecordPayload[];
  auditEvents?: readonly SyncAuditEventPayload[];
  proposedNextOccurrence?: number | null;
}

type BatchReconciliationDecision =
  | {
      kind: 'applied';
      occurrenceKey: string;
      canonicalJournalId: JournalId;
    }
  | {
      kind: 'converged_duplicate_planned';
      occurrenceKey: string;
      canonicalJournalId: JournalId;
      retiredDuplicateJournalId: JournalId;
    }
  | {
      kind: 'converged_late_planned';
      occurrenceKey: string;
      canonicalJournalId: JournalId;
      retiredDuplicateJournalId: JournalId;
    }
  | {
      kind: 'converged_matching_posted';
      occurrenceKey: string;
      canonicalJournalId: JournalId;
      retiredDuplicateJournalId: JournalId;
      mergedAuditIds: string[];
      mergedEvidenceCount: number;
    }
  | {
      kind: 'conflict_diverged';
      occurrenceKey: string;
      canonicalJournalId: JournalId;
      rejectedDuplicateJournalId: JournalId;
    };

interface BatchReconciliationSummary {
  decisions: BatchReconciliationDecision[];
  appliedCount: number;
  convergedDuplicatePlannedCount: number;
  convergedLatePlannedCount: number;
  convergedMatchingPostedCount: number;
  conflictDivergedCount: number;
  activePostedCount: number;
  mergedAuditCount: number;
  mergedEvidenceCount: number;
  updatedCursors: Map<PlannedPaymentId, CursorReconciliationResult>;
}

const STATUS_PRIORITY: Record<string, number> = {
  [JournalStatus.POSTED]: 1,
  [JournalStatus.SKIPPED]: 2,
  [JournalStatus.PLANNED]: 3,
};

/**
 * Reconciles a batch of incoming planned payment occurrences against accepted cloud
 * occurrences and schedule cursors in O(N) time using canonical
 * (workplaceId, plannedPaymentId, occurrenceDay) keys.
 */
export function reconcilePlannedOccurrencesBatch(input: {
  acceptedOccurrences: readonly BatchOccurrenceRecord[];
  incomingOccurrences: readonly BatchOccurrenceRecord[];
  schedules: ReadonlyMap<PlannedPaymentId, PlannedPaymentCursorState>;
  nowMs?: number;
}): BatchReconciliationSummary {
  const nowMs = input.nowMs ?? Date.now();
  const canonicalByKey = new Map<
    string,
    {
      journal: SyncJournalPayload;
      transactions: readonly SyncTransactionPayload[];
      metadata: SyncJournalMetadataPayload | null;
      inboxById: Map<string, SyncInboxRecordPayload>;
      auditIds: Set<string>;
    }
  >();

  for (const acc of input.acceptedOccurrences) {
    if (acc.journal.deletedAt !== null) continue;
    const key = buildOccurrenceIdentityKey(acc.workplaceId, acc.plannedPaymentId, acc.occurrenceDay);
    const existing = canonicalByKey.get(key);
    const existingPrio = existing ? (STATUS_PRIORITY[existing.journal.status] ?? 9) : 99;
    const accPrio = STATUS_PRIORITY[acc.journal.status] ?? 9;
    if (!existing || accPrio < existingPrio) {
      canonicalByKey.set(key, {
        journal: acc.journal,
        transactions: acc.transactions,
        metadata: acc.journalMetadata ?? null,
        inboxById: new Map((acc.inboxRecords ?? []).map(r => [r.id, r])),
        auditIds: new Set((acc.auditEvents ?? []).map(a => a.id)),
      });
    }
  }

  const cursorState = new Map<PlannedPaymentId, PlannedPaymentCursorState>();
  for (const [id, state] of input.schedules) {
    cursorState.set(id, { ...state });
  }
  const updatedCursors = new Map<PlannedPaymentId, CursorReconciliationResult>();

  const decisions: BatchReconciliationDecision[] = [];
  let appliedCount = 0;
  let convergedDuplicatePlannedCount = 0;
  let convergedLatePlannedCount = 0;
  let convergedMatchingPostedCount = 0;
  let conflictDivergedCount = 0;
  let mergedAuditCount = 0;
  let mergedEvidenceCount = 0;

  for (const inc of input.incomingOccurrences) {
    const key = buildOccurrenceIdentityKey(inc.workplaceId, inc.plannedPaymentId, inc.occurrenceDay);
    const canonical = canonicalByKey.get(key);

    if (!canonical || canonical.journal.id === inc.journal.id) {
      canonicalByKey.set(key, {
        journal: inc.journal,
        transactions: inc.transactions,
        metadata: inc.journalMetadata ?? null,
        inboxById: new Map((inc.inboxRecords ?? []).map(r => [r.id, r])),
        auditIds: new Set((inc.auditEvents ?? []).map(a => a.id)),
      });
      const plan = cursorState.get(inc.plannedPaymentId);
      if (plan) {
        const nextCursor = reconcilePlannedPaymentCursor(
          plan,
          inc.occurrenceDay,
          inc.proposedNextOccurrence,
        );
        if (nextCursor.changed) {
          plan.nextOccurrence = nextCursor.nextOccurrence;
          plan.status = nextCursor.status;
          updatedCursors.set(inc.plannedPaymentId, nextCursor);
        }
      }
      appliedCount++;
      decisions.push({
        kind: 'applied',
        occurrenceKey: key,
        canonicalJournalId: inc.journal.id,
      });
      continue;
    }

    // Rule 1 & Rule 2: incoming PLANNED vs accepted PLANNED/POSTED/SKIPPED
    if (inc.journal.status === JournalStatus.PLANNED) {
      if (canonical.journal.status === JournalStatus.PLANNED) {
        convergedDuplicatePlannedCount++;
        decisions.push({
          kind: 'converged_duplicate_planned',
          occurrenceKey: key,
          canonicalJournalId: canonical.journal.id,
          retiredDuplicateJournalId: inc.journal.id,
        });
      } else {
        convergedLatePlannedCount++;
        decisions.push({
          kind: 'converged_late_planned',
          occurrenceKey: key,
          canonicalJournalId: canonical.journal.id,
          retiredDuplicateJournalId: inc.journal.id,
        });
      }
      continue;
    }

    // Rules 3, 4, 5: competing POSTED vs accepted POSTED
    if (
      inc.journal.status === JournalStatus.POSTED &&
      canonical.journal.status === JournalStatus.POSTED
    ) {
      const equal = arePostedFinancialEntriesEqual(
        canonical.journal.currencyCode,
        canonical.transactions,
        inc.journal.currencyCode,
        inc.transactions,
        { leftJournalId: canonical.journal.id, rightJournalId: inc.journal.id },
      );

      if (equal) {
        const mergedAuditIds: string[] = [];
        for (const ev of inc.auditEvents ?? []) {
          if (!canonical.auditIds.has(ev.id)) {
            canonical.auditIds.add(ev.id);
            mergedAuditIds.push(ev.id);
            mergedAuditCount++;
          }
        }
        let addedEvidence = 0;
        const metaMerge = mergeNonConflictingJournalMetadata(
          canonical.metadata,
          inc.journalMetadata ?? null,
          canonical.journal.id,
          inc.occurrenceDay,
          nowMs,
        );
        if (metaMerge.changed) {
          canonical.metadata = metaMerge.merged;
          addedEvidence++;
        }
        for (const inbox of inc.inboxRecords ?? []) {
          const existingInbox = canonical.inboxById.get(inbox.id);
          if (
            !existingInbox ||
            (existingInbox.linkedJournalId === null && inbox.linkedJournalId !== null)
          ) {
            canonical.inboxById.set(inbox.id, {
              ...inbox,
              linkedJournalId:
                inbox.linkedJournalId === inc.journal.id
                  ? canonical.journal.id
                  : inbox.linkedJournalId,
            });
            addedEvidence++;
          }
        }
        mergedEvidenceCount += addedEvidence;
        convergedMatchingPostedCount++;
        decisions.push({
          kind: 'converged_matching_posted',
          occurrenceKey: key,
          canonicalJournalId: canonical.journal.id,
          retiredDuplicateJournalId: inc.journal.id,
          mergedAuditIds,
          mergedEvidenceCount: addedEvidence,
        });
      } else {
        conflictDivergedCount++;
        decisions.push({
          kind: 'conflict_diverged',
          occurrenceKey: key,
          canonicalJournalId: canonical.journal.id,
          rejectedDuplicateJournalId: inc.journal.id,
        });
      }
      continue;
    }

    // Incoming POSTED superseding accepted PLANNED
    if (
      inc.journal.status === JournalStatus.POSTED &&
      canonical.journal.status === JournalStatus.PLANNED
    ) {
      canonicalByKey.set(key, {
        journal: inc.journal,
        transactions: inc.transactions,
        metadata: inc.journalMetadata ?? null,
        inboxById: new Map((inc.inboxRecords ?? []).map(r => [r.id, r])),
        auditIds: new Set((inc.auditEvents ?? []).map(a => a.id)),
      });
      appliedCount++;
      decisions.push({
        kind: 'applied',
        occurrenceKey: key,
        canonicalJournalId: inc.journal.id,
      });
      continue;
    }

    // Competing POSTED vs SKIPPED or SKIPPED vs POSTED -> conflict
    conflictDivergedCount++;
    decisions.push({
      kind: 'conflict_diverged',
      occurrenceKey: key,
      canonicalJournalId: canonical.journal.id,
      rejectedDuplicateJournalId: inc.journal.id,
    });
  }

  let activePostedCount = 0;
  for (const entry of canonicalByKey.values()) {
    if (entry.journal.status === JournalStatus.POSTED && entry.journal.deletedAt === null) {
      activePostedCount++;
    }
  }

  return {
    decisions,
    appliedCount,
    convergedDuplicatePlannedCount,
    convergedLatePlannedCount,
    convergedMatchingPostedCount,
    conflictDivergedCount,
    activePostedCount,
    mergedAuditCount,
    mergedEvidenceCount,
    updatedCursors,
  };
}
