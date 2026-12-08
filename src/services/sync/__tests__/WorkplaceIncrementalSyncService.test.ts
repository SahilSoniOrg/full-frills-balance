import type { SupabaseClient } from '@supabase/supabase-js';
import { database } from '@/src/data/database/Database';
import Workplace from '@/src/data/models/Workplace';
import Budget from '@/src/data/models/Budget';
import BudgetScope from '@/src/data/models/BudgetScope';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { formatRecordKey } from '@/src/domain/sync/keys';
import { encodeSyncRecordPayload } from '@/src/domain/sync/recordCodec';
import { AccountType } from '@/src/types/enums';
import { asAccountId, asBudgetId, asWorkplaceId } from '@/src/types/ids';
import { resetDatabase } from '@/src/testing/resetDatabase';
import {
  accountWrite,
  enqueueSyncWrite,
  findSyncAction,
  workplaceWrite,
} from '@/src/testing/syncFixtures';
import { WorkplaceIncrementalSyncService } from '../WorkplaceIncrementalSyncService';
import type { AuthUserId, DeviceEnrollment, DeviceEnrollmentId } from '../contracts';

jest.mock('@/src/services/RebuildQueueService', () => ({
  rebuildQueueService: { flush: jest.fn().mockResolvedValue(undefined) },
}));

const workplaceId = asWorkplaceId('11111111-1111-4111-8111-111111111111');
const incarnationId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const enrollment: DeviceEnrollment = {
  userId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' as AuthUserId,
  deviceId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' as DeviceEnrollmentId,
  installationKey: '12121212-1212-4121-8121-121212121212',
  platform: 'ios',
  enrolledAt: '2026-12-01T00:00:00Z',
  isNew: false,
};
const key = formatRecordKey('workplace', workplaceId);

function pull(checkpoint: number, hasMore: boolean, entries: unknown[]) {
  return {
    data: {
      workplaceId,
      incarnationId,
      checkpoint,
      latestSeq: checkpoint,
      hasMore,
      entries,
    },
    error: null,
  };
}

function entry(
  actionId: string,
  serverSeq: number,
  recordKey: string,
  revision: number,
  payload: unknown,
  deleted = false,
) {
  return {
    actionId,
    serverSeq,
    serverAcceptedAt: 110,
    originDeviceId: enrollment.deviceId,
    actingUserId: enrollment.userId,
    clientEditedAt: 100,
    writes: [{ recordKey, revision, deleted, payload }],
    auditEvents: [],
  };
}

beforeEach(async () => {
  await resetDatabase();
  await database.write(() =>
    database.batch(
      database.get<Workplace>('workplaces').prepareCreate(row => {
        row._raw.id = workplaceId;
        row.name = 'Before';
        row.icon = 'briefcase';
        row.defaultCurrencyCode = 'INR';
      }),
    ),
  );
  await workplaceSyncStateRepository.upsertState(workplaceId, {
    cloudWorkplaceId: workplaceId,
    cloudIncarnationId: incarnationId,
    syncMode: 'automatic',
    lastAcceptedCheckpoint: 1,
  });
});

it('retries the same action ID after a lost push response, then prunes by the pull checkpoint', async () => {
  const updated = workplaceWrite(workplaceId, 'Updated', 1);
  const action = await enqueueSyncWrite({
    workplaceId,
    writes: [updated],
    dependencies: [],
    auditEvents: [],
  });
  const rpc = jest
    .fn()
    .mockResolvedValueOnce({ data: null, error: { message: 'Connection lost' } })
    .mockResolvedValueOnce(pull(1, false, []))
    .mockResolvedValueOnce({
      data: {
        workplaceId,
        results: [
          {
            actionId: action.actionId,
            status: 'duplicate_idempotent',
            serverSeq: 2,
            serverAcceptedAt: 110,
            actingUserId: enrollment.userId,
            newRevisions: { [key]: 2 },
            acceptedAuditIds: [],
          },
        ],
      },
      error: null,
    })
    .mockResolvedValueOnce(pull(2, false, [entry(action.actionId, 2, key, 2, updated.payload)]));
  const service = new WorkplaceIncrementalSyncService({
    rpc,
    auth: { getSession: async () => ({ data: { session: {} }, error: null }) },
  } as unknown as SupabaseClient);
  await service.syncWorkplace(workplaceId, { enrollment });
  const result = await service.syncWorkplace(workplaceId, { enrollment, forceRetry: true });
  expect(result.pushedConflictCount).toBe(0);
  expect(result.checkpoint).toBe(2);
  const batch = {
    p_workplace_id: workplaceId,
    p_origin_device_id: enrollment.deviceId,
    p_expected_incarnation_id: incarnationId,
    p_actions: [
      {
        actionId: action.actionId,
        clientEditedAt: action.clientEditedAt,
        writes: action.writes,
        dependencies: [],
        auditEvents: [],
      },
    ],
  };
  expect(rpc).toHaveBeenNthCalledWith(1, 'push_workplace_actions', batch);
  expect(rpc).toHaveBeenNthCalledWith(3, 'push_workplace_actions', batch);
  expect(await findSyncAction(workplaceId, action.actionId)).toBeNull();
  expect((await database.get<Workplace>('workplaces').find(workplaceId)).name).toBe('Updated');
});

