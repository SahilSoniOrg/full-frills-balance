import Journal from '@/src/data/models/Journal';
import JournalMetadata from '@/src/data/models/JournalMetadata';
import {
  type EnqueueSyncOutboxActionInput,
  type SyncOutboxWorkplaceContext,
} from '@/src/data/repositories/SyncOutboxRepository';
import {
  excludeSelfKeys,
  prepareWorkplaceOutboxBatchSync,
} from '@/src/data/repositories/syncOutboxBatch';
import { collectCaptureMetadataAccountDependencies } from '@/src/data/repositories/journal/captureMetadataAccountDependencies';
import {
  serializeSyncJournal,
  serializeSyncJournalMetadata,
  type SyncJournalUpsertPayload,
} from '@/src/services/sync/journalSyncPayload';
import { formatSyncAggregateKey } from '@/src/services/sync/outboxContracts';
import type { JournalId, WorkplaceId } from '@/src/types/ids';
import { Model } from '@nozbe/watermelondb';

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
    const primaryKey = formatSyncAggregateKey('journal', journalId);
    inputs.push({
      workplaceId,
      kind: 'journal.upsert',
      primaryAggregateKey: primaryKey,
      aggregateKeys: [primaryKey],
      dependencies: excludeSelfKeys(
        [
          ...collectCaptureMetadataAccountDependencies([metadata]),
          ...(journal.plannedPaymentId
            ? [formatSyncAggregateKey('planned_payment', journal.plannedPaymentId)]
            : []),
        ],
        [primaryKey],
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
