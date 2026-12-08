import { deviceSmsInboxRepository } from '@/src/data/repositories/DeviceSmsInboxRepository';
import { database } from '@/src/data/database/Database';
import ExpoSmsInbox from '@/modules/expo-sms-inbox';
import { AppConfig } from '@/src/constants';
import { smsSyncPipeline } from '@/src/services/sms/pipeline/smsSyncPipeline';
import { InboxProcessingStatus, JournalDisplayType, JournalStatus } from '@/src/types/enums';
import { asAccountId } from '@/src/types/ids';
import { loadCaptureContext } from '@/src/services/transaction-intelligence/captureContext';
import { compileAccountMatcher } from '../recognition/accountMatcherEvaluator';
import type { AccountMatcherRecord } from '@/src/types/accountMatcher';
import { journalPersistenceService } from '@/src/services/journal/JournalPersistenceService';
import {
  stageModelWrite,
  type AccountingWriteSession,
} from '@/src/data/repositories/AccountingWriteSession';
import type Journal from '@/src/data/models/Journal';
import type { JournalPersistenceResult } from '@/src/data/repositories/journal/journalPersistenceTypes';
import type { Model } from '@nozbe/watermelondb';

jest.mock('react-native/Libraries/Utilities/Platform', () => ({
  __esModule: true,
  default: {
    OS: 'android',
    Version: '30',
    select: jest.fn(obj => obj.android || obj.default),
    constants: {
      getConstants: () => ({
        isTesting: true,
        osVersion: '30',
        systemName: 'Android',
      }),
    },
    isPad: false,
    isTVOS: false,
  },
}));

jest.mock('react-native/Libraries/PermissionsAndroid/PermissionsAndroid', () => ({
  __esModule: true,
  default: {
    check: jest.fn().mockResolvedValue(true),
    request: jest.fn().mockResolvedValue('granted'),
    RESULTS: {
      GRANTED: 'granted',
    },
    PERMISSIONS: {
      READ_SMS: 'android.permission.READ_SMS',
    },
  },
}));

jest.mock('@/modules/expo-sms-inbox', () => ({
  __esModule: true,
  default: {
    getSmsInbox: jest.fn(),
  },
}));

jest.mock('@/src/data/repositories/DeviceSmsInboxRepository', () => ({
  deviceSmsInboxRepository: {
    findBySourceIds: jest.fn().mockResolvedValue([]),
    findMatch: jest.fn().mockResolvedValue(null),
    stageUpsert: jest.fn(),
  },
}));

jest.mock('@/src/data/database/Database', () => {
  const adapter = { batch: jest.fn().mockResolvedValue(undefined) };
  return {
    database: {
      write: jest.fn(fn => fn()),
      batch: jest.fn(async operations => adapter.batch(operations)),
      adapter,
      get: jest.fn(),
      collections: {
        get: jest.fn(),
      },
    },
  };
});

jest.mock('@/src/services/accounts/accountMatcherContext', () => ({
  loadAccountMatcherContext: jest.fn().mockResolvedValue({ matchers: [], eligibleAccountIds: [] }),
}));

jest.mock('@/src/data/repositories/account', () => ({
  ...jest.requireActual('@/src/data/repositories/account'),
  accountQueryRepository: {
    find: jest.fn().mockImplementation(async (_workplaceId: string, id: string) => ({
      id,
      name: `Account ${id}`,
    })),
    findAllByIds: jest
      .fn()
      .mockImplementation(async (_workplaceId: string, ids: string[]) =>
        ids.map(id => ({ id, name: `Account ${id}`, currencyCode: 'INR' })),
      ),
  },
}));