it('pulls multiple pages and resumes from the committed cursor', async () => {
  const remote = workplaceWrite(workplaceId, 'Remote').payload;
  const rpc = jest
    .fn()
    .mockResolvedValueOnce(
      pull(3, true, [entry('218f7c20-0001-7000-8000-000000000001', 2, key, 2, remote)]),
    )
    .mockResolvedValueOnce(pull(3, false, []));
  const service = new WorkplaceIncrementalSyncService({
    rpc,
    auth: { getSession: async () => ({ data: { session: {} }, error: null }) },
  } as unknown as SupabaseClient);
  const result = await service.syncWorkplace(workplaceId, { enrollment });
  expect(result.checkpoint).toBe(3);
  expect(rpc.mock.calls.map(([, args]) => args.p_after_seq)).toEqual([1, 2]);
  expect((await database.get<Workplace>('workplaces').find(workplaceId)).name).toBe('Remote');
});

it('replaces embedded budget scopes and then deletes the budget', async () => {
  await database.write(() =>
    database.batch(
      database.get<Budget>('budgets').prepareCreate(row => {
        row._raw.id = 'budget-1';
        row.workplaceId = workplaceId;
        row.name = 'Food';
        row.amount = 100;
        row.currencyCode = 'INR';
        row.startMonth = '2026-01';
        row.intervalType = 'monthly';
        row.intervalN = 1;
        row.active = true;
      }),
      database.get<BudgetScope>('budget_scopes').prepareCreate(row => {
        row._raw.id = 'obsolete';
        row.workplaceId = workplaceId;
        row.budgetId = asBudgetId('budget-1');
        row.accountId = asAccountId('account-1');
      }),
    ),
  );
  const budgetKey = formatRecordKey('budget', 'budget-1');
  const payload = encodeSyncRecordPayload('budget', {
    id: 'budget-1',
    workplaceId,
    name: 'Food',
    amount: 100,
    currencyCode: 'INR',
    startMonth: '2026-01',
    intervalType: 'monthly',
    intervalN: 1,
    startDate: null,
    recurrenceDay: null,
    recurrenceMonth: null,
    active: true,
    assetAccountIds: [],
    scopes: [{ id: 'new-scope', accountId: 'account-2', createdAt: 100, updatedAt: 100 }],
    createdAt: 100,
    updatedAt: 100,
  });
  const rpc = jest
    .fn()
    .mockResolvedValueOnce(
      pull(2, false, [entry('218f7c20-0001-7000-8000-000000000001', 2, budgetKey, 2, payload)]),
    )
    .mockResolvedValueOnce(
      pull(3, false, [
        entry('218f7c20-0001-7000-8000-000000000002', 3, budgetKey, 3, payload, true),
      ]),
    );
  const service = new WorkplaceIncrementalSyncService({
    rpc,
    auth: { getSession: async () => ({ data: { session: {} }, error: null }) },
  } as unknown as SupabaseClient);
  await service.syncWorkplace(workplaceId, { enrollment });
  expect(await database.get<BudgetScope>('budget_scopes').query().fetchIds()).toEqual([
    'new-scope',
  ]);
  await service.syncWorkplace(workplaceId, { enrollment });
  expect(await database.get<Budget>('budgets').query().fetchIds()).toEqual([]);
  expect(await database.get<BudgetScope>('budget_scopes').query().fetchIds()).toEqual([]);
});

