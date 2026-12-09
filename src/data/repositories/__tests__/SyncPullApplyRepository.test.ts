import { workplaceRepository } from '@/src/data/repositories/WorkplaceRepository';
import { syncPullApplyRepository } from '@/src/data/repositories/SyncPullApplyRepository';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { decodeSyncRecord } from '@/src/domain/sync/recordCodec';
import { asWorkplaceId } from '@/src/types/ids';
import { resetDatabase } from '@/src/testing/resetDatabase';
import {
  accountWrite,
  enqueueSyncWrite,
  findSyncAction,
  linkWorkplaceToCloud,
  workplaceWrite,
} from '@/src/testing/syncFixtures';
import { syncConflictRepository } from '@/src/data/repositories/SyncConflictRepository';
import {
  selectEligibleOutboxBatch,
  syncOutboxRepository,
} from '@/src/data/repositories/SyncOutboxRepository';
import { formatRecordKey } from '@/src/domain/sync/keys';
import { workplaceSnapshotRepository } from '@/src/data/repositories/WorkplaceSnapshotRepository';

const workplaceId = asWorkplaceId('pull-workplace');

beforeEach(resetDatabase);

it('applies pull pages from records and auditEvents and advances revisions and checkpoint', async () => {
  await workplaceRepository.create({
    id: workplaceId,
    name: 'Local',
    icon: 'briefcase',
    defaultCurrencyCode: 'INR',
  });
  await linkWorkplaceToCloud(workplaceId);

  const write = workplaceWrite(workplaceId, 'Cloud');
  const record = decodeSyncRecord({
    recordKey: write.recordKey,
    revision: 3,
    serverSeq: 8,
    deleted: false,
    payload: write.payload,
  });

  await expect(
    syncPullApplyRepository.applyPulledPage({
      workplaceId,
      records: [record],
      auditEvents: [],
      checkpoint: 8,
      syncedAt: 100,
    }),
  ).resolves.toMatchObject({
    appliedRecordCount: 1,
    appliedAuditCount: 0,
    conflictCount: 0,
    nextCheckpoint: 8,
  });
  expect(
    await workplaceSyncStateRepository.getEntityRevisions(workplaceId, [write.recordKey]),
  ).toEqual({
    [write.recordKey]: 3,
  });
  expect((await workplaceSyncStateRepository.findState(workplaceId))?.lastAcceptedCheckpoint).toBe(
    8,
  );
  expect((await workplaceRepository.find(workplaceId))?.name).toBe('Cloud');
});

it('applies accepted cloud state before resolving a pull conflict as Keep Cloud', async () => {
  await workplaceRepository.create({
    id: workplaceId,
    name: 'Local',
    icon: 'briefcase',
    defaultCurrencyCode: 'INR',
  });
  await linkWorkplaceToCloud(workplaceId);
  const write = workplaceWrite(workplaceId, 'Mine', 1);
  const action = await enqueueSyncWrite({ workplaceId, writes: [write], auditEvents: [] });
  const record = decodeSyncRecord({
    recordKey: write.recordKey,
    revision: 2,
    serverSeq: 9,
    deleted: false,
    payload: workplaceWrite(workplaceId, 'Cloud').payload,
  });
  const applied = await syncPullApplyRepository.applyPulledPage({
    workplaceId,
    records: [record],
    auditEvents: [],
    checkpoint: 9,
    syncedAt: 100,
  });
  expect(applied.conflictCount).toBe(1);
  const [conflict] = await syncConflictRepository.listOpenConflicts(workplaceId);
  expect((await workplaceRepository.find(workplaceId))?.name).toBe('Cloud');
  expect(conflict).toBeDefined();
  await syncConflictRepository.applyKeepCloud(workplaceId, conflict!.conflictId);
  expect((await workplaceRepository.find(workplaceId))?.name).toBe('Cloud');
  expect(await findSyncAction(workplaceId, action.actionId)).toBeNull();
});

it('records acceptance of a Keep Mine replacement action', async () => {
  await workplaceRepository.create({
    id: workplaceId,
    name: 'Local',
    icon: 'briefcase',
    defaultCurrencyCode: 'INR',
  });
  await linkWorkplaceToCloud(workplaceId);
  const write = workplaceWrite(workplaceId, 'Mine', 1);
  await enqueueSyncWrite({ workplaceId, writes: [write], auditEvents: [] });
  await syncPullApplyRepository.applyPulledPage({
    workplaceId,
    records: [
      decodeSyncRecord({
        recordKey: write.recordKey,
        revision: 2,
        serverSeq: 2,
        deleted: false,
        payload: workplaceWrite(workplaceId, 'Cloud').payload,
      }),
    ],
    auditEvents: [],
    checkpoint: 2,
    syncedAt: 100,
  });
  const [conflict] = await syncConflictRepository.listOpenConflicts(workplaceId);
  const keptMine = await syncConflictRepository.applyKeepMine(workplaceId, conflict!.conflictId);
  const replacementId = keptMine.newActionId!;
  await syncOutboxRepository.markBatchInFlight(workplaceId, [replacementId]);
  await syncOutboxRepository.applyBatchTransitions(workplaceId, [
    {
      kind: 'applied',
      actionId: replacementId,
      serverSeq: 3,
      newRevisions: { [write.recordKey]: 3 },
    },
  ]);
  expect(
    await syncConflictRepository.findByConflictId(workplaceId, conflict!.conflictId),
  ).toMatchObject({ replacementAcceptedSeq: 3 });
});

