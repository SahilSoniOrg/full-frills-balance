import type { SupabaseClient } from '@supabase/supabase-js';
import * as supabaseClient from '../supabaseClient';
import Journal from '@/src/data/models/Journal';
import {
  runAccountingWriteSession,
  stageModelWrite,
  queueModelUpdate,
} from '@/src/data/repositories/AccountingWriteSession';
import { database } from '@/src/data/database/Database';
import Workplace from '@/src/data/models/Workplace';
import { workplaceRepository } from '@/src/data/repositories/WorkplaceRepository';
import { syncOutboxRepository } from '@/src/data/repositories/SyncOutboxRepository';
import {
  conflictScopeFingerprint,
  syncConflictRepository,
} from '@/src/data/repositories/SyncConflictRepository';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { syncPullApplyRepository } from '@/src/data/repositories/SyncPullApplyRepository';
import { formatRecordKey } from '@/src/domain/sync/keys';
import type { SyncWorkplacePayload } from '@/src/domain/sync/records';
import { JournalDisplayType, JournalStatus } from '@/src/types/enums';
import { asJournalId, asWorkplaceId } from '@/src/types/ids';
import { enqueueSyncWrite, linkWorkplaceToCloud, workplaceWrite } from '@/src/testing/syncFixtures';
import { resetDatabase } from '@/src/testing/resetDatabase';
import { WorkplaceConflictResolutionService } from '../WorkplaceConflictResolutionService';
import {
  emptyIncrementalSyncRunResult,
  WorkplaceIncrementalSyncService,
} from '../WorkplaceIncrementalSyncService';

const ownerId = '22222222-2222-4222-8222-222222222222';
const workplaceId = asWorkplaceId('11111111-1111-4111-8111-111111111111');
const key = formatRecordKey('workplace', workplaceId);

async function seedRevision() {
  await database.write(async () => {
    const prepare = await workplaceSyncStateRepository.prepareAcceptedState(
      workplaceId,
      { [key]: 1 },
      { lastAcceptedCheckpoint: 1 },
    );
    await database.batch(prepare());
  });
}

async function seedConflict() {
  const workplace = await workplaceRepository.create({
    id: workplaceId,
    name: 'Before',
    icon: 'briefcase',
    defaultCurrencyCode: 'INR',
  });
  await seedRevision();
  await linkWorkplaceToCloud(workplaceId);
  await workplaceSyncStateRepository.upsertState(workplaceId, { cloudAccountUserId: ownerId });
  await workplaceRepository.update(workplace, { name: 'Mine' });
  const [action] = await syncOutboxRepository.listActions(workplaceId);
  const proposed = action.writes[0]?.payload as SyncWorkplacePayload;
  const cloud = { ...proposed, name: 'Cloud' };
  await syncConflictRepository.recordPushConflicts(
    workplaceId,
    [
      {
        recordKey: key,
        conflictReason: 'revision_mismatch',
        proposedBaseRevision: 1,
        acceptedRevision: 2,
        acceptedDeleted: false,
        acceptedPayload: cloud,
      },
    ],
    action,
  );
  const conflict = (await syncConflictRepository.listOpenConflicts(workplaceId))[0];
  return { action, cloud, conflict };
}

async function reviewedScope(actionId?: string) {
  const conflicts = await syncConflictRepository.listOpenConflicts(workplaceId);
  const selected = actionId ? conflicts.filter(row => row.actionId === actionId) : conflicts;
  return conflictScopeFingerprint(selected, await syncOutboxRepository.listActions(workplaceId));
}

beforeEach(async () => {
  await resetDatabase();
  jest.spyOn(supabaseClient, 'getSupabaseClient').mockReturnValue({
    auth: {
      getSession: jest.fn().mockResolvedValue({
        data: { session: { access_token: 'owner-token', user: { id: ownerId } } },
        error: null,
      }),
      getUser: jest.fn().mockResolvedValue({ data: { user: { id: ownerId } }, error: null }),
    },
  } as unknown as SupabaseClient);
});
afterEach(() => jest.restoreAllMocks());

it('applies a newer pull immediately and keep-cloud only closes the conflict', async () => {
  const { cloud, conflict } = await seedConflict();
  await syncPullApplyRepository.applyPulledPage({
    workplaceId,
    checkpoint: 3,
    syncedAt: 130,
    records: [
      {
        entityType: 'workplace',
        recordKey: key,
        revision: 3,
        serverSeq: 3,
        deleted: false,
        payload: { ...cloud, name: 'Cloud newer' },
      },
    ],
  });
  expect((await database.get<Workplace>('workplaces').find(workplaceId)).name).toBe('Cloud newer');
  const service = new WorkplaceConflictResolutionService();
  await service.keepCloud(workplaceId, conflict.conflictId, await reviewedScope(conflict.actionId));
  expect((await database.get<Workplace>('workplaces').find(workplaceId)).name).toBe('Cloud newer');
  expect(await service.listOpenConflicts(workplaceId)).toEqual([]);
});

