import {
  decodeSyncRecord,
  decodeSyncRecordPayload,
  encodeSyncAuditEvent,
  encodeSyncRecordPayload,
} from '../recordCodec';
import { SYNC_RECORD_ENTITY_TYPES, type SyncRecordEntityType } from '../keys';
import {
  goldenWorkplaceSnapshotFixture,
  inboxRecordPayload,
  journalPayload,
} from '@/src/testing/syncFixtures';
import { asWorkplaceId } from '@/src/types/ids';

const workplaceId = asWorkplaceId('44444444-4444-4444-8444-444444444444');

test('encodes and decodes all 12 supported sync record types cleanly', () => {
  const golden = goldenWorkplaceSnapshotFixture(workplaceId);
  const coveredTypes = new Set<SyncRecordEntityType>();

  for (const record of golden.records) {
    coveredTypes.add(record.entityType);
    const encoded = encodeSyncRecordPayload(record.entityType, {
      ...(record.payload as object),
      unexpectedLocalField: 'must-be-omitted',
    });
    expect(Object.prototype.hasOwnProperty.call(encoded, 'unexpectedLocalField')).toBe(false);

    const decodedPayload = decodeSyncRecordPayload(record.entityType, encoded);
    expect(decodedPayload).toEqual(record.payload);

    const decodedRecord = decodeSyncRecord({
      recordKey: record.recordKey,
      revision: 3,
      serverSeq: 9,
      deleted: false,
      payload: encoded,
    });
    expect(decodedRecord).toEqual({
      entityType: record.entityType,
      recordKey: record.recordKey,
      revision: 3,
      serverSeq: 9,
      deleted: false,
      payload: record.payload,
    });
  }

  expect([...coveredTypes].sort()).toEqual([...SYNC_RECORD_ENTITY_TYPES].sort());
});

test('rejects mismatched recordKey vs payload id and non-deleted null payloads', () => {
  expect(() =>
    decodeSyncRecord({
      recordKey: 'account:different-id',
      revision: 1,
      serverSeq: 1,
      deleted: false,
      payload: goldenWorkplaceSnapshotFixture(workplaceId).records.find(
        r => r.recordKey === 'account:acc-bank',
      )?.payload,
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
    'inbox_record:inbox-1',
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

test('scrubs private SMS/email metadata and hashes legacy SMS fingerprints in journals, inbox records, and audits', () => {
  const scrubbedJournal = encodeSyncRecordPayload('journal', {
    ...journalPayload('Dinner', 'journal-scrub', workplaceId),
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

  const scrubbedInbox = encodeSyncRecordPayload('inbox_record', {
    ...inboxRecordPayload('inbox-scrub', workplaceId, null, 'sms'),
    metadataJson: JSON.stringify({
      rawSmsBody: 'secret sms text',
      sender: 'HDFCBK',
      merchantCategory: 'dining',
    }),
  });
  const parsedInboxMeta = JSON.parse(scrubbedInbox.metadataJson ?? '{}');
  expect(parsedInboxMeta.rawSmsBody).toBeUndefined();
  expect(parsedInboxMeta.merchantCategory).toBe('dining');

  // Email-channel inbox records must be rejected by the sync codec.
  expect(() =>
    encodeSyncRecordPayload('inbox_record', {
      ...inboxRecordPayload('inbox-email', workplaceId, null, 'sms'),
      channel: 'email',
    }),
  ).toThrow();

  const auditEvent = encodeSyncAuditEvent({
    id: 'audit-1',
    payload: {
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
    },
  });

  expect(JSON.parse(auditEvent.payload.changes)).toEqual({
    before: {},
    after: { notes: 'kept' },
    importSource: null,
  });
});
