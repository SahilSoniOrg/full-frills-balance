import { database } from '@/src/data/database/Database';
import {
  syncOutboxRepository,
  type EnqueueSyncOutboxActionInput,
} from '@/src/data/repositories/SyncOutboxRepository';
import type { SyncOutboxActionRecord } from '@/src/services/sync/outboxContracts';
import type { SyncConflictRecord } from '@/src/data/repositories/SyncConflictRepository';
import {
  formatSyncAggregateKey,
  parseSyncActionId,
  type SyncWriteBundle,
} from '@/src/domain/sync/writeBundle';
import { asJournalId, asWorkplaceId } from '@/src/types/ids';
import { JournalDisplayType, JournalStatus } from '@/src/types/enums';

export function journalRow(
  description = 'Coffee',
  id = 'journal-1',
  workplaceId = asWorkplaceId('workplace-1'),
) {
  return {
    id: asJournalId(id),
    workplaceId,
    description,
    notes: null,
    journalDate: 100,
    currencyCode: 'INR',
    status: JournalStatus.POSTED,
    totalAmount: 0,
    transactionCount: 0,
    displayType: JournalDisplayType.EXPENSE,
    originalJournalId: null,
    reversingJournalId: null,
    plannedPaymentId: null,
    createdAt: 100,
    updatedAt: 100,
    deletedAt: null,
  };
}

export async function enqueueSyncWrite(
  input: Omit<
    EnqueueSyncOutboxActionInput,
    'aggregateKeys' | 'dependencies' | 'beforeImages' | 'auditEvents'
  > &
    Partial<
      Pick<
        EnqueueSyncOutboxActionInput,
        'aggregateKeys' | 'dependencies' | 'beforeImages' | 'auditEvents'
      >
    >,
): Promise<SyncOutboxActionRecord> {
  return database.write(async () => {
    const context = await syncOutboxRepository.preloadEnqueueContext([input.workplaceId]);
    const prepared = syncOutboxRepository.prepareEnqueueBatchSync(
      [
        {
          aggregateKeys: [input.primaryAggregateKey],
          dependencies: [],
          beforeImages: { entities: {}, created: {} },
          auditEvents: [],
          ...input,
        },
      ],
      context,
    );
    await database.batch(prepared.operations());
    const action = await syncOutboxRepository.findByActionId(
      input.workplaceId,
      prepared.plannedActionIds[0],
    );
    if (!action) throw new Error('Missing queued sync write');
    return action;
  });
}

export function conflictFixture(overrides: Partial<SyncConflictRecord> = {}): SyncConflictRecord {
  const workplaceId = overrides.workplaceId ?? asWorkplaceId('workplace-1');
  const entityId = overrides.entityId ?? 'journal-1';
  const aggregateKey = overrides.aggregateKey ?? formatSyncAggregateKey('journal', entityId);
  const actionId = overrides.actionId ?? parseSyncActionId('018f7c20-0001-7000-8000-000000000001');
  const bundle: SyncWriteBundle = {
    entities: { journals: [journalRow('Local coffee', entityId, workplaceId)] },
    tombstones: [],
  };
  return {
    workplaceId,
    actionId,
    aggregateKey,
    entityId,
    entityType: 'journal',
    conflictId: 'conflict-1',
    status: 'open',
    conflictReason: 'revision_mismatch',
    acceptedRevision: 2,
    acceptedSeq: 2,
    observedAtSeq: 2,
    acceptedAt: 100,
    acceptedByDeviceId: null,
    acceptedState: { entities: {}, tombstones: [] },
    proposedBaseRevision: 1,
    createdAt: 100,
    updatedAt: 100,
    replacementActionId: null,
    replacementAcceptedSeq: null,
    proposedAction: {
      workplaceId,
      actionId,
      sequenceNum: 1,
      status: 'conflicted',
      primaryAggregateKey: aggregateKey,
      aggregateKeys: [aggregateKey],
      baseRevisions: { [aggregateKey]: 1 },
      dependencies: [],
      bundle,
      beforeImages: { entities: {}, created: {} },
      auditEvents: [],
      clientEditedAt: 100,
      attemptCount: 0,
      lastAttemptAt: null,
      nextRetryAt: null,
      lastErrorCode: null,
      lastErrorMessage: null,
      serverSeq: null,
      serverAcceptedAt: null,
      createdAt: 100,
      updatedAt: 100,
    },
    ...overrides,
  };
}
