import { formatFundingAccountIds } from '@/src/domain/budget/fundingAccountIds';
import { evaluateJournalBalance } from '@/src/domain/accounting/journalBalanceEvaluator';
import { getCurrencyPrecision, normalizeCurrencyCode } from '@/src/domain/money/currencyPrecision';
import { JournalStatus } from '@/src/types/enums';
import type { BatchImportData } from '@/src/types/importContracts';
import type { SyncAuditEventPayload } from '@/src/domain/sync/keys';
import type { SyncRecord } from '@/src/domain/sync/recordCodec';
import { validateImportedData } from './validateImportedData';

export interface SyncWorkplaceSnapshot {
  records: readonly SyncRecord[];
  auditEvents: readonly SyncAuditEventPayload[];
}

export function batchImportDataFromSyncSnapshot(snapshot: SyncWorkplaceSnapshot): BatchImportData {
  const data: BatchImportData = {
    accounts: [],
    journals: [],
    transactions: [],
    budgets: [],
    budgetScopes: [],
    accountMetadata: [],
    plannedPayments: [],
    journalMetadata: [],
    accountMatchers: [],
    people: [],
    personAccounts: [],
    openItems: [],
    settlementAllocations: [],
  };
  for (const record of snapshot.records) {
    if (record.deleted || !record.payload) continue;
    switch (record.entityType) {
      case 'workplace':
        data.importMetadata = {
          workplace: {
            name: record.payload.name,
            defaultCurrencyCode: record.payload.defaultCurrencyCode,
            icon: record.payload.icon,
          },
        };
        break;
      case 'workplace_settings':
        break;
      case 'account': {
        const { metadata, ...account } = record.payload;
        data.accounts.push(account as unknown as BatchImportData['accounts'][number]);
        if (metadata)
          data.accountMetadata?.push({
            ...metadata,
            accountId: account.id,
          } as unknown as NonNullable<BatchImportData['accountMetadata']>[number]);
        break;
      }
      case 'account_matcher':
        data.accountMatchers?.push(record.payload);
        break;
      case 'budget': {
        const { scopes, assetAccountIds, ...budget } = record.payload;
        data.budgets?.push({
          ...budget,
          assetAccountIds: formatFundingAccountIds(assetAccountIds),
        } as unknown as NonNullable<BatchImportData['budgets']>[number]);
        data.budgetScopes?.push(...scopes.map(scope => ({ ...scope, budgetId: budget.id })));
        break;
      }
      case 'planned_payment':
        data.plannedPayments?.push(
          record.payload as unknown as NonNullable<BatchImportData['plannedPayments']>[number],
        );
        break;
      case 'journal': {
        const { transactions, metadata, ...journal } = record.payload;
        data.journals.push(journal as unknown as BatchImportData['journals'][number]);
        data.transactions.push(
          ...transactions.map(
            transaction =>
              ({
                ...transaction,
                journalId: journal.id,
              }) as unknown as BatchImportData['transactions'][number],
          ),
        );
        if (metadata)
          data.journalMetadata?.push({
            ...metadata,
            journalId: journal.id,
            importSource: metadata.importSource ?? '',
          } as unknown as NonNullable<BatchImportData['journalMetadata']>[number]);
        break;
      }
      case 'person':
        data.people?.push(
          record.payload as unknown as NonNullable<BatchImportData['people']>[number],
        );
        break;
      case 'person_account':
        data.personAccounts?.push(
          record.payload as unknown as NonNullable<BatchImportData['personAccounts']>[number],
        );
        break;
      case 'open_item':
        data.openItems?.push(
          record.payload as unknown as NonNullable<BatchImportData['openItems']>[number],
        );
        break;
      case 'settlement_allocation':
        data.settlementAllocations?.push(
          record.payload as unknown as NonNullable<
            BatchImportData['settlementAllocations']
          >[number],
        );
        break;
    }
  }
  return data;
}

function validatePostedBalances(data: BatchImportData): void {
  const accounts = new Map(data.accounts.map(account => [account.id, account]));
  const transactionsByJournal = new Map<string, typeof data.transactions>();
  for (const transaction of data.transactions) {
    const rows = transactionsByJournal.get(transaction.journalId) ?? [];
    rows.push(transaction);
    transactionsByJournal.set(transaction.journalId, rows);
  }
  const precisions = new Map<string, number>();
  const currencies = new Set([
    ...data.accounts.map(account => account.currencyCode),
    ...data.journals.map(journal => journal.currencyCode),
  ]);
  for (const currencyCode of currencies) {
    const normalized = normalizeCurrencyCode(currencyCode);
    if (normalized) precisions.set(normalized, getCurrencyPrecision(normalized));
  }
  for (const journal of data.journals) {
    if (journal.deletedAt != null || journal.status !== JournalStatus.POSTED) continue;
    const lines = (transactionsByJournal.get(journal.id) ?? [])
      .filter(transaction => transaction.deletedAt == null)
      .flatMap(transaction => {
        const account = accounts.get(transaction.accountId);
        return account
          ? [
              {
                id: transaction.id,
                accountId: transaction.accountId,
                accountCurrency: account.currencyCode,
                amount: transaction.amount,
                exchangeRate: transaction.exchangeRate,
                transactionType: transaction.transactionType as never,
              },
            ]
          : [];
      });
    const evaluation = evaluateJournalBalance({
      lines,
      journalCurrency: journal.currencyCode,
      precisionByCurrency: precisions,
    });
    if (!evaluation.isBalanced) {
      throw new Error(
        `Sync snapshot validation failed: posted journal "${journal.id}" is unbalanced`,
      );
    }
  }
}

