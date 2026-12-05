import { database } from '@/src/data/database/Database';
import Journal from '@/src/data/models/Journal';
import JournalMetadata from '@/src/data/models/JournalMetadata';
import {
  type EnqueueSyncOutboxActionInput,
  type SyncOutboxWorkplaceContext,
} from '@/src/data/repositories/SyncOutboxRepository';
import {
  excludeSelfKeys,
  prepareWorkplaceOutboxBatch,
  prepareWorkplaceOutboxBatchSync,
} from '@/src/data/repositories/syncOutboxBatch';
import { readCaptureMetadata } from '@/src/domain/transaction-intelligence/captureMetadata';
import {
  serializeSyncJournal,
  serializeSyncJournalMetadata,
  type SyncJournalUpsertPayload,
} from '@/src/services/sync/journalSyncPayload';
import { formatSyncAggregateKey, type SyncAggregateKey } from '@/src/services/sync/outboxContracts';
import type { JournalId, WorkplaceId } from '@/src/types/ids';
import { Model, Q } from '@nozbe/watermelondb';

export function collectMetadataAccountDependencies(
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
          ...collectMetadataAccountDependencies([metadata]),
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
