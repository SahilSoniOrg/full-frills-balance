import { evaluateJournalBalance } from '@/src/domain/accounting/journalBalanceEvaluator';
import { getCurrencyPrecision, normalizeCurrencyCode } from '@/src/domain/money/currencyPrecision';
import { splitRecordKey } from '@/src/domain/sync/keys';
import type { SyncRecord } from '@/src/domain/sync/recordCodec';
import type {
  SyncAccountMatcherPayload,
  SyncAccountPayload,
  SyncBudgetPayload,
  SyncJournalPayload,
  SyncOpenItemPayload,
  SyncPersonAccountPayload,
  SyncPersonPayload,
  SyncPlannedPaymentPayload,
  SyncSettlementAllocationPayload,
} from '@/src/domain/sync/records';
import {
  conditionsKeyFor,
  parseStoredMatcherDefinition,
  validateAccountMatcherDefinition,
} from '@/src/services/sms/recognition/accountMatcherDefinition';
import { JournalStatus } from '@/src/types/enums';

export interface SyncWorkplaceSnapshot {
  records: readonly SyncRecord[];
}

function assertUniqueIds(label: string, ids: Iterable<string>): void {
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) {
      throw new Error(`Sync snapshot validation failed: duplicate ${label} id "${id}"`);
    }
    seen.add(id);
  }
}

function validateAccounts(accounts: readonly SyncAccountPayload[], accountIds: ReadonlySet<string>): void {
  const byId = new Map(accounts.map(account => [account.id, account]));
  const metadataIds: string[] = [];

  for (const account of accounts) {
    if (account.parentAccountId) {
      if (account.parentAccountId === account.id) {
        throw new Error(
          `Sync snapshot validation failed: account "${account.id}" cannot be its own parent`,
        );
      }
      if (!accountIds.has(account.parentAccountId)) {
        throw new Error(
          `Sync snapshot validation failed: account "${account.id}" references missing parent account "${account.parentAccountId}"`,
        );
      }
    }
    if (account.metadata) {
      metadataIds.push(account.metadata.id);
      if (account.metadata.payFromAccountId && !accountIds.has(account.metadata.payFromAccountId)) {
        throw new Error(
          `Sync snapshot validation failed: account metadata "${account.metadata.id}" references missing account "${account.metadata.payFromAccountId}"`,
        );
      }
    }
  }
  assertUniqueIds('account metadata', metadataIds);

  for (const account of accounts) {
    const visited = new Set<string>();
    let current: SyncAccountPayload | undefined = account;
    while (current?.parentAccountId) {
      if (visited.has(current.id)) {
        throw new Error(
          `Sync snapshot validation failed: account hierarchy contains a cycle involving "${current.id}"`,
        );
      }
      visited.add(current.id);
      current = byId.get(current.parentAccountId);
    }
  }
}

function validateMatchers(
  matchers: readonly SyncAccountMatcherPayload[],
  accountIds: ReadonlySet<string>,
): void {
  for (const matcher of matchers) {
    if (!accountIds.has(matcher.accountId)) {
      throw new Error(
        `Sync snapshot validation failed: account matcher "${matcher.id}" references missing account "${matcher.accountId}"`,
      );
    }
    const result = validateAccountMatcherDefinition(
      parseStoredMatcherDefinition(matcher.definitionJson),
    );
    if (!result.valid || !result.definition) {
      throw new Error(
        `Sync snapshot validation failed: account matcher "${matcher.id}" has invalid definition`,
      );
    }
    if (conditionsKeyFor(result.definition) !== matcher.conditionsKey) {
      throw new Error(
        `Sync snapshot validation failed: account matcher "${matcher.id}" has an invalid conditions key`,
      );
    }
  }
}

function validateBudgets(
  budgets: readonly SyncBudgetPayload[],
  accountIds: ReadonlySet<string>,
): void {
  const scopeIds: string[] = [];
  for (const budget of budgets) {
    for (const fundingId of budget.assetAccountIds) {
      if (!accountIds.has(fundingId)) {
        throw new Error(
          `Sync snapshot validation failed: budget "${budget.id}" references missing funding account "${fundingId}"`,
        );
      }
    }
    for (const scope of budget.scopes) {
      scopeIds.push(scope.id);
      if (!accountIds.has(scope.accountId)) {
        throw new Error(
          `Sync snapshot validation failed: budget scope "${scope.id}" references missing account "${scope.accountId}"`,
        );
      }
    }
  }
  assertUniqueIds('budget scope', scopeIds);
}

