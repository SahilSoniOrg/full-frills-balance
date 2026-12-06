import { database } from '@/src/data/database/Database';
import {
  syncOutboxRepository,
  unappliedStatuses,
} from '@/src/data/repositories/SyncOutboxRepository';
import { selectEligibleOutboxBatch } from '@/src/data/repositories/syncOutboxDependencyGraph';
import { formatSyncAggregateKey } from '@/src/domain/sync/writeBundle';
import { asWorkplaceId } from '@/src/types/ids';
import { resetDatabase } from '@/src/testing/resetDatabase';
import { enqueueSyncWrite } from '@/src/testing/syncFixtures';

const workplaceId = asWorkplaceId('workplace-1');
const key = formatSyncAggregateKey('workplace', workplaceId);
const input = {
  workplaceId,
  primaryAggregateKey: key,
  bundle: {
    entities: {
      workplace: {
        id: workplaceId,
        name: 'Books',
        icon: 'briefcase',
        defaultCurrencyCode: 'INR',
        createdAt: 100,
        updatedAt: 100,
      },
    },
    tombstones: [],
  },
};

beforeEach(resetDatabase);

it('signals committed enqueues, and ignores updates and abandoned writes', async () => {
  const onEnqueue = jest.fn();
  const unsubscribe = syncOutboxRepository.subscribeToCommittedEnqueues(onEnqueue);
  await expect(
    database.write(async () => {
      const context = await syncOutboxRepository.preloadEnqueueContext([workplaceId]);
      syncOutboxRepository.prepareEnqueueBatchSync(
        [
          {
            ...input,
            aggregateKeys: [key],
            dependencies: [],
            beforeImages: { entities: {}, created: {} },
            auditEvents: [],
          },
        ],
        context,
      );
      throw new Error('abandoned');
    }),
  ).rejects.toThrow('abandoned');
  expect(onEnqueue).not.toHaveBeenCalled();

  const first = await enqueueSyncWrite(input);
  expect(onEnqueue).toHaveBeenCalledWith(workplaceId);
  await syncOutboxRepository.markBatchInFlight(workplaceId, [first.actionId], 10);
  await syncOutboxRepository.requeueInFlight(workplaceId, [first.actionId]);
  expect(onEnqueue).toHaveBeenCalledTimes(1);
  unsubscribe();
  await enqueueSyncWrite(input);
  expect(onEnqueue).toHaveBeenCalledTimes(1);
});

it('keeps retry state and advances later edits only when the earlier edit was accepted', async () => {
  const first = await enqueueSyncWrite(input);
  const later = await enqueueSyncWrite(input);
  expect(later.sequenceNum).toBeGreaterThan(first.sequenceNum);
  await syncOutboxRepository.markBatchInFlight(workplaceId, [first.actionId], 10);
  await syncOutboxRepository.applyBatchTransitions(workplaceId, [
    {
      kind: 'retryable_failure',
      actionId: first.actionId,
      code: 'OFFLINE',
      nextRetryAt: 20,
    },
  ]);
  expect(await syncOutboxRepository.findByActionId(workplaceId, first.actionId)).toMatchObject({
    status: 'pending',
    attemptCount: 1,
    nextRetryAt: 20,
  });
  await syncOutboxRepository.applyBatchTransitions(workplaceId, [
    {
      kind: 'applied',
      actionId: first.actionId,
      serverSeq: 2,
      newRevisions: { [key]: 2 },
    },
  ]);
  expect(await syncOutboxRepository.findByActionId(workplaceId, later.actionId)).toMatchObject({
    baseRevisions: { [key]: 2 },
    status: 'pending',
  });
  expect(await syncOutboxRepository.countActionsByStatus(workplaceId)).toMatchObject({
    applied: 1,
    pending: 1,
  });
  expect(
    (await syncOutboxRepository.listPendingActions(workplaceId)).map(row => row.actionId),
  ).toEqual([later.actionId]);
  expect(await syncOutboxRepository.discardActions(workplaceId, [later.actionId])).toBe(1);
  expect(await syncOutboxRepository.listPendingActions(workplaceId)).toEqual([]);
});

it('does not allow failed_validation actions to deadlock subsequent pending edits on the same aggregate', async () => {
  const failedUpdate = await enqueueSyncWrite({
    workplaceId,
    primaryAggregateKey: key,
    aggregateKeys: [key],
    baseRevisions: { [key]: 1 },
    dependencies: [],
    bundle: input.bundle,
  });
  await syncOutboxRepository.applyBatchTransitions(workplaceId, [
    { kind: 'validation_failure', actionId: failedUpdate.actionId, code: 'BAD', message: 'bad' },
  ]);
  const validFollowUp = await enqueueSyncWrite({
    workplaceId,
    primaryAggregateKey: key,
    aggregateKeys: [key],
    baseRevisions: { [key]: 1 },
    dependencies: [],
    bundle: input.bundle,
  });
  const all = await syncOutboxRepository.listActions(workplaceId, { statuses: unappliedStatuses });
  expect(selectEligibleOutboxBatch(all, Date.now(), false, 10).map(a => a.actionId)).toEqual([
    validFollowUp.actionId,
  ]);
});
