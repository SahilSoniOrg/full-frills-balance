import type { JournalId, WorkplaceId } from '@/src/types/ids';
import type {
  JournalSyncIntent,
  WorkplaceStagedJournalModels,
} from './journalOutboxTypes';

function collectJournalIdsFromIntents(
  intents: readonly JournalSyncIntent[],
): Set<JournalId> {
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
  return ids;
}

export function normalizeJournalSyncIntents(
  intents: readonly JournalSyncIntent[],
  bucket: WorkplaceStagedJournalModels,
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
  const claimed = collectJournalIdsFromIntents(ordered);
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
    const workplaceId: WorkplaceId | undefined =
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
