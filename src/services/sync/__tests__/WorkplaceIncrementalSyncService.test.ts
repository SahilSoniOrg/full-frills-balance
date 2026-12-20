import type { SupabaseClient } from '@supabase/supabase-js';
import { snapshotService } from '@/src/data/cache/SnapshotService';
import { database } from '@/src/data/database/Database';
import Workplace from '@/src/data/models/Workplace';
import Budget from '@/src/data/models/Budget';
import BudgetScope from '@/src/data/models/BudgetScope';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { syncOutboxRepository } from '@/src/data/repositories/SyncOutboxRepository';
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
const enrollment: DeviceEnrollment = {
  userId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' as AuthUserId,
  deviceId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' as DeviceEnrollmentId,
  installationKey: '12121212-1212-4121-8121-121212121212',
  platform: 'ios',
};
const key = formatRecordKey('workplace', workplaceId);

function pull(checkpoint: number, hasMore: boolean, entries: unknown[]) {
  const accepted = entries as {
    serverSeq: number;
    serverAcceptedAt: number;
    originDeviceId: string;
    actingUserId: string;
    writes: { recordKey: string; revision: number; deleted: boolean; payload: unknown }[];
    auditEvents: Record<string, unknown>[];
  }[];
  const records = accepted.flatMap(item =>
    item.writes.map(write => ({
      entityType: write.recordKey.split(':')[0],
      ...write,
      serverSeq: item.serverSeq,
    })),
  );
  const auditEvents = accepted.flatMap(item => item.auditEvents);
  return {
    data: {
      workplaceId,
      checkpoint,
      hasMore,
      records,
      auditEvents,
      nextAfterSeq: hasMore
        ? Math.max(
            0,
            ...records.map(record => Number(record.serverSeq)),
            ...auditEvents.map(event => Number(event.serverSeq)),
          )
        : null,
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
    cloudAccountUserId: enrollment.userId,
    syncMode: 'automatic',
    lastAcceptedCheckpoint: 1,
  });
});

it('retries the same action ID after a lost push response, then prunes by the pull checkpoint', async () => {
  const updated = workplaceWrite(workplaceId, 'Updated', 1);
  const action = await enqueueSyncWrite({
    workplaceId,
    writes: [updated],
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
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: enrollment.userId }, access_token: 'token' } },
        error: null,
      }),
      getUser: async () => ({ data: { user: { id: enrollment.userId } }, error: null }),
    },
  } as unknown as SupabaseClient);
  const failed = await service.syncWorkplace(workplaceId, { enrollment });
  expect(failed.errorMessage).toBe('Connection lost');
  expect(failed.retryRequested).toBe(true);
  const result = await service.syncWorkplace(workplaceId, { enrollment, forceRetry: true });
  expect(result.pushedConflictCount).toBe(0);
  expect(result.checkpoint).toBe(2);
  const batch = {
    p_workplace_id: workplaceId,
    p_origin_device_id: enrollment.deviceId,
    p_actions: [
      {
        actionId: action.actionId,
        writes: action.writes,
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
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: enrollment.userId }, access_token: 'token' } },
        error: null,
      }),
      getUser: async () => ({ data: { user: { id: enrollment.userId } }, error: null }),
    },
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
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: enrollment.userId }, access_token: 'token' } },
        error: null,
      }),
      getUser: async () => ({ data: { user: { id: enrollment.userId } }, error: null }),
    },
  } as unknown as SupabaseClient);
  await service.syncWorkplace(workplaceId, { enrollment });
  expect(await database.get<BudgetScope>('budget_scopes').query().fetchIds()).toEqual([
    'new-scope',
  ]);
  await service.syncWorkplace(workplaceId, { enrollment });
  expect(await database.get<Budget>('budgets').query().fetchIds()).toEqual([]);
  expect(await database.get<BudgetScope>('budget_scopes').query().fetchIds()).toEqual([]);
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
          results: actions.map(a => {
            seq += 1;
            const recordKey = a.writes[0]?.recordKey ?? key;
            return {
              actionId: a.actionId,
              status: 'applied',
              serverSeq: seq,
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
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: enrollment.userId }, access_token: 'token' } },
        error: null,
      }),
      getUser: async () => ({ data: { user: { id: enrollment.userId } }, error: null }),
    },
  } as unknown as SupabaseClient);

  const result = await service.syncWorkplace(workplaceId, { enrollment });
  expect(pushedBatches).toHaveLength(2);
  expect(pushedBatches[0]).toHaveLength(25);
  expect(pushedBatches[1]).toHaveLength(2);
  expect(pushedBatches.flat()).toEqual(queuedIds);
  expect(result.checkpoint).toBe(28);
});