it('handles several conflicts owned by one multi-write outbox action', async () => {
  await workplaceRepository.create({
    id: workplaceId,
    name: 'Local',
    icon: 'briefcase',
    defaultCurrencyCode: 'INR',
  });
  await linkWorkplaceToCloud(workplaceId);
  const account = accountWrite(
    {
      id: 'account-1',
      workplaceId,
      name: 'Cash',
      accountType: 'ASSET',
      currencyCode: 'INR',
      createdAt: 1,
      updatedAt: 1,
    },
    1,
  );
  const workplace = workplaceWrite(workplaceId, 'Mine', 1);
  const action = await enqueueSyncWrite({
    workplaceId,
    writes: [workplace, account],
    auditEvents: [],
  });
  const applied = await syncPullApplyRepository.applyPulledPage({
    workplaceId,
    records: [
      decodeSyncRecord({
        recordKey: workplace.recordKey,
        revision: 2,
        serverSeq: 2,
        deleted: false,
        payload: workplaceWrite(workplaceId, 'Cloud').payload,
      }),
      decodeSyncRecord({
        recordKey: account.recordKey,
        revision: 2,
        serverSeq: 3,
        deleted: false,
        payload: account.payload,
      }),
    ],
    auditEvents: [],
    checkpoint: 3,
    syncedAt: 100,
  });
  expect(applied.conflictCount).toBe(2);
  expect(await findSyncAction(workplaceId, action.actionId)).toMatchObject({
    status: 'conflicted',
  });
});

it('does not convert an in-flight action into a conflict when its pushed record arrives first', async () => {
  await workplaceRepository.create({
    id: workplaceId,
    name: 'Local',
    icon: 'briefcase',
    defaultCurrencyCode: 'INR',
  });
  await linkWorkplaceToCloud(workplaceId);
  const write = workplaceWrite(workplaceId, 'Pushed');
  const action = await enqueueSyncWrite({ workplaceId, writes: [write], auditEvents: [] });
  await syncOutboxRepository.markBatchInFlight(workplaceId, [action.actionId]);
  await syncPullApplyRepository.applyPulledPage({
    workplaceId,
    records: [
      decodeSyncRecord({
        recordKey: write.recordKey,
        revision: 1,
        serverSeq: 2,
        deleted: false,
        payload: write.payload,
      }),
    ],
    auditEvents: [],
    checkpoint: 2,
    syncedAt: 100,
  });
  await syncOutboxRepository.applyBatchTransitions(workplaceId, [
    {
      kind: 'applied',
      actionId: action.actionId,
      serverSeq: 2,
      newRevisions: { [formatRecordKey('workplace', workplaceId)]: 1 },
    },
  ]);
  expect(await findSyncAction(workplaceId, action.actionId)).toMatchObject({ status: 'applied' });
  expect(await syncConflictRepository.listOpenConflicts(workplaceId)).toEqual([]);
});

it('prunes an accepted outbox action after its server sequence is pulled', async () => {
  await workplaceRepository.create({
    id: workplaceId,
    name: 'Local',
    icon: 'briefcase',
    defaultCurrencyCode: 'INR',
  });
  await linkWorkplaceToCloud(workplaceId);
  const write = workplaceWrite(workplaceId, 'Pushed');
  const action = await enqueueSyncWrite({ workplaceId, writes: [write], auditEvents: [] });
  await syncOutboxRepository.markBatchInFlight(workplaceId, [action.actionId]);
  await syncOutboxRepository.applyBatchTransitions(workplaceId, [
    {
      kind: 'applied',
      actionId: action.actionId,
      serverSeq: 2,
      newRevisions: { [write.recordKey]: 1 },
    },
  ]);
  await syncPullApplyRepository.applyPulledPage({
    workplaceId,
    records: [
      decodeSyncRecord({
        recordKey: write.recordKey,
        revision: 1,
        serverSeq: 2,
        deleted: false,
        payload: write.payload,
      }),
    ],
    auditEvents: [],
    checkpoint: 2,
    syncedAt: 100,
  });
  expect(await findSyncAction(workplaceId, action.actionId)).toBeNull();
});

it('retires stale generation conflicts when a new snapshot is published', async () => {
  await workplaceRepository.create({
    id: workplaceId,
    name: 'Local',
    icon: 'briefcase',
    defaultCurrencyCode: 'INR',
  });
  await linkWorkplaceToCloud(workplaceId);
  const write = workplaceWrite(workplaceId, 'Mine', 1);
  const action = await enqueueSyncWrite({ workplaceId, writes: [write], auditEvents: [] });
  await syncPullApplyRepository.applyPulledPage({
    workplaceId,
    records: [
      decodeSyncRecord({
        recordKey: write.recordKey,
        revision: 2,
        serverSeq: 2,
        deleted: false,
        payload: workplaceWrite(workplaceId, 'Cloud').payload,
      }),
    ],
    auditEvents: [],
    checkpoint: 2,
    syncedAt: 100,
  });
  await workplaceSyncStateRepository.upsertState(workplaceId, { cloudWorkplaceId: null });
  const publish = await workplaceSnapshotRepository.beginLocalPublishSnapshot(workplaceId);
  await expect(
    workplaceSnapshotRepository.commitPublishedWorkplaceState(workplaceId, {
      pendingPublishId: publish.pendingPublishId,
      checkpoint: 3,
      serverAcceptedAt: 200,
    }),
  ).resolves.toBe(true);
  expect(await syncConflictRepository.listOpenConflicts(workplaceId)).toEqual([]);
  expect(await findSyncAction(workplaceId, action.actionId)).toMatchObject({
    status: 'failed_validation',
    lastErrorCode: 'LOCAL_ONLY_DIVERGENCE',
  });
  expect(
    selectEligibleOutboxBatch(
      await syncOutboxRepository.listActions(workplaceId),
      Date.now(),
      false,
      10,
    ),
  ).toEqual([]);
});