jest.mock('@/src/services/transaction-intelligence/captureContext', () => ({
  loadCaptureContext: jest.fn(),
}));
jest.mock('@/src/data/repositories/journal/captureSourceLinkStaging', () => ({
  stageLinkedCaptureSource: jest.fn().mockResolvedValue(undefined),
}));
// Batching tests assert write/batch packing, not planned-payment matching. Settlement
// loads planned_payments via repositories; keep it a passthrough so the mock DB stays thin.
jest.mock('@/src/services/planned-payment/evidenceDrivenObservationSettlement', () => {
  const actual = jest.requireActual(
    '@/src/services/planned-payment/evidenceDrivenObservationSettlement',
  ) as typeof import('@/src/services/planned-payment/evidenceDrivenObservationSettlement');
  return {
    ...actual,
    applyEvidenceDrivenObservationSettlement: jest.fn().mockResolvedValue({ kind: 'passthrough' }),
  };
});
jest.mock('@/src/services/analytics');
jest.mock('@/src/services/RebuildQueueService');
jest.mock('@/src/services/WorkplaceService', () => ({
  workplaceService: {
    getCurrency: jest.fn().mockResolvedValue('INR'),
  },
}));
// SmsSyncPipeline reads journal lookups from the SMS-dedup intent module, not via
// the JournalRepository facade.
jest.mock('@/src/data/repositories/journal/SmsJournalQueries', () => ({
  smsJournalQueries: {
    findJournalsByOriginalSmsIds: jest.fn().mockResolvedValue(new Map()),
    findLinkedSmsRecordsByFingerprints: jest.fn().mockResolvedValue([]),
    findJournalsByReferenceNumbers: jest.fn().mockResolvedValue(new Map()),
    findNearbyJournals: jest.fn().mockResolvedValue([]),
  },
}));
jest.mock('@/src/services/observability/logger');
jest.mock('@/src/services/sms/SmsPrivacyService', () => ({
  smsPrivacyService: { cleanupLegacyContent: jest.fn().mockResolvedValue(undefined) },
}));

function createMockAuditCollection() {
  return {
    prepareCreate: jest.fn(fn => {
      const record = {};
      fn(record);
      return record;
    }),
  };
}

function createMockCollection(rows: readonly object[] = []) {
  return {
    query: jest.fn().mockReturnValue({
      fetch: jest.fn().mockResolvedValue(rows),
    }),
    prepareCreate: jest.fn(fn => {
      const record: { _raw: Record<string, unknown> } = { _raw: {} };
      fn(record);
      return record;
    }),
  };
}

async function enableSupportedCapture() {
  const matcher: AccountMatcherRecord = {
    id: 'bank-matcher',
    accountId: asAccountId('acc-1'),
    isEnabled: true,
    eligible: true,
    definition: { version: 1, sender: { op: 'contains', value: 'BANK' } },
  };
  jest.mocked(loadCaptureContext).mockResolvedValue({
    matchers: {
      matchers: [{ ...matcher, compiled: compileAccountMatcher(matcher) }],
      eligibleAccountIds: [asAccountId('acc-1')],
    },
    sourceAccountCurrency: () => 'INR',
    isFinancialLeaf: id => id === 'acc-1',
    uncategorizedAccount: () => asAccountId('cat-1'),
    captureEnabled: true,
    captureEnabledAt: Date.now() - 10_000,
  });
}

function countBatchedOperations(calls: readonly (readonly unknown[])[]): number {
  return calls.reduce((total, call) => {
    const [first] = call;
    if (call.length === 1 && Array.isArray(first)) return total + first.length;
    return total + call.length;
  }, 0);
}