it('sends cloudWorkplaceId to pull RPCs', async () => {
  const cloudWorkplaceId = asWorkplaceId('99999999-9999-4999-8999-999999999999');
  await workplaceSyncStateRepository.upsertState(workplaceId, { cloudWorkplaceId });
  const rpc = jest.fn().mockResolvedValue({
    data: {
      workplaceId: cloudWorkplaceId,
      checkpoint: 1,
      hasMore: false,
      records: [],
      auditEvents: [],
      nextAfterSeq: null,
    },
    error: null,
  });
  const service = new WorkplaceIncrementalSyncService({
    rpc,
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: enrollment.userId }, access_token: 'token' } },
        error: null,
      }),
      getUser: async () => ({ data: { user: { id: enrollment.userId } }, error: null }),
    },
  } as unknown as SupabaseClient);

  await service.syncWorkplace(workplaceId, { enrollment });
  expect(rpc).toHaveBeenCalledWith(
    'pull_workplace_changes',
    expect.objectContaining({ p_workplace_id: cloudWorkplaceId }),
  );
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
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: enrollment.userId }, access_token: 'token' } },
        error: null,
      }),
      getUser: async () => ({ data: { user: { id: enrollment.userId } }, error: null }),
    },
  } as unknown as SupabaseClient);

  const first = await service.syncWorkplace(workplaceId, { enrollment });
  expect(first.checkpoint).toBe(1);

  const second = await service.syncWorkplace(workplaceId, { enrollment });
  expect(second.checkpoint).toBe(2);
  expect((await database.get<Workplace>('workplaces').find(workplaceId)).name).toBe('Later Remote');
});

it('applies committed pull-page effects when a later page fails', async () => {
  const clearSpy = jest.spyOn(snapshotService, 'clearSnapshotsForWorkplace');
  const remote = workplaceWrite(workplaceId, 'Remote').payload;
  const rpc = jest
    .fn()
    .mockResolvedValueOnce(
      pull(3, true, [entry('418f7c20-0001-7000-8000-000000000001', 2, key, 2, remote)]),
    )
    .mockResolvedValueOnce({ data: null, error: { message: 'Pull page lost' } });
  const service = new WorkplaceIncrementalSyncService({
    rpc,
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: enrollment.userId }, access_token: 'token' } },
        error: null,
      }),
      getUser: async () => ({ data: { user: { id: enrollment.userId } }, error: null }),
    },
  } as unknown as SupabaseClient);

  const result = await service.syncWorkplace(workplaceId, { enrollment, nowMs: 1_000 });
  expect(result.checkpoint).toBe(2);
  expect((await database.get<Workplace>('workplaces').find(workplaceId)).name).toBe('Remote');
  expect((await workplaceSyncStateRepository.findState(workplaceId))?.lastSyncError).toBe(
    'Pull page lost',
  );
  expect(result.retryRequested).toBe(true);
  expect(result.errorMessage).toBe('Pull page lost');
  expect(clearSpy).toHaveBeenCalledWith(workplaceId);
  clearSpy.mockRestore();
  snapshotService.saveCustomSnapshot(workplaceId, 'safe_to_spend', { freshAfterSync: true });
  expect(snapshotService.getCustomSnapshot(workplaceId, 'safe_to_spend')).toEqual({
    freshAfterSync: true,
  });
});

it('pushes the next offline edit only after the earlier overlapping action is accepted', async () => {
  const firstWrite = workplaceWrite(workplaceId, 'First', 1);
  const secondWrite = workplaceWrite(workplaceId, 'Second', 1);
  const first = await enqueueSyncWrite({ workplaceId, writes: [firstWrite] });
  const second = await enqueueSyncWrite({ workplaceId, writes: [secondWrite] });
  const pushedBases: (number | null)[] = [];
  const rpc = jest.fn(async (name: string, args: Record<string, unknown>) => {
    if (name === 'push_workplace_actions') {
      const actions = args.p_actions as {
        actionId: string;
        writes: { recordKey: string; baseRevision: number | null }[];
      }[];
      expect(actions).toHaveLength(1);
      pushedBases.push(actions[0]?.writes[0]?.baseRevision ?? null);
      const isFirst = actions[0]?.actionId === first.actionId;
      return {
        data: {
          workplaceId,
          results: [
            {
              actionId: actions[0]?.actionId,
              status: 'applied',
              serverSeq: isFirst ? 2 : 3,
              newRevisions: { [key]: isFirst ? 2 : 3 },
              acceptedAuditIds: [],
            },
          ],
        },
        error: null,
      };
    }
    return pull(3, false, []);
  });
  const service = new WorkplaceIncrementalSyncService({
    rpc,
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: enrollment.userId }, access_token: 'token' } },
        error: null,
      }),
      getUser: async () => ({ data: { user: { id: enrollment.userId } }, error: null }),
    },
  } as unknown as SupabaseClient);

  await service.syncWorkplace(workplaceId, { enrollment });
  expect(pushedBases).toEqual([1, 2]);
  expect(await findSyncAction(workplaceId, first.actionId)).toBeNull();
  expect(await findSyncAction(workplaceId, second.actionId)).toBeNull();
});

