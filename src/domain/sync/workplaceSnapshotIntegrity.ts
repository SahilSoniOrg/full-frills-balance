import { evaluateJournalBalance } from '@/src/domain/accounting/journalBalanceEvaluator';
import { getCurrencyPrecision } from '@/src/domain/money/currencyPrecision';
import { JournalStatus } from '@/src/types/enums';
import { splitRecordKey, type SyncAuditEventPayload, type SyncRecordEntityType } from './keys';
import type { SyncRecord } from './recordCodec';
import { SyncContractValidationError } from './wire';

export interface SyncWorkplaceSnapshot {
  records: readonly SyncRecord[];
  auditEvents: readonly SyncAuditEventPayload[];
}

function fail(message: string): never {
  throw new SyncContractValidationError(message);
}

type SyncRecordOf<E extends SyncRecordEntityType> = Extract<SyncRecord, { entityType: E }>;

function collectRecords<E extends SyncRecordEntityType>(
  records: readonly SyncRecord[],
  entityType: E,
): SyncRecordOf<E>[] {
  return records.filter(record => record.entityType === entityType) as SyncRecordOf<E>[];
}

function withPayload<E extends SyncRecordEntityType>(records: readonly SyncRecordOf<E>[]) {
  return records.filter(
    (record): record is SyncRecordOf<E> & { payload: NonNullable<SyncRecordOf<E>['payload']> } =>
      record.payload != null,
  );
}

function collectIds<T extends { id: string }>(records: readonly T[], label: string): Set<string> {
  const ids = new Set<string>();
  for (let index = 0; index < records.length; index++) {
    const id = records[index]?.id;
    if (id === undefined) continue;
    if (ids.has(id)) fail(`Duplicate ${label} id "${id}" in snapshot`);
    ids.add(id);
  }
  return ids;
}

function assertReference(
  ids: ReadonlySet<string>,
  referencedId: string | null | undefined,
  label: string,
): void {
  if (referencedId && !ids.has(referencedId))
    fail(`${label} references missing id "${referencedId}"`);
}

