import { recordWrite } from '@/src/data/repositories/syncEntities';
import { formatRecordKey } from '@/src/domain/sync/keys';
import type { SupabaseClient } from '@supabase/supabase-js';
import { database } from '@/src/data/database/Database';
import * as databaseUtils from '@/src/data/database/DatabaseUtils';
import Workplace from '@/src/data/models/Workplace';
import {
  syncOutboxRepository,
  selectEligibleOutboxBatch,
} from '@/src/data/repositories/SyncOutboxRepository';
import {
  syncConflictRepository,
  conflictScopeFingerprint,
} from '@/src/data/repositories/SyncConflictRepository';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { accountWrite, enqueueSyncWrite, workplaceWrite } from '@/src/testing/syncFixtures';
import { resetDatabase } from '@/src/testing/resetDatabase';
import { asWorkplaceId } from '@/src/types/ids';
import { CloudAuthService } from '../CloudAuthService';
import { parseDeviceEnrollmentResponse } from '../contracts';
import { prepareReturningDevice } from '../returningDeviceReview';
import {
  clearCloudSyncIdentity,
  getCachedDeviceEnrollment,
  getInstallationKey,
} from '../deviceEnrollmentStore';

jest.mock('../syncWorkplaceLocalEffects', () => ({ applySyncWorkplaceLocalEffects: jest.fn() }));
const id = asWorkplaceId('11111111-1111-4111-8111-111111111111');
const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const deviceId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const rename = workplaceWrite(id, 'Offline', 1);
const created = accountWrite({
  id: 'new',
  workplaceId: id,
  name: 'New',
  accountType: 'ASSET',
  currencyCode: 'INR',
  createdAt: 100,
  updatedAt: 100,
});
const cloud = { ...workplaceWrite(id, 'Cloud'), revision: 1, serverSeq: 1 };
let rpc: jest.Mock;
let service: CloudAuthService;
beforeEach(async () => {
  await resetDatabase();
  clearCloudSyncIdentity();
  await database.write(() =>
    database.batch(
      database.get<Workplace>('workplaces').prepareCreate(row => {
        row._raw.id = id;
        row.name = 'Offline';
        row.icon = 'briefcase';
        row.defaultCurrencyCode = 'INR';
      }),
    ),
  );
  await workplaceSyncStateRepository.upsertState(id, {
    cloudWorkplaceId: id,
    cloudAccountUserId: userId,
    syncMode: 'automatic',
    lastAcceptedCheckpoint: 1,
  });
  await enqueueSyncWrite({ workplaceId: id, writes: [rename, created] });
  rpc = jest.fn(async (method: string) => {
    if (method === 'installation_status') return { data: 'review' };
    if (method === 'enroll_device')
      return {
        data: {
          deviceId,
          userId,
          installationKey: getInstallationKey(),
          platform: 'ios',
          reviewRequired: true,
        },
      };
    if (method === 'device_review_records')
      return { data: { [rename.recordKey]: cloud, [created.recordKey]: null } };
    if (method === 'finish_device_review') return { data: deviceId };
    throw new Error(method);
  });
  service = new CloudAuthService({
    rpc,
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: userId }, access_token: 'session' } },
      }),
    },
  } as unknown as SupabaseClient);
});
afterEach(() => clearCloudSyncIdentity());

test('reapproval stages every write even without a local revocation pause or revision mismatch', async () => {
  await enqueueSyncWrite({
    workplaceId: id,
    writes: [{ ...rename, deleted: true, payload: null }],
  });
  expect(await service.checkInstallation()).toBe('resumed');
  expect(rpc.mock.calls.map(([name]) => name)).toEqual([
    'installation_status',
    'enroll_device',
    'device_review_records',
    'finish_device_review',
  ]);
  expect((await database.get<Workplace>('workplaces').find(id)).name).toBe('Cloud');
  const conflicts = await syncConflictRepository.listOpenConflicts(id);
  expect(conflicts).toHaveLength(3);
  expect(conflicts.every(item => item.conflictReason === 'returning_device')).toBe(true);
  expect(conflicts.some(item => item.proposed?.deleted)).toBe(true);
  const actions = await syncOutboxRepository.listActions(id);
  expect(selectEligibleOutboxBatch(actions, Date.now(), true, 100)).toEqual([]);
  const creation = conflicts.find(item => item.recordKey === created.recordKey)!;
  expect(creation.acceptedRevision).toBe(0);
  const scope = conflictScopeFingerprint(
    conflicts.filter(item => item.actionId === creation.actionId),
    actions,
  );
  await syncConflictRepository.applyKeepMine(id, creation.conflictId, scope);
  const eligible = selectEligibleOutboxBatch(
    await syncOutboxRepository.listActions(id),
    Date.now(),
    true,
    100,
  );
  expect(eligible.map(item => item.writes)).toEqual([[created]]);
  expect(await syncConflictRepository.countOpenConflicts(id)).toBe(2);
});