describe('SmsService Batching', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (database.get as jest.Mock).mockImplementation(() => createMockCollection());
    jest.mocked(loadCaptureContext).mockResolvedValue({
      matchers: { matchers: [], eligibleAccountIds: [] },
      sourceAccountCurrency: () => 'INR',
      isFinancialLeaf: () => true,
      uncategorizedAccount: () => asAccountId('cat-1'),
      captureEnabled: false,
    });
    jest.mocked(deviceSmsInboxRepository.stageUpsert).mockImplementation(async (session, data) => {
      stageModelWrite(session, [{ id: data.deviceInboxId } as Model]);
      return {
        id: data.deviceInboxId!,
        deviceSourceId: data.deviceSourceId,
        inputDate: data.inputDate,
      };
    });
    (ExpoSmsInbox!.getSmsInbox as jest.Mock).mockResolvedValue([]);
  });

  it('collects all operations and calls batch exactly once per chunk within a single write', async () => {
    const workplaceId = 'wp-1' as any;

    // Mock messages
    const messages = [
      { id: '1', address: 'BANK', body: 'Spent 100', date: Date.now() },
      { id: '2', address: 'BANK', body: 'Spent 200', date: Date.now() },
    ];
    (ExpoSmsInbox!.getSmsInbox as jest.Mock).mockResolvedValue(messages);

    // Mock collections
    const mockInboxCollection = {
      query: jest.fn().mockReturnValue({
        fetch: jest.fn().mockResolvedValue([]),
      }),
      prepareCreate: jest.fn(fn => {
        const obj = { workplaceId: '', deviceSmsId: '' };
        fn(obj);
        return obj;
      }),
    };
    const mockAuditCollection = createMockAuditCollection();

    (database.collections.get as jest.Mock).mockImplementation(name => {
      if (name === 'transaction_inbox_records') return mockInboxCollection;
      if (name === 'audit_logs') return mockAuditCollection;
      return null;
    });

    await smsSyncPipeline.scanInbox(
      workplaceId,
      AppConfig.pagination.smsImportScanLimit,
      undefined,
      { origin: 'arrival' },
    );

    // Verify database.write was called once
    expect(database.write).toHaveBeenCalledTimes(1);

    expect(database.batch).toHaveBeenCalledTimes(1);

    // Check that batch was called with collected ops
    const totalBatchedOps = countBatchedOperations((database.batch as jest.Mock).mock.calls);

    // Pending SMS creates Device captures without Workplace copies or consumption audit events.
    expect(totalBatchedOps).toBe(2);
    expect(mockInboxCollection.prepareCreate).not.toHaveBeenCalled();
    expect(mockAuditCollection.prepareCreate).not.toHaveBeenCalled();
  });

  it('includes ledger operations in the same batch when automatic capture posts', async () => {
    const workplaceId = 'wp-1' as any;

    const messages = [
      { id: '1', address: 'BANK', body: 'INR 100 spent on Card XX1234 at SHOP.', date: Date.now() },
    ];
    await enableSupportedCapture();
    (ExpoSmsInbox!.getSmsInbox as jest.Mock).mockResolvedValue(messages);

    const mockInboxCollection = {
      query: jest.fn().mockReturnValue({
        fetch: jest.fn().mockResolvedValue([]),
      }),
      prepareCreate: jest.fn(fn => {
        const obj = { id: 'new-inbox-record', workplaceId: '', deviceSmsId: '1' };
        fn(obj);
        return obj;
      }),
    };

    const journalResult: JournalPersistenceResult = {
      journal: {
        id: 'journal-1',
        workplaceId,
        journalDate: Date.now(),
        currencyCode: 'INR',
        status: JournalStatus.POSTED,
        totalAmount: 100,
        transactionCount: 2,
        displayType: JournalDisplayType.MIXED,
        createdAt: new Date(),
        updatedAt: new Date(),
      } as Journal,
      affectedAccountIds: new Set(),
      rebuildFromDate: Date.now(),
      status: JournalStatus.POSTED,
    };
    const mockAuditCollection = createMockAuditCollection();
    const mockJournalCollection = createMockCollection([journalResult.journal]);
    const genericCollection = createMockCollection();
    const getCollection = (name: string) => {
      if (name === 'transaction_inbox_records') return mockInboxCollection;
      if (name === 'audit_logs') return mockAuditCollection;
      if (name === 'journals') return mockJournalCollection;
      return genericCollection;
    };
    (database.collections.get as jest.Mock).mockImplementation(getCollection);
    (database.get as jest.Mock).mockImplementation(getCollection);
    jest
      .spyOn(journalPersistenceService, 'putInSession')
      .mockImplementation(
        async (session: AccountingWriteSession): Promise<JournalPersistenceResult> => {
          stageModelWrite(session, [
            { id: 'journal-op' } as Model,
            { id: 'transaction-op' } as Model,
          ]);
          return journalResult;
        },
      );

    await smsSyncPipeline.scanInbox(
      workplaceId,
      AppConfig.pagination.smsImportScanLimit,
      undefined,
      { origin: 'arrival' },
    );

    expect(database.batch).toHaveBeenCalledTimes(1);
    const totalBatchedOps = countBatchedOperations((database.batch as jest.Mock).mock.calls);

    // Inbox record + its audit entry + 2 ledger operations.
    expect(totalBatchedOps).toBeGreaterThanOrEqual(4);
    expect(database.batch).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ id: 'journal-op' }),
        expect.objectContaining({ id: 'transaction-op' }),
      ]),
    );
    expect(journalPersistenceService.putInSession).toHaveBeenCalledTimes(1);
  });

  it('rechecks the scoped inbox state inside the final write before auto-posting', async () => {
    const workplaceId = 'wp-1' as any;
    const messages = [
      { id: '1', address: 'BANK', body: 'INR 100 spent on Card XX1234 at SHOP.', date: Date.now() },
    ];
    await enableSupportedCapture();
    (ExpoSmsInbox!.getSmsInbox as jest.Mock).mockResolvedValue(messages);

    type MockInboxRecord = {
      id: string;
      workplaceId: string;
      deviceSourceId: string;
      processingStatus: InboxProcessingStatus;
      linkedJournalId: string;
      firstSeenAt: number;
      metadataJson: string;
      _raw: Record<string, unknown>;
      prepareUpdate: jest.Mock<MockInboxRecord, [(record: MockInboxRecord) => void]>;
    };
    const raw = {
      processingStatus: InboxProcessingStatus.AUTO_POSTED,
      linkedJournalId: 'journal-already-created',
      firstSeenAt: Date.now() - 1_000,
      metadataJson: '{}',
    };
    const existingRecord: MockInboxRecord = {
      id: 'existing-inbox-record',
      workplaceId,
      deviceSourceId: '1',
      get processingStatus() {
        return raw.processingStatus;
      },
      set processingStatus(value) {
        raw.processingStatus = value;
      },
      get linkedJournalId() {
        return raw.linkedJournalId;
      },
      set linkedJournalId(value) {
        raw.linkedJournalId = value;
      },
      get firstSeenAt() {
        return raw.firstSeenAt;
      },
      set firstSeenAt(value) {
        raw.firstSeenAt = value;
      },
      get metadataJson() {
        return raw.metadataJson;
      },
      set metadataJson(value) {
        raw.metadataJson = value;
      },
      _raw: raw,
      prepareUpdate: jest.fn((fn: (record: MockInboxRecord) => void): MockInboxRecord => {
        fn(existingRecord);
        return existingRecord;
      }),
    };
    const inWriterFetch = jest.fn().mockResolvedValue([existingRecord]);
    const mockInboxCollection = {
      query: jest.fn().mockReturnValue({ fetch: inWriterFetch }),
      prepareCreate: jest.fn(),
    };
    const mockAuditCollection = createMockAuditCollection();
    const mockJournalCollection = createMockCollection([
      {
        id: 'journal-already-created',
        workplaceId,
        journalDate: Date.now(),
        currencyCode: 'INR',
        status: JournalStatus.POSTED,
        totalAmount: 100,
        transactionCount: 2,
        displayType: JournalDisplayType.MIXED,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);
    const genericCollection = createMockCollection();
    const getCollection = (name: string) => {
      if (name === 'transaction_inbox_records') return mockInboxCollection;
      if (name === 'audit_logs') return mockAuditCollection;
      if (name === 'journals') return mockJournalCollection;
      return genericCollection;
    };

    (database.collections.get as jest.Mock).mockImplementation(getCollection);
    (database.get as jest.Mock).mockImplementation(getCollection);

    await smsSyncPipeline.scanInbox(
      workplaceId,
      AppConfig.pagination.smsImportScanLimit,
      undefined,
      { origin: 'arrival' },
    );

    expect(database.write).toHaveBeenCalledTimes(1);
    // Both reads happen inside the writer: the scoped inbox lookup, then the stage re-read.
    expect(inWriterFetch).toHaveBeenCalledTimes(2);
    expect(jest.mocked(database.write).mock.invocationCallOrder[0]).toBeLessThan(
      inWriterFetch.mock.invocationCallOrder[0],
    );
    expect(inWriterFetch.mock.invocationCallOrder[1]).toBeLessThan(
      jest.mocked(database.batch).mock.invocationCallOrder[0],
    );
    expect(journalPersistenceService.putInSession).not.toHaveBeenCalled();
    expect(mockInboxCollection.prepareCreate).not.toHaveBeenCalled();
    expect(existingRecord.prepareUpdate).toHaveBeenCalledTimes(1);
    expect(existingRecord.processingStatus).toBe(InboxProcessingStatus.AUTO_POSTED);
    expect(existingRecord.linkedJournalId).toBe('journal-already-created');
  });
});