export function validateSyncSnapshotIntegrity(snapshot: SyncWorkplaceSnapshot): void {
  const seenKeys = new Set<string>();
  for (const record of snapshot.records) {
    if (seenKeys.has(record.recordKey))
      fail(`Duplicate record key "${record.recordKey}" in snapshot`);
    seenKeys.add(record.recordKey);

    const { entityId } = splitRecordKey(record.recordKey);
    if (
      record.payload &&
      'id' in record.payload &&
      typeof record.payload.id === 'string' &&
      record.payload.id !== entityId
    ) {
      fail(`Record key "${record.recordKey}" does not match payload id`);
    }
  }

  const workplaceRecords = collectRecords(snapshot.records, 'workplace');
  if (workplaceRecords.length !== 1) fail('Snapshot must contain exactly one workplace record');
  const workplace = workplaceRecords[0]?.payload;
  if (!workplace) fail('Snapshot is missing its workplace record');
  const workplaceId = workplace.id;

  for (const record of snapshot.records) {
    const payloadWorkplaceId =
      record.payload && 'workplaceId' in record.payload ? record.payload.workplaceId : undefined;
    if (payloadWorkplaceId !== undefined && payloadWorkplaceId !== workplaceId) {
      fail(`Record "${record.recordKey}" belongs to a different workplace`);
    }
  }

  const settings = collectRecords(snapshot.records, 'workplace_settings');
  if (settings.length > 1) fail('Snapshot contains duplicate workplace settings records');
  if (settings[0]?.payload?.workplaceId !== workplaceId) {
    fail('Workplace settings record does not match workplace.id');
  }

  const accounts = withPayload(collectRecords(snapshot.records, 'account'));
  const budgets = withPayload(collectRecords(snapshot.records, 'budget'));
  const plannedPayments = withPayload(collectRecords(snapshot.records, 'planned_payment'));
  const journals = withPayload(collectRecords(snapshot.records, 'journal'));
  const people = withPayload(collectRecords(snapshot.records, 'person'));
  const personAccounts = withPayload(collectRecords(snapshot.records, 'person_account'));
  const openItems = withPayload(collectRecords(snapshot.records, 'open_item'));
  const settlements = withPayload(collectRecords(snapshot.records, 'settlement_allocation'));
  const inboxRecords = withPayload(collectRecords(snapshot.records, 'inbox_record'));

  const accountIds = collectIds(
    accounts.map(record => record.payload),
    'accounts',
  );
  const plannedPaymentIds = collectIds(
    plannedPayments.map(record => record.payload),
    'planned payments',
  );
  const journalIds = collectIds(
    journals.map(record => record.payload),
    'journals',
  );
  const personIds = collectIds(
    people.map(record => record.payload),
    'people',
  );
  const openItemIds = collectIds(
    openItems.map(record => record.payload),
    'open items',
  );
  collectIds(
    accounts.flatMap(record => (record.payload.metadata ? [record.payload.metadata] : [])),
    'account metadata',
  );
  collectIds(
    budgets.flatMap(record => record.payload.scopes),
    'budget scopes',
  );
  collectIds(
    journals.flatMap(record => record.payload.transactions),
    'transactions',
  );
  collectIds(
    journals.flatMap(record => (record.payload.metadata ? [record.payload.metadata] : [])),
    'journal metadata',
  );
  collectIds(snapshot.auditEvents, 'audit events');

  const accountCurrencyById = new Map<string, string>();
  for (const account of accounts) {
    const payload = account.payload;
    accountCurrencyById.set(payload.id, payload.currencyCode);
    assertReference(accountIds, payload.parentAccountId, `Account "${payload.id}" parentAccountId`);
    assertReference(
      accountIds,
      payload.metadata?.payFromAccountId,
      `Account "${payload.id}" metadata.payFromAccountId`,
    );
  }

  for (const matcher of withPayload(collectRecords(snapshot.records, 'account_matcher'))) {
    assertReference(
      accountIds,
      matcher.payload.accountId,
      `Account matcher "${matcher.payload.id}" accountId`,
    );
  }

  for (const budget of budgets) {
    for (const accountId of budget.payload.assetAccountIds) {
      assertReference(accountIds, accountId, `Budget "${budget.payload.id}" assetAccountIds`);
    }
    for (const scope of budget.payload.scopes) {
      assertReference(accountIds, scope.accountId, `Budget scope "${scope.id}" accountId`);
    }
  }

  for (const payment of plannedPayments) {
    assertReference(
      accountIds,
      payment.payload.fromAccountId,
      `Planned payment "${payment.payload.id}" fromAccountId`,
    );
    assertReference(
      accountIds,
      payment.payload.toAccountId,
      `Planned payment "${payment.payload.id}" toAccountId`,
    );
  }

  const journalById = new Map(journals.map(record => [record.payload.id, record.payload]));
  for (const journal of journals) {
    const payload = journal.payload;
    assertReference(
      plannedPaymentIds,
      payload.plannedPaymentId,
      `Journal "${payload.id}" plannedPaymentId`,
    );
    assertReference(
      journalIds,
      payload.originalJournalId,
      `Journal "${payload.id}" originalJournalId`,
    );
    assertReference(
      journalIds,
      payload.reversingJournalId,
      `Journal "${payload.id}" reversingJournalId`,
    );

    if (payload.originalJournalId) {
      const original = journalById.get(payload.originalJournalId);
      if (original?.reversingJournalId !== payload.id) {
        fail(
          `Journal "${payload.id}" is not paired with original journal "${payload.originalJournalId}"`,
        );
      }
    }
    if (payload.reversingJournalId) {
      const reversing = journalById.get(payload.reversingJournalId);
      if (reversing?.originalJournalId !== payload.id) {
        fail(
          `Journal "${payload.id}" is not paired with reversing journal "${payload.reversingJournalId}"`,
        );
      }
    }

    for (const transaction of payload.transactions) {
      assertReference(
        accountIds,
        transaction.accountId,
        `Transaction "${transaction.id}" accountId`,
      );
    }
  }

  for (const link of personAccounts) {
    assertReference(
      personIds,
      link.payload.personId,
      `Person account "${link.payload.id}" personId`,
    );
    assertReference(
      accountIds,
      link.payload.accountId,
      `Person account "${link.payload.id}" accountId`,
    );
  }

  for (const item of openItems) {
    assertReference(personIds, item.payload.personId, `Open item "${item.payload.id}" personId`);
    assertReference(
      journalIds,
      item.payload.originatingJournalId,
      `Open item "${item.payload.id}" originatingJournalId`,
    );
    assertReference(accountIds, item.payload.accountId, `Open item "${item.payload.id}" accountId`);
  }

  for (const allocation of settlements) {
    assertReference(
      personIds,
      allocation.payload.personId,
      `Settlement "${allocation.payload.id}" personId`,
    );
    assertReference(
      openItemIds,
      allocation.payload.openItemId,
      `Settlement "${allocation.payload.id}" openItemId`,
    );
    assertReference(
      journalIds,
      allocation.payload.settlementJournalId,
      `Settlement "${allocation.payload.id}" settlementJournalId`,
    );
    assertReference(
      accountIds,
      allocation.payload.accountId,
      `Settlement "${allocation.payload.id}" accountId`,
    );
  }

  for (const inbox of inboxRecords) {
    assertReference(
      journalIds,
      inbox.payload.linkedJournalId,
      `Inbox record "${inbox.payload.id}" linkedJournalId`,
    );
    assertReference(
      journalIds,
      inbox.payload.duplicateJournalId,
      `Inbox record "${inbox.payload.id}" duplicateJournalId`,
    );
  }

  for (const journal of journals) {
    const payload = journal.payload;
    if (journal.deleted || payload.deletedAt !== null || payload.status !== JournalStatus.POSTED)
      continue;
    const activeTransactions = payload.transactions.filter(
      transaction => transaction.deletedAt === null,
    );
    const precisionByCurrency = new Map<string, number>();
    const journalCurrency = payload.currencyCode.trim().toUpperCase();
    precisionByCurrency.set(journalCurrency, getCurrencyPrecision(journalCurrency));
    for (const line of activeTransactions) {
      const currency = accountCurrencyById.get(line.accountId)?.trim().toUpperCase();
      if (currency && !precisionByCurrency.has(currency)) {
        precisionByCurrency.set(currency, getCurrencyPrecision(currency));
      }
    }
    const evaluation = evaluateJournalBalance({
      journalCurrency: payload.currencyCode,
      precisionByCurrency,
      lines: activeTransactions.map(line => ({
        id: line.id,
        accountId: line.accountId,
        accountCurrency: accountCurrencyById.get(line.accountId),
        amount: line.amount,
        exchangeRate: line.exchangeRate ?? undefined,
        transactionType: line.transactionType,
      })),
    });
    if (!evaluation.isBalanced) {
      fail(
        `Unbalanced POSTED journal "${payload.id}": ${evaluation.issues.map(issue => issue.message).join('; ')}`,
      );
    }
  }
}
