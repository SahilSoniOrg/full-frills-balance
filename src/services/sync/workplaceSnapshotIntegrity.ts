import { evaluateJournalBalance } from '@/src/domain/accounting/journalBalanceEvaluator';
import { getCurrencyPrecision } from '@/src/domain/money/currencyPrecision';
import { JournalStatus } from '@/src/types/enums';
import { SyncContractValidationError } from './contracts';
import type { SyncWorkplaceSnapshotPayload } from './contractValidator';

export const SYNC_SNAPSHOT_ARRAY_KEYS = [
  'accounts',
  'accountMetadata',
  'accountMatchers',
  'budgets',
  'budgetScopes',
  'plannedPayments',
  'journals',
  'transactions',
  'journalMetadata',
  'people',
  'personAccounts',
  'openItems',
  'settlementAllocations',
  'transactionInboxRecords',
  'auditLogs',
] as const;

export type SyncSnapshotArrayKey = (typeof SYNC_SNAPSHOT_ARRAY_KEYS)[number];

export interface SyncSnapshotChunk {
  chunkIndex: number;
  entityType: SyncSnapshotArrayKey;
  records: readonly unknown[];
}

export const DEFAULT_SYNC_SNAPSHOT_CHUNK_SIZE = 250;

function fail(message: string): never {
  throw new SyncContractValidationError(message);
}

function collectIds(
  records: readonly { id: string; workplaceId: string }[],
  workplaceId: string,
  label: string,
): Set<string> {
  const ids = new Set<string>();
  for (let i = 0; i < records.length; i++) {
    const row = records[i];
    if (row.workplaceId !== workplaceId) {
      fail(`${label}[${i}].workplaceId "${row.workplaceId}" does not match "${workplaceId}"`);
    }
    if (ids.has(row.id)) {
      fail(`Duplicate ${label} id "${row.id}" in snapshot`);
    }
    ids.add(row.id);
  }
  return ids;
}

/**
 * Validates cross-entity referential integrity, workplace scoping, and active
 * POSTED journal balance invariants across a full Workplace snapshot.
 */
