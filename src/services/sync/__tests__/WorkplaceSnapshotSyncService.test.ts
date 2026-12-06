import { enqueueSyncWrite } from '@/src/testing/syncFixtures';
import { workplaceSnapshotRepository } from '@/src/data/repositories/WorkplaceSnapshotRepository';
import { AppConfig } from '@/src/constants/app-config';
import type { SupabaseClient } from '@supabase/supabase-js';
import { database } from '@/src/data/database/Database';
import { storage } from '@/src/data/storage/storage';
import Account from '@/src/data/models/Account';
import AuditLog from '@/src/data/models/AuditLog';
import BalanceSnapshot from '@/src/data/models/BalanceSnapshot';
import DeviceSmsInboxRecord from '@/src/data/models/DeviceSmsInboxRecord';
import Journal from '@/src/data/models/Journal';
import JournalMetadata from '@/src/data/models/JournalMetadata';
import Person from '@/src/data/models/Person';
import Transaction from '@/src/data/models/Transaction';
import TransactionInboxRecord from '@/src/data/models/TransactionInboxRecord';
import Workplace from '@/src/data/models/Workplace';
import { syncOutboxRepository } from '@/src/data/repositories/SyncOutboxRepository';
import { workplaceSettingsRepository } from '@/src/data/repositories/WorkplaceSettingsRepository';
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
  SyncDisclosureRequiredError,
  SyncUploadGatedError,
  type CloudUserId,
  type DeviceEnrollment,
  type DeviceEnrollmentId,
} from '../contracts';
import { formatSyncAggregateKey } from '@/src/domain/sync/keys';
import {
  clearPendingPublishIntent,
  clearPlaintextUploadDisclosureAccepted,
} from '../pendingPublishStore';
import { WorkplaceSnapshotSyncService } from '../WorkplaceSnapshotSyncService';