it('reports applied only after the exact Keep Mine replacement has an acceptance receipt', async () => {
  const { action, conflict } = await seedConflict();
  const unrelated = await enqueueSyncWrite({
    workplaceId,
    writes: [workplaceWrite(workplaceId, 'Unrelated', 1)],
  });
  const incremental = new WorkplaceIncrementalSyncService();
  const apply = (actionId: string) =>
    syncOutboxRepository.applyBatchTransitions(workplaceId, [
      { actionId, kind: 'applied', serverSeq: 4 },
    ]);
  jest.spyOn(incremental, 'syncWorkplace').mockImplementationOnce(async () => {
    await apply(unrelated.actionId);
    return emptyIncrementalSyncRunResult(workplaceId, null);
  });
  const service = new WorkplaceConflictResolutionService(syncConflictRepository, incremental);
  const first = await service.keepMine(workplaceId, conflict.conflictId, {
    syncImmediately: true,
    reviewedScope: await reviewedScope(conflict.actionId),
  });
  expect(first.outcome).toBe('queued');
  expect(first.newActionId).not.toBe(action.actionId);
  expect(first.rebasedBaseRevisions[key]).toBe(2);
  expect(first.conflict.replacementActionId).toBe(first.newActionId);
  await apply(first.newActionId!);
  const second = await service.keepMine(workplaceId, conflict.conflictId, { reviewedScope: '' });
  expect(second.alreadyResolved).toBe(true);
  expect(second.outcome).toBe('queued');
  expect(second.newActionId).toBe(first.newActionId);
});

it('keeps the accepted cloud workplace when a compound local action conflicts', async () => {
  const workplace = await workplaceRepository.create({
    id: workplaceId,
    name: 'Before',
    icon: 'briefcase',
    defaultCurrencyCode: 'INR',
  });
  await seedRevision();
  await linkWorkplaceToCloud(workplaceId);
  await workplaceSyncStateRepository.upsertState(workplaceId, { cloudAccountUserId: ownerId });
  const journalId = asJournalId('33333333-3333-4333-8333-333333333333');
  await runAccountingWriteSession(async session => {
    stageModelWrite(session, () => [
      queueModelUpdate(workplace, row => {
        row.name = 'Mine';
      }),
      database.get<Journal>('journals').prepareCreate(row => {
        row._raw.id = journalId;
        row.workplaceId = workplaceId;
        row.description = 'Compound child';
        row.journalDate = 100;
        row.currencyCode = 'INR';
        row.status = JournalStatus.PLANNED;
        row.displayType = JournalDisplayType.EXPENSE;
        row.totalAmount = 0;
        row.transactionCount = 0;
        row.createdAt = new Date(100);
        row.updatedAt = new Date(100);
      }),
    ]);
  });
  const [action] = await syncOutboxRepository.listActions(workplaceId);
  const proposed = action.writes.find(write => write.recordKey === key)
    ?.payload as SyncWorkplacePayload;
  await syncConflictRepository.recordPushConflicts(
    workplaceId,
    [
      {
        recordKey: key,
        conflictReason: 'revision_mismatch',
        proposedBaseRevision: 1,
        acceptedRevision: 2,
        acceptedDeleted: false,
        acceptedPayload: { ...proposed, name: 'Cloud' },
      },
    ],
    action,
  );
  expect((await database.get<Workplace>('workplaces').find(workplaceId)).name).toBe('Cloud');
  const result = await new WorkplaceConflictResolutionService().discardMyConflicts(
    workplaceId,
    await reviewedScope(),
  );
  expect(result.removedActionIds).toContain(action.actionId);
  expect((await database.get<Workplace>('workplaces').find(workplaceId)).name).toBe('Cloud');
});

it('refuses a decision when the reviewed action scope has changed', async () => {
  const { conflict } = await seedConflict();
  const service = new WorkplaceConflictResolutionService();
  await expect(service.keepCloud(workplaceId, conflict.conflictId, 'stale scope')).rejects.toThrow(
    'Review them again',
  );
  expect(await service.listOpenConflicts(workplaceId)).toHaveLength(1);
});