it('never adopts a cloud generation for null local incarnation even when cloud checkpoint is ahead', async () => {
  await workplaceSyncStateRepository.upsertState(workplaceId, {
    cloudIncarnationId: null,
    lastAcceptedCheckpoint: 3,
  });
  const pending = await enqueueSyncWrite({
    workplaceId,
    writes: [workplaceWrite(workplaceId, 'Offline edit', 1)],
    dependencies: [],
    auditEvents: [],
  });
  const rpc = jest.fn().mockResolvedValue({
    data: {
      workplaceId,
      incarnationId,
      lifecycleStatus: 'active',
      deletionRequestedAt: null,
      deletionExpiresAt: null,
    },
    error: null,
  });
  const service = new WorkplaceIncrementalSyncService({
    rpc,
    auth: { getSession: async () => ({ data: { session: {} }, error: null }) },
  } as unknown as SupabaseClient);

  const result = await service.syncWorkplace(workplaceId, { enrollment });

  expect(result.skippedReason).toBe('incarnation_mismatch');
  expect(rpc).not.toHaveBeenCalled();
  const state = await workplaceSyncStateRepository.findState(workplaceId);
  expect(state?.cloudIncarnationId).toBeNull();
  expect(state?.syncPausedReason).toBe('incarnation_mismatch');
  expect(state?.lastSyncError).toMatch(/missing or different data identity/i);
  expect(await findSyncAction(workplaceId, pending.actionId)).not.toBeNull();
  expect((await database.get<Workplace>('workplaces').find(workplaceId)).name).toBe('Before');
});

it('pushes more than 25 queued actions across multiple batches without skipping or reordering (SYNC-03)', async () => {
  const queuedIds: string[] = [];
  for (let i = 0; i < 27; i += 1) {
    const action = await enqueueSyncWrite({
      workplaceId,
      writes: [
        accountWrite({
          id: `batch-acc-${i}`,
          workplaceId,
          name: `Batch Account ${i}`,
          accountType: AccountType.ASSET,
          currencyCode: 'INR',
          createdAt: 100,
          updatedAt: 100,
        }),
      ],
      dependencies: [],
      auditEvents: [],
    });
    queuedIds.push(action.actionId);
  }

  let seq = 1;
  const pushedBatches: string[][] = [];
  const rpc = jest.fn(async (name: string, args: Record<string, unknown>) => {
    if (name === 'push_workplace_actions') {
      const actions = args.p_actions as { actionId: string; writes: { recordKey: string }[] }[];
      pushedBatches.push(actions.map(a => a.actionId));
      return {
        data: {
          workplaceId,
          results: actions.map((a, idx) => {
            seq += 1;
            const recordKey = a.writes[0]?.recordKey ?? key;
            return {
              actionId: a.actionId,
              status: 'applied',
              serverSeq: seq,
              serverAcceptedAt: 200 + idx,
              actingUserId: enrollment.userId,
              newRevisions: { [recordKey]: 1 },
              acceptedAuditIds: [],
            };
          }),
        },
        error: null,
      };
    }
    return pull(seq, false, []);
  });

  const service = new WorkplaceIncrementalSyncService({
    rpc,
    auth: { getSession: async () => ({ data: { session: {} }, error: null }) },
  } as unknown as SupabaseClient);

  const result = await service.syncWorkplace(workplaceId, { enrollment });
  expect(pushedBatches).toHaveLength(2);
  expect(pushedBatches[0]).toHaveLength(25);
  expect(pushedBatches[1]).toHaveLength(2);
  expect(pushedBatches.flat()).toEqual(queuedIds);
  expect(result.checkpoint).toBe(28);
});