export function validateSyncSnapshotIntegrity(snapshot: SyncWorkplaceSnapshotPayload): void {
  const workplaceId = snapshot.workplace.id;
  if (snapshot.workplaceSettings.workplaceId !== workplaceId) {
    fail('workplaceSettings.workplaceId does not match workplace.id');
  }

  const accountIds = collectIds(snapshot.accounts, workplaceId, 'accounts');
  collectIds(snapshot.accountMetadata, workplaceId, 'accountMetadata');
  collectIds(snapshot.accountMatchers, workplaceId, 'accountMatchers');
  const budgetIds = collectIds(snapshot.budgets, workplaceId, 'budgets');
  collectIds(snapshot.budgetScopes, workplaceId, 'budgetScopes');
  const plannedPaymentIds = collectIds(snapshot.plannedPayments, workplaceId, 'plannedPayments');
  const journalIds = collectIds(snapshot.journals, workplaceId, 'journals');
  collectIds(snapshot.transactions, workplaceId, 'transactions');
  collectIds(snapshot.journalMetadata, workplaceId, 'journalMetadata');
  const personIds = collectIds(snapshot.people, workplaceId, 'people');
  collectIds(snapshot.personAccounts, workplaceId, 'personAccounts');
  const openItemIds = collectIds(snapshot.openItems, workplaceId, 'openItems');
  collectIds(snapshot.settlementAllocations, workplaceId, 'settlementAllocations');
  collectIds(snapshot.transactionInboxRecords, workplaceId, 'transactionInboxRecords');
  collectIds(snapshot.auditLogs, workplaceId, 'auditLogs');

  const accountCurrencyById = new Map<string, string>();
  for (const account of snapshot.accounts) {
    accountCurrencyById.set(account.id, account.currencyCode);
    if (account.parentAccountId && !accountIds.has(account.parentAccountId)) {
      fail(`Account "${account.id}" references missing parentAccountId "${account.parentAccountId}"`);
    }
  }

  const seenMetadataAccounts = new Set<string>();
  for (const meta of snapshot.accountMetadata) {
    if (!accountIds.has(meta.accountId)) {
      fail(`AccountMetadata "${meta.id}" references missing accountId "${meta.accountId}"`);
    }
    if (seenMetadataAccounts.has(meta.accountId)) {
      fail(`Duplicate accountMetadata for accountId "${meta.accountId}"`);
    }
    seenMetadataAccounts.add(meta.accountId);
    if (meta.payFromAccountId && !accountIds.has(meta.payFromAccountId)) {
      fail(`AccountMetadata "${meta.id}" references missing payFromAccountId "${meta.payFromAccountId}"`);
    }
  }

  for (const matcher of snapshot.accountMatchers) {
    if (!accountIds.has(matcher.accountId)) {
      fail(`AccountMatcher "${matcher.id}" references missing accountId "${matcher.accountId}"`);
    }
  }

  for (const budget of snapshot.budgets) {
    for (const accId of budget.assetAccountIds) {
      if (!accountIds.has(accId)) {
        fail(`Budget "${budget.id}" references missing assetAccountId "${accId}"`);
      }
    }
  }

  for (const scope of snapshot.budgetScopes) {
    if (!budgetIds.has(scope.budgetId)) {
      fail(`BudgetScope "${scope.id}" references missing budgetId "${scope.budgetId}"`);
    }
    if (!accountIds.has(scope.accountId)) {
      fail(`BudgetScope "${scope.id}" references missing accountId "${scope.accountId}"`);
    }
  }

  for (const plan of snapshot.plannedPayments) {
    if (!accountIds.has(plan.fromAccountId)) {
      fail(`PlannedPayment "${plan.id}" references missing fromAccountId "${plan.fromAccountId}"`);
    }
    if (plan.toAccountId && !accountIds.has(plan.toAccountId)) {
      fail(`PlannedPayment "${plan.id}" references missing toAccountId "${plan.toAccountId}"`);
    }
  }

  for (const journal of snapshot.journals) {
    if (journal.plannedPaymentId && !plannedPaymentIds.has(journal.plannedPaymentId)) {
      fail(`Journal "${journal.id}" references missing plannedPaymentId "${journal.plannedPaymentId}"`);
    }
    if (journal.originalJournalId && !journalIds.has(journal.originalJournalId)) {
      fail(`Journal "${journal.id}" references missing originalJournalId "${journal.originalJournalId}"`);
    }
    if (journal.reversingJournalId && !journalIds.has(journal.reversingJournalId)) {
      fail(`Journal "${journal.id}" references missing reversingJournalId "${journal.reversingJournalId}"`);
    }
  }

  const activeTransactionsByJournal = new Map<string, SyncWorkplaceSnapshotPayload['transactions']>();
  for (const tx of snapshot.transactions) {
    if (!journalIds.has(tx.journalId)) {
      fail(`Transaction "${tx.id}" references missing journalId "${tx.journalId}"`);
    }
    if (!accountIds.has(tx.accountId)) {
      fail(`Transaction "${tx.id}" references missing accountId "${tx.accountId}"`);
    }
    if (tx.deletedAt === null) {
      const list = activeTransactionsByJournal.get(tx.journalId) ?? [];
      list.push(tx);
      activeTransactionsByJournal.set(tx.journalId, list);
    }
  }

  for (const meta of snapshot.journalMetadata) {
    if (!journalIds.has(meta.journalId)) {
      fail(`JournalMetadata "${meta.id}" references missing journalId "${meta.journalId}"`);
    }
  }

  for (const link of snapshot.personAccounts) {
    if (!personIds.has(link.personId)) {
      fail(`PersonAccount "${link.id}" references missing personId "${link.personId}"`);
    }
    if (!accountIds.has(link.accountId)) {
      fail(`PersonAccount "${link.id}" references missing accountId "${link.accountId}"`);
    }
  }

  for (const item of snapshot.openItems) {
    if (!personIds.has(item.personId)) {
      fail(`OpenItem "${item.id}" references missing personId "${item.personId}"`);
    }
    if (!journalIds.has(item.originatingJournalId)) {
      fail(`OpenItem "${item.id}" references missing originatingJournalId "${item.originatingJournalId}"`);
    }
    if (!accountIds.has(item.accountId)) {
      fail(`OpenItem "${item.id}" references missing accountId "${item.accountId}"`);
    }
  }

  for (const alloc of snapshot.settlementAllocations) {
    if (!personIds.has(alloc.personId)) {
      fail(`SettlementAllocation "${alloc.id}" references missing personId "${alloc.personId}"`);
    }
    if (!openItemIds.has(alloc.openItemId)) {
      fail(`SettlementAllocation "${alloc.id}" references missing openItemId "${alloc.openItemId}"`);
    }
    if (!journalIds.has(alloc.settlementJournalId)) {
      fail(
        `SettlementAllocation "${alloc.id}" references missing settlementJournalId "${alloc.settlementJournalId}"`,
      );
    }
    if (!accountIds.has(alloc.accountId)) {
      fail(`SettlementAllocation "${alloc.id}" references missing accountId "${alloc.accountId}"`);
    }
  }

  for (const inbox of snapshot.transactionInboxRecords) {
    if (inbox.linkedJournalId && !journalIds.has(inbox.linkedJournalId)) {
      fail(`TransactionInboxRecord "${inbox.id}" references missing linkedJournalId "${inbox.linkedJournalId}"`);
    }
    if (inbox.duplicateJournalId && !journalIds.has(inbox.duplicateJournalId)) {
      fail(
        `TransactionInboxRecord "${inbox.id}" references missing duplicateJournalId "${inbox.duplicateJournalId}"`,
      );
    }
  }

  // Validate active POSTED journals balance in journal currency.
  for (const journal of snapshot.journals) {
    if (journal.deletedAt !== null || journal.status !== JournalStatus.POSTED) continue;
    const lines = activeTransactionsByJournal.get(journal.id) ?? [];
    const precisionByCurrency = new Map<string, number>();
    const journalCurrency = journal.currencyCode.trim().toUpperCase();
    precisionByCurrency.set(journalCurrency, getCurrencyPrecision(journalCurrency));
    for (const line of lines) {
      const accCurrency = accountCurrencyById.get(line.accountId)?.trim().toUpperCase();
      if (accCurrency && !precisionByCurrency.has(accCurrency)) {
        precisionByCurrency.set(accCurrency, getCurrencyPrecision(accCurrency));
      }
    }
    const evaluation = evaluateJournalBalance({
      journalCurrency: journal.currencyCode,
      precisionByCurrency,
      lines: lines.map(line => ({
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
        `Unbalanced POSTED journal "${journal.id}": ${evaluation.issues.map(issue => issue.message).join('; ')}`,
      );
    }
  }
}

/**
 * Splits a validated Workplace snapshot into deterministic staged upload chunks.
 * Always produces at least 1 chunk so empty Workplaces still satisfy staged finalization.
 */
export function chunkSyncWorkplaceSnapshot(
  snapshot: SyncWorkplaceSnapshotPayload,
  chunkSize = DEFAULT_SYNC_SNAPSHOT_CHUNK_SIZE,
): SyncSnapshotChunk[] {
  const safeSize = Math.max(1, Math.floor(chunkSize));
  const chunks: SyncSnapshotChunk[] = [];
  for (const entityType of SYNC_SNAPSHOT_ARRAY_KEYS) {
    const records = snapshot[entityType];
    for (let offset = 0; offset < records.length; offset += safeSize) {
      chunks.push({
        chunkIndex: chunks.length,
        entityType,
        records: records.slice(offset, offset + safeSize),
      });
    }
  }
  if (chunks.length === 0) {
    chunks.push({ chunkIndex: 0, entityType: 'accounts', records: [] });
  }
  return chunks;
}
