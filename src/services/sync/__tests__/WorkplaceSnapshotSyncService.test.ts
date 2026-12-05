import type { SupabaseClient } from '@supabase/supabase-js';
import { database } from '@/src/data/database/Database';
import Account from '@/src/data/models/Account';
import AuditLog from '@/src/data/models/AuditLog';
import BalanceSnapshot from '@/src/data/models/BalanceSnapshot';
import DeviceSmsInboxRecord from '@/src/data/models/DeviceSmsInboxRecord';
import Journal from '@/src/data/models/Journal';
import JournalMetadata from '@/src/data/models/JournalMetadata';
import Person from '@/src/data/models/Person';
import SyncEntityRevision from '@/src/data/models/SyncEntityRevision';
import SyncOutboxAction from '@/src/data/models/SyncOutboxAction';
import Transaction from '@/src/data/models/Transaction';
import TransactionInboxRecord from '@/src/data/models/TransactionInboxRecord';
import Workplace from '@/src/data/models/Workplace';
import WorkplaceSyncState from '@/src/data/models/WorkplaceSyncState';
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
import { CloudAuthService } from '../CloudAuthService';
import {
  SYNC_CLIENT_SCHEMA_VERSION,
  SYNC_CONTRACT_VERSION,
  SyncAccessDeniedError,
  SyncContractValidationError,
  SyncContractVersionUnsupportedError,
  SyncDeviceNotEnrolledError,
  SyncDisclosureRequiredError,
  SyncIncompleteSnapshotError,
  SyncUploadGatedError,
  SyncWorkplaceAlreadyLocalError,
  SyncWorkplaceAlreadyPublishedError,
  type CloudUserId,
  type DeviceEnrollment,
  type DeviceEnrollmentId,
} from '../contracts';
import { formatSyncAggregateKey, parseSyncActionId } from '../outboxContracts';
import {
  clearPendingPublishIntent,
  clearPlaintextUploadDisclosureAccepted,
  getPendingPublishIntent,
} from '../pendingPublishStore';
import { WorkplaceSnapshotSyncService } from '../WorkplaceSnapshotSyncService';
import { SYNC_SNAPSHOT_ARRAY_KEYS } from '../workplaceSnapshotIntegrity';