test('missing cloud response never authorizes upload or treats an omitted key as a deletion', async () => {
  const run = rpc.getMockImplementation()!;
  rpc.mockImplementation(async method =>
    method === 'device_review_records' ? { data: { [rename.recordKey]: cloud } } : run(method),
  );
  await expect(service.enrollCurrentDevice()).rejects.toThrow();
  expect(getCachedDeviceEnrollment()).toBeNull();
  expect(rpc.mock.calls.some(([name]) => name === 'finish_device_review')).toBe(false);
  expect((await database.get<Workplace>('workplaces').find(id)).name).toBe('Offline');
});

test('lost acknowledgement retries without doubling proposals and use cloud discards the action', async () => {
  const run = rpc.getMockImplementation()!;
  rpc.mockImplementation(async method =>
    method === 'finish_device_review' ? { error: { message: 'offline' } } : run(method),
  );
  await expect(service.enrollCurrentDevice()).rejects.toThrow('offline');
  expect(getCachedDeviceEnrollment()).toBeNull();
  rpc.mockImplementation(run);
  await service.enrollCurrentDevice();
  const conflicts = await syncConflictRepository.listOpenConflicts(id);
  expect(conflicts).toHaveLength(2);
  const scope = conflictScopeFingerprint(conflicts, await syncOutboxRepository.listActions(id));
  await syncConflictRepository.applyKeepCloud(id, conflicts[0].conflictId, scope);
  expect(await syncOutboxRepository.listActions(id)).toEqual([]);
  expect((await database.get<Workplace>('workplaces').find(id)).name).toBe('Cloud');
});

test('flushes database persistence before releasing finish_device_review', async () => {
  const events: string[] = [];
  const flushSpy = jest
    .spyOn(databaseUtils, 'flushDatabasePersistence')
    .mockImplementation(async () => {
      events.push('flush');
    });
  const run = rpc.getMockImplementation()!;
  rpc.mockImplementation(async method => {
    events.push(`rpc:${method}`);
    return run(method);
  });
  try {
    await service.enrollCurrentDevice();
    expect(flushSpy).toHaveBeenCalledTimes(1);
    expect(flushSpy).toHaveBeenCalledWith(database);
    const flushIndex = events.indexOf('flush');
    const finishIndex = events.indexOf('rpc:finish_device_review');
    expect(flushIndex).toBeGreaterThan(-1);
    expect(finishIndex).toBe(flushIndex + 1);
  } finally {
    flushSpy.mockRestore();
  }
});

test('fails closed and leaves server gate closed when persistence flush fails', async () => {
  const flushSpy = jest
    .spyOn(databaseUtils, 'flushDatabasePersistence')
    .mockRejectedValueOnce(new Error('IndexedDB write failed'));
  try {
    await expect(service.enrollCurrentDevice()).rejects.toThrow('IndexedDB write failed');
    expect(rpc.mock.calls.some(([name]) => name === 'finish_device_review')).toBe(false);
    expect(getCachedDeviceEnrollment()).toBeNull();
    // Retry succeeds cleanly without duplicating staged conflicts.
    await service.enrollCurrentDevice();
    expect(flushSpy).toHaveBeenCalledTimes(2);
    expect(rpc.mock.calls.filter(([name]) => name === 'finish_device_review')).toHaveLength(1);
    expect(await syncConflictRepository.listOpenConflicts(id)).toHaveLength(2);
  } finally {
    flushSpy.mockRestore();
  }
});

