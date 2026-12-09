import { workplaceRepository } from '@/src/data/repositories/WorkplaceRepository';
import { syncPullApplyRepository } from '@/src/data/repositories/SyncPullApplyRepository';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { decodeSyncRecord } from '@/src/domain/sync/recordCodec';
import { asWorkplaceId } from '@/src/types/ids';
import { resetDatabase } from '@/src/testing/resetDatabase';
import { linkWorkplaceToCloud, workplaceWrite } from '@/src/testing/syncFixtures';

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
