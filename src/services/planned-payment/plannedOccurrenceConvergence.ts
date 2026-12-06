import {
  formatSyncAggregateKey,
  type SyncOccurrenceResolution,
  type SyncWriteBundle,
} from '@/src/domain/sync/writeBundle';
import type { SyncOutboxActionRecord } from '@/src/services/sync/outboxContracts';
import { asJournalId } from '@/src/types/ids';

export function retargetOccurrenceBundle(
  bundle: SyncWriteBundle,
  { proposedJournalId: duplicateJournalId, canonicalJournalId }: SyncOccurrenceResolution,
): SyncWriteBundle {
  const canonical = asJournalId(canonicalJournalId);
  const retarget = <T extends string | null>(value: T): T | typeof canonical =>
    value === duplicateJournalId ? canonical : value;
  const e = bundle.entities;
  return {
    ...bundle,
    entities: {
      ...e,
      journals: e.journals?.map(row => ({
        ...row,
        id: retarget(row.id),
        originalJournalId: retarget(row.originalJournalId),
        reversingJournalId: retarget(row.reversingJournalId),
      })),
      transactions: e.transactions?.map(row => ({ ...row, journalId: retarget(row.journalId) })),
      journalMetadata: e.journalMetadata?.map(row => ({
        ...row,
        journalId: retarget(row.journalId),
      })),
      openItems: e.openItems?.map(row => ({
        ...row,
        originatingJournalId: retarget(row.originatingJournalId),
      })),
      settlementAllocations: e.settlementAllocations?.map(row => ({
        ...row,
        settlementJournalId: retarget(row.settlementJournalId),
      })),
      inboxRecords: e.inboxRecords?.map(row => ({
        ...row,
        linkedJournalId: retarget(row.linkedJournalId),
        duplicateJournalId: retarget(row.duplicateJournalId),
      })),
    },
  };
}

export function retargetOccurrenceAction(
  action: SyncOutboxActionRecord,
  resolution: SyncOccurrenceResolution,
  canonicalRevision?: number,
): SyncOutboxActionRecord {
  const { proposedJournalId: duplicateJournalId, canonicalJournalId } = resolution;
  if (duplicateJournalId === canonicalJournalId) return action;
  const duplicate = formatSyncAggregateKey('journal', duplicateJournalId);
  const canonical = formatSyncAggregateKey('journal', canonicalJournalId);
  const bundle = retargetOccurrenceBundle(action.bundle, resolution);
  const before = retargetOccurrenceBundle(
    { entities: action.beforeImages.entities, tombstones: [] },
    resolution,
  );
  const baseRevisions = { ...action.baseRevisions };
  if (duplicate in baseRevisions) {
    baseRevisions[canonical] =
      canonicalRevision ?? baseRevisions[canonical] ?? baseRevisions[duplicate];
    delete baseRevisions[duplicate];
  }
  const keys = (values: SyncOutboxActionRecord['aggregateKeys']) => [
    ...new Set(values.map(value => (value === duplicate ? canonical : value))),
  ];
  return {
    ...action,
    bundle,
    baseRevisions,
    primaryAggregateKey:
      action.primaryAggregateKey === duplicate ? canonical : action.primaryAggregateKey,
    aggregateKeys: keys(action.aggregateKeys),
    dependencies: keys(action.dependencies),
    beforeImages: {
      entities: before.entities,
      // The canonical row already exists. A legacy create cannot delete it on discard.
      created: {
        ...action.beforeImages.created,
        journals: action.beforeImages.created.journals?.filter(id => id !== duplicateJournalId),
      },
    },
    auditEvents: action.auditEvents.map(event =>
      event.entityType === 'journal' && event.entityId === duplicateJournalId
        ? { ...event, entityId: canonicalJournalId }
        : event,
    ),
    occurrenceClaims: action.occurrenceClaims?.map(claim =>
      claim.kind === 'journal' && claim.journalId === duplicateJournalId
        ? { ...claim, journalId: canonicalJournalId }
        : claim,
    ),
  };
}