test('does not release server gate if account changes while persistence flush is in flight', async () => {
  let resolveFlush!: () => void;
  let flushStarted!: () => void;
  const started = new Promise<void>(resolve => {
    flushStarted = resolve;
  });
  let current = true;
  const flushSpy = jest.spyOn(databaseUtils, 'flushDatabasePersistence').mockImplementation(
    () =>
      new Promise<void>(resolve => {
        resolveFlush = resolve;
        flushStarted();
      }),
  );
  try {
    const review = prepareReturningDevice(
      { rpc } as unknown as SupabaseClient,
      parseDeviceEnrollmentResponse({
        deviceId,
        userId,
        installationKey: getInstallationKey(),
        platform: 'web',
        reviewRequired: true,
      }),
      () => current,
    );
    await started;
    current = false;
    resolveFlush();
    await expect(review).rejects.toThrow('Account changed during device review');
    expect(rpc.mock.calls.some(([name]) => name === 'finish_device_review')).toBe(false);
  } finally {
    flushSpy.mockRestore();
  }
});

test('skips persistence flush when there are no unapplied outbox actions', async () => {
  await database.write(async () => {
    const outbox = await database.get('sync_outbox_actions').query().fetch();
    await database.batch(outbox.map(row => row.prepareDestroyPermanently()));
  });
  const flushSpy = jest.spyOn(databaseUtils, 'flushDatabasePersistence');
  try {
    await service.enrollCurrentDevice();
    expect(flushSpy).not.toHaveBeenCalled();
    expect(rpc.mock.calls.filter(([name]) => name === 'finish_device_review')).toHaveLength(1);
  } finally {
    flushSpy.mockRestore();
  }
});

test.each(['apply', 'discard', 'standalone'])(
  'activity recovery keeps complete action boundaries on %s',
  async choice => {
    const audit = recordWrite(formatRecordKey('audit_log', 'log1'), false, {
      id: 'log1',
      workplaceId: id,
      entityType: 'account',
      entityId: 'new',
      action: 'CREATE',
      changes: '{"privateMetadata":42}',
      timestamp: 100,
      createdAt: 100,
      source: null,
      eventType: null,
      correlationId: null,
    });
    const writes = choice === 'standalone' ? [audit] : [audit, created, rename];
    await enqueueSyncWrite({ workplaceId: id, writes });
    const run = rpc.getMockImplementation()!;
    rpc.mockImplementation(async method =>
      method === 'device_review_records'
        ? {
            data: { [audit.recordKey]: null, [created.recordKey]: null, [rename.recordKey]: cloud },
          }
        : run(method),
    );
    await Promise.all([service.enrollCurrentDevice(), service.resolveEnrollment()]);
    expect(rpc.mock.calls.filter(([method]) => method === 'finish_device_review')).toHaveLength(1);
    const rows = await syncConflictRepository.listOpenConflicts(id);
    const actions = await syncOutboxRepository.listActions(id);
    const activity = rows.find(item => item.recordKey === audit.recordKey)!;
    const group = rows.filter(item => item.actionId === activity.actionId);
    const card = group.find(item => item.entityType !== 'audit_log') ?? activity;
    const scope = conflictScopeFingerprint(group, actions);
    await expect(
      syncConflictRepository.applyKeepMine(
        id,
        card.conflictId,
        conflictScopeFingerprint(
          group.filter(item => item !== activity),
          actions,
        ),
      ),
    ).rejects.toThrow();
    expect(await syncConflictRepository.countOpenConflicts(id)).toBe(rows.length);
    if (choice === 'discard')
      await syncConflictRepository.applyKeepCloud(id, card.conflictId, scope);
    else await syncConflictRepository.applyKeepMine(id, card.conflictId, scope);
    expect(await syncConflictRepository.countOpenConflicts(id)).toBe(2);
    const remaining = await syncOutboxRepository.listActions(id);
    const queued = remaining.filter(action => action.status !== 'conflicted');
    expect(queued).toHaveLength(choice === 'discard' ? 0 : 1);
    if (choice !== 'discard') expect(queued[0].writes).toEqual(expect.arrayContaining(writes));
  },
);
