import Journal from '@/src/data/models/Journal';
import {
  runAccountingWriteSession,
  stageSyncGroup,
  stageModelWrite,
} from '@/src/data/repositories/AccountingWriteSession';
import { JournalStatus, JournalDisplayType } from '@/src/types/enums';
import { database } from '@/src/data/database/Database';
import Workplace from '@/src/data/models/Workplace';
import { workplaceRepository } from '@/src/data/repositories/WorkplaceRepository';
import { syncOutboxRepository } from '@/src/data/repositories/SyncOutboxRepository';
import { syncConflictRepository } from '@/src/data/repositories/SyncConflictRepository';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { syncPullApplyRepository } from '@/src/data/repositories/SyncPullApplyRepository';
import { formatSyncAggregateKey, parseSyncActionId } from '@/src/domain/sync/writeBundle';
import { asJournalId, asWorkplaceId } from '@/src/types/ids';
import { enqueueSyncWrite } from '@/src/testing/syncFixtures';
import { resetDatabase } from '@/src/testing/resetDatabase';
import { WorkplaceConflictResolutionService } from '../WorkplaceConflictResolutionService';
import {
  emptyIncrementalSyncRunResult,
  WorkplaceIncrementalSyncService,
} from '../WorkplaceIncrementalSyncService';
import type { CloudUserId, DeviceEnrollmentId } from '../contracts';

const workplaceId = asWorkplaceId('workplace-1');
const key = formatSyncAggregateKey('workplace', workplaceId);
const conflictId = 'conflict-1';

async function seedConflict() {
  const workplace = await workplaceRepository.create({
    id: workplaceId,
    name: 'Before',
    icon: 'briefcase',
    defaultCurrencyCode: 'INR',
  });
  await workplaceSyncStateRepository.advanceCheckpoint(workplaceId, 1, {
    entityRevisions: { [key]: 1 },
  });
  await workplaceRepository.update(workplace, { name: 'Mine' });
  const [action] = await syncOutboxRepository.listActions(workplaceId);
  const cloud = { ...action.bundle.entities.workplace!, name: 'Cloud' };
  await syncConflictRepository.recordPushConflict(
    workplaceId,
    {
      aggregateKey: key,
      conflictId,
      conflictReason: 'revision_mismatch',
      proposedBaseRevision: 1,
      acceptedRevision: 2,
      acceptedSeq: 2,
      observedAtSeq: 2,
      acceptedAt: 110,
      acceptedByDeviceId: null,
      acceptedState: {
        entities: { workplace: cloud },
        tombstones: [],
      },
    },
    action,
  );
  return { action, cloud };
}

beforeEach(resetDatabase);

it('keeps the latest accepted cloud row when a newer pull arrives during review', async () => {
  const { cloud } = await seedConflict();
  await syncPullApplyRepository.applyPulledPage({
    workplaceId,
    nextSeq: 3,
    syncedAt: 130,
    entries: [
      {
        actionId: parseSyncActionId('218f7c20-0001-7000-8000-000000000001'),
        serverSeq: 3,
        serverAcceptedAt: 120,
        clientEditedAt: 120,
        actingUserId: 'user' as CloudUserId,
        originDeviceId: 'device' as DeviceEnrollmentId,
        revisions: { [key]: 3 },
        entities: { workplace: { ...cloud, name: 'Cloud newer' } },
        tombstones: [],
        auditLogs: [],
        occurrenceResolutions: [],
      },
    ],
  });
  expect((await database.get<Workplace>('workplaces').find(workplaceId)).name).toBe('Mine');
  const service = new WorkplaceConflictResolutionService();
  await service.keepCloud(workplaceId, conflictId);
  expect((await database.get<Workplace>('workplaces').find(workplaceId)).name).toBe('Cloud newer');
  expect(await service.listOpenConflicts(workplaceId)).toEqual([]);
});

it('reports applied only after the exact Keep Mine replacement has an acceptance receipt', async () => {
  const { action } = await seedConflict();
  const unrelated = await enqueueSyncWrite({
    workplaceId,
    primaryAggregateKey: formatSyncAggregateKey('audit', 'unrelated'),
    bundle: { entities: {}, tombstones: [] },
  });
  const incremental = new WorkplaceIncrementalSyncService();
  const apply = (actionId: typeof action.actionId) =>
    syncOutboxRepository.applyBatchTransitions(workplaceId, [
      {
        actionId,
        kind: 'applied',
        serverSeq: 4,
      },
    ]);
  jest.spyOn(incremental, 'syncWorkplace').mockImplementationOnce(async () => {
    await apply(unrelated.actionId);
    return { ...emptyIncrementalSyncRunResult(workplaceId, null), pushedAppliedCount: 1 };
  });
  const service = new WorkplaceConflictResolutionService(syncConflictRepository, incremental);
  const first = await service.keepMine(workplaceId, conflictId, { syncImmediately: true });
  expect(first.outcome).toBe('queued');
  expect(first.newActionId).not.toBe(action.actionId);
  expect(first.rebasedBaseRevisions[key]).toBe(2);
  expect(first.conflict.replacementActionId).toBe(first.newActionId);
  await apply(first.newActionId!);
  const second = await service.keepMine(workplaceId, conflictId);
  expect(second.outcome).toBe('applied');
  expect(second.newActionId).toBe(first.newActionId);
});

it('rolls back the other roots and deletes rows minted by a discarded compound action', async () => {
  const workplace = await workplaceRepository.create({
    id: workplaceId,
    name: 'Before',
    icon: 'briefcase',
    defaultCurrencyCode: 'INR',
  });
  await workplaceSyncStateRepository.advanceCheckpoint(workplaceId, 1, {
    entityRevisions: { [key]: 1 },
  });
  const journalId = asJournalId('local-journal');
  await runAccountingWriteSession(async session => {
    stageSyncGroup(session, {
      workplaceId,
      roots: [key, formatSyncAggregateKey('journal', journalId)],
    });
    stageModelWrite(
      session,
      () => [
        workplace.prepareUpdate(row => {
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
        }),
      ],
      [{ workplaceId }],
    );
  });
  const [action] = await syncOutboxRepository.listActions(workplaceId);
  expect(action.beforeImages).toMatchObject({
    entities: { workplace: { name: 'Before' } },
    created: { journals: [journalId] },
  });
  await syncConflictRepository.recordPushConflict(
    workplaceId,
    {
      aggregateKey: key,
      conflictId,
      conflictReason: 'revision_mismatch',
      proposedBaseRevision: 1,
      acceptedRevision: 2,
      acceptedSeq: 2,
      observedAtSeq: 2,
      acceptedAt: 110,
      acceptedByDeviceId: null,
      acceptedState: {
        entities: { workplace: { ...action.bundle.entities.workplace!, name: 'Cloud' } },
        tombstones: [],
      },
    },
    action,
  );
  const result = await new WorkplaceConflictResolutionService().discardMyConflicts(workplaceId);
  expect(result.removedActionIds).toEqual([action.actionId]);
  expect(await database.get<Journal>('journals').query().fetchIds()).toEqual([]);
  expect((await database.get<Workplace>('workplaces').find(workplaceId)).name).toBe('Cloud');
});
