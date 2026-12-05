import { database } from '@/src/data/database/Database';
import SyncOutboxAction from '@/src/data/models/SyncOutboxAction';
import { databaseRepository } from '@/src/data/repositories/DatabaseRepository';
import { syncOutboxRepository as outbox } from '@/src/data/repositories/SyncOutboxRepository';
import { workplaceSyncStateRepository as state } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { formatSyncAggregateKey, parseSyncActionId } from '@/src/services/sync/outboxContracts';
import {
  WORKPLACE_DATA_TABLES,
  WORKPLACE_SCOPED_TABLE_NAMES,
} from '@/src/services/workplace/workplaceDataTables';
import { resetDatabase } from '@/src/testing/resetDatabase';
import { asWorkplaceId } from '@/src/types/ids';
import { filter, firstValueFrom, take } from 'rxjs';

const wp = asWorkplaceId('workplace-one');
const other = asWorkplaceId('workplace-two');
const key = formatSyncAggregateKey('account', 'one');
const unseen = formatSyncAggregateKey('account', 'two');
const stable = parseSyncActionId('11111111-1111-4111-8111-111111111111');
const input = {
  workplaceId: wp,
  kind: 'account.upsert' as const,
  primaryAggregateKey: key,
  payload: { name: 'one' },
};
beforeEach(resetDatabase);

