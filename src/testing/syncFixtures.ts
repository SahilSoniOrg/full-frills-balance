import { database } from '@/src/data/database/Database';
import SyncOutboxAction from '@/src/data/models/SyncOutboxAction';
import type { SyncConflictRecord } from '@/src/data/repositories/SyncConflictRepository';
import {
  readOutboxAction,
  syncOutboxRepository,
  type EnqueueSyncOutboxActionInput,
} from '@/src/data/repositories/SyncOutboxRepository';
import { recordWrite } from '@/src/data/repositories/syncEntities';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import type { SyncRecordWrite } from '@/src/domain/sync/actions';
import { formatRecordKey } from '@/src/domain/sync/keys';
import type { SyncOutboxActionRecord } from '@/src/domain/sync/outboxState';
import { encodeSyncRecordPayload } from '@/src/domain/sync/recordCodec';
import { JournalDisplayType, JournalStatus } from '@/src/types/enums';
import { asJournalId, asPersonId, asWorkplaceId, type WorkplaceId } from '@/src/types/ids';

export function accountWrite(
  account: {
    id: string;
    workplaceId: WorkplaceId;
    name: string;
    accountType: string;
    accountSubtype?: string | null;
    currencyCode: string;
    parentAccountId?: string | null;
    description?: string | null;
    icon?: string | null;
    color?: string | null;
    orderNum?: number | null;
    reconciledAt?: number | null;
    archivedAt?: number | null;
    createdAt: number;
    updatedAt: number;
    deletedAt?: number | null;
  },
  baseRevision: number | null = null,
): SyncRecordWrite {
  return recordWrite(
    formatRecordKey('account', account.id),
    false,
    encodeSyncRecordPayload('account', {
      ...account,
      accountSubtype: account.accountSubtype ?? null,
      parentAccountId: account.parentAccountId ?? null,
      description: account.description ?? null,
      icon: account.icon ?? null,
      color: account.color ?? null,
      orderNum: account.orderNum ?? null,
      reconciledAt: account.reconciledAt ?? null,
      archivedAt: account.archivedAt ?? null,
      deletedAt: account.deletedAt ?? null,
      metadata: null,
    }),
    baseRevision,
  );
}

export function workplaceWrite(
  workplaceId: WorkplaceId,
  name = 'Books',
  baseRevision: number | null = null,
): SyncRecordWrite {
  return recordWrite(
    formatRecordKey('workplace', workplaceId),
    false,
    encodeSyncRecordPayload('workplace', {
      id: workplaceId,
      name,
      icon: 'briefcase',
      defaultCurrencyCode: 'INR',
      createdAt: 100,
      updatedAt: 100,
    }),
    baseRevision,
  );
}

export function journalPayload(
  description = 'Coffee',
  id = 'journal-1',
  workplaceId = asWorkplaceId('workplace-1'),
) {
  return encodeSyncRecordPayload('journal', {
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
    transactions: [],
    metadata: null,
  });
}

export function personPayload(id = 'person-1', workplaceId = asWorkplaceId('workplace-1')) {
  return encodeSyncRecordPayload('person', {
    id: asPersonId(id),
    workplaceId,
    name: 'Alex Rivera',
    notes: 'Shared dinner split',
    icon: 'user',
    color: '#2B6CB0',
    defaultCurrencyCode: 'INR',
    paymentHandle: 'alex@upi',
    phone: '+919999999999',
    email: 'alex@example.com',
    isPinned: true,
    archivedAt: null,
    createdAt: 100,
    updatedAt: 100,
    deletedAt: null,
  });
}

export async function linkWorkplaceToCloud(
  workplaceId: WorkplaceId,
  cloudWorkplaceId: string = workplaceId,
): Promise<void> {
  await workplaceSyncStateRepository.upsertState(workplaceId, {
    cloudWorkplaceId,
    syncMode: 'automatic',
  });
}

export async function enqueueSyncWrite(
  input: EnqueueSyncOutboxActionInput,
): Promise<SyncOutboxActionRecord> {
  return database.write(async () => {
    const context = await syncOutboxRepository.preloadEnqueueContext([
      { workplaceId: input.workplaceId, recordKeys: input.writes.map(write => write.recordKey) },
    ]);
    const prepared = syncOutboxRepository.prepareEnqueueBatchSync([input], context);
    const models = prepared.operations();
    await database.batch(models);
    const action = models[0];
    if (!(action instanceof SyncOutboxAction)) throw new Error('Missing queued sync write');
    return readOutboxAction(action);
  });
}

export async function findSyncAction(workplaceId: WorkplaceId, actionId: string) {
  const actions = await syncOutboxRepository.listActions(workplaceId);
  return actions.find(action => action.actionId === actionId) ?? null;
}

export function conflictFixture(overrides: Partial<SyncConflictRecord> = {}): SyncConflictRecord {
  const workplaceId = overrides.workplaceId ?? asWorkplaceId('workplace-1');
  const recordKey = overrides.recordKey ?? formatRecordKey('journal', 'journal-1');
  const proposed = journalPayload(
    'Local coffee',
    recordKey.slice(recordKey.indexOf(':') + 1),
    workplaceId,
  );
  return {
    workplaceId,
    actionId: '018f7c20-0001-7000-8000-000000000001',
    recordKey,
    entityType: 'journal',
    entityId: 'journal-1',
    conflictId: 'conflict-1',
    status: 'open',
    conflictReason: 'revision_mismatch',
    acceptedRevision: 2,
    acceptedSeq: 2,
    acceptedDeleted: false,
    acceptedPayloadJson: JSON.stringify(journalPayload('Cloud coffee', 'journal-1', workplaceId)),
    proposedBaseRevision: 1,
    proposed: { deleted: false, payload: proposed },
    createdAt: 100,
    updatedAt: 100,
    replacementActionId: null,
    ...overrides,
  };
}
