import { workplaceRepository } from '@/src/data/repositories/WorkplaceRepository';
import { syncPullApplyRepository } from '@/src/data/repositories/SyncPullApplyRepository';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { decodeSyncRecord } from '@/src/domain/sync/recordCodec';
import { asAccountId, asWorkplaceId } from '@/src/types/ids';
import { resetDatabase } from '@/src/testing/resetDatabase';
import {
  accountWrite,
  enqueueSyncWrite,
  findSyncAction,
  linkWorkplaceToCloud,
  workplaceWrite,
} from '@/src/testing/syncFixtures';
import {
  conflictScopeFingerprint,
  syncConflictRepository,
} from '@/src/data/repositories/SyncConflictRepository';
import {
  selectEligibleOutboxBatch,
  syncOutboxRepository,
} from '@/src/data/repositories/SyncOutboxRepository';
import { formatRecordKey } from '@/src/domain/sync/keys';
import { workplaceSnapshotRepository } from '@/src/data/repositories/WorkplaceSnapshotRepository';
import { accountQueryRepository } from '@/src/data/repositories/account/AccountQueryRepository';

const workplaceId = asWorkplaceId('pull-workplace');

async function reviewedScope(actionId?: string) {
  const conflicts = await syncConflictRepository.listOpenConflicts(workplaceId);
  const selected = actionId ? conflicts.filter(row => row.actionId === actionId) : conflicts;
  return conflictScopeFingerprint(selected, await syncOutboxRepository.listActions(workplaceId));
}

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
      checkpoint: 8,
      syncedAt: 100,
    }),
  ).resolves.toMatchObject({
    appliedRecordCount: 1,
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
  const action = await enqueueSyncWrite({ workplaceId, writes: [write] });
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
    checkpoint: 9,
    syncedAt: 100,
  });
  expect(applied.conflictCount).toBe(1);
  const [conflict] = await syncConflictRepository.listOpenConflicts(workplaceId);
  expect((await workplaceRepository.find(workplaceId))?.name).toBe('Cloud');
  expect(conflict).toBeDefined();
  await syncConflictRepository.applyKeepCloud(
    workplaceId,
    conflict!.conflictId,
    await reviewedScope(conflict!.actionId),
  );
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
  await enqueueSyncWrite({ workplaceId, writes: [write] });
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
    checkpoint: 2,
    syncedAt: 100,
  });
  const [conflict] = await syncConflictRepository.listOpenConflicts(workplaceId);
  const keptMine = await syncConflictRepository.applyKeepMine(
    workplaceId,
    conflict!.conflictId,
    await reviewedScope(conflict!.actionId),
  );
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
  expect(keptMine.conflict).toMatchObject({
    status: 'resolved_mine',
    replacementActionId: replacementId,
  });
  expect(await syncConflictRepository.listOpenConflicts(workplaceId)).toEqual([]);
});

it('reopens a conflict when cloud changes again before a Keep Mine replacement is pushed', async () => {
  await workplaceRepository.create({
    id: workplaceId,
    name: 'Local',
    icon: 'briefcase',
    defaultCurrencyCode: 'INR',
  });
  await linkWorkplaceToCloud(workplaceId);
  const write = workplaceWrite(workplaceId, 'Mine', 1);
  await enqueueSyncWrite({ workplaceId, writes: [write] });
  const firstPull = await syncPullApplyRepository.applyPulledPage({
    workplaceId,
    records: [
      decodeSyncRecord({
        recordKey: write.recordKey,
        revision: 2,
        serverSeq: 2,
        deleted: false,
        payload: workplaceWrite(workplaceId, 'Cloud v2').payload,
      }),
    ],
    checkpoint: 2,
    syncedAt: 100,
  });
  expect(firstPull.conflictCount).toBe(1);
  const [firstConflict] = await syncConflictRepository.listOpenConflicts(workplaceId);
  expect(firstConflict).toBeDefined();

  const keptMine = await syncConflictRepository.applyKeepMine(
    workplaceId,
    firstConflict!.conflictId,
    await reviewedScope(firstConflict!.actionId),
  );
  expect(keptMine.newActionId).toBeTruthy();

  const secondPull = await syncPullApplyRepository.applyPulledPage({
    workplaceId,
    records: [
      decodeSyncRecord({
        recordKey: write.recordKey,
        revision: 3,
        serverSeq: 3,
        deleted: false,
        payload: workplaceWrite(workplaceId, 'Cloud v3').payload,
      }),
    ],
    checkpoint: 3,
    syncedAt: 200,
  });

  expect(secondPull.conflictCount).toBe(1);
  expect(await workplaceRepository.find(workplaceId)).toMatchObject({ name: 'Cloud v3' });
  expect(await syncConflictRepository.listOpenConflicts(workplaceId)).toEqual([
    expect.objectContaining({
      actionId: keptMine.newActionId,
      acceptedRevision: 3,
      acceptedDeleted: false,
      acceptedPayloadJson: expect.stringContaining('Cloud v3'),
      proposed: expect.objectContaining({
        deleted: false,
        payload: expect.objectContaining({ name: 'Mine' }),
      }),
    }),
  ]);
  expect(await findSyncAction(workplaceId, keptMine.newActionId!)).toMatchObject({
    status: 'conflicted',
  });
});