describe('sync outbox', () => {
  it('enqueues idempotently and preserves FIFO and retry scheduling', async () => {
    const first = await outbox.enqueue({ ...input, actionId: stable });
    expect(first.actionId).toBe(stable);
    expect((await outbox.enqueue({ ...input, actionId: stable })).sequenceNum).toBe(1);
    await expect(
      outbox.enqueue({ ...input, actionId: stable, kind: 'account.delete' }),
    ).rejects.toThrow('actionId conflict');
    await expect(
      outbox.enqueue({ ...input, actionId: stable, primaryAggregateKey: unseen }),
    ).rejects.toThrow('actionId conflict');
    const rows = await outbox.enqueueBatch([input, input, { ...input, actionId: stable }]);
    expect(rows.map(row => row.sequenceNum)).toEqual([2, 3, 1]);
    expect(parseSyncActionId(rows[0].actionId)).toBe(rows[0].actionId);
    const repeated = parseSyncActionId('22222222-2222-4222-8222-222222222222');
    const duplicates = await outbox.enqueueBatch([
      { ...input, actionId: repeated },
      { ...input, actionId: repeated },
    ]);
    expect(duplicates.map(item => item.sequenceNum)).toEqual([4, 4]);
    await expect(
      outbox.enqueueBatch([
        { ...input, actionId: repeated },
        { ...input, actionId: repeated, kind: 'account.delete' },
      ]),
    ).rejects.toThrow('actionId conflict');
    await outbox.markBatchInFlight(wp, [rows[0].actionId], 10);
    await outbox.applyBatchTransitions(wp, [
      { kind: 'retryable_failure', actionId: rows[0].actionId, nextRetryAt: 100 },
    ]);
    expect((await outbox.listReadyActions(wp, 99)).map(row => row.sequenceNum)).toEqual([1, 3, 4]);
    expect((await outbox.listReadyActions(wp, 100)).map(row => row.sequenceNum)).toEqual([
      1, 2, 3, 4,
    ]);
  });
  it('keeps pull checkpoint and captured base revisions independent', async () => {
    await state.advanceCheckpoint(wp, 4, { entityRevisions: { [key]: 3 } });
    const row = await outbox.enqueue({ ...input, aggregateKeys: [key, unseen] });
    expect(row.baseRevisions).toEqual({ [key]: 3, [unseen]: null });
    await state.advanceCheckpoint(wp, 10, { entityRevisions: { [key]: 7 } });
    expect((await outbox.findByActionId(wp, row.actionId))?.baseRevisions).toEqual(
      row.baseRevisions,
    );
    await expect(state.advanceCheckpoint(wp, 9)).rejects.toThrow();
    expect((await state.findState(wp))?.lastAcceptedCheckpoint).toBe(10);
    await outbox.applyBatchTransitions(wp, [
      { kind: 'applied', actionId: row.actionId, serverSeq: 11 },
    ]);
    await state.advanceCheckpoint(wp, 11, { pruneAppliedActions: true });
    expect(await outbox.findByActionId(wp, row.actionId)).toBeNull();
  });
  it('claims once, recovers and respects terminal states and monotonic revisions', async () => {
    const values: number[] = [];
    const subscription = outbox.observePendingCount(wp).subscribe(value => values.push(value));
    const pendingSeen = firstValueFrom(
      outbox.observePendingCount(wp).pipe(
        filter(count => count === 1),
        take(1),
      ),
    );
    const row = await outbox.enqueue(input);
    await pendingSeen;
    expect(await outbox.markBatchInFlight(wp, [row.actionId], 1)).toHaveLength(1);
    expect(await outbox.markBatchInFlight(wp, [row.actionId], 2)).toHaveLength(0);
    expect((await outbox.requeueInFlight(wp))[0].attemptCount).toBe(1);
    await outbox.applyBatchTransitions(wp, [
      { kind: 'held', actionId: row.actionId, code: 'hold' },
    ]);
    expect(await outbox.listReadyActions(wp)).toHaveLength(0);
    await outbox.releaseHeld(wp);
    await state.upsertState(wp, { lastAcceptedCheckpoint: 2 });
    await outbox.applyBatchTransitions(wp, [
      {
        kind: 'applied',
        actionId: row.actionId,
        serverSeq: 8,
        newRevisions: { [key]: 5 },
      },
    ]);
    await outbox.applyBatchTransitions(wp, [
      {
        kind: 'applied',
        actionId: row.actionId,
        serverSeq: 8,
        newRevisions: { [key]: 3 },
      },
    ]);
    expect((await state.getEntityRevisions(wp))[key]).toBe(5);
    expect((await state.findState(wp))?.lastAcceptedCheckpoint).toBe(2);
    await expect(
      outbox.applyBatchTransitions(wp, [{ kind: 'retryable_failure', actionId: row.actionId }]),
    ).rejects.toThrow();
    expect(await outbox.pruneAppliedUpToCheckpoint(wp, 7)).toBe(0);
    expect(await outbox.pruneAppliedUpToCheckpoint(wp, 8)).toBe(1);
    const [conflict, invalid] = await outbox.enqueueBatch([input, input]);
    await database.write(async () => {
      const rows = await database.get<SyncOutboxAction>('sync_outbox_actions').query().fetch();
      const conflictRow = rows.find(item => item.actionId === conflict.actionId);
      if (!conflictRow) throw new Error('Missing conflict fixture');
      await conflictRow.update(item => {
        item.status = 'conflicted';
      });
    });
    await outbox.applyBatchTransitions(wp, [
      { kind: 'validation_failure', actionId: invalid.actionId, message: 'invalid' },
    ]);
    expect(await outbox.countActionsByStatus(wp)).toMatchObject({
      conflicted: 1,
      failed_validation: 1,
    });
    expect(await outbox.discardActions(wp, [conflict.actionId, invalid.actionId])).toBe(2);
    expect(await outbox.discardActions(wp, [invalid.actionId])).toBe(0);
    expect(values).toContain(1);
    subscription.unsubscribe();
  });
  it.each(['budget', 'account_matcher'] as const)(
    'validates %s deletion tombstones',
    async entity => {
      const primaryAggregateKey = formatSyncAggregateKey(entity, 'one');
      const kind = entity === 'budget' ? 'budget.delete' : 'account_matcher.delete';
      const tombstone = { entityType: entity, entityId: 'one', workplaceId: wp, deletedAt: 1 };
      const result = await outbox.enqueue({
        workplaceId: wp,
        kind,
        primaryAggregateKey,
        payload: { tombstone },
      });
      expect(result.payload).toEqual({ tombstone });
      await expect(
        outbox.enqueue({ workplaceId: wp, kind, primaryAggregateKey, payload: {} }),
      ).rejects.toThrow();
      await expect(
        outbox.enqueue({
          workplaceId: wp,
          kind,
          primaryAggregateKey,
          payload: { tombstone: { ...tombstone, workplaceId: other } },
        }),
      ).rejects.toThrow();
      await expect(
        outbox.enqueue({
          workplaceId: wp,
          kind,
          primaryAggregateKey,
          payload: { tombstone: { ...tombstone, entityId: 'wrong' } },
        }),
      ).rejects.toThrow();
    },
  );
  it('purges workplace sync data and excludes it from exports and factory reset', async () => {
    for (const workplaceId of [wp, other]) {
      await state.advanceCheckpoint(workplaceId, 1, { entityRevisions: { [key]: 1 } });
      await outbox.enqueue({ ...input, workplaceId });
    }
    await databaseRepository.destroyWorkplace(wp, WORKPLACE_SCOPED_TABLE_NAMES);
    expect(await state.findState(wp)).toBeNull();
    expect(await outbox.listActions(wp)).toHaveLength(0);
    expect(await state.getEntityRevisions(wp)).toEqual({});
    expect(await state.findState(other)).not.toBeNull();
    expect(await outbox.listActions(other)).toHaveLength(1);
    expect((await state.getEntityRevisions(other))[key]).toBe(1);
    const excluded = ['workplace_sync_states', 'sync_outbox_actions', 'sync_entity_revisions'];
    expect(WORKPLACE_DATA_TABLES.filter(task => !task.purgeOnly).map(task => task.table)).toEqual(
      expect.not.arrayContaining(excluded),
    );
    await resetDatabase();
    for (const table of excluded) expect(await database.get(table).query().fetchCount()).toBe(0);
  });
});
