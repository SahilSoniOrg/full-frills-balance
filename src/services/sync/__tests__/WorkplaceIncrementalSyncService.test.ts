import type { SupabaseClient } from '@supabase/supabase-js';
import { AppConfig } from '@/src/constants/app-config';
import { database } from '@/src/data/database/Database';
import Workplace from '@/src/data/models/Workplace';
import Budget from '@/src/data/models/Budget';
import BudgetScope from '@/src/data/models/BudgetScope';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { syncOutboxRepository } from '@/src/data/repositories/SyncOutboxRepository';
import { formatSyncAggregateKey } from '@/src/domain/sync/writeBundle';
import { asAccountId, asBudgetId, asWorkplaceId } from '@/src/types/ids';
import { resetDatabase } from '@/src/testing/resetDatabase';
import { enqueueSyncWrite } from '@/src/testing/syncFixtures';
import { WorkplaceIncrementalSyncService } from '../WorkplaceIncrementalSyncService';
import type { CloudUserId, DeviceEnrollment, DeviceEnrollmentId } from '../contracts';

jest.mock('@/src/services/RebuildQueueService', () => ({
  rebuildQueueService: { flush: jest.fn().mockResolvedValue(undefined) },
}));

const workplaceId = asWorkplaceId('11111111-1111-4111-8111-111111111111');
const enrollment: DeviceEnrollment = {
  userId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' as CloudUserId,
  deviceId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' as DeviceEnrollmentId,
  installationKey: '12121212-1212-4121-8121-121212121212',
  platform: 'ios',
  enrolledAt: '2026-12-01T00:00:00Z',
  isNew: false,
};
const key = formatSyncAggregateKey('workplace', workplaceId);

function workspace(name: string) {
  return {
    id: workplaceId,
    name,
    icon: 'briefcase',
    defaultCurrencyCode: 'INR',
    createdAt: 100,
    updatedAt: 100,
  };
}

beforeEach(async () => {
  AppConfig.features.cloudWorkplaceUploadEnabled = true;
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
    syncMode: 'automatic',
    lastAcceptedCheckpoint: 1,
  });
});

it('retries the same bundle and action ID after a lost push response, then prunes by the pull checkpoint', async () => {
  const action = await enqueueSyncWrite({
    workplaceId,
    primaryAggregateKey: key,
    baseRevisions: { [key]: 1 },
    bundle: { entities: { workplace: workspace('Updated') }, tombstones: [] },
  });
  const entry = {
    actionId: action.actionId,
    serverSeq: 2,
    serverAcceptedAt: 110,
    originDeviceId: enrollment.deviceId,
    actingUserId: enrollment.userId,
    clientEditedAt: action.clientEditedAt,
    revisions: { [key]: 2 },
    ...action.bundle,
    auditLogs: [],
    occurrenceResolutions: [],
  };
  const rpc = jest
    .fn()
    .mockResolvedValueOnce({ data: null, error: { message: 'Connection lost' } })
    .mockResolvedValueOnce({
      data: {
        workplaceId,
        fromSeq: 1,
        nextSeq: 1,
        latestServerSeq: 1,
        hasMore: false,
        entries: [],
      },
      error: null,
    })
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
            occurrenceResolutions: [],
          },
        ],
      },
      error: null,
    })
    .mockResolvedValueOnce({
      data: {
        workplaceId,
        fromSeq: 1,
        nextSeq: 2,
        latestServerSeq: 2,
        hasMore: false,
        entries: [entry],
      },
      error: null,
    });
  const service = new WorkplaceIncrementalSyncService({
    rpc,
    auth: { getSession: async () => ({ data: { session: {} }, error: null }) },
  } as unknown as SupabaseClient);
  await service.syncWorkplace(workplaceId, { enrollment });
  const result = await service.syncWorkplace(workplaceId, { enrollment, forceRetry: true });
  expect(result.pushedDuplicateCount).toBe(1);
  expect(result.checkpoint).toBe(2);
  const batch = {
    p_workplace_id: workplaceId,
    p_origin_device_id: enrollment.deviceId,
    p_actions: [
      {
        ...action.bundle,
        actionId: action.actionId,
        baseRevisions: { [key]: 1 },
        clientEditedAt: action.clientEditedAt,
        dependencies: [],
        auditEvents: [],
      },
    ],
  };
  expect(rpc).toHaveBeenNthCalledWith(1, 'push_workplace_actions', batch);
  expect(rpc).toHaveBeenNthCalledWith(3, 'push_workplace_actions', batch);
  expect(await syncOutboxRepository.findByActionId(workplaceId, action.actionId)).toBeNull();
  expect((await database.get<Workplace>('workplaces').find(workplaceId)).name).toBe('Updated');
});