function validatePlannedPayments(
  plans: readonly SyncPlannedPaymentPayload[],
  accountIds: ReadonlySet<string>,
): void {
  for (const plan of plans) {
    if (!accountIds.has(plan.fromAccountId)) {
      throw new Error(
        `Sync snapshot validation failed: planned payment "${plan.id}" references missing account "${plan.fromAccountId}"`,
      );
    }
    if (plan.toAccountId && !accountIds.has(plan.toAccountId)) {
      throw new Error(
        `Sync snapshot validation failed: planned payment "${plan.id}" references missing account "${plan.toAccountId}"`,
      );
    }
  }
}

function validateJournals(
  journals: readonly SyncJournalPayload[],
  accounts: readonly SyncAccountPayload[],
  plannedPaymentIds: ReadonlySet<string>,
): void {
  const accountById = new Map(accounts.map(account => [account.id, account]));
  const journalById = new Map(journals.map(journal => [journal.id, journal]));
  const transactionIds: string[] = [];
  const metadataIds: string[] = [];

  const precisions = new Map<string, number>();
  for (const currencyCode of new Set([
    ...accounts.map(account => account.currencyCode),
    ...journals.map(journal => journal.currencyCode),
  ])) {
    const normalized = normalizeCurrencyCode(currencyCode);
    if (normalized) precisions.set(normalized, getCurrencyPrecision(normalized));
  }

  for (const journal of journals) {
    if (journal.plannedPaymentId && !plannedPaymentIds.has(journal.plannedPaymentId)) {
      throw new Error(
        `Sync snapshot validation failed: journal "${journal.id}" references missing planned payment "${journal.plannedPaymentId}"`,
      );
    }
    if (journal.metadata) metadataIds.push(journal.metadata.id);

    for (const tx of journal.transactions) {
      transactionIds.push(tx.id);
      if (tx.deletedAt == null && !accountById.has(tx.accountId)) {
        throw new Error(
          `Sync snapshot validation failed: transaction "${tx.id}" references missing account "${tx.accountId}"`,
        );
      }
    }

    if (journal.deletedAt == null) {
      if (journal.originalJournalId) {
        const original = journalById.get(journal.originalJournalId);
        if (!original || original.deletedAt != null || original.reversingJournalId !== journal.id) {
          throw new Error(
            `Sync snapshot validation failed: journal "${journal.id}" has an invalid reversal pair`,
          );
        }
      }
      if (journal.reversingJournalId) {
        const reversal = journalById.get(journal.reversingJournalId);
        if (!reversal || reversal.deletedAt != null || reversal.originalJournalId !== journal.id) {
          throw new Error(
            `Sync snapshot validation failed: journal "${journal.id}" has an invalid reversal pair`,
          );
        }
      }
      if (journal.status === JournalStatus.POSTED) {
        const lines = journal.transactions
          .filter(tx => tx.deletedAt == null)
          .flatMap(tx => {
            const account = accountById.get(tx.accountId);
            return account
              ? [
                  {
                    id: tx.id,
                    accountId: tx.accountId,
                    accountCurrency: account.currencyCode,
                    amount: tx.amount,
                    exchangeRate: tx.exchangeRate ?? undefined,
                    transactionType: tx.transactionType as never,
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
  }

  assertUniqueIds('transaction', transactionIds);
  assertUniqueIds('journal metadata', metadataIds);
}

function validatePeopleReferences(
  people: readonly SyncPersonPayload[],
  personAccounts: readonly SyncPersonAccountPayload[],
  openItems: readonly SyncOpenItemPayload[],
  allocations: readonly SyncSettlementAllocationPayload[],
  accountIds: ReadonlySet<string>,
  journalIds: ReadonlySet<string>,
): void {
  const peopleIds = new Set(people.map(row => row.id));
  const itemIds = new Set(openItems.map(row => row.id));

  for (const row of personAccounts) {
    if (!peopleIds.has(row.personId) || !accountIds.has(row.accountId)) {
      throw new Error(
        `Sync snapshot validation failed: person account "${row.id}" references a missing person or account`,
      );
    }
  }
  for (const row of openItems) {
    if (
      !peopleIds.has(row.personId) ||
      !accountIds.has(row.accountId) ||
      !journalIds.has(row.originatingJournalId)
    ) {
      throw new Error(
        `Sync snapshot validation failed: open item "${row.id}" references a missing person, account, or journal`,
      );
    }
  }
  for (const row of allocations) {
    if (
      !peopleIds.has(row.personId) ||
      !accountIds.has(row.accountId) ||
      !itemIds.has(row.openItemId) ||
      !journalIds.has(row.settlementJournalId)
    ) {
      throw new Error(
        `Sync snapshot validation failed: settlement allocation "${row.id}" references a missing person, open item, account, or journal`,
      );
    }
  }
}

export function validateSyncSnapshot(snapshot: SyncWorkplaceSnapshot): void {
  const workplaceRecords = snapshot.records.filter(
    (record): record is Extract<SyncRecord, { entityType: 'workplace' }> =>
      record.entityType === 'workplace' && !record.deleted,
  );
  if (workplaceRecords.length !== 1 || !workplaceRecords[0]?.payload) {
    throw new Error('Sync snapshot must contain exactly one workplace record');
  }
  const workplaceId = workplaceRecords[0].payload.id;
  const keys = new Set<string>();

  const accounts: SyncAccountPayload[] = [];
  const matchers: SyncAccountMatcherPayload[] = [];
  const budgets: SyncBudgetPayload[] = [];
  const plannedPayments: SyncPlannedPaymentPayload[] = [];
  const journals: SyncJournalPayload[] = [];
  const people: SyncPersonPayload[] = [];
  const personAccounts: SyncPersonAccountPayload[] = [];
  const openItems: SyncOpenItemPayload[] = [];
  const settlementAllocations: SyncSettlementAllocationPayload[] = [];

  for (const record of snapshot.records) {
    if (keys.has(record.recordKey)) {
      throw new Error(`Sync snapshot contains duplicate record "${record.recordKey}"`);
    }
    keys.add(record.recordKey);
    const parsedKey = splitRecordKey(record.recordKey);
    if (parsedKey.entityType !== record.entityType) {
      throw new Error(
        `Sync snapshot validation failed: record key "${record.recordKey}" does not match record entity "${record.entityType}"`,
      );
    }
    if (!record.payload) continue;

    const payloadEntityId =
      record.entityType === 'workplace_settings' ? record.payload.workplaceId : record.payload.id;
    if (parsedKey.entityId !== payloadEntityId) {
      throw new Error(
        `Sync snapshot validation failed: record key "${record.recordKey}" does not match payload id "${payloadEntityId}"`,
      );
    }
    const payload = record.payload;
    const payloadWorkplaceId = 'workplaceId' in payload ? payload.workplaceId : payload.id;
    if (payloadWorkplaceId !== workplaceId) {
      throw new Error('Sync snapshot contains records from multiple workplaces');
    }
    if (record.deleted) continue;

    switch (record.entityType) {
      case 'account':
        accounts.push(record.payload);
        break;
      case 'account_matcher':
        matchers.push(record.payload);
        break;
      case 'budget':
        budgets.push(record.payload);
        break;
      case 'planned_payment':
        plannedPayments.push(record.payload);
        break;
      case 'journal':
        journals.push(record.payload);
        break;
      case 'person':
        people.push(record.payload);
        break;
      case 'person_account':
        personAccounts.push(record.payload);
        break;
      case 'open_item':
        openItems.push(record.payload);
        break;
      case 'settlement_allocation':
        settlementAllocations.push(record.payload);
        break;
      case 'workplace':
      case 'workplace_settings':
      case 'audit_log':
        break;
    }
  }

  const accountIds = new Set(accounts.map(account => account.id));
  const plannedPaymentIds = new Set(plannedPayments.map(plan => plan.id));
  const journalIds = new Set(journals.map(journal => journal.id));

  validateAccounts(accounts, accountIds);
  validateMatchers(matchers, accountIds);
  validateBudgets(budgets, accountIds);
  validatePlannedPayments(plannedPayments, accountIds);
  validateJournals(journals, accounts, plannedPaymentIds);
  validatePeopleReferences(
    people,
    personAccounts,
    openItems,
    settlementAllocations,
    accountIds,
    journalIds,
  );
}