function validatePeopleReferences(data: BatchImportData): void {
  const people = data.people ?? [];
  const personAccounts = data.personAccounts ?? [];
  const openItems = data.openItems ?? [];
  const allocations = data.settlementAllocations ?? [];
  const unique = (label: string, rows: readonly { id: string }[]) => {
    const ids = new Set<string>();
    for (const row of rows) {
      if (ids.has(row.id))
        throw new Error(`Sync snapshot validation failed: duplicate ${label} id "${row.id}"`);
      ids.add(row.id);
    }
  };
  unique('person', people);
  unique('person account', personAccounts);
  unique('open item', openItems);
  unique('settlement allocation', allocations);

  const peopleIds = new Set(people.map(row => row.id));
  const accountIds = new Set(data.accounts.map(row => row.id));
  const journalIds = new Set(data.journals.map(row => row.id));
  const itemIds = new Set(openItems.map(row => row.id));
  for (const row of personAccounts) {
    if (!peopleIds.has(row.personId) || !accountIds.has(row.accountId))
      throw new Error(
        `Sync snapshot validation failed: person account "${row.id}" references a missing person or account`,
      );
  }
  for (const row of openItems) {
    if (
      !peopleIds.has(row.personId) ||
      !accountIds.has(row.accountId) ||
      !journalIds.has(row.originatingJournalId)
    )
      throw new Error(
        `Sync snapshot validation failed: open item "${row.id}" references a missing person, account, or journal`,
      );
  }
  for (const row of allocations) {
    if (
      !peopleIds.has(row.personId) ||
      !accountIds.has(row.accountId) ||
      !itemIds.has(row.openItemId) ||
      !journalIds.has(row.settlementJournalId)
    )
      throw new Error(
        `Sync snapshot validation failed: settlement allocation "${row.id}" references a missing person, open item, account, or journal`,
      );
  }
}

function validateReversalPairs(data: BatchImportData): void {
  const journals = new Map(data.journals.map(journal => [journal.id, journal]));
  for (const journal of data.journals) {
    if (journal.deletedAt != null) continue;
    if (journal.originalJournalId) {
      const original = journals.get(journal.originalJournalId);
      if (!original || original.deletedAt != null || original.reversingJournalId !== journal.id) {
        throw new Error(
          `Sync snapshot validation failed: journal "${journal.id}" has an invalid reversal pair`,
        );
      }
    }
    if (journal.reversingJournalId) {
      const reversal = journals.get(journal.reversingJournalId);
      if (!reversal || reversal.deletedAt != null || reversal.originalJournalId !== journal.id) {
        throw new Error(
          `Sync snapshot validation failed: journal "${journal.id}" has an invalid reversal pair`,
        );
      }
    }
  }
}

export function validateSyncSnapshot(snapshot: SyncWorkplaceSnapshot): void {
  const workplaceRecords = snapshot.records.filter(record => record.entityType === 'workplace');
  if (workplaceRecords.length !== 1 || !workplaceRecords[0]?.payload) {
    throw new Error('Sync snapshot must contain exactly one workplace record');
  }
  const workplaceId = workplaceRecords[0].payload.id;
  const keys = new Set<string>();
  for (const record of snapshot.records) {
    if (keys.has(record.recordKey))
      throw new Error(`Sync snapshot contains duplicate record "${record.recordKey}"`);
    keys.add(record.recordKey);
    if (!record.payload) continue;
    const payloadWorkplaceId =
      record.entityType === 'workplace'
        ? record.payload.id
        : record.entityType === 'workplace_settings'
          ? record.payload.workplaceId
          : record.payload.workplaceId;
    if (payloadWorkplaceId !== workplaceId)
      throw new Error('Sync snapshot contains records from multiple workplaces');
  }
  const auditIds = new Set<string>();
  for (const event of snapshot.auditEvents) {
    if (auditIds.has(event.id))
      throw new Error(`Sync snapshot contains duplicate audit event "${event.id}"`);
    auditIds.add(event.id);
  }

  const data = batchImportDataFromSyncSnapshot(snapshot);
  // People-specific import policy is stricter than cloud book validity. Snapshot trust
  // checks keep shared accounting/reference validation and leave People rules to sync.
  validateImportedData({
    ...data,
    people: [],
    personAccounts: [],
    openItems: [],
    settlementAllocations: [],
  });
  validatePeopleReferences(data);
  validatePostedBalances(data);
  validateReversalPairs(data);
}
