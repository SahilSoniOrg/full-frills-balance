import { formatRecordKey } from '@/src/domain/sync/keys';
import type { SyncRecord } from '@/src/domain/sync/recordCodec';
import { SyncRecordPayloadMap } from '@/src/domain/sync/records';
import {
  AccountType,
  JournalDisplayType,
  JournalStatus,
  PlannedPaymentInterval,
  PlannedPaymentStatus,
  TransactionType,
} from '@/src/types/enums';
import {
  asAccountId,
  asJournalId,
  asPlannedPaymentId,
  asTransactionId,
  asWorkplaceId,
} from '@/src/types/ids';
import {
  validateSyncSnapshot,
  batchImportDataFromSyncSnapshot,
} from '@/src/services/import/validateSyncSnapshot';

const workplaceId = asWorkplaceId('workplace-1');
function record<E extends keyof SyncRecordPayloadMap>(
  entityType: E,
  id: string,
  payload: SyncRecordPayloadMap[E],
): SyncRecord {
  return {
    entityType,
    recordKey: formatRecordKey(entityType, id),
    revision: 1,
    serverSeq: 1,
    deleted: false,
    payload,
  } as SyncRecord;
}

const snapshot = (secondAmount: number) => ({
  records: [
    record('workplace', workplaceId, {
      id: workplaceId,
      name: 'Books',
      icon: 'briefcase',
      defaultCurrencyCode: 'USD',
      createdAt: 1,
      updatedAt: 1,
    }),
    record('account', 'cash', {
      id: asAccountId('cash'),
      workplaceId,
      name: 'Cash',
      accountType: AccountType.ASSET,
      accountSubtype: null,
      currencyCode: 'USD',
      parentAccountId: null,
      description: null,
      icon: null,
      color: null,
      orderNum: null,
      reconciledAt: null,
      archivedAt: null,
      createdAt: 1,
      updatedAt: 1,
      deletedAt: null,
      metadata: null,
    }),
    record('account', 'expense', {
      id: asAccountId('expense'),
      workplaceId,
      name: 'Expense',
      accountType: AccountType.EXPENSE,
      accountSubtype: null,
      currencyCode: 'USD',
      parentAccountId: null,
      description: null,
      icon: null,
      color: null,
      orderNum: null,
      reconciledAt: null,
      archivedAt: null,
      createdAt: 1,
      updatedAt: 1,
      deletedAt: null,
      metadata: null,
    }),
    record('journal', 'journal-1', {
      id: asJournalId('journal-1'),
      workplaceId,
      journalDate: 1,
      description: null,
      notes: null,
      currencyCode: 'USD',
      status: JournalStatus.POSTED,
      originalJournalId: null,
      reversingJournalId: null,
      plannedPaymentId: null,
      totalAmount: 10,
      transactionCount: 2,
      displayType: JournalDisplayType.EXPENSE,
      createdAt: 1,
      updatedAt: 1,
      deletedAt: null,
      transactions: [
        {
          id: asTransactionId('tx-1'),
          accountId: asAccountId('expense'),
          amount: 10,
          transactionType: TransactionType.DEBIT,
          currencyCode: 'USD',
          transactionDate: 1,
          notes: null,
          exchangeRate: null,
          createdAt: 1,
          updatedAt: 1,
          deletedAt: null,
        },
        {
          id: asTransactionId('tx-2'),
          accountId: asAccountId('cash'),
          amount: secondAmount,
          transactionType: TransactionType.CREDIT,
          currencyCode: 'USD',
          transactionDate: 1,
          notes: null,
          exchangeRate: null,
          createdAt: 1,
          updatedAt: 1,
          deletedAt: null,
        },
      ],
      metadata: null,
    }),
  ],
  auditEvents: [],
});

it('maps aggregate children into canonical import rows', () => {
  const data = batchImportDataFromSyncSnapshot(snapshot(10));
  expect(data.transactions.map(transaction => transaction.journalId)).toEqual([
    'journal-1',
    'journal-1',
  ]);
  expect(data.importMetadata?.workplace?.name).toBe('Books');
});

it('rejects unbalanced posted journals while allowing cloud People rows past import-only policy', () => {
  const valid = snapshot(10);
  valid.records.push(
    record('person', 'person-1', {
      id: 'person-1' as never,
      workplaceId,
      name: 'Alex',
      notes: null,
      icon: null,
      color: null,
      defaultCurrencyCode: null,
      paymentHandle: null,
      phone: null,
      email: null,
      isPinned: null,
      archivedAt: null,
      createdAt: 1,
      updatedAt: 1,
      deletedAt: null,
    }),
  );
  expect(() => validateSyncSnapshot(valid)).not.toThrow();
  expect(() => validateSyncSnapshot(snapshot(9))).toThrow(/posted journal.*unbalanced/);
});

