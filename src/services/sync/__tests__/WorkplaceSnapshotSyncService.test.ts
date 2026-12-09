import { enqueueSyncWrite, findSyncAction, workplaceWrite } from '@/src/testing/syncFixtures';
import { Q } from '@nozbe/watermelondb';
import { workplaceSnapshotRepository } from '@/src/data/repositories/WorkplaceSnapshotRepository';
import { LOCAL_ONLY_DIVERGENCE_ERROR_CODE } from '@/src/domain/sync/outboxState';
import { syncOutboxRepository } from '@/src/data/repositories/SyncOutboxRepository';
import { workplaceRepository } from '@/src/data/repositories/WorkplaceRepository';
import { formatRecordKey } from '@/src/domain/sync/keys';
import type { SupabaseClient } from '@supabase/supabase-js';
import { database } from '@/src/data/database/Database';
import Account from '@/src/data/models/Account';
import AuditLog from '@/src/data/models/AuditLog';
import BalanceSnapshot from '@/src/data/models/BalanceSnapshot';
import DeviceSmsInboxRecord from '@/src/data/models/DeviceSmsInboxRecord';
import Journal from '@/src/data/models/Journal';
import JournalMetadata from '@/src/data/models/JournalMetadata';
import Person from '@/src/data/models/Person';
import SyncConflict from '@/src/data/models/SyncConflict';
import SyncOutboxAction from '@/src/data/models/SyncOutboxAction';
import Transaction from '@/src/data/models/Transaction';
import TransactionInboxRecord from '@/src/data/models/TransactionInboxRecord';
import Workplace from '@/src/data/models/Workplace';

import WorkplaceSyncState from '@/src/data/models/WorkplaceSyncState';
import { workplaceSettingsRepository } from '@/src/data/repositories/WorkplaceSettingsRepository';
import { isWorkplacePublishInFlight } from '@/src/data/repositories/workplacePublishLock';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { rebuildAllAccountBalancesAfterImport } from '@/src/services/import/importAccountBalanceRebuild';
import {
  AccountSubtype,
  AccountType,
  AuditAction,
  InboxParseStatus,
  InboxProcessingStatus,
  JournalDisplayType,
  JournalStatus,
  TransactionDirection,
  TransactionType,
} from '@/src/types/enums';
import {
  asAccountId,
  asJournalId,
  asPersonId,
  asTransactionId,
  asWorkplaceId,
  type WorkplaceId,
} from '@/src/types/ids';
import {
  SyncContractValidationError,
  SyncError,
  type AuthUserId,
  type DeviceEnrollment,
  type DeviceEnrollmentId,
} from '../contracts';
import { clearPlaintextUploadDisclosureAccepted } from '../deviceEnrollmentStore';
import { WorkplaceSnapshotSyncService } from '../WorkplaceSnapshotSyncService';

const RETIRED_GENERATION_CONFLICT_MESSAGE =
  'An unsent proposal from an earlier cloud generation is not applied to your local books. Recreate it manually or discard it.';