it('increments pullConflictCount when a pulled record conflicts with a local outbox write', async () => {
  const localWrite = workplaceWrite(workplaceId, 'Local Mine', 1);
  const action = await enqueueSyncWrite({ workplaceId, writes: [localWrite] });
  await syncOutboxRepository.applyBatchTransitions(workplaceId, [
    { kind: 'retryable_failure', actionId: action.actionId, nextRetryAt: 9_999_999_999_999 },
  ]);

  const remote = encodeSyncRecordPayload('workplace', {
    id: workplaceId,
    name: 'Cloud Theirs',
    icon: 'briefcase',
    defaultCurrencyCode: 'INR',
    createdAt: 1,
    updatedAt: 200,
  });
  const rpc = jest
    .fn()
    .mockResolvedValueOnce(
      pull(2, false, [entry('318f7c20-0001-7000-8000-000000000009', 2, key, 2, remote)]),
    );
  const service = new WorkplaceIncrementalSyncService({
    rpc,
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: enrollment.userId }, access_token: 'token' } },
        error: null,
      }),
      getUser: async () => ({ data: { user: { id: enrollment.userId } }, error: null }),
    },
  } as unknown as SupabaseClient);

  const result = await service.syncWorkplace(workplaceId, { enrollment, nowMs: 1_000 });
  expect(result.pullConflictCount).toBe(1);
  expect(result.pulledEntryCount).toBe(1);
});

it('preserves pending edits and avoids cloud calls when the owner is missing or different', async () => {
  const action = await enqueueSyncWrite({
    workplaceId,
    writes: [workplaceWrite(workplaceId, 'Offline', 1)],
  });
  const rpc = jest.fn();
  const getUser = jest.fn();
  const service = new WorkplaceIncrementalSyncService({
    rpc,
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: enrollment.userId }, access_token: 'token' } },
        error: null,
      }),
      getUser,
    },
  } as unknown as SupabaseClient);
  await workplaceSyncStateRepository.upsertState(workplaceId, { cloudAccountUserId: null });
  expect((await service.syncWorkplace(workplaceId, { enrollment })).skippedReason).toBe(
    'owner_unknown',
  );
  await workplaceSyncStateRepository.upsertState(workplaceId, {
    cloudAccountUserId: 'another-account',
  });
  expect((await service.syncWorkplace(workplaceId, { enrollment })).skippedReason).toBe(
    'account_mismatch',
  );
  expect(rpc).not.toHaveBeenCalled();
  expect(getUser).not.toHaveBeenCalled();
  expect(await findSyncAction(workplaceId, action.actionId)).not.toBeNull();
});

it('persists a distinct revocation when a removed device is rejected during sync', async () => {
  const rpc = jest.fn(async (method: string) => ({
    data: null,
    error: { message: method === 'enroll_device' ? 'INSTALLATION_REVOKED' : 'DEVICE_NOT_ENROLLED' },
  }));
  const service = new WorkplaceIncrementalSyncService({
    rpc,
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: enrollment.userId }, access_token: 'token' } },
        error: null,
      }),
      getUser: async () => ({ data: { user: { id: enrollment.userId } }, error: null }),
    },
  } as unknown as SupabaseClient);
  const result = await service.syncWorkplace(workplaceId, { enrollment });
  expect(result.skippedReason).toBe('installation_revoked');
  expect((await workplaceSyncStateRepository.findState(workplaceId))?.syncPausedReason).toBe(
    'installation_revoked',
  );
  expect((await service.syncWorkplace(workplaceId, { enrollment })).skippedReason).toBe(
    'installation_revoked',
  );
});

it('preserves a persisted revocation when the account is signed out', async () => {
  await workplaceSyncStateRepository.upsertState(workplaceId, {
    syncPausedReason: 'installation_revoked',
  });
  const rpc = jest.fn();
  const service = new WorkplaceIncrementalSyncService({
    rpc,
    auth: { getSession: async () => ({ data: { session: null }, error: null }) },
  } as unknown as SupabaseClient);
  expect((await service.syncWorkplace(workplaceId, { forceRetry: true })).skippedReason).toBe(
    'installation_revoked',
  );
  expect(rpc).not.toHaveBeenCalled();
});