it('rejects records whose recordKey entity or id does not match the payload', () => {
  const idMismatch = snapshot(10);
  idMismatch.records.push(
    record('person', 'person-a', {
      id: 'same-person' as never,
      workplaceId,
      name: 'Alex',
      notes: null,
      icon: null,
      color: null,
      defaultCurrencyCode: null,
      paymentHandle: null,
      phone: null,
      email: null,
      isPinned: null,
      archivedAt: null,
      createdAt: 1,
      updatedAt: 1,
      deletedAt: null,
    }),
  );
  expect(() => validateSyncSnapshot(idMismatch)).toThrow(/record key .* does not match payload id/);

  const entityMismatch = snapshot(10);
  entityMismatch.records.push({
    ...record('person', 'person-1', {
      id: 'person-1' as never,
      workplaceId,
      name: 'Alex',
      notes: null,
      icon: null,
      color: null,
      defaultCurrencyCode: null,
      paymentHandle: null,
      phone: null,
      email: null,
      isPinned: null,
      archivedAt: null,
      createdAt: 1,
      updatedAt: 1,
      deletedAt: null,
    }),
    recordKey: formatRecordKey('account', 'person-1'),
  } as SyncRecord);
  expect(() => validateSyncSnapshot(entityMismatch)).toThrow(
    /record key .* does not match record entity/,
  );
});

it('validates People foreign keys without applying import-only People policy', () => {
  const missingPerson = snapshot(10);
  missingPerson.records.push(
    record('person_account', 'person-account-1', {
      id: 'person-account-1' as never,
      workplaceId,
      personId: 'missing-person' as never,
      accountId: asAccountId('cash'),
      createdAt: 1,
      updatedAt: 1,
      deletedAt: null,
    }),
  );
  expect(() => validateSyncSnapshot(missingPerson)).toThrow(
    /references a missing person or account/,
  );
});

it('accepts a balanced posted journal whose currency differs from its account currencies', () => {
  const fx = snapshot(10);
  const journal = fx.records.find(item => item.entityType === 'journal');
  if (!journal || journal.entityType !== 'journal' || !journal.payload) throw new Error('fixture');
  journal.payload.currencyCode = 'EUR';
  journal.payload.transactions = journal.payload.transactions.map(transaction => ({
    ...transaction,
    exchangeRate: 1,
  }));
  expect(() => validateSyncSnapshot(fx)).not.toThrow();
});

it('accepts a valid reversal pair and rejects an unpaired reversal', () => {
  const paired = snapshot(10);
  const original = paired.records.find(item => item.entityType === 'journal');
  if (!original || original.entityType !== 'journal' || !original.payload)
    throw new Error('fixture');
  const reversalPayload = {
    ...original.payload,
    id: asJournalId('journal-reversal'),
    originalJournalId: original.payload.id,
    reversingJournalId: null,
    status: JournalStatus.DRAFT,
    transactions: [],
  };
  original.payload.reversingJournalId = reversalPayload.id;
  paired.records.push(record('journal', 'journal-reversal', reversalPayload));
  expect(() => validateSyncSnapshot(paired)).not.toThrow();

  original.payload.reversingJournalId = asJournalId('missing-reversal');
  expect(() => validateSyncSnapshot(paired)).toThrow(/invalid reversal pair/);
});

test('accepts planned payment with null toAccountId', () => {
  const input = snapshot(10);
  input.records.push(
    record('planned_payment', 'pp-1', {
      id: asPlannedPaymentId('pp-1'),
      workplaceId,
      name: 'Rent',
      description: null,
      amount: 100,
      currencyCode: 'USD',
      fxMode: null,
      destinationAmount: null,
      fromAccountId: asAccountId('cash'),
      toAccountId: null,
      intervalN: 1,
      intervalType: PlannedPaymentInterval.MONTHLY,
      startDate: 1_700_000_000_000,
      endDate: null,
      nextOccurrence: 1_700_000_000_000,
      status: PlannedPaymentStatus.ACTIVE,
      isAutoPost: false,
      recurrenceDay: 1,
      recurrenceMonth: null,
      createdAt: 1,
      updatedAt: 1,
      deletedAt: null,
    }),
  );

  expect(() => validateSyncSnapshot(input)).not.toThrow();
});