jest.mock('@/src/services/import/importAccountBalanceRebuild', () => ({
  rebuildAllAccountBalancesAfterImport: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('@/src/services/currency-init-service', () => ({
  currencyInitService: { initialize: jest.fn().mockResolvedValue(undefined) },
}));

const NOW = 1796295600000;
const WP_ID = asWorkplaceId('11111111-1111-4111-8111-111111111111');
const USER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' as AuthUserId;
const DEVICE_A = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' as DeviceEnrollmentId;
const ACC_BANK = asAccountId('acc-bank-1');
const ACC_FOOD = asAccountId('acc-food-1');
const JRN_1 = asJournalId('jrn-1');
const TX_1 = asTransactionId('tx-1');
const TX_2 = asTransactionId('tx-2');
const PERSON_1 = asPersonId('per-1');

const ENROLLMENT_A: DeviceEnrollment = {
  userId: USER_A,
  deviceId: DEVICE_A,
  installationKey: '12121212-1212-4121-8121-121212121212',
  platform: 'ios',
  enrolledAt: '2026-12-01T00:00:00Z',
  isNew: false,
};

async function seedLocalWorkplace(workplaceId: WorkplaceId = WP_ID) {
  await database.write(async () => {
    await database.batch(
      database.get<Workplace>('workplaces').prepareCreate(row => {
        row._raw.id = workplaceId;
        row.name = 'Personal Books';
        row.icon = 'briefcase';
        row.defaultCurrencyCode = 'INR';
        (row._raw as Record<string, unknown>).created_at = NOW - 5000;
        (row._raw as Record<string, unknown>).updated_at = NOW - 1000;
      }),
      database.get<Account>('accounts').prepareCreate(row => {
        row._raw.id = ACC_BANK;
        row.workplaceId = workplaceId;
        row.name = 'HDFC Checking';
        row.accountType = AccountType.ASSET;
        row.accountSubtype = AccountSubtype.BANK_CHECKING;
        row.currencyCode = 'INR';
        (row._raw as Record<string, unknown>).created_at = NOW - 4000;
        (row._raw as Record<string, unknown>).updated_at = NOW - 4000;
      }),
      database.get<Account>('accounts').prepareCreate(row => {
        row._raw.id = ACC_FOOD;
        row.workplaceId = workplaceId;
        row.name = 'Food';
        row.accountType = AccountType.EXPENSE;
        row.accountSubtype = AccountSubtype.OTHER;
        row.currencyCode = 'INR';
        (row._raw as Record<string, unknown>).created_at = NOW - 4000;
        (row._raw as Record<string, unknown>).updated_at = NOW - 4000;
      }),
      database.get<Journal>('journals').prepareCreate(row => {
        row._raw.id = JRN_1;
        row.workplaceId = workplaceId;
        row.journalDate = NOW - 3000;
        row.description = 'Coffee';
        row.currencyCode = 'INR';
        row.status = JournalStatus.POSTED;
        row.totalAmount = 250;
        row.transactionCount = 2;
        row.displayType = JournalDisplayType.EXPENSE;
        (row._raw as Record<string, unknown>).created_at = NOW - 3000;
        (row._raw as Record<string, unknown>).updated_at = NOW - 3000;
      }),
      database.get<Transaction>('transactions').prepareCreate(row => {
        row._raw.id = TX_1;
        row.workplaceId = workplaceId;
        row.journalId = JRN_1;
        row.accountId = ACC_FOOD;
        row.amount = 250;
        row.transactionType = TransactionType.DEBIT;
        row.currencyCode = 'INR';
        row.transactionDate = NOW - 3000;
        row.runningBalance = 9999; // Derived local balance — must NOT sync!
        (row._raw as Record<string, unknown>).created_at = NOW - 3000;
        (row._raw as Record<string, unknown>).updated_at = NOW - 3000;
      }),
      database.get<Transaction>('transactions').prepareCreate(row => {
        row._raw.id = TX_2;
        row.workplaceId = workplaceId;
        row.journalId = JRN_1;
        row.accountId = ACC_BANK;
        row.amount = 250;
        row.transactionType = TransactionType.CREDIT;
        row.currencyCode = 'INR';
        row.transactionDate = NOW - 3000;
        row.runningBalance = 4750; // Derived local balance — must NOT sync!
        (row._raw as Record<string, unknown>).created_at = NOW - 3000;
        (row._raw as Record<string, unknown>).updated_at = NOW - 3000;
      }),
      database.get<JournalMetadata>('journal_metadata').prepareCreate(row => {
        row._raw.id = 'jm-1';
        row.workplaceId = workplaceId;
        (row._raw as Record<string, unknown>).journal_id = JRN_1;
        row.importSource = 'sms';
        row.originalSmsId = 'sms-42';
        row.originalSmsSender = 'VK-HDFCBK'; // Excluded raw SMS sender
        row.originalSmsBody = 'INR 250 debited at Blue Tokai'; // Excluded raw SMS body
        row.metadataJson = JSON.stringify({
          emailSubject: 'Excluded receipt subject',
          transactionCapture: {
            version: 1,
            merchant: 'Blue Tokai',
            sources: [
              { channel: 'email', sourceId: 'gmail-99' },
              { channel: 'sms', sourceId: 'sms-42', fingerprint: 'legacy-fp' },
            ],
          },
        });
        (row._raw as Record<string, unknown>).created_at = NOW - 3000;
        (row._raw as Record<string, unknown>).updated_at = NOW - 3000;
      }),
      database.get<Person>('people').prepareCreate(row => {
        row._raw.id = PERSON_1;
        row.workplaceId = workplaceId;
        row.name = 'Alice';
        row.email = 'alice@example.com'; // Explicitly allowed!
        row.phone = '+919999999999';
        (row._raw as Record<string, unknown>).created_at = NOW - 2500;
        (row._raw as Record<string, unknown>).updated_at = NOW - 2500;
      }),
      database.get<TransactionInboxRecord>('transaction_inbox_records').prepareCreate(row => {
        row._raw.id = 'inb-sms-1';
        row.workplaceId = workplaceId;
        row.channel = 'sms';
        row.deviceSourceId = 'sms-42';
        row.senderAddress = 'VK-HDFCBK'; // Excluded
        row.rawBody = 'Secret SMS body'; // Excluded
        row.inputDate = NOW - 3000;
        row.inputFingerprint = 'legacy-fp';
        row.parseStatus = InboxParseStatus.PARSED;
        row.parsedAmount = 250;
        row.parsedCurrencyCode = 'INR';
        row.direction = TransactionDirection.DEBIT;
        row.processingStatus = InboxProcessingStatus.IMPORTED;
        row.linkedJournalId = JRN_1;
        row.firstSeenAt = NOW - 3000;
        row.lastScannedAt = NOW - 3000;
        (row._raw as Record<string, unknown>).created_at = NOW - 3000;
        (row._raw as Record<string, unknown>).updated_at = NOW - 3000;
      }),
      database.get<TransactionInboxRecord>('transaction_inbox_records').prepareCreate(row => {
        row._raw.id = 'inb-email-1';
        row.workplaceId = workplaceId;
        row.channel = 'email'; // Entire email row must be excluded!
        row.deviceSourceId = 'gmail-99';
        row.senderAddress = 'alerts@bank.example';
        row.rawBody = 'Full raw Gmail message body';
        row.inputDate = NOW - 3000;
        row.inputFingerprint = 'gmail-fp';
        row.parseStatus = InboxParseStatus.PARSED;
        row.direction = TransactionDirection.DEBIT;
        row.processingStatus = InboxProcessingStatus.PENDING;
        row.firstSeenAt = NOW - 3000;
        row.lastScannedAt = NOW - 3000;
        (row._raw as Record<string, unknown>).created_at = NOW - 3000;
        (row._raw as Record<string, unknown>).updated_at = NOW - 3000;
      }),
      database.get<DeviceSmsInboxRecord>('device_sms_inbox_records').prepareCreate(row => {
        row._raw.id = 'dev-sms-1';
        row.deviceSourceId = 'android-sms-1';
        row.senderAddress = 'VK-HDFCBK';
        row.rawBody = 'Device-local raw SMS';
        row.inputDate = NOW - 3000;
        row.inputFingerprint = 'dev-fp';
        row.parseStatus = InboxParseStatus.PARSED;
        row.direction = TransactionDirection.DEBIT;
        row.firstSeenAt = NOW - 3000;
        row.lastScannedAt = NOW - 3000;
      }),
      database.get<BalanceSnapshot>('balance_snapshots').prepareCreate(row => {
        row._raw.id = 'bs-1';
        row.workplaceId = workplaceId;
        (row._raw as Record<string, unknown>).account_id = ACC_BANK;
        (row._raw as Record<string, unknown>).transaction_id = TX_2;
        row.transactionDate = NOW - 3000;
        row.absoluteBalance = 4750;
        row.transactionCount = 1;
      }),
      database.get<AuditLog>('audit_logs').prepareCreate(row => {
        row._raw.id = 'aud-legacy-1';
        row.workplaceId = workplaceId;
        row.entityType = 'person';
        row.entityId = PERSON_1;
        row.action = AuditAction.CREATE;
        row.changes = JSON.stringify({
          schemaVersion: 2,
          action: 'CREATE',
          actor: { type: 'unknown' },
          after: { name: 'Alice', email: 'alice@example.com' },
        });
        row.timestamp = NOW - 2500;
        row.source = 'app';
        row.eventType = 'person.created';
        (row._raw as Record<string, unknown>).created_at = NOW - 2500;
      }),
      database.get<AuditLog>('audit_logs').prepareCreate(row => {
        row._raw.id = 'aud-email-excluded';
        row.workplaceId = workplaceId;
        row.entityType = 'transaction_inbox_record';
        row.entityId = 'inb-email-1';
        row.action = AuditAction.CREATE;
        row.changes = JSON.stringify({
          schemaVersion: 2,
          action: 'CREATE',
          after: { channel: 'email', emailSubject: 'Secret bank email' },
        });
        row.timestamp = NOW - 2400;
        row.source = 'app';
        row.eventType = 'inbox.created';
        (row._raw as Record<string, unknown>).created_at = NOW - 2400;
      }),
    );
  });
  await workplaceSettingsRepository.patch(workplaceId, {
    autoSettlePeopleBalances: true,
    safeToSpendDays: 60,
  });
}

function publishReceipt(
  overrides: Partial<{
    workplaceId: string;
    ownerUserId: AuthUserId;
    publishedByDeviceId: DeviceEnrollmentId;
    currentCheckpoint: number;
    recordCount: number;
    auditCount: number;
    alreadyPublished: boolean;
  }> = {},
) {
  return {
    workplaceId: overrides.workplaceId ?? WP_ID,
    ownerUserId: overrides.ownerUserId ?? USER_A,
    publishedByDeviceId: overrides.publishedByDeviceId ?? DEVICE_A,
    serverAcceptedAt: NOW,
    currentCheckpoint: overrides.currentCheckpoint ?? 1,
    recordCount: overrides.recordCount ?? 1,
    auditCount: overrides.auditCount ?? 0,
    alreadyPublished: overrides.alreadyPublished ?? false,
  };
}

interface UploadedWorkplaceRecord {
  recordKey: string;
  payload: { name?: string };
}

function makeSyncService(rpc: jest.Mock): WorkplaceSnapshotSyncService {
  return new WorkplaceSnapshotSyncService({
    rpc,
    auth: { getSession: async () => ({ data: { session: {} }, error: null }) },
  } as unknown as SupabaseClient);
}

beforeEach(async () => {
  jest.clearAllMocks();
  clearPlaintextUploadDisclosureAccepted();
  await database.write(() => database.unsafeResetDatabase());
});

it('uploads only allowed snapshot fields and imports the same snapshot with its audit history', async () => {
  await seedLocalWorkplace();
  const { snapshot } = await workplaceSnapshotRepository.beginLocalPublishSnapshot(WP_ID);
  let publishedCloudWorkplaceId = '';
  const rpc = jest.fn(async (name: string, params: Record<string, unknown>) => {
    switch (name) {
      case 'publish_workplace':
        publishedCloudWorkplaceId = String(params.p_workplace_id);
        return {
          data: publishReceipt({
            workplaceId: publishedCloudWorkplaceId,
            recordCount: snapshot.records.length,
            auditCount: snapshot.auditEvents.length,
          }),
          error: null,
        };
      case 'get_workplace_snapshot': {
        const records = [...snapshot.records].sort((left, right) =>
          left.recordKey < right.recordKey ? -1 : left.recordKey > right.recordKey ? 1 : 0,
        );
        return {
          data: {
            workplaceId: publishedCloudWorkplaceId,
            checkpoint: 1,
            records,
            hasMore: false,
            nextAfterKey: null,
          },
          error: null,
        };
      }
      case 'get_workplace_audit_page': {
        const auditEvents = [...snapshot.auditEvents]
          .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
          .map(event => ({
            ...event,
            serverSeq: 1,
            actingUserId: USER_A,
            originDeviceId: DEVICE_A,
            serverAcceptedAt: NOW,
          }));
        const last = auditEvents.at(-1);
        return {
          data: {
            workplaceId: publishedCloudWorkplaceId,
            checkpoint: 1,
            auditEvents,
            hasMore: false,
            nextAfterSeq: last?.serverSeq ?? null,
            nextAfterId: last?.id ?? null,
          },
          error: null,
        };
      }
      default:
        throw new Error(name);
    }
  });
  const service = new WorkplaceSnapshotSyncService({
    rpc,
    auth: { getSession: async () => ({ data: { session: {} }, error: null }) },
  } as unknown as SupabaseClient);
  await service.publishLocalWorkplace(WP_ID, {
    enrollment: ENROLLMENT_A,
    disclosureAccepted: true,
  });
  const publishCalls = rpc.mock.calls.filter(([name]) => name === 'publish_workplace');
  expect(publishCalls).toHaveLength(1);
  const cloudWorkplaceId = publishCalls[0]?.[1].p_workplace_id;
  expect(cloudWorkplaceId).not.toBe(WP_ID);
  expect((await workplaceSyncStateRepository.findState(WP_ID))?.cloudWorkplaceId).toBe(
    cloudWorkplaceId,
  );
  const serialized = JSON.stringify(publishCalls);
  for (const privateValue of [
    'Secret SMS body',
    'Full raw Gmail message body',
    'VK-HDFCBK',
    'inb-email-1',
    'aud-email-excluded',
    'runningBalance',
    'originalSmsBody',
    'originalSmsSender',
    'emailSubject',
    'dev-sms-1',
  ])
    expect(serialized).not.toContain(privateValue);
  expect(serialized).toContain('alice@example.com');

  await database.write(() => database.unsafeResetDatabase());
  const downloaded = await service.downloadCloudWorkplace(
    publishedCloudWorkplaceId as WorkplaceId,
    { enrollment: ENROLLMENT_A },
  );
  expect(downloaded.workplaceId).toBe(WP_ID);
  expect(downloaded.rebuiltAccountCount).toBe(2);
  expect(rebuildAllAccountBalancesAfterImport).toHaveBeenCalled();
  expect((await database.get<Person>('people').find(PERSON_1)).email).toBe('alice@example.com');
  expect((await database.get<AuditLog>('audit_logs').find('aud-legacy-1')).timestamp).toBe(
    NOW - 2500,
  );
  expect((await database.get<Workplace>('workplaces').find(WP_ID)).createdAt.getTime()).toBe(
    NOW - 5000,
  );
  expect(
    await database.get<TransactionInboxRecord>('transaction_inbox_records').query().fetchIds(),
  ).toEqual([]);
});

it('recovers cleanly when a publish response is lost and retries idempotently', async () => {
  await seedLocalWorkplace();
  const enqueue = (name: string) =>
    enqueueSyncWrite({
      workplaceId: WP_ID,
      writes: [workplaceWrite(WP_ID, name)],
      auditEvents: [],
    });
  const original = await enqueue('Original');
  const { snapshot } = await workplaceSnapshotRepository.beginLocalPublishSnapshot(WP_ID);
  let publishedOnce = false;
  const rpc = jest.fn(async (name: string, params: Record<string, unknown>) => {
    if (name !== 'publish_workplace') throw new Error(name);
    if (!publishedOnce) {
      publishedOnce = true;
      return { error: { message: 'Lost response' }, data: null };
    }
    return {
      error: null,
      data: publishReceipt({
        workplaceId: String(params.p_workplace_id),
        alreadyPublished: true,
        recordCount: snapshot.records.length,
        auditCount: snapshot.auditEvents.length,
      }),
    };
  });
  const service = makeSyncService(rpc);
  const options = { enrollment: ENROLLMENT_A, disclosureAccepted: true };
  await expect(service.publishLocalWorkplace(WP_ID, options)).rejects.toThrow('Lost response');
  expect((await service.publishLocalWorkplace(WP_ID, options)).currentCheckpoint).toBe(1);
  expect(await findSyncAction(WP_ID, original.actionId)).toBeNull();
  expect((await workplaceSyncStateRepository.findState(WP_ID))?.lastAcceptedCheckpoint).toBe(1);
});

it('holds the shared write lock for the publish RPC and releases it after commit', async () => {
  await seedLocalWorkplace();
  const sentPayloads: { p_records: UploadedWorkplaceRecord[] }[] = [];

  const rpc = jest.fn(async (name: string, params: Record<string, unknown>) => {
    if (name !== 'publish_workplace') throw new Error(name);
    const records = params.p_records as UploadedWorkplaceRecord[];
    const audits = params.p_audit_events as unknown[];
    sentPayloads.push({ p_records: records });

    expect(isWorkplacePublishInFlight(WP_ID)).toBe(true);

    return {
      error: null,
      data: publishReceipt({
        workplaceId: String(params.p_workplace_id),
        recordCount: records.length,
        auditCount: audits.length,
      }),
    };
  });

  const service = makeSyncService(rpc);
  await service.publishLocalWorkplace(WP_ID, {
    enrollment: ENROLLMENT_A,
    disclosureAccepted: true,
  });

  const uploadedWorkplace = sentPayloads[0]?.p_records.find(
    record => record.recordKey === formatRecordKey('workplace', WP_ID),
  );
  expect(uploadedWorkplace?.payload.name).toBe('Personal Books');

  expect(await syncOutboxRepository.listActions(WP_ID, { statuses: ['pending'] })).toHaveLength(0);
  expect(isWorkplacePublishInFlight(WP_ID)).toBe(false);
  expect(
    await workplaceSyncStateRepository
      .findState(WP_ID)
      .then(state => Boolean(state?.hasPendingPublish)),
  ).toBe(false);
});

it('reuses the pending cloud ID on lost-response retry after offline edits', async () => {
  await seedLocalWorkplace();
  const { snapshot } = await workplaceSnapshotRepository.beginLocalPublishSnapshot(WP_ID);
  const sentNames: (string | undefined)[] = [];
  const sentCloudIds: unknown[] = [];
  let attempt = 0;

  const rpc = jest.fn(async (name: string, params: Record<string, unknown>) => {
    if (name !== 'publish_workplace') throw new Error(name);
    sentCloudIds.push(params.p_workplace_id);
    const records = params.p_records as UploadedWorkplaceRecord[];
    const wpRecord = records.find(r => r.recordKey === formatRecordKey('workplace', WP_ID));
    sentNames.push(wpRecord?.payload.name);
    attempt += 1;
    if (attempt === 1) {
      return { error: { message: 'Network request failed' }, data: null };
    }
    return {
      error: null,
      data: publishReceipt({
        workplaceId: String(params.p_workplace_id),
        alreadyPublished: true,
        currentCheckpoint: 3,
        recordCount: snapshot.records.length + 1,
        auditCount: snapshot.auditEvents.length + 1,
      }),
    };
  });

  const service = makeSyncService(rpc);
  const options = { enrollment: ENROLLMENT_A, disclosureAccepted: true };
  await expect(service.publishLocalWorkplace(WP_ID, options)).rejects.toThrow(
    'Network request failed',
  );
  expect(isWorkplacePublishInFlight(WP_ID)).toBe(false);
  expect(
    await workplaceSyncStateRepository
      .findState(WP_ID)
      .then(state => Boolean(state?.hasPendingPublish)),
  ).toBe(true);

  const result = await service.publishLocalWorkplace(WP_ID, options);
  expect(result.currentCheckpoint).toBe(3);
  expect(sentNames).toEqual(['Personal Books', 'Personal Books']);
  expect(sentCloudIds[0]).toBe(sentCloudIds[1]);

  const state = await workplaceSyncStateRepository.findState(WP_ID);
  expect(state?.lastAcceptedCheckpoint).toBe(1);
  expect(
    await workplaceSyncStateRepository
      .findState(WP_ID)
      .then(state => Boolean(state?.hasPendingPublish)),
  ).toBe(false);

  const pendingActions = await syncOutboxRepository.listActions(WP_ID, { statuses: ['pending'] });
  expect(pendingActions).toHaveLength(0);
});

it('rejects uninitiated alreadyPublished, foreign device retry, and mismatched publish receipts', async () => {
  await seedLocalWorkplace();
  const { snapshot } = await workplaceSnapshotRepository.beginLocalPublishSnapshot(WP_ID);
  const pendingState = await workplaceSyncStateRepository.findState(WP_ID);
  if (pendingState?.hasPendingPublish) {
    const pendingRow = await database.get<WorkplaceSyncState>('workplace_sync_states').find(WP_ID);
    if (pendingRow.pendingPublishId)
      await workplaceSnapshotRepository.abortPendingPublish(WP_ID, pendingRow.pendingPublishId);
  }
  const DEVICE_B = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' as DeviceEnrollmentId;
  const options = { enrollment: ENROLLMENT_A, disclosureAccepted: true };

  // 1. alreadyPublished without local pending publish
  const uninitiatedRpc = jest.fn(async (_name: string, params: Record<string, unknown>) => ({
    error: null,
    data: publishReceipt({
      workplaceId: String(params.p_workplace_id),
      alreadyPublished: true,
      recordCount: snapshot.records.length,
      auditCount: snapshot.auditEvents.length,
    }),
  }));
  await expect(
    makeSyncService(uninitiatedRpc).publishLocalWorkplace(WP_ID, options),
  ).rejects.toMatchObject({ name: 'SyncError', code: 'already_published' });
  expect(
    await workplaceSyncStateRepository
      .findState(WP_ID)
      .then(state => Boolean(state?.hasPendingPublish)),
  ).toBe(false);

  // 2. Pending retry answered with another device's publishedByDeviceId
  let step = 0;
  const foreignRpc = jest.fn(async (_name: string, params: Record<string, unknown>) => {
    step += 1;
    if (step === 1) return { error: { message: 'timeout' }, data: null };
    return {
      error: null,
      data: publishReceipt({
        workplaceId: String(params.p_workplace_id),
        alreadyPublished: true,
        publishedByDeviceId: DEVICE_B,
        recordCount: snapshot.records.length,
        auditCount: snapshot.auditEvents.length,
      }),
    };
  });
  const foreignService = makeSyncService(foreignRpc);
  await expect(foreignService.publishLocalWorkplace(WP_ID, options)).rejects.toThrow('timeout');
  await expect(foreignService.publishLocalWorkplace(WP_ID, options)).rejects.toMatchObject({
    name: 'SyncError',
    code: 'already_published',
  });
  expect(
    await workplaceSyncStateRepository
      .findState(WP_ID)
      .then(state => Boolean(state?.hasPendingPublish)),
  ).toBe(false);

  // 3. Mismatched record count on fresh publish
  const mismatchRpc = jest.fn(async (_name: string, params: Record<string, unknown>) => ({
    error: null,
    data: publishReceipt({
      workplaceId: String(params.p_workplace_id),
      alreadyPublished: false,
      recordCount: 1,
      auditCount: snapshot.auditEvents.length,
    }),
  }));
  await expect(
    makeSyncService(mismatchRpc).publishLocalWorkplace(WP_ID, options),
  ).rejects.toBeInstanceOf(SyncContractValidationError);
  expect(
    await workplaceSyncStateRepository
      .findState(WP_ID)
      .then(state => Boolean(state?.hasPendingPublish)),
  ).toBe(true);
});

it('republishes an expired workplace resetting stale checkpoint, revisions, conflicts, and deletion state while keeping offline edits', async () => {
  await seedLocalWorkplace();
  const staleDeletedKey = formatRecordKey('account', asAccountId('acc-deleted-stale'));
  const wpKey = formatRecordKey('workplace', WP_ID);

  await workplaceSyncStateRepository.upsertState(WP_ID, {
    cloudWorkplaceId: null,
    syncMode: 'off',
    lastAcceptedCheckpoint: 7,
    syncPausedReason: 'cloud_expired',
    cloudDeletionExpiresAt: NOW - 1000,
  });

  await database.write(async () => {
    const prepareStaleRevs = await workplaceSyncStateRepository.prepareEntityRevisionUpserts(
      WP_ID,
      { [wpKey]: 5, [staleDeletedKey]: 9 },
      7,
    );
    await database.batch(
      ...prepareStaleRevs(),
      database.get<SyncConflict>('sync_conflicts').prepareCreate(row => {
        row._raw.id = `${WP_ID}:c1`;
        row.workplaceId = WP_ID;
        row.actionId = 'c1';
        row.recordKey = wpKey;
        row.status = 'unresolved';
        row.conflictReason = 'stale_revision';
        row.acceptedRevision = 5;
        row.acceptedSeq = 7;
        row.acceptedDeleted = false;
      }),
    );
  });

  const preExpiredOutbox = await enqueueSyncWrite({
    workplaceId: WP_ID,
    writes: [workplaceWrite(WP_ID, 'Stale Pre-Republish Outbox')],
    auditEvents: [],
  });

  // Retired generation conflict: proposed write lives only in the outbox, not book rows.
  const retiredConflictOutbox = await enqueueSyncWrite({
    workplaceId: WP_ID,
    writes: [workplaceWrite(WP_ID, 'Conflicted Proposal Never Applied To Books')],
    auditEvents: [],
  });
  await database.write(async () => {
    const [row] = await database
      .get<SyncOutboxAction>('sync_outbox_actions')
      .query(Q.where('id', `${WP_ID}:${retiredConflictOutbox.actionId}`))
      .fetch();
    await row.update(item => {
      item.status = 'failed_validation';
      item.lastErrorCode = LOCAL_ONLY_DIVERGENCE_ERROR_CODE;
      item.lastErrorMessage = RETIRED_GENERATION_CONFLICT_MESSAGE;
    });
  });

  const wp = await database.get<Workplace>('workplaces').find(WP_ID);
  await workplaceRepository.update(wp, { name: 'Updated Offline Before Republish' });

  const cloudLinkedEvents: WorkplaceId[] = [];
  let publishedCloudWorkplaceId: unknown;
  const unsubscribe = workplaceSyncStateRepository.subscribeToCommittedCloudLinks(id =>
    cloudLinkedEvents.push(id),
  );

  try {
    const rpc = jest.fn(async (name: string, params: Record<string, unknown>) => {
      if (name !== 'publish_workplace') throw new Error(name);
      const records = params.p_records as UploadedWorkplaceRecord[];
      publishedCloudWorkplaceId = params.p_workplace_id;
      const audits = params.p_audit_events as unknown[];
      const wpRecord = records.find(r => r.recordKey === wpKey);
      expect(wpRecord?.payload.name).toBe('Updated Offline Before Republish');

      return {
        error: null,
        data: publishReceipt({
          workplaceId: String(params.p_workplace_id),
          alreadyPublished: false,
          currentCheckpoint: 1,
          recordCount: records.length,
          auditCount: audits.length,
        }),
      };
    });

    await makeSyncService(rpc).publishLocalWorkplace(WP_ID, {
      enrollment: ENROLLMENT_A,
      disclosureAccepted: true,
    });

    const state = await workplaceSyncStateRepository.findState(WP_ID);
    expect(publishedCloudWorkplaceId).not.toBe(WP_ID);
    expect(state?.cloudWorkplaceId).toBe(publishedCloudWorkplaceId);
    expect(state?.lastAcceptedCheckpoint).toBe(1);
    expect(state?.cloudDeletionExpiresAt).toBeNull();
    expect(state?.syncPausedReason).toBeNull();

    const revisions = await workplaceSyncStateRepository.getEntityRevisions(WP_ID);
    expect(revisions[wpKey]).toBe(1);
    expect(revisions[staleDeletedKey]).toBeUndefined();

    const remainingConflicts = await database
      .get<SyncConflict>('sync_conflicts')
      .query(Q.where('workplace_id', WP_ID))
      .fetch();
    expect(remainingConflicts).toHaveLength(0);

    expect(await findSyncAction(WP_ID, preExpiredOutbox.actionId)).toBeNull();
    const preservedDivergence = await findSyncAction(WP_ID, retiredConflictOutbox.actionId);
    expect(preservedDivergence).toMatchObject({
      status: 'failed_validation',
      lastErrorCode: LOCAL_ONLY_DIVERGENCE_ERROR_CODE,
      lastErrorMessage: RETIRED_GENERATION_CONFLICT_MESSAGE,
    });
    expect(preservedDivergence?.writes[0]?.baseRevision).toBe(
      retiredConflictOutbox.writes[0]?.baseRevision,
    );
    expect(preservedDivergence?.writes[0]?.payload).toEqual(
      expect.objectContaining({ name: 'Conflicted Proposal Never Applied To Books' }),
    );
    const postRepublishPending = await syncOutboxRepository.listActions(WP_ID, {
      statuses: ['pending'],
    });
    expect(postRepublishPending).toHaveLength(0);
    expect(cloudLinkedEvents).toEqual([WP_ID]);
  } finally {
    unsubscribe();
  }
});

it('retires leftover conflicted proposals during republish instead of deleting or uploading them', async () => {
  await seedLocalWorkplace();
  const wpKey = formatRecordKey('workplace', WP_ID);

  await workplaceSyncStateRepository.upsertState(WP_ID, {
    cloudWorkplaceId: null,
    syncMode: 'off',
    syncPausedReason: 'cloud_expired',
  });

  const conflictedOutbox = await enqueueSyncWrite({
    workplaceId: WP_ID,
    writes: [workplaceWrite(WP_ID, 'Orphan Conflict Proposal')],
    auditEvents: [],
  });
  await database.write(async () => {
    const [row] = await database
      .get<SyncOutboxAction>('sync_outbox_actions')
      .query(Q.where('id', `${WP_ID}:${conflictedOutbox.actionId}`))
      .fetch();
    await row.update(item => {
      item.status = 'conflicted';
    });
  });

  const rpc = jest.fn(async (name: string, params: Record<string, unknown>) => {
    if (name !== 'publish_workplace') throw new Error(name);
    const records = params.p_records as UploadedWorkplaceRecord[];
    const audits = params.p_audit_events as unknown[];
    expect(records.some(record => record.recordKey === wpKey)).toBe(true);
    return {
      error: null,
      data: publishReceipt({
        workplaceId: String(params.p_workplace_id),
        alreadyPublished: false,
        currentCheckpoint: 1,
        recordCount: records.length,
        auditCount: audits.length,
      }),
    };
  });

  await makeSyncService(rpc).publishLocalWorkplace(WP_ID, {
    enrollment: ENROLLMENT_A,
    disclosureAccepted: true,
  });

  const preserved = await findSyncAction(WP_ID, conflictedOutbox.actionId);
  expect(preserved).toMatchObject({
    status: 'failed_validation',
    lastErrorCode: LOCAL_ONLY_DIVERGENCE_ERROR_CODE,
    lastErrorMessage: RETIRED_GENERATION_CONFLICT_MESSAGE,
  });
  expect(preserved?.writes[0]?.payload).toEqual(
    expect.objectContaining({ name: 'Orphan Conflict Proposal' }),
  );
  expect(preserved?.writes[0]?.baseRevision).toBe(conflictedOutbox.writes[0]?.baseRevision);
  const pending = await syncOutboxRepository.listActions(WP_ID, { statuses: ['pending'] });
  expect(pending).toHaveLength(0);
});

it('requires disclosure before publishing', async () => {
  const rpc = jest.fn();
  const service = new WorkplaceSnapshotSyncService({
    rpc,
    auth: { getSession: async () => ({ data: { session: {} }, error: null }) },
  } as unknown as SupabaseClient);
  await expect(
    service.publishLocalWorkplace(WP_ID, { enrollment: ENROLLMENT_A }),
  ).rejects.toMatchObject({
    name: 'SyncError',
    code: 'disclosure_required',
  });
  await expect(
    service.publishLocalWorkplace(WP_ID, { enrollment: ENROLLMENT_A }),
  ).rejects.toBeInstanceOf(SyncError);
  expect(rpc).not.toHaveBeenCalled();
});
