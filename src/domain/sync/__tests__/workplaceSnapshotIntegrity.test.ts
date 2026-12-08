import { goldenWorkplaceSnapshotFixture } from '@/src/testing/syncFixtures';
import {
  asAccountId,
  asJournalId,
  asOpenItemId,
  asPersonId,
  asPlannedPaymentId,
  asWorkplaceId,
} from '@/src/types/ids';
import {
  validateSyncSnapshotIntegrity,
  type SyncWorkplaceSnapshot,
} from '../workplaceSnapshotIntegrity';
import type { SyncRecord } from '../recordCodec';

const workplaceId = asWorkplaceId('44444444-4444-4444-8444-444444444444');

function replaceRecord<E extends SyncRecord['entityType']>(
  snapshot: SyncWorkplaceSnapshot,
  recordKey: string,
  updater: (
    record: Extract<SyncRecord, { entityType: E }>,
  ) => Extract<SyncRecord, { entityType: E }>,
): SyncWorkplaceSnapshot {
  return {
    ...snapshot,
    records: snapshot.records.map(record =>
      record.recordKey === recordKey
        ? updater(record as Extract<SyncRecord, { entityType: E }>)
        : record,
    ),
  };
}

test('accepts the full 12-record-type golden workplace snapshot', () => {
  const golden = goldenWorkplaceSnapshotFixture(workplaceId);
  expect(() => validateSyncSnapshotIntegrity(golden)).not.toThrow();
});

test('rejects duplicate record keys, wrong workplaceId, and duplicate audit event IDs', () => {
  const golden = goldenWorkplaceSnapshotFixture(workplaceId);

  expect(() =>
    validateSyncSnapshotIntegrity({
      ...golden,
      records: [...golden.records, golden.records[0]],
    }),
  ).toThrow(/Duplicate record key/);

  const wrongWorkplace = replaceRecord<'person'>(golden, 'person:person-1', record => ({
    ...record,
    payload: {
      ...record.payload!,
      workplaceId: asWorkplaceId('99999999-9999-4999-8999-999999999999'),
    },
  }));
  expect(() => validateSyncSnapshotIntegrity(wrongWorkplace)).toThrow(
    /belongs to a different workplace/,
  );

  expect(() =>
    validateSyncSnapshotIntegrity({
      ...golden,
      auditEvents: [...golden.auditEvents, golden.auditEvents[0]],
    }),
  ).toThrow(/Duplicate audit events id/);
});

test('rejects dangling references on accounts, account matchers, budgets, and planned payments', () => {
  const golden = goldenWorkplaceSnapshotFixture(workplaceId);

  const badAccountParent = replaceRecord<'account'>(golden, 'account:acc-coffee', record => ({
    ...record,
    payload: { ...record.payload!, parentAccountId: asAccountId('acc-missing') },
  }));
  expect(() => validateSyncSnapshotIntegrity(badAccountParent)).toThrow(/parentAccountId/);

  const badPayFrom = replaceRecord<'account'>(golden, 'account:acc-card', record => ({
    ...record,
    payload: {
      ...record.payload!,
      metadata: { ...record.payload!.metadata!, payFromAccountId: asAccountId('acc-missing') },
    },
  }));
  expect(() => validateSyncSnapshotIntegrity(badPayFrom)).toThrow(/payFromAccountId/);

  const badMatcher = replaceRecord<'account_matcher'>(
    golden,
    'account_matcher:matcher-1',
    record => ({
      ...record,
      payload: { ...record.payload!, accountId: asAccountId('acc-missing') },
    }),
  );
  expect(() => validateSyncSnapshotIntegrity(badMatcher)).toThrow(/Account matcher/);

  const badBudgetScope = replaceRecord<'budget'>(golden, 'budget:budget-1', record => ({
    ...record,
    payload: {
      ...record.payload!,
      scopes: [{ ...record.payload!.scopes[0], accountId: asAccountId('acc-missing') }],
    },
  }));
  expect(() => validateSyncSnapshotIntegrity(badBudgetScope)).toThrow(/Budget scope/);

  const badBudgetAsset = replaceRecord<'budget'>(golden, 'budget:budget-1', record => ({
    ...record,
    payload: { ...record.payload!, assetAccountIds: [asAccountId('acc-missing')] },
  }));
  expect(() => validateSyncSnapshotIntegrity(badBudgetAsset)).toThrow(/assetAccountIds/);

  const badPlan = replaceRecord<'planned_payment'>(golden, 'planned_payment:plan-1', record => ({
    ...record,
    payload: { ...record.payload!, fromAccountId: asAccountId('acc-missing') },
  }));
  expect(() => validateSyncSnapshotIntegrity(badPlan)).toThrow(/fromAccountId/);
});

test('rejects broken journal references, unpaired reversals, and unbalanced posted journals', () => {
  const golden = goldenWorkplaceSnapshotFixture(workplaceId);

  const badPlannedPaymentRef = replaceRecord<'journal'>(
    golden,
    'journal:journal-posted',
    record => ({
      ...record,
      payload: { ...record.payload!, plannedPaymentId: asPlannedPaymentId('plan-missing') },
    }),
  );
  expect(() => validateSyncSnapshotIntegrity(badPlannedPaymentRef)).toThrow(/plannedPaymentId/);

  const unpairedReversal = replaceRecord<'journal'>(
    golden,
    'journal:journal-settlement',
    record => ({
      ...record,
      payload: { ...record.payload!, originalJournalId: asJournalId('journal-posted') },
    }),
  );
  expect(() => validateSyncSnapshotIntegrity(unpairedReversal)).toThrow(/is not paired/);

  const unbalanced = replaceRecord<'journal'>(golden, 'journal:journal-posted', record => ({
    ...record,
    payload: {
      ...record.payload!,
      transactions: record.payload!.transactions.map((tx, idx) =>
        idx === 1 ? { ...tx, amount: 400 } : tx,
      ),
    },
  }));
  expect(() => validateSyncSnapshotIntegrity(unbalanced)).toThrow(/Unbalanced POSTED journal/);
});

test('rejects dangling references on person accounts, open items, settlements, and inbox records', () => {
  const golden = goldenWorkplaceSnapshotFixture(workplaceId);

  const badPersonAccount = replaceRecord<'person_account'>(
    golden,
    'person_account:person-account-1',
    record => ({
      ...record,
      payload: { ...record.payload!, personId: asPersonId('person-missing') },
    }),
  );
  expect(() => validateSyncSnapshotIntegrity(badPersonAccount)).toThrow(/Person account/);

  const badOpenItem = replaceRecord<'open_item'>(golden, 'open_item:open-item-1', record => ({
    ...record,
    payload: { ...record.payload!, originatingJournalId: asJournalId('journal-missing') },
  }));
  expect(() => validateSyncSnapshotIntegrity(badOpenItem)).toThrow(/originatingJournalId/);

  const badSettlement = replaceRecord<'settlement_allocation'>(
    golden,
    'settlement_allocation:settlement-1',
    record => ({
      ...record,
      payload: { ...record.payload!, openItemId: asOpenItemId('open-item-missing') },
    }),
  );
  expect(() => validateSyncSnapshotIntegrity(badSettlement)).toThrow(/openItemId/);

  const badInbox = replaceRecord<'inbox_record'>(golden, 'inbox_record:inbox-1', record => ({
    ...record,
    payload: { ...record.payload!, linkedJournalId: asJournalId('journal-missing') },
  }));
  expect(() => validateSyncSnapshotIntegrity(badInbox)).toThrow(/linkedJournalId/);
});