it('holds a rejected_dependency action and releases it after the parent arrives via pull (SYNC-04)', async () => {
  const parentKey = formatRecordKey('account', 'parent-1');
  const parentWrite = accountWrite({
    id: 'parent-1',
    workplaceId,
    name: 'Parent Account',
    accountType: AccountType.ASSET,
    currencyCode: 'INR',
    createdAt: 100,
    updatedAt: 100,
  });
  const dependent = await enqueueSyncWrite({
    workplaceId,
    writes: [workplaceWrite(workplaceId, 'After parent', 1)],
    dependencies: [parentKey],
    auditEvents: [],
  });

  let parentDelivered = false;
  let dependentApplied = false;
  const rpc = jest.fn(async (name: string) => {
    if (name === 'push_workplace_actions') {
      if (!parentDelivered) {
        return {
          data: {
            workplaceId,
            results: [
              {
                actionId: dependent.actionId,
                status: 'rejected_dependency',
                missingDependency: parentKey,
                errorCode: 'MISSING_DEPENDENCY',
                errorMessage: `Missing dependency: ${parentKey}`,
              },
            ],
          },
          error: null,
        };
      }
      dependentApplied = true;
      return {
        data: {
          workplaceId,
          results: [
            {
              actionId: dependent.actionId,
              status: 'applied',
              serverSeq: 3,
              serverAcceptedAt: 200,
              actingUserId: enrollment.userId,
              newRevisions: { [key]: 2 },
              acceptedAuditIds: [],
            },
          ],
        },
        error: null,
      };
    }
    if (!parentDelivered) {
      return pull(1, false, []);
    }
    if (!dependentApplied) {
      return pull(2, false, [
        entry('418f7c20-0001-7000-8000-000000000001', 2, parentKey, 1, parentWrite.payload),
      ]);
    }
    return pull(3, false, [
      entry(dependent.actionId, 3, key, 2, workplaceWrite(workplaceId, 'After parent', 1).payload),
    ]);
  });

  const service = new WorkplaceIncrementalSyncService({
    rpc,
    auth: { getSession: async () => ({ data: { session: {} }, error: null }) },
  } as unknown as SupabaseClient);

  await service.syncWorkplace(workplaceId, { enrollment });
  const held = await findSyncAction(workplaceId, dependent.actionId);
  expect(held).not.toBeNull();
  expect(held?.status).toBe('failed_validation');
  expect(held?.lastErrorCode).toBe('MISSING_DEPENDENCY');

  // Parent arrives on the server; next sync pulls parent, releases held action, and applies it.
  parentDelivered = true;
  await service.syncWorkplace(workplaceId, { enrollment, forceRetry: true });
  const finalResult = await service.syncWorkplace(workplaceId, { enrollment, forceRetry: true });
  expect(finalResult.checkpoint).toBe(3);
  expect(await findSyncAction(workplaceId, dependent.actionId)).toBeNull();
});

it('pauses sync with incarnation_mismatch on mid-session server generation change while preserving outbox (SYNC-11)', async () => {
  const pending = await enqueueSyncWrite({
    workplaceId,
    writes: [workplaceWrite(workplaceId, 'Unsent edit', 1)],
    dependencies: [],
    auditEvents: [],
  });
  const rpc = jest.fn().mockResolvedValueOnce({
    data: null,
    error: { message: 'WORKPLACE_INCARNATION_MISMATCH' },
  });
  const service = new WorkplaceIncrementalSyncService({
    rpc,
    auth: { getSession: async () => ({ data: { session: {} }, error: null }) },
  } as unknown as SupabaseClient);

  const result = await service.syncWorkplace(workplaceId, { enrollment });
  expect(result.skippedReason).toBe('incarnation_mismatch');
  const state = await workplaceSyncStateRepository.findState(workplaceId);
  expect(state?.syncPausedReason).toBe('incarnation_mismatch');
  expect(await findSyncAction(workplaceId, pending.actionId)).not.toBeNull();
});

it('catches up cleanly after a no-op pull followed by a later accepted change (SYNC-12)', async () => {
  const remote = workplaceWrite(workplaceId, 'Later Remote').payload;
  const rpc = jest
    .fn()
    .mockResolvedValueOnce(pull(1, false, []))
    .mockResolvedValueOnce(
      pull(2, false, [entry('318f7c20-0001-7000-8000-000000000001', 2, key, 2, remote)]),
    );
  const service = new WorkplaceIncrementalSyncService({
    rpc,
    auth: { getSession: async () => ({ data: { session: {} }, error: null }) },
  } as unknown as SupabaseClient);

  const first = await service.syncWorkplace(workplaceId, { enrollment });
  expect(first.checkpoint).toBe(1);

  const second = await service.syncWorkplace(workplaceId, { enrollment });
  expect(second.checkpoint).toBe(2);
  expect((await database.get<Workplace>('workplaces').find(workplaceId)).name).toBe('Later Remote');
});