jest.mock('@/src/services/import/importAccountBalanceRebuild', () => ({
  rebuildAllAccountBalancesAfterImport: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('@/src/services/currency-init-service', () => ({
  currencyInitService: { initialize: jest.fn().mockResolvedValue(undefined) },
}));

const NOW = 1796295600000;
const WP_ID = asWorkplaceId('11111111-1111-4111-8111-111111111111');
const USER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' as CloudUserId;
const USER_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' as CloudUserId;
const DEVICE_A = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' as DeviceEnrollmentId;
const DEVICE_B = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' as DeviceEnrollmentId;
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

const ENROLLMENT_B: DeviceEnrollment = {
  userId: USER_B,
  deviceId: DEVICE_B,
  installationKey: '34343434-3434-4343-8343-343434343434',
  platform: 'android',
  enrolledAt: '2026-12-01T00:00:00Z',
  isNew: false,
};

interface MockSessionRow {
  id: string;
  idempotencyKey: string;
  userId: CloudUserId;
  originDeviceId: DeviceEnrollmentId;
  workplaceId: WorkplaceId;
  workplace: Record<string, unknown>;
  workplaceSettings: Record<string, unknown>;
  expectedChunkCount: number;
  chunks: Map<number, { entityType: string; records: unknown[] }>;
  status: 'staging' | 'completed';
  result?: Record<string, unknown>;
}

/**
 * In-memory simulator of the Postgres PR 4 RPCs enforcing contract version,
 * auth, enrolled device, owner access, staging invisibility, idempotency,
 * and no-overwrite semantics.
 */
class MockCloudSyncBackend {
  activeUserId: CloudUserId | null = USER_A;
  enrolledDevices = new Map<DeviceEnrollmentId, CloudUserId>([
    [DEVICE_A, USER_A],
    [DEVICE_B, USER_B],
  ]);
  sessions = new Map<string, MockSessionRow>();
  publishedWorkplaces = new Map<
    WorkplaceId,
    {
      ownerUserId: CloudUserId;
      publishedByDeviceId: DeviceEnrollmentId;
      checkpoint: number;
      serverAcceptedAt: number;
      revisions: Record<string, number>;
      snapshot: Record<string, unknown>;
    }
  >();
  uploadedChunksLog: { entityType: string; records: unknown[] }[] = [];
  dropNextFinalizeResponse = false;
  corruptNextDownload?: (response: Record<string, unknown>) => Record<string, unknown>;

  private requireEnrolled(originDeviceId: string): CloudUserId {
    if (!this.activeUserId) throw new Error('UNAUTHENTICATED');
    const owner = this.enrolledDevices.get(originDeviceId as DeviceEnrollmentId);
    if (!owner || owner !== this.activeUserId) {
      throw new Error('DEVICE_NOT_ENROLLED');
    }
    return this.activeUserId;
  }

  rpc = jest.fn(async (name: string, args: Record<string, unknown> = {}) => {
    try {
      if (args.p_contract_version !== SYNC_CONTRACT_VERSION) {
        return { data: null, error: { message: 'CONTRACT_VERSION_UNSUPPORTED' } };
      }

      if (name === 'list_owned_workplaces') {
        const userId = this.requireEnrolled(String(args.p_origin_device_id));
        const list = [...this.publishedWorkplaces.entries()]
          .filter(([, wp]) => wp.ownerUserId === userId)
          .map(([id, wp]) => {
            const shell = wp.snapshot.workplace as Record<string, unknown>;
            return {
              workplaceId: id,
              name: shell.name,
              icon: shell.icon,
              defaultCurrencyCode: shell.defaultCurrencyCode,
              updatedAt: shell.updatedAt,
              currentCheckpoint: wp.checkpoint,
              publishedAt: wp.serverAcceptedAt,
            };
          });
        return { data: { contractVersion: SYNC_CONTRACT_VERSION, workplaces: list }, error: null };
      }

      if (name === 'begin_workplace_publish') {
        const userId = this.requireEnrolled(String(args.p_origin_device_id));
        const wp = args.p_workplace as Record<string, unknown>;
        const workplaceId = wp.id as WorkplaceId;
        const key = `${userId}:${String(args.p_idempotency_key)}`;
        const existing = this.sessions.get(key);
        if (existing) {
          if (existing.workplaceId !== workplaceId) {
            return { data: null, error: { message: 'PUBLISH_IDEMPOTENCY_CONFLICT' } };
          }
          if (existing.status === 'completed') {
            return {
              data: {
                contractVersion: SYNC_CONTRACT_VERSION,
                sessionId: existing.id,
                status: 'completed',
                workplaceId,
                result: existing.result,
              },
              error: null,
            };
          }
          return {
            data: {
              contractVersion: SYNC_CONTRACT_VERSION,
              sessionId: existing.id,
              status: 'staging',
              workplaceId,
            },
            error: null,
          };
        }

        if (this.publishedWorkplaces.has(workplaceId)) {
          return { data: null, error: { message: 'WORKPLACE_ALREADY_PUBLISHED' } };
        }

        const sessionId = `99999999-9999-4999-8999-${String(this.sessions.size + 1).padStart(12, '0')}`;
        const row: MockSessionRow = {
          id: sessionId,
          idempotencyKey: String(args.p_idempotency_key),
          userId,
          originDeviceId: args.p_origin_device_id as DeviceEnrollmentId,
          workplaceId,
          workplace: wp,
          workplaceSettings: args.p_workplace_settings as Record<string, unknown>,
          expectedChunkCount: Number(args.p_expected_chunk_count),
          chunks: new Map(),
          status: 'staging',
        };
        this.sessions.set(key, row);
        return {
          data: {
            contractVersion: SYNC_CONTRACT_VERSION,
            sessionId,
            status: 'staging',
            workplaceId,
          },
          error: null,
        };
      }

      if (name === 'upload_workplace_publish_chunk') {
        const userId = this.requireEnrolled(String(args.p_origin_device_id));
        const session = [...this.sessions.values()].find(
          s => s.id === args.p_session_id && s.userId === userId,
        );
        if (!session) return { data: null, error: { message: 'PUBLISH_SESSION_NOT_FOUND' } };
        const entityType = String(args.p_entity_type);
        const records = args.p_records as unknown[];
        this.uploadedChunksLog.push({ entityType, records });
        session.chunks.set(Number(args.p_chunk_index), { entityType, records });
        return {
          data: {
            contractVersion: SYNC_CONTRACT_VERSION,
            sessionId: session.id,
            status: session.status,
            chunkIndex: Number(args.p_chunk_index),
            recordCount: records.length,
          },
          error: null,
        };
      }

      if (name === 'finalize_workplace_publish') {
        const userId = this.requireEnrolled(String(args.p_origin_device_id));
        const session = [...this.sessions.values()].find(
          s => s.id === args.p_session_id && s.userId === userId,
        );
        if (!session) return { data: null, error: { message: 'PUBLISH_SESSION_NOT_FOUND' } };
        if (session.status === 'completed') {
          return { data: session.result, error: null };
        }
        if (session.chunks.size !== session.expectedChunkCount) {
          return { data: null, error: { message: 'INCOMPLETE_PUBLISH_SNAPSHOT' } };
        }
        if (this.publishedWorkplaces.has(session.workplaceId)) {
          return { data: null, error: { message: 'WORKPLACE_ALREADY_PUBLISHED' } };
        }

        const assembled: Record<string, unknown> = {
          workplace: session.workplace,
          workplaceSettings: session.workplaceSettings,
        };
        for (const key of SYNC_SNAPSHOT_ARRAY_KEYS) assembled[key] = [];
        for (const chunk of session.chunks.values()) {
          (assembled[chunk.entityType] as unknown[]).push(...chunk.records);
        }

        const revisions: Record<string, number> = {
          [`workplace:${session.workplaceId}`]: 1,
          [`workplace_settings:${session.workplaceId}`]: 1,
        };
        for (const acc of assembled.accounts as { id: string }[]) {
          revisions[`account:${acc.id}`] = 1;
        }
        for (const jrn of assembled.journals as { id: string }[]) {
          revisions[`journal:${jrn.id}`] = 1;
        }
        for (const person of assembled.people as { id: string }[]) {
          revisions[`person:${person.id}`] = 1;
        }

        const result = {
          contractVersion: SYNC_CONTRACT_VERSION,
          workplaceId: session.workplaceId,
          ownerUserId: userId,
          publishedByDeviceId: session.originDeviceId,
          serverAcceptedAt: NOW + 1000,
          checkpoint: 1,
          revisions,
          acceptedAuditIds: (assembled.auditLogs as { id: string }[]).map(log => log.id),
        };

        this.publishedWorkplaces.set(session.workplaceId, {
          ownerUserId: userId,
          publishedByDeviceId: session.originDeviceId,
          checkpoint: 1,
          serverAcceptedAt: NOW + 1000,
          revisions,
          snapshot: assembled,
        });
        session.status = 'completed';
        session.result = result;

        if (this.dropNextFinalizeResponse) {
          this.dropNextFinalizeResponse = false;
          throw new Error('Network connection lost after finalize');
        }
        return { data: result, error: null };
      }

      if (name === 'get_workplace_snapshot') {
        const userId = this.requireEnrolled(String(args.p_origin_device_id));
        const workplaceId = args.p_workplace_id as WorkplaceId;
        const stored = this.publishedWorkplaces.get(workplaceId);
        if (!stored || stored.ownerUserId !== userId) {
          return { data: null, error: { message: 'WORKPLACE_ACCESS_DENIED' } };
        }
        const allAuditLogs = stored.snapshot.auditLogs as { id: string; timestamp: number }[];
        const limit = Number(args.p_audit_limit ?? 500);
        const cursor = args.p_audit_cursor as string | null;
        let startIndex = 0;
        if (cursor) {
          const idx = allAuditLogs.findIndex(log => `${log.timestamp}:${log.id}` === cursor);
          startIndex = idx >= 0 ? idx + 1 : allAuditLogs.length;
        }
        const page = allAuditLogs.slice(startIndex, startIndex + limit);
        const hasMore = startIndex + limit < allAuditLogs.length;
        const nextCursor = hasMore
          ? `${page[page.length - 1].timestamp}:${page[page.length - 1].id}`
          : null;

        if (cursor) {
          return {
            data: {
              contractVersion: SYNC_CONTRACT_VERSION,
              workplaceId,
              checkpoint: stored.checkpoint,
              auditLogs: page,
              hasMoreAuditLogs: hasMore,
              nextAuditCursor: nextCursor,
            },
            error: null,
          };
        }

        let response: Record<string, unknown> = {
          contractVersion: SYNC_CONTRACT_VERSION,
          workplaceId,
          checkpoint: stored.checkpoint,
          serverSnapshotAt: stored.serverAcceptedAt,
          revisions: stored.revisions,
          snapshot: {
            ...stored.snapshot,
            auditLogs: page,
          },
          hasMoreAuditLogs: hasMore,
          nextAuditCursor: nextCursor,
        };
        if (this.corruptNextDownload) {
          const mutator = this.corruptNextDownload;
          this.corruptNextDownload = undefined;
          response = mutator(response);
        }
        return { data: response, error: null };
      }

      return { data: null, error: { message: `Unknown RPC: ${name}` } };
    } catch (cause) {
      if (cause instanceof Error && cause.message.includes('Network connection lost')) {
        throw cause;
      }
      return { data: null, error: { message: cause instanceof Error ? cause.message : String(cause) } };
    }
  });

  createClient(): SupabaseClient {
    return {
      auth: {
        getSession: jest.fn(async () => ({
          data: { session: this.activeUserId ? { user: { id: this.activeUserId } } : null },
          error: null,
        })),
      },
      rpc: this.rpc,
    } as unknown as SupabaseClient;
  }
}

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

describe('WorkplaceSnapshotSyncService (PR 4)', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    clearPendingPublishIntent(WP_ID);
    clearPlaintextUploadDisclosureAccepted();
    await database.write(async () => {
      await database.unsafeResetDatabase();
    });
  });

  it('publishes a local Workplace and downloads it to a clean DB preserving IDs, timestamps, provenance, and Person.email while excluding disallowed data', async () => {
    await seedLocalWorkplace(WP_ID);
    const backend = new MockCloudSyncBackend();
    const client = backend.createClient();
    const auth = new CloudAuthService(client);
    const service = new WorkplaceSnapshotSyncService(client, auth);

    const published = await service.publishLocalWorkplace(WP_ID, {
      enrollment: ENROLLMENT_A,
      disclosureAccepted: true,
      allowGatedUpload: true,
      chunkSize: 1,
    });

    expect(published.workplaceId).toBe(WP_ID);
    expect(published.ownerUserId).toBe(USER_A);
    expect(published.publishedByDeviceId).toBe(DEVICE_A);
    expect(published.checkpoint).toBe(1);
    expect(published.acceptedAuditIds).toEqual(['aud-legacy-1']);

    // Verify excluded data never left the device in any uploaded chunk
    const serializedUpload = JSON.stringify(backend.uploadedChunksLog);
    expect(serializedUpload).not.toContain('Secret SMS body');
    expect(serializedUpload).not.toContain('Full raw Gmail message body');
    expect(serializedUpload).not.toContain('VK-HDFCBK');
    expect(serializedUpload).not.toContain('inb-email-1');
    expect(serializedUpload).not.toContain('aud-email-excluded');
    expect(serializedUpload).not.toContain('runningBalance');
    expect(serializedUpload).not.toContain('originalSmsBody');
    expect(serializedUpload).not.toContain('originalSmsSender');
    expect(serializedUpload).not.toContain('emailSubject');
    expect(serializedUpload).not.toContain('dev-sms-1');
    // Verify Person.email IS synced
    expect(serializedUpload).toContain('alice@example.com');

    // Local sync state and revisions committed
    const localSyncState = await workplaceSyncStateRepository.findState(WP_ID);
    expect(localSyncState?.cloudWorkplaceId).toBe(WP_ID);
    expect(localSyncState?.lastAcceptedCheckpoint).toBe(1);
    expect(getPendingPublishIntent(WP_ID)).toBeNull();

    // Simulate a clean second Device
    await database.write(async () => {
      await database.unsafeResetDatabase();
    });

    const downloaded = await service.downloadCloudWorkplace(WP_ID, {
      enrollment: ENROLLMENT_A,
      auditPageSize: 1,
    });
    expect(downloaded.workplaceId).toBe(WP_ID);
    expect(downloaded.checkpoint).toBe(1);
    expect(downloaded.rebuiltAccountCount).toBe(2);

    // Derived balances rebuilt locally using existing mechanism
    expect(rebuildAllAccountBalancesAfterImport).toHaveBeenCalledWith(
      WP_ID,
      expect.arrayContaining([
        expect.objectContaining({ id: ACC_BANK }),
        expect.objectContaining({ id: ACC_FOOD }),
      ]),
      expect.any(Number),
    );

    // Verify exact IDs, timestamps, Person.email, and historical audit provenance
    const [wp] = await database.get<Workplace>('workplaces').query().fetch();
    expect(wp.id).toBe(WP_ID);
    expect(wp.createdAt.getTime()).toBe(NOW - 5000);

    const [person] = await database.get<Person>('people').query().fetch();
    expect(person.id).toBe(PERSON_1);
    expect(person.email).toBe('alice@example.com');

    const [audit] = await database.get<AuditLog>('audit_logs').query().fetch();
    expect(audit.id).toBe('aud-legacy-1');
    expect(audit.timestamp).toBe(NOW - 2500);
    expect(JSON.parse(audit.changes).actor).toEqual({ type: 'unknown' });

    const txs = await database.get<Transaction>('transactions').query().fetch();
    expect(txs).toHaveLength(2);
    expect(txs.every(t => t.runningBalance === undefined || t.runningBalance === null)).toBe(true);

    const inboxRows = await database
      .get<TransactionInboxRecord>('transaction_inbox_records')
      .query()
      .fetch();
    expect(inboxRows.map(r => r.id)).toEqual(['inb-sms-1']);

    const downloadedState = await workplaceSyncStateRepository.findState(WP_ID);
    expect(downloadedState?.cloudWorkplaceId).toBe(WP_ID);
    expect(downloadedState?.lastAcceptedCheckpoint).toBe(1);
    const downloadedRevs = await database
      .get<SyncEntityRevision>('sync_entity_revisions')
      .query()
      .fetch();
    expect(downloadedRevs.length).toBeGreaterThanOrEqual(4);
  });

  it('retries safely after a lost finalize response and returns the original publish result without duplicating', async () => {
    await seedLocalWorkplace(WP_ID);
    const backend = new MockCloudSyncBackend();
    backend.dropNextFinalizeResponse = true;
    const client = backend.createClient();
    const service = new WorkplaceSnapshotSyncService(client, new CloudAuthService(client));

    // First attempt fails after server finalized (lost response)
    await expect(
      service.publishLocalWorkplace(WP_ID, {
        enrollment: ENROLLMENT_A,
        disclosureAccepted: true,
        allowGatedUpload: true,
      }),
    ).rejects.toThrow('Network connection lost');

    // Pending publish intent is still preserved for idempotent retry
    const preservedIntent = getPendingPublishIntent(WP_ID);
    expect(preservedIntent?.workplaceId).toBe(WP_ID);
    expect(await workplaceSyncStateRepository.findState(WP_ID)).toBeNull();

    // Retry reuses the same idempotencyKey and receives the original result verbatim
    const retried = await service.publishLocalWorkplace(WP_ID, {
      enrollment: ENROLLMENT_A,
      allowGatedUpload: true,
    });
    expect(retried.workplaceId).toBe(WP_ID);
    expect(retried.checkpoint).toBe(1);
    expect(backend.publishedWorkplaces.size).toBe(1);
    expect(getPendingPublishIntent(WP_ID)).toBeNull();
  });

  it('keeps incomplete staged uploads invisible until finalize succeeds', async () => {
    const backend = new MockCloudSyncBackend();
    const client = backend.createClient();

    const began = await client.rpc('begin_workplace_publish', {
      p_contract_version: SYNC_CONTRACT_VERSION,
      p_origin_device_id: DEVICE_A,
      p_idempotency_key: 'pub-incomplete-1',
      p_client_schema_version: SYNC_CLIENT_SCHEMA_VERSION,
      p_client_app_version: '1.0.1',
      p_client_published_at_ms: NOW,
      p_workplace: {
        id: WP_ID,
        name: 'Incomplete',
        icon: 'briefcase',
        defaultCurrencyCode: 'INR',
        createdAt: NOW,
        updatedAt: NOW,
      },
      p_workplace_settings: {
        workplaceId: WP_ID,
        autoSettlePeopleBalances: false,
        automaticTransactionCapture: null,
        openCaptureMerchants: [],
        captureDescriptionDefaults: {},
        captureCategoryDefaults: [],
        dismissedPatternIds: [],
        accountMatcherSuppressions: [],
        safeToSpendDays: 30,
      },
      p_expected_chunk_count: 2,
    });
    expect(began.error).toBeNull();
    const sessionId = (began.data as { sessionId: string }).sessionId;

    // Upload only 1 of 2 chunks
    await client.rpc('upload_workplace_publish_chunk', {
      p_contract_version: SYNC_CONTRACT_VERSION,
      p_origin_device_id: DEVICE_A,
      p_session_id: sessionId,
      p_chunk_index: 0,
      p_entity_type: 'accounts',
      p_records: [],
    });

    // Incomplete upload must be completely invisible to list and download
    const listed = await client.rpc('list_owned_workplaces', {
      p_contract_version: SYNC_CONTRACT_VERSION,
      p_origin_device_id: DEVICE_A,
    });
    expect((listed.data as { workplaces: unknown[] }).workplaces).toEqual([]);

    const service = new WorkplaceSnapshotSyncService(client, new CloudAuthService(client));
    await expect(
      service.downloadCloudWorkplace(WP_ID, { enrollment: ENROLLMENT_A }),
    ).rejects.toThrow(SyncAccessDeniedError);

    // Finalizing with missing chunk fails
    const finalized = await client.rpc('finalize_workplace_publish', {
      p_contract_version: SYNC_CONTRACT_VERSION,
      p_origin_device_id: DEVICE_A,
      p_session_id: sessionId,
    });
    expect(finalized.error?.message).toContain('INCOMPLETE_PUBLISH_SNAPSHOT');
    expect(backend.publishedWorkplaces.size).toBe(0);
  });

  it('rejects duplicate publish without merging into or overwriting an existing cloud Workplace', async () => {
    await seedLocalWorkplace(WP_ID);
    const backend = new MockCloudSyncBackend();
    const client = backend.createClient();
    const service = new WorkplaceSnapshotSyncService(client, new CloudAuthService(client));

    await service.publishLocalWorkplace(WP_ID, {
      enrollment: ENROLLMENT_A,
      disclosureAccepted: true,
      allowGatedUpload: true,
    });

    // Trying to publish the already-published local Workplace again is rejected
    await expect(
      service.publishLocalWorkplace(WP_ID, {
        enrollment: ENROLLMENT_A,
        allowGatedUpload: true,
      }),
    ).rejects.toThrow(SyncWorkplaceAlreadyPublishedError);

    // Even if local sync state were wiped, publishing the same workplaceId with a new idempotency key is rejected server-side
    await database.write(async () => {
      const states = await database.get<WorkplaceSyncState>('workplace_sync_states').query().fetch();
      await database.batch(states.map(row => row.prepareDestroyPermanently()));
    });
    clearPendingPublishIntent(WP_ID);

    await expect(
      service.publishLocalWorkplace(WP_ID, {
        enrollment: ENROLLMENT_A,
        allowGatedUpload: true,
      }),
    ).rejects.toThrow(SyncWorkplaceAlreadyPublishedError);

    // Downloading over an existing local Workplace is also rejected
    await expect(
      service.downloadCloudWorkplace(WP_ID, { enrollment: ENROLLMENT_A }),
    ).rejects.toThrow(SyncWorkplaceAlreadyLocalError);
  });

  it('rejects malformed or excluded downloaded snapshots before writing any local database rows', async () => {
    await seedLocalWorkplace(WP_ID);
    const backend = new MockCloudSyncBackend();
    const client = backend.createClient();
    const service = new WorkplaceSnapshotSyncService(client, new CloudAuthService(client));

    await service.publishLocalWorkplace(WP_ID, {
      enrollment: ENROLLMENT_A,
      disclosureAccepted: true,
      allowGatedUpload: true,
    });

    // Clean device
    await database.write(async () => {
      await database.unsafeResetDatabase();
    });

    // Corrupt downloaded snapshot with an excluded runningBalance field
    backend.corruptNextDownload = res => {
      const snap = res.snapshot as { transactions: Record<string, unknown>[] };
      snap.transactions[0] = { ...snap.transactions[0], runningBalance: 500 };
      return res;
    };

    await expect(
      service.downloadCloudWorkplace(WP_ID, { enrollment: ENROLLMENT_A }),
    ).rejects.toThrow(SyncContractValidationError);

    // Database must remain completely empty!
    expect(await database.get<Workplace>('workplaces').query().fetch()).toHaveLength(0);
    expect(await database.get<Account>('accounts').query().fetch()).toHaveLength(0);
    expect(rebuildAllAccountBalancesAfterImport).not.toHaveBeenCalled();

    // Corrupt downloaded snapshot with an excluded email inbox record
    backend.corruptNextDownload = res => {
      const snap = res.snapshot as { transactionInboxRecords: Record<string, unknown>[] };
      snap.transactionInboxRecords = [
        { ...snap.transactionInboxRecords[0], id: 'inb-bad-email', channel: 'email' },
      ];
      return res;
    };
    await expect(
      service.downloadCloudWorkplace(WP_ID, { enrollment: ENROLLMENT_A }),
    ).rejects.toThrow(SyncContractValidationError);
    expect(await database.get<Workplace>('workplaces').query().fetch()).toHaveLength(0);
  });

  it('denies wrong-User, wrong-Device, and unsupported contract version access', async () => {
    await seedLocalWorkplace(WP_ID);
    const backend = new MockCloudSyncBackend();
    const client = backend.createClient();
    const service = new WorkplaceSnapshotSyncService(client, new CloudAuthService(client));

    await service.publishLocalWorkplace(WP_ID, {
      enrollment: ENROLLMENT_A,
      disclosureAccepted: true,
      allowGatedUpload: true,
    });

    // Clean device
    await database.write(async () => {
      await database.unsafeResetDatabase();
    });

    // Wrong User (User B with their own enrolled Device B) cannot download User A's Workplace
    backend.activeUserId = USER_B;
    await expect(
      service.downloadCloudWorkplace(WP_ID, { enrollment: ENROLLMENT_B }),
    ).rejects.toThrow(SyncAccessDeniedError);

    // Wrong Device (User B spoofing User A's Device A) is denied with SyncDeviceNotEnrolledError
    await expect(
      service.downloadCloudWorkplace(WP_ID, { enrollment: ENROLLMENT_A }),
    ).rejects.toThrow(SyncDeviceNotEnrolledError);

    // Unsupported contract version rejected
    backend.activeUserId = USER_A;
    const unsupportedClient = {
      auth: {
        getSession: jest.fn(async () => ({ data: { session: { user: { id: USER_A } } }, error: null })),
      },
      rpc: jest.fn(async () => ({ data: null, error: { message: 'CONTRACT_VERSION_UNSUPPORTED' } })),
    } as unknown as SupabaseClient;
    const unsupportedService = new WorkplaceSnapshotSyncService(
      unsupportedClient,
      new CloudAuthService(unsupportedClient),
    );
    await expect(
      unsupportedService.downloadCloudWorkplace(WP_ID, { enrollment: ENROLLMENT_A }),
    ).rejects.toThrow(SyncContractVersionUnsupportedError);
  });

  it('enforces the PR 9 upload gate and first-upload plaintext disclosure requirement', async () => {
    await seedLocalWorkplace(WP_ID);
    const backend = new MockCloudSyncBackend();
    const client = backend.createClient();
    const service = new WorkplaceSnapshotSyncService(client, new CloudAuthService(client));

    // Real-user upload is gated by default until PR 9 updates PRIVACY.MD
    await expect(
      service.publishLocalWorkplace(WP_ID, {
        enrollment: ENROLLMENT_A,
        disclosureAccepted: true,
      }),
    ).rejects.toThrow(SyncUploadGatedError);
    expect(backend.rpc).not.toHaveBeenCalled();

    // Even when gate override is enabled, plaintext disclosure acknowledgement is required
    await expect(
      service.publishLocalWorkplace(WP_ID, {
        enrollment: ENROLLMENT_A,
        allowGatedUpload: true,
      }),
    ).rejects.toThrow(SyncDisclosureRequiredError);
    expect(backend.rpc).not.toHaveBeenCalled();
  });

  it('maps INCOMPLETE_PUBLISH_SNAPSHOT server errors to SyncIncompleteSnapshotError', async () => {
    await seedLocalWorkplace(WP_ID);
    const incompleteClient = {
      auth: {
        getSession: jest.fn(async () => ({ data: { session: { user: { id: USER_A } } }, error: null })),
      },
      rpc: jest.fn(async (name: string) => {
        if (name === 'begin_workplace_publish') {
          return {
            data: {
              contractVersion: SYNC_CONTRACT_VERSION,
              sessionId: '99999999-9999-4999-8999-000000000001',
              status: 'staging',
              workplaceId: WP_ID,
            },
            error: null,
          };
        }
        if (name === 'upload_workplace_publish_chunk') {
          return {
            data: {
              contractVersion: SYNC_CONTRACT_VERSION,
              sessionId: '99999999-9999-4999-8999-000000000001',
              status: 'staging',
              chunkIndex: 0,
              recordCount: 1,
            },
            error: null,
          };
        }
        return { data: null, error: { message: 'INCOMPLETE_PUBLISH_SNAPSHOT' } };
      }),
    } as unknown as SupabaseClient;

    const service = new WorkplaceSnapshotSyncService(
      incompleteClient,
      new CloudAuthService(incompleteClient),
    );
    await expect(
      service.publishLocalWorkplace(WP_ID, {
        enrollment: ENROLLMENT_A,
        disclosureAccepted: true,
        allowGatedUpload: true,
      }),
    ).rejects.toThrow(SyncIncompleteSnapshotError);
  });

  it('prunes pre-publish outbox actions while keeping edits made after snapshot capture pending', async () => {
    await seedLocalWorkplace(WP_ID);
    const preActionId = parseSyncActionId('018f7c20-0001-7000-8000-000000000001');
    const postActionId = parseSyncActionId('018f7c20-0002-7000-8000-000000000002');
    await syncOutboxRepository.enqueue({
      workplaceId: WP_ID,
      actionId: preActionId,
      kind: 'workplace.update',
      primaryAggregateKey: formatSyncAggregateKey('workplace', WP_ID),
      payload: { workplace: { id: WP_ID } },
    });

    const backend = new MockCloudSyncBackend();
    const originalRpc = backend.rpc;
    backend.rpc = jest.fn(async (name: string, args: Record<string, unknown> = {}) => {
      if (name === 'begin_workplace_publish') {
        // Simulate a local edit queued after snapshot capture while upload is in flight
        await syncOutboxRepository.enqueue({
          workplaceId: WP_ID,
          actionId: postActionId,
          kind: 'workplace.update',
          primaryAggregateKey: formatSyncAggregateKey('workplace', WP_ID),
          payload: { workplace: { id: WP_ID, name: 'Renamed during upload' } },
        });
      }
      return originalRpc(name, args);
    });

    const client = backend.createClient();
    const service = new WorkplaceSnapshotSyncService(client, new CloudAuthService(client));

    await service.publishLocalWorkplace(WP_ID, {
      enrollment: ENROLLMENT_A,
      disclosureAccepted: true,
      allowGatedUpload: true,
    });

    const remaining = await database
      .get<SyncOutboxAction>('sync_outbox_actions')
      .query()
      .fetch();
    expect(remaining.map(row => row.actionId)).toEqual([postActionId]);
  });
});
