import {
  decodeSyncRecord,
  decodeSyncRecordPayload,
  encodeSyncRecordPayload,
} from '../recordCodec';
import { SYNC_RECORD_ENTITY_TYPES, type SyncRecordEntityType } from '../keys';
import type { SyncRecordPayloadMap } from '../records';
import {
  AccountSubtype,
  AccountType,
  JournalDisplayType,
  JournalStatus,
  PlannedPaymentInterval,
  PlannedPaymentStatus,
  TransactionType,
} from '@/src/types/enums';
import {
  asAccountId,
  asBudgetId,
  asJournalId,
  asOpenItemId,
  asPersonAccountId,
  asPersonId,
  asPlannedPaymentId,
  asSettlementAllocationId,
  asTransactionId,
  asWorkplaceId,
} from '@/src/types/ids';

const workplaceId = asWorkplaceId('44444444-4444-4444-8444-444444444444');

function samplePayloads(): { [E in SyncRecordEntityType]: SyncRecordPayloadMap[E] } {
  return {
    workplace: {
      id: workplaceId,
      name: 'Books',
      icon: 'briefcase',
      defaultCurrencyCode: 'INR',
      createdAt: 100,
      updatedAt: 100,
    },
    workplace_settings: {
      workplaceId,
      autoSettlePeopleBalances: true,
      automaticTransactionCapture: null,
      openCaptureMerchants: [],
      captureDescriptionDefaults: {},
      captureCategoryDefaults: [],
      dismissedPatternIds: [],
      accountMatcherSuppressions: [],
      safeToSpendDays: 14,
    },
    account: {
      id: asAccountId('acc-bank'),
      workplaceId,
      name: 'Main Bank',
      accountType: AccountType.ASSET,
      accountSubtype: AccountSubtype.BANK_CHECKING,
      currencyCode: 'INR',
      parentAccountId: null,
      description: null,
      icon: null,
      color: null,
      orderNum: 1,
      reconciledAt: null,
      archivedAt: null,
      createdAt: 100,
      updatedAt: 100,
      deletedAt: null,
      metadata: null,
    },
    account_matcher: {
      id: 'matcher-1',
      workplaceId,
      accountId: asAccountId('acc-bank'),
      definitionJson: '{}',
      conditionsKey: 'sender:hdfc',
      isEnabled: true,
      provenance: 'user',
      createdAt: 100,
      updatedAt: 100,
    },
    budget: {
      id: asBudgetId('budget-1'),
      workplaceId,
      name: 'Living',
      amount: 1000,
      currencyCode: 'INR',
      startMonth: '2026-12',
      intervalType: 'MONTHLY',
      intervalN: 1,
      startDate: 100,
      recurrenceDay: 1,
      recurrenceMonth: null,
      active: true,
      assetAccountIds: [asAccountId('acc-bank')],
      scopes: [
        { id: 'scope-1', accountId: asAccountId('acc-bank'), createdAt: 100, updatedAt: 100 },
      ],
      createdAt: 100,
      updatedAt: 100,
    },
    planned_payment: {
      id: asPlannedPaymentId('plan-1'),
      workplaceId,
      name: 'Rent',
      description: null,
      amount: 15000,
      currencyCode: 'INR',
      fxMode: 'fixed',
      destinationAmount: 15000,
      fromAccountId: asAccountId('acc-bank'),
      toAccountId: null,
      intervalN: 1,
      intervalType: PlannedPaymentInterval.MONTHLY,
      startDate: 100,
      endDate: null,
      nextOccurrence: 200,
      status: PlannedPaymentStatus.ACTIVE,
      isAutoPost: true,
      recurrenceDay: 5,
      recurrenceMonth: null,
      createdAt: 100,
      updatedAt: 100,
      deletedAt: null,
    },
    journal: {
      id: asJournalId('journal-1'),
      workplaceId,
      journalDate: 100,
      description: 'Coffee',
      notes: null,
      currencyCode: 'INR',
      status: JournalStatus.POSTED,
      originalJournalId: null,
      reversingJournalId: null,
      plannedPaymentId: null,
      totalAmount: 50,
      transactionCount: 1,
      displayType: JournalDisplayType.EXPENSE,
      createdAt: 100,
      updatedAt: 100,
      deletedAt: null,
      transactions: [
        {
          id: asTransactionId('txn-1'),
          accountId: asAccountId('acc-bank'),
          amount: 50,
          transactionType: TransactionType.DEBIT,
          currencyCode: 'INR',
          transactionDate: 100,
          notes: null,
          exchangeRate: null,
          createdAt: 100,
          updatedAt: 100,
          deletedAt: null,
        },
      ],
      metadata: null,
    },
    person: {
      id: asPersonId('person-1'),
      workplaceId,
      name: 'Alex',
      notes: null,
      icon: null,
      color: null,
      defaultCurrencyCode: 'INR',
      paymentHandle: null,
      phone: null,
      email: null,
      isPinned: null,
      archivedAt: null,
      createdAt: 100,
      updatedAt: 100,
      deletedAt: null,
    },
    person_account: {
      id: asPersonAccountId('person-account-1'),
      workplaceId,
      personId: asPersonId('person-1'),
      accountId: asAccountId('acc-bank'),
      createdAt: 100,
      updatedAt: 100,
      deletedAt: null,
    },
    open_item: {
      id: asOpenItemId('open-item-1'),
      workplaceId,
      personId: asPersonId('person-1'),
      originatingJournalId: asJournalId('journal-1'),
      accountId: asAccountId('acc-bank'),
      direction: 'receivable',
      originalAmount: 500,
      currencyCode: 'INR',
      createdAt: 100,
      updatedAt: 100,
      deletedAt: null,
    },
    settlement_allocation: {
      id: asSettlementAllocationId('settlement-1'),
      workplaceId,
      personId: asPersonId('person-1'),
      openItemId: asOpenItemId('open-item-1'),
      settlementJournalId: asJournalId('journal-1'),
      accountId: asAccountId('acc-bank'),
      allocationKind: 'repayment',
      amount: 250,
      isActive: true,
      createdAt: 100,
      updatedAt: 100,
      deletedAt: null,
    },
    audit_log: {
      id: 'audit-1',
      workplaceId,
      entityType: 'account',
      entityId: 'acc-bank',
      action: 'CREATE',
      changes: '{}',
      timestamp: 100,
      createdAt: 100,
      source: null,
      eventType: null,
      correlationId: null,
    },
  };
}

