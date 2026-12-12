import {
  runAccountingWriteSession,
  stageWorkplaceSettingsPatch,
} from '@/src/data/repositories/AccountingWriteSession';
import { workplaceRepository } from '@/src/data/repositories/WorkplaceRepository';
import { beginWorkplacePublish } from '@/src/data/repositories/workplacePublishLock';
import { asWorkplaceId } from '@/src/types/ids';
import { resetDatabase } from '@/src/testing/resetDatabase';

beforeEach(resetDatabase);

it('blocks settings writes to an unlinked workplace while publish is in flight', async () => {
  const workplaceId = asWorkplaceId('unlinked-publish-workplace');
  await workplaceRepository.create({
    id: workplaceId,
    name: 'Local',
    icon: 'briefcase',
    defaultCurrencyCode: 'INR',
  });
  const release = beginWorkplacePublish(workplaceId);
  try {
    await expect(
      runAccountingWriteSession(async session => {
        stageWorkplaceSettingsPatch(session, workplaceId, { safeToSpendDays: 10 });
      }),
    ).rejects.toMatchObject({ code: 'publish_in_progress' });
  } finally {
    release();
  }
});