it('pulls multiple pages and resumes from the committed cursor', async () => {
  const entry = {
    actionId: '218f7c20-0001-7000-8000-000000000001',
    serverSeq: 2,
    serverAcceptedAt: 110,
    originDeviceId: enrollment.deviceId,
    actingUserId: enrollment.userId,
    clientEditedAt: 100,
    revisions: { [key]: 2 },
    entities: { workplace: workspace('Remote') },
    tombstones: [],
    auditLogs: [],
    occurrenceResolutions: [],
  };
  const rpc = jest
    .fn()
    .mockResolvedValueOnce({
      data: {
        workplaceId,
        fromSeq: 1,
        nextSeq: 2,
        latestServerSeq: 3,
        hasMore: true,
        entries: [entry],
      },
      error: null,
    })
    .mockResolvedValueOnce({
      data: {
        workplaceId,
        fromSeq: 2,
        nextSeq: 3,
        latestServerSeq: 3,
        hasMore: false,
        entries: [],
      },
      error: null,
    });
  const service = new WorkplaceIncrementalSyncService({
    rpc,
    auth: { getSession: async () => ({ data: { session: {} }, error: null }) },
  } as unknown as SupabaseClient);
  const result = await service.syncWorkplace(workplaceId, { enrollment });
  expect(result.checkpoint).toBe(3);
  expect(rpc.mock.calls.map(([, args]) => args.p_after_seq)).toEqual([1, 2]);
  expect((await database.get<Workplace>('workplaces').find(workplaceId)).name).toBe('Remote');
});

it('replaces budget scopes and cascades a subsequent budget tombstone', async () => {
  await database.write(() =>
    database.batch(
      database.get<Budget>('budgets').prepareCreate(row => {
        row._raw.id = 'budget-1';
        row.workplaceId = workplaceId;
        row.name = 'Food';
      }),
      database.get<BudgetScope>('budget_scopes').prepareCreate(row => {
        row._raw.id = 'obsolete';
        row.workplaceId = workplaceId;
        row.budgetId = asBudgetId('budget-1');
        row.accountId = asAccountId('account-1');
      }),
    ),
  );
  const base = {
    workplaceId,
    fromSeq: 1,
    nextSeq: 2,
    latestServerSeq: 2,
    hasMore: false,
    entries: [
      {
        actionId: '218f7c20-0001-7000-8000-000000000001',
        serverSeq: 2,
        serverAcceptedAt: 110,
        originDeviceId: enrollment.deviceId,
        actingUserId: enrollment.userId,
        clientEditedAt: 100,
        revisions: { 'budget:budget-1': 2 },
        entities: {
          replaceBudgetScopeBudgetIds: ['budget-1'],
          budgetScopes: [
            {
              id: 'new-scope',
              workplaceId,
              budgetId: 'budget-1',
              accountId: 'account-2',
              createdAt: 100,
              updatedAt: 100,
            },
          ],
        },
        tombstones: [],
        auditLogs: [],
        occurrenceResolutions: [],
      },
    ],
  };
  const rpc = jest
    .fn()
    .mockResolvedValueOnce({ data: base, error: null })
    .mockResolvedValueOnce({
      data: {
        ...base,
        fromSeq: 2,
        nextSeq: 3,
        latestServerSeq: 3,
        entries: [
          {
            ...base.entries[0],
            actionId: '218f7c20-0001-7000-8000-000000000002',
            serverSeq: 3,
            entities: {},
            revisions: { 'budget:budget-1': 3 },
            tombstones: [
              { entityType: 'budget', entityId: 'budget-1', workplaceId, deletedAt: 120 },
            ],
          },
        ],
      },
      error: null,
    });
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