test('encodes and decodes all 11 supported sync record types', () => {
  const samples = samplePayloads();
  const coveredTypes = new Set<SyncRecordEntityType>();

  for (const entityType of SYNC_RECORD_ENTITY_TYPES) {
    coveredTypes.add(entityType);
    const payload = samples[entityType];
    const encoded = encodeSyncRecordPayload(entityType, payload);
    // Encode no longer rebuilds via field tables; local extras are not stripped.
    expect(encoded).toEqual(payload);

    const decodedPayload = decodeSyncRecordPayload(entityType, encoded);
    expect(decodedPayload).toEqual(payload);

    const entityId =
      entityType === 'workplace_settings'
        ? workplaceId
        : String((payload as { id: string }).id);
    const decodedRecord = decodeSyncRecord({
      recordKey: `${entityType}:${entityId}`,
      revision: 3,
      serverSeq: 9,
      deleted: false,
      payload: encoded,
    });
    expect(decodedRecord).toEqual({
      entityType,
      recordKey: `${entityType}:${entityId}`,
      revision: 3,
      serverSeq: 9,
      deleted: false,
      payload,
    });
  }

  expect([...coveredTypes].sort()).toEqual([...SYNC_RECORD_ENTITY_TYPES].sort());
  expect(coveredTypes.has('inbox_record' as SyncRecordEntityType)).toBe(false);
});

