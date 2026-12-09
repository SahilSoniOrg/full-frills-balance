import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { asWorkplaceId } from '@/src/types/ids';
import { resetDatabase } from '@/src/testing/resetDatabase';

const workplaceId = asWorkplaceId('publish-state-workplace');

beforeEach(resetDatabase);

it('records a transient publish error without clearing the pending publish identity', async () => {
  await workplaceSyncStateRepository.upsertState(workplaceId, {
    pendingPublishId: 'publish-1',
  });

  await expect(
    workplaceSyncStateRepository.recordPendingPublishError(
      'publish-state-workplace' as never,
      'offline',
      {
        pendingPublishId: 'publish-1',
      },
    ),
  ).resolves.toBe(true);
  await expect(workplaceSyncStateRepository.findState(workplaceId)).resolves.toMatchObject({
    hasPendingPublish: true,
    lastSyncError: 'offline',
  });
  await expect(
    workplaceSyncStateRepository.recordPendingPublishError(workplaceId, 'stale', {
      pendingPublishId: 'publish-2',
    }),
  ).resolves.toBe(false);
});
