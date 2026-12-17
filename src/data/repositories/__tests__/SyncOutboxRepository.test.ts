import { database } from '@/src/data/database/Database';
import {
  selectEligibleOutboxBatch,
  syncOutboxRepository,
  unappliedStatuses,
} from '@/src/data/repositories/SyncOutboxRepository';
import { formatRecordKey } from '@/src/domain/sync/keys';
import { asWorkplaceId } from '@/src/types/ids';
import { resetDatabase } from '@/src/testing/resetDatabase';
import {
  accountWrite,
  enqueueSyncWrite,
  findSyncAction,
  workplaceWrite,
} from '@/src/testing/syncFixtures';
import { AccountType } from '@/src/types/enums';

const workplaceId = asWorkplaceId('workplace-1');
const key = formatRecordKey('workplace', workplaceId);
const input = {
  workplaceId,
  writes: [workplaceWrite(workplaceId)],
  auditEvents: [],
};

beforeEach(resetDatabase);

it('signals committed enqueues, and ignores updates and abandoned writes', async () => {
  const onEnqueue = jest.fn();
  const unsubscribe = syncOutboxRepository.subscribeToCommittedEnqueues(onEnqueue);
  await expect(
    database.write(async () => {
      const context = await syncOutboxRepository.preloadEnqueueContext([
        { workplaceId, recordKeys: [key] },
      ]);
      syncOutboxRepository.prepareEnqueueBatchSync([input], context);
      throw new Error('abandoned');
    }),
  ).rejects.toThrow('abandoned');
  expect(onEnqueue).not.toHaveBeenCalled();

  const first = await enqueueSyncWrite(input);
  expect(onEnqueue).toHaveBeenCalledWith(workplaceId);
  await syncOutboxRepository.markBatchInFlight(workplaceId, [first.actionId]);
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
  await syncOutboxRepository.markBatchInFlight(workplaceId, [first.actionId]);
  await syncOutboxRepository.applyBatchTransitions(workplaceId, [
    {
      kind: 'retryable_failure',
      actionId: first.actionId,
      code: 'OFFLINE',
      nextRetryAt: 20,
    },
  ]);
  expect(await findSyncAction(workplaceId, first.actionId)).toMatchObject({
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
  expect((await findSyncAction(workplaceId, later.actionId))?.writes[0]?.baseRevision).toBe(2);
  const actions = await syncOutboxRepository.listActions(workplaceId);
  expect(actions.map(action => action.status).sort()).toEqual(['applied', 'pending']);
  expect(
    (await syncOutboxRepository.listActions(workplaceId, { statuses: ['pending'] })).map(
      action => action.actionId,
    ),
  ).toEqual([later.actionId]);
  expect(
    await syncOutboxRepository.listActions(workplaceId, { statuses: ['pending'] }),
  ).toHaveLength(1);
});

it('stops the workplace queue at the first conflicted sequence until it is resolved', async () => {
  const first = await enqueueSyncWrite(input);
  await enqueueSyncWrite(input);
  const all = await syncOutboxRepository.listActions(workplaceId, { statuses: unappliedStatuses });

  expect(
    selectEligibleOutboxBatch(
      all.map(action =>
        action.actionId === first.actionId ? { ...action, status: 'conflicted' as const } : action,
      ),
      Date.now(),
      false,
      10,
    ).map(action => action.actionId),
  ).toEqual([]);
  expect(
    selectEligibleOutboxBatch(all, Date.now(), false, 10).map(action => action.actionId),
  ).toEqual([first.actionId]);
});

it('blocks overlapping record keys transitively inside one batch so the next offline edit waits for rebase', async () => {
  const accountA = accountWrite({
    id: 'account-a',
    workplaceId,
    name: 'A',
    accountType: AccountType.ASSET,
    currencyCode: 'INR',
    createdAt: 1,
    updatedAt: 1,
  });
  const accountB = accountWrite({
    id: 'account-b',
    workplaceId,
    name: 'B',
    accountType: AccountType.ASSET,
    currencyCode: 'INR',
    createdAt: 1,
    updatedAt: 1,
  });
  const first = await enqueueSyncWrite({
    workplaceId,
    writes: [workplaceWrite(workplaceId, 'One')],
  });
  const bridged = await enqueueSyncWrite({
    workplaceId,
    writes: [workplaceWrite(workplaceId, 'Two'), accountA],
  });
  const blocked = await enqueueSyncWrite({ workplaceId, writes: [accountA] });
  const independent = await enqueueSyncWrite({ workplaceId, writes: [accountB] });
  const all = await syncOutboxRepository.listActions(workplaceId, { statuses: unappliedStatuses });

  expect(
    selectEligibleOutboxBatch(all, Date.now(), false, 10).map(action => action.actionId),
  ).toEqual([first.actionId, independent.actionId]);

  await syncOutboxRepository.markBatchInFlight(workplaceId, [first.actionId]);
  await syncOutboxRepository.applyBatchTransitions(workplaceId, [
    {
      kind: 'applied',
      actionId: first.actionId,
      serverSeq: 2,
      newRevisions: { [key]: 2 },
    },
  ]);
  expect((await findSyncAction(workplaceId, bridged.actionId))?.writes[0]?.baseRevision).toBe(2);
  expect(
    selectEligibleOutboxBatch(
      await syncOutboxRepository.listActions(workplaceId, { statuses: unappliedStatuses }),
      Date.now(),
      false,
      10,
    ).map(action => action.actionId),
  ).toEqual([bridged.actionId, independent.actionId]);
  expect(await findSyncAction(workplaceId, blocked.actionId)).toMatchObject({ status: 'pending' });
});

it('keeps rejected atomic writes and later edits blocked while independent edits sync', async () => {
  const sibling = accountWrite({
    id: 'account-a',
    workplaceId,
    name: 'A',
    accountType: AccountType.ASSET,
    currencyCode: 'INR',
    createdAt: 1,
    updatedAt: 1,
  });
  const other = accountWrite({
    id: 'account-b',
    workplaceId,
    name: 'B',
    accountType: AccountType.ASSET,
    currencyCode: 'INR',
    createdAt: 1,
    updatedAt: 1,
  });
  const rejected = await enqueueSyncWrite({
    workplaceId,
    writes: [workplaceWrite(workplaceId, 'Old'), sibling],
  });
  await syncOutboxRepository.markBatchInFlight(workplaceId, [rejected.actionId]);
  await syncOutboxRepository.applyBatchTransitions(workplaceId, [
    {
      kind: 'validation_failure',
      actionId: rejected.actionId,
      code: 'INVALID_ACTION',
      message: 'Rejected',
    },
  ]);
  const edited = await enqueueSyncWrite({
    workplaceId,
    writes: [workplaceWrite(workplaceId, 'New')],
  });
  const siblingEdit = await enqueueSyncWrite({ workplaceId, writes: [sibling] });
  const independent = await enqueueSyncWrite({ workplaceId, writes: [other] });
  const actions = await syncOutboxRepository.listActions(workplaceId, {
    statuses: unappliedStatuses,
  });

  expect(await findSyncAction(workplaceId, rejected.actionId)).toMatchObject({
    status: 'failed_validation',
    writes: rejected.writes,
  });
  expect(await findSyncAction(workplaceId, edited.actionId)).toMatchObject({
    status: 'pending',
    writes: edited.writes,
  });
  expect(await findSyncAction(workplaceId, siblingEdit.actionId)).toMatchObject({
    status: 'pending',
  });
  expect(
    selectEligibleOutboxBatch(actions, Date.now(), true, 10).map(action => action.actionId),
  ).toEqual([independent.actionId]);
});