it('keeps a cloud-deleted account removed and drops the local edit when choosing Keep Cloud', async () => {
  await workplaceRepository.create({
    id: workplaceId,
    name: 'Local',
    icon: 'briefcase',
    defaultCurrencyCode: 'INR',
  });
  await linkWorkplaceToCloud(workplaceId);
  const accountId = asAccountId('conflicted-account');
  const original = accountWrite({
    id: accountId,
    workplaceId,
    name: 'Cloud original',
    accountType: 'ASSET',
    currencyCode: 'INR',
    createdAt: 1,
    updatedAt: 1,
  });
  await syncPullApplyRepository.applyPulledPage({
    workplaceId,
    records: [
      decodeSyncRecord({
        recordKey: original.recordKey,
        revision: 1,
        serverSeq: 1,
        deleted: false,
        payload: original.payload,
      }),
    ],
    checkpoint: 1,
    syncedAt: 50,
  });
  const write = accountWrite(
    {
      id: accountId,
      workplaceId,
      name: 'Local edit',
      accountType: 'ASSET',
      currencyCode: 'INR',
      createdAt: 1,
      updatedAt: 2,
    },
    1,
  );
  const action = await enqueueSyncWrite({ workplaceId, writes: [write] });

  const applied = await syncPullApplyRepository.applyPulledPage({
    workplaceId,
    records: [
      decodeSyncRecord({
        recordKey: write.recordKey,
        revision: 2,
        serverSeq: 2,
        deleted: true,
        payload: null,
      }),
    ],
    checkpoint: 2,
    syncedAt: 100,
  });

  expect(applied.conflictCount).toBe(1);
  expect(await accountQueryRepository.find(workplaceId, accountId)).toBeNull();
  const [conflict] = await syncConflictRepository.listOpenConflicts(workplaceId);
  expect(conflict).toMatchObject({
    acceptedDeleted: true,
    proposed: {
      deleted: false,
      payload: expect.objectContaining({ name: 'Local edit' }),
    },
  });

  await syncConflictRepository.applyKeepCloud(
    workplaceId,
    conflict!.conflictId,
    await reviewedScope(conflict!.actionId),
  );
  expect(await accountQueryRepository.find(workplaceId, accountId)).toBeNull();
  expect(await findSyncAction(workplaceId, action.actionId)).toBeNull();
  expect(await syncConflictRepository.listOpenConflicts(workplaceId)).toEqual([]);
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
    checkpoint: 3,
    syncedAt: 100,
  });
  expect(applied.conflictCount).toBe(2);
  expect(await findSyncAction(workplaceId, action.actionId)).toMatchObject({
    status: 'conflicted',
  });
});

it('preserves the local projection when an unsent writer is based on the pulled revision', async () => {
  await workplaceRepository.create({
    id: workplaceId,
    name: 'Mine',
    icon: 'briefcase',
    defaultCurrencyCode: 'INR',
  });
  await linkWorkplaceToCloud(workplaceId);
  const write = workplaceWrite(workplaceId, 'Mine', 1);
  const action = await enqueueSyncWrite({ workplaceId, writes: [write] });

  const applied = await syncPullApplyRepository.applyPulledPage({
    workplaceId,
    records: [
      decodeSyncRecord({
        recordKey: write.recordKey,
        revision: 1,
        serverSeq: 4,
        deleted: false,
        payload: workplaceWrite(workplaceId, 'Cloud').payload,
      }),
    ],
    checkpoint: 4,
    syncedAt: 100,
  });

  expect(applied).toMatchObject({
    appliedRecordCount: 0,
    conflictCount: 0,
    nextCheckpoint: 4,
  });
  expect((await workplaceRepository.find(workplaceId))?.name).toBe('Mine');
  expect(
    await workplaceSyncStateRepository.getEntityRevisions(workplaceId, [write.recordKey]),
  ).toEqual({
    [write.recordKey]: 1,
  });
  expect((await workplaceSyncStateRepository.findState(workplaceId))?.lastAcceptedCheckpoint).toBe(
    4,
  );
  expect(await findSyncAction(workplaceId, action.actionId)).toMatchObject({ status: 'pending' });
  expect(await syncConflictRepository.listOpenConflicts(workplaceId)).toEqual([]);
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
  const action = await enqueueSyncWrite({ workplaceId, writes: [write] });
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
  const action = await enqueueSyncWrite({ workplaceId, writes: [write] });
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
    checkpoint: 2,
    syncedAt: 100,
  });
  expect(await findSyncAction(workplaceId, action.actionId)).toBeNull();
});

it('commits published workplace state cleanly after republishing', async () => {
  await workplaceRepository.create({
    id: workplaceId,
    name: 'Local',
    icon: 'briefcase',
    defaultCurrencyCode: 'INR',
  });
  await linkWorkplaceToCloud(workplaceId);
  const write = workplaceWrite(workplaceId, 'Mine', 1);
  const action = await enqueueSyncWrite({ workplaceId, writes: [write] });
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
    checkpoint: 2,
    syncedAt: 100,
  });
  await workplaceSyncStateRepository.upsertState(workplaceId, { cloudWorkplaceId: null });
  const publish = await workplaceSnapshotRepository.beginLocalPublishSnapshot(
    workplaceId,
    'account-1',
  );
  await expect(
    workplaceSnapshotRepository.commitPublishedWorkplaceState(workplaceId, {
      cloudAccountUserId: 'account-1',
      pendingPublishId: publish.pendingPublishId,
      recordKeys: publish.snapshot.records.map(r => r.recordKey),
      checkpoint: 3,
      serverAcceptedAt: 200,
    }),
  ).resolves.toBe(true);
  expect(await syncConflictRepository.listOpenConflicts(workplaceId)).toEqual([]);
  expect(await findSyncAction(workplaceId, action.actionId)).toBeNull();
  expect(
    selectEligibleOutboxBatch(
      await syncOutboxRepository.listActions(workplaceId),
      Date.now(),
      false,
      10,
    ),
  ).toEqual([]);
});