test('rejects mismatched recordKey vs payload id and non-deleted null payloads', () => {
  expect(() =>
    decodeSyncRecord({
      recordKey: 'account:different-id',
      revision: 1,
      serverSeq: 1,
      deleted: false,
      payload: samplePayloads().account,
    }),
  ).toThrow(/record key does not match payload id/);

  expect(() =>
    decodeSyncRecord({
      recordKey: `workplace:${workplaceId}`,
      revision: 1,
      serverSeq: 1,
      deleted: false,
      payload: null,
    }),
  ).toThrow();
});

test('accepts deleted tombstones with null payloads across deletable record types', () => {
  for (const recordKey of [
    'account_matcher:matcher-1',
    'budget:budget-1',
    'journal:journal-1',
    'person:person-1',
    'person_account:person-account-1',
    'open_item:open-item-1',
    'settlement_allocation:settlement-1',
  ]) {
    const decoded = decodeSyncRecord({
      recordKey,
      revision: 2,
      serverSeq: 4,
      deleted: true,
      payload: null,
    });
    expect(decoded.deleted).toBe(true);
    expect(decoded.payload).toBeNull();
  }
});

test('scrubs private SMS/email metadata and hashes legacy SMS fingerprints in journals and audits', () => {
  const baseJournal = samplePayloads().journal;
  const scrubbedJournal = encodeSyncRecordPayload('journal', {
    ...baseJournal,
    metadata: {
      id: 'jmeta-scrub',
      importSource: 'email',
      originalSmsId: 'sms-raw-1',
      metadataJson: JSON.stringify({
        rawSmsBody: 'Spent INR 500 at Bistro',
        smsSender: 'HDFCBK',
        emailBody: 'Receipt email body',
        smsFingerprint: 'legacy-plain-fingerprint',
        transactionCapture: {
          sources: [
            { channel: 'email', rawBody: 'drop me' },
            {
              channel: 'sms',
              rawBody: 'strip me',
              fingerprint: 'legacy-source-fp',
              merchant: 'Bistro',
            },
          ],
        },
        safeTag: 'kept',
      }),
      referenceNumber: 'UTR-99',
      captureReviewState: 'reviewed',
      hasHistoricalSmsEvidence: true,
      createdAt: 1,
      updatedAt: 2,
    },
  });

  expect(scrubbedJournal.metadata?.importSource).toBeNull();
  const parsedMeta = JSON.parse(scrubbedJournal.metadata?.metadataJson ?? '{}');
  expect(parsedMeta.rawSmsBody).toBeUndefined();
  expect(parsedMeta.smsSender).toBeUndefined();
  expect(parsedMeta.emailBody).toBeUndefined();
  expect(parsedMeta.safeTag).toBe('kept');
  expect(parsedMeta.smsFingerprint).not.toBe('legacy-plain-fingerprint');
  expect(parsedMeta.transactionCapture.sources).toHaveLength(1);
  expect(parsedMeta.transactionCapture.sources[0].channel).toBe('sms');
  expect(parsedMeta.transactionCapture.sources[0].rawBody).toBeUndefined();
  expect(parsedMeta.transactionCapture.sources[0].fingerprint).not.toBe('legacy-source-fp');

  const auditPayload = encodeSyncRecordPayload('audit_log', {
    id: 'audit-1',
    workplaceId,
    entityType: 'journal',
    entityId: 'journal-1',
    action: 'UPDATE',
    changes: JSON.stringify({
      before: { rawSmsBody: 'private sms', emailBody: 'private email' },
      after: { notes: 'kept' },
      importSource: 'email',
    }),
    timestamp: 1,
    createdAt: 1,
    source: null,
    eventType: 'journal.updated',
    correlationId: null,
  });

  expect(JSON.parse(auditPayload.changes)).toEqual({
    before: {},
    after: { notes: 'kept' },
    importSource: null,
  });
});