jest.mock('@/src/services/import/importAccountBalanceRebuild', () => ({
  rebuildAllAccountBalancesAfterImport: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('@/src/services/currency-init-service', () => ({
  currencyInitService: { initialize: jest.fn().mockResolvedValue(undefined) },
}));

const NOW = 1796295600000;
const WP_ID = asWorkplaceId('11111111-1111-4111-8111-111111111111');
const USER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' as CloudUserId;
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
  await workplaceSettingsRepository.replaceWithoutOutbox(workplaceId, {
    autoSettlePeopleBalances: true,
    safeToSpendDays: 60,
  });
}

const sessionId = '22222222-2222-4222-8222-222222222222';
const workspaceKey = formatSyncAggregateKey('workplace', WP_ID);

function receipt(attemptId: unknown) {
  return {
    workplaceId: WP_ID,
    ownerUserId: USER_A,
    publishedByDeviceId: DEVICE_A,
    attemptId,
    serverAcceptedAt: NOW,
    checkpoint: 1,
    revisions: { [workspaceKey]: 1 },
    acceptedAuditIds: ['aud-legacy-1'],
  };
}

beforeEach(async () => {
  AppConfig.features.cloudWorkplaceUploadEnabled = true;
  jest.clearAllMocks();
  clearPendingPublishIntent(WP_ID);
  clearPlaintextUploadDisclosureAccepted();
  await database.write(() => database.unsafeResetDatabase());
});

it('uploads only allowed snapshot fields and imports the same snapshot with its audit history', async () => {
  await seedLocalWorkplace();
  const { snapshot } = await workplaceSnapshotRepository.readLocalWorkplaceSnapshot(WP_ID);
  const rpc = jest.fn(async (name: string, args: Record<string, unknown>) => {
    switch (name) {
      case 'begin_workplace_publish':
        return {
          data: { status: 'staging', sessionId, workplaceId: WP_ID, attemptId: args.p_attempt_id },
          error: null,
        };
      case 'upload_workplace_publish_chunk':
        return {
          data: {
            sessionId,
            attemptId: args.p_attempt_id,
            chunkIndex: args.p_chunk_index,
            recordCount: Array.isArray(args.p_records) ? args.p_records.length : 0,
          },
          error: null,
        };
      case 'finalize_workplace_publish':
        return { data: receipt(args.p_attempt_id), error: null };
      case 'get_workplace_snapshot':
        return {
          data: {
            workplaceId: WP_ID,
            checkpoint: 1,
            serverSnapshotAt: NOW,
            revisions: { [workspaceKey]: 1 },
            snapshot,
            hasMoreAuditLogs: false,
            nextAuditCursor: null,
          },
          error: null,
        };
      default:
        throw new Error(name);
    }
  });
  const service = new WorkplaceSnapshotSyncService({
    rpc,
    auth: { getSession: async () => ({ data: { session: {} }, error: null }) },
  } as unknown as SupabaseClient);
  const result = await service.publishLocalWorkplace(WP_ID, {
    enrollment: ENROLLMENT_A,
    disclosureAccepted: true,
  });
  const uploads = rpc.mock.calls.filter(([name]) => name === 'upload_workplace_publish_chunk');
  expect(uploads.length).toBeGreaterThan(0);
  expect(uploads.every(([, args]) => args.p_attempt_id === result.attemptId)).toBe(true);
  const serialized = JSON.stringify(uploads);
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
  expect(storage.getString(`cloud_sync_pending_publish:${WP_ID}`)).toBeUndefined();

  await database.write(() => database.unsafeResetDatabase());
  const downloaded = await service.downloadCloudWorkplace(WP_ID, { enrollment: ENROLLMENT_A });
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
  ).toEqual(['inb-sms-1']);
});

it('keeps edits made after a finalized attempt whose response was lost', async () => {
  await seedLocalWorkplace();
  const enqueue = (name: string) =>
    enqueueSyncWrite({
      workplaceId: WP_ID,
      primaryAggregateKey: workspaceKey,
      bundle: {
        entities: {
          workplace: {
            id: WP_ID,
            name,
            icon: 'briefcase',
            defaultCurrencyCode: 'INR',
            createdAt: NOW,
            updatedAt: NOW,
          },
        },
        tombstones: [],
      },
    });
  const original = await enqueue('Original');
  let finalizedAttempt: unknown;
  const rpc = jest.fn(async (name: string, args: Record<string, unknown>) => {
    switch (name) {
      case 'begin_workplace_publish':
        return finalizedAttempt
          ? {
              error: null,
              data: {
                status: 'completed',
                sessionId,
                workplaceId: WP_ID,
                result: receipt(finalizedAttempt),
              },
            }
          : {
              error: null,
              data: {
                status: 'staging',
                sessionId,
                workplaceId: WP_ID,
                attemptId: args.p_attempt_id,
              },
            };
      case 'upload_workplace_publish_chunk':
        return {
          error: null,
          data: {
            sessionId,
            attemptId: args.p_attempt_id,
            chunkIndex: args.p_chunk_index,
            recordCount: Array.isArray(args.p_records) ? args.p_records.length : 0,
          },
        };
      case 'finalize_workplace_publish':
        finalizedAttempt = args.p_attempt_id;
        return { error: { message: 'Lost response' }, data: null };
      default:
        throw new Error(name);
    }
  });
  const service = new WorkplaceSnapshotSyncService({
    rpc,
    auth: { getSession: async () => ({ data: { session: {} }, error: null }) },
  } as unknown as SupabaseClient);
  const options = { enrollment: ENROLLMENT_A, disclosureAccepted: true };
  await expect(service.publishLocalWorkplace(WP_ID, options)).rejects.toThrow('Lost response');
  const later = await enqueue('Later');
  expect((await service.publishLocalWorkplace(WP_ID, options)).attemptId).toBe(finalizedAttempt);
  expect(await syncOutboxRepository.findByActionId(WP_ID, original.actionId)).toBeNull();
  expect(await syncOutboxRepository.findByActionId(WP_ID, later.actionId)).toMatchObject({
    status: 'pending',
    baseRevisions: { [workspaceKey]: 1 },
  });
  expect((await workplaceSyncStateRepository.findState(WP_ID))?.lastAcceptedCheckpoint).toBe(1);
  const begins = rpc.mock.calls
    .filter(([name]) => name === 'begin_workplace_publish')
    .map(([, args]) => args);
  expect(begins[0].p_idempotency_key).toBe(begins[1].p_idempotency_key);
  expect(begins[0].p_attempt_id).not.toBe(begins[1].p_attempt_id);
});

it('requires disclosure and respects the upload gate', async () => {
  const rpc = jest.fn();
  const service = new WorkplaceSnapshotSyncService({
    rpc,
    auth: { getSession: async () => ({ data: { session: {} }, error: null }) },
  } as unknown as SupabaseClient);
  await expect(service.publishLocalWorkplace(WP_ID, { enrollment: ENROLLMENT_A })).rejects.toThrow(
    SyncDisclosureRequiredError,
  );
  AppConfig.features.cloudWorkplaceUploadEnabled = false;
  await expect(
    service.publishLocalWorkplace(WP_ID, { enrollment: ENROLLMENT_A, disclosureAccepted: true }),
  ).rejects.toThrow(SyncUploadGatedError);
  expect(rpc).not.toHaveBeenCalled();
});
