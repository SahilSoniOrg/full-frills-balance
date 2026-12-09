import { formatRecordKey } from '@/src/domain/sync/keys';
import type { SyncRecord } from '@/src/domain/sync/recordCodec';
import { SyncRecordPayloadMap } from '@/src/domain/sync/records';
import { AccountType, JournalDisplayType, JournalStatus, TransactionType } from '@/src/types/enums';
import { asAccountId, asJournalId, asTransactionId, asWorkplaceId } from '@/src/types/ids';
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
