import type { Model } from '@nozbe/watermelondb';
import { database } from '@/src/data/database/Database';
import Account from '@/src/data/models/Account';
import AccountMatcher from '@/src/data/models/AccountMatcher';
import AccountMetadata from '@/src/data/models/AccountMetadata';
import Budget from '@/src/data/models/Budget';
import BudgetScope from '@/src/data/models/BudgetScope';
import Journal from '@/src/data/models/Journal';
import JournalMetadata from '@/src/data/models/JournalMetadata';
import OpenItem from '@/src/data/models/OpenItem';
import Person from '@/src/data/models/Person';
import PersonAccount from '@/src/data/models/PersonAccount';
import PlannedPayment from '@/src/data/models/PlannedPayment';
import SettlementAllocation from '@/src/data/models/SettlementAllocation';
import Transaction from '@/src/data/models/Transaction';
import TransactionInboxRecord from '@/src/data/models/TransactionInboxRecord';
import { applyJournalMetadataProjections } from '@/src/data/repositories/journal/journalMetadataProjections';
import { formatFundingAccountIds } from '@/src/domain/budget/fundingAccountIds';
import type {
  SyncAccountMatcherPayload,
  SyncAccountMetadataPayload,
  SyncAccountPayload,
  SyncBudgetPayload,
  SyncBudgetScopePayload,
  SyncPlannedPaymentPayload,
} from '@/src/services/sync/accountSyncPayload';
import type {
  SyncInboxRecordPayload,
  SyncJournalMetadataPayload,
  SyncJournalPayload,
  SyncOpenItemPayload,
  SyncSettlementAllocationPayload,
  SyncTransactionPayload,
} from '@/src/services/sync/journalSyncPayload';
import type {
  SyncPersonAccountPayload,
  SyncPersonPayload,
} from '@/src/services/sync/personSyncPayload';
import {
  AccountSubtype,
  AccountType,
  InboxParseStatus,
  InboxProcessingStatus,
  JournalDisplayType,
  JournalStatus,
  PlannedPaymentInterval,
  PlannedPaymentStatus,
  TransactionDirection,
  TransactionType,
  type TransactionChannel,
} from '@/src/types/enums';
import type { WorkplaceId } from '@/src/types/ids';

type RawRecord = Record<string, unknown> & {
  id?: string;
  created_at?: number;
  updated_at?: number;
  deleted_at?: number | null;
  _status?: string;
};

export function rawOf(model: Model): RawRecord {
  return model._raw as RawRecord;
}

export function setTimestamps(
  model: Model,
  timestamps: { createdAt?: number; updatedAt?: number; deletedAt?: number | null },
): void {
  const raw = rawOf(model);
  if (timestamps.createdAt !== undefined) raw.created_at = timestamps.createdAt;
  if (timestamps.updatedAt !== undefined) raw.updated_at = timestamps.updatedAt;
  if (timestamps.deletedAt !== undefined) raw.deleted_at = timestamps.deletedAt;
  raw._status = 'synced';
}

// ponytail: one prepare path shared by pull-apply and conflict local apply.

export function prepareSyncedAccount(
  existing: Account | undefined,
  workplaceId: WorkplaceId,
  acc: SyncAccountPayload,
): Account {
  return existing
    ? existing.prepareUpdate(row => {
        row.name = acc.name;
        row.accountType = acc.accountType as AccountType;
        row.accountSubtype = (acc.accountSubtype ?? undefined) as AccountSubtype | undefined;
        row.currencyCode = acc.currencyCode;
        row.parentAccountId = acc.parentAccountId ?? undefined;
        row.description = acc.description ?? undefined;
        row.icon = acc.icon ?? undefined;
        row.color = acc.color ?? undefined;
        row.orderNum = acc.orderNum ?? undefined;
        row.reconciledAt = acc.reconciledAt !== null ? new Date(acc.reconciledAt) : undefined;
        row.archivedAt = acc.archivedAt !== null ? new Date(acc.archivedAt) : undefined;
        setTimestamps(row, { updatedAt: acc.updatedAt, deletedAt: acc.deletedAt });
      })
    : database.get<Account>('accounts').prepareCreate(row => {
        row._raw.id = acc.id;
        row.workplaceId = workplaceId;
        row.name = acc.name;
        row.accountType = acc.accountType as AccountType;
        row.accountSubtype = (acc.accountSubtype ?? undefined) as AccountSubtype | undefined;
        row.currencyCode = acc.currencyCode;
        row.parentAccountId = acc.parentAccountId ?? undefined;
        row.description = acc.description ?? undefined;
        row.icon = acc.icon ?? undefined;
        row.color = acc.color ?? undefined;
        row.orderNum = acc.orderNum ?? undefined;
        if (acc.reconciledAt !== null) row.reconciledAt = new Date(acc.reconciledAt);
        if (acc.archivedAt !== null) row.archivedAt = new Date(acc.archivedAt);
        setTimestamps(row, {
          createdAt: acc.createdAt,
          updatedAt: acc.updatedAt,
          deletedAt: acc.deletedAt,
        });
      });
}

export function prepareSyncedAccountMetadata(
  existing: AccountMetadata | undefined,
  workplaceId: WorkplaceId,
  meta: SyncAccountMetadataPayload,
): AccountMetadata {
  return existing
    ? existing.prepareUpdate(row => {
        rawOf(row).account_id = meta.accountId;
        row.statementDay = meta.statementDay ?? undefined;
        row.dueDay = meta.dueDay ?? undefined;
        row.minimumPaymentAmount = meta.minimumPaymentAmount ?? undefined;
        row.minimumBalanceAmount = meta.minimumBalanceAmount ?? undefined;
        row.creditLimitAmount = meta.creditLimitAmount ?? undefined;
        row.aprBps = meta.aprBps ?? undefined;
        row.emiDay = meta.emiDay ?? undefined;
        row.loanTenureMonths = meta.loanTenureMonths ?? undefined;
        row.autopayEnabled = meta.autopayEnabled ?? undefined;
        row.gracePeriodDays = meta.gracePeriodDays ?? undefined;
        row.payFromAccountId = meta.payFromAccountId ?? undefined;
        row.minPaymentOnly = meta.minPaymentOnly ?? undefined;
        row.minimumPaymentPercent = meta.minimumPaymentPercent ?? undefined;
        row.notes = meta.notes ?? undefined;
        setTimestamps(row, { updatedAt: meta.updatedAt });
      })
    : database.get<AccountMetadata>('account_metadata').prepareCreate(row => {
        row._raw.id = meta.id;
        row.workplaceId = workplaceId;
        rawOf(row).account_id = meta.accountId;
        row.statementDay = meta.statementDay ?? undefined;
        row.dueDay = meta.dueDay ?? undefined;
        row.minimumPaymentAmount = meta.minimumPaymentAmount ?? undefined;
        row.minimumBalanceAmount = meta.minimumBalanceAmount ?? undefined;
        row.creditLimitAmount = meta.creditLimitAmount ?? undefined;
        row.aprBps = meta.aprBps ?? undefined;
        row.emiDay = meta.emiDay ?? undefined;
        row.loanTenureMonths = meta.loanTenureMonths ?? undefined;
        row.autopayEnabled = meta.autopayEnabled ?? undefined;
        row.gracePeriodDays = meta.gracePeriodDays ?? undefined;
        row.payFromAccountId = meta.payFromAccountId ?? undefined;
        row.minPaymentOnly = meta.minPaymentOnly ?? undefined;
        row.minimumPaymentPercent = meta.minimumPaymentPercent ?? undefined;
        row.notes = meta.notes ?? undefined;
        setTimestamps(row, { createdAt: meta.createdAt, updatedAt: meta.updatedAt });
      });
}

export function prepareSyncedAccountMatcher(
  existing: AccountMatcher | undefined,
  workplaceId: WorkplaceId,
  matcher: SyncAccountMatcherPayload,
): AccountMatcher {
  return existing
    ? existing.prepareUpdate(row => {
        row.accountId = matcher.accountId;
        row.definitionJson = matcher.definitionJson;
        row.conditionsKey = matcher.conditionsKey;
        row.isEnabled = matcher.isEnabled;
        row.provenance = matcher.provenance;
        setTimestamps(row, { updatedAt: matcher.updatedAt });
      })
    : database.get<AccountMatcher>('account_matchers').prepareCreate(row => {
        row._raw.id = matcher.id;
        row.workplaceId = workplaceId;
        row.accountId = matcher.accountId;
        row.definitionJson = matcher.definitionJson;
        row.conditionsKey = matcher.conditionsKey;
        row.isEnabled = matcher.isEnabled;
        row.provenance = matcher.provenance;
        setTimestamps(row, { createdAt: matcher.createdAt, updatedAt: matcher.updatedAt });
      });
}

export function prepareSyncedBudget(
  existing: Budget | undefined,
  workplaceId: WorkplaceId,
  budget: SyncBudgetPayload,
): Budget {
  return existing
    ? existing.prepareUpdate(row => {
        row.name = budget.name;
        row.amount = budget.amount;
        row.currencyCode = budget.currencyCode;
        row.startMonth = budget.startMonth;
        row.intervalType = budget.intervalType;
        row.intervalN = budget.intervalN;
        row.startDate = budget.startDate ?? undefined;
        row.recurrenceDay = budget.recurrenceDay ?? undefined;
        row.recurrenceMonth = budget.recurrenceMonth ?? undefined;
        row.active = budget.active;
        row.assetAccountIds =
          budget.assetAccountIds.length > 0
            ? formatFundingAccountIds(budget.assetAccountIds)
            : undefined;
        setTimestamps(row, { updatedAt: budget.updatedAt });
      })
    : database.get<Budget>('budgets').prepareCreate(row => {
        row._raw.id = budget.id;
        row.workplaceId = workplaceId;
        row.name = budget.name;
        row.amount = budget.amount;
        row.currencyCode = budget.currencyCode;
        row.startMonth = budget.startMonth;
        row.intervalType = budget.intervalType;
        row.intervalN = budget.intervalN;
        if (budget.startDate !== null) row.startDate = budget.startDate;
        row.recurrenceDay = budget.recurrenceDay ?? undefined;
        row.recurrenceMonth = budget.recurrenceMonth ?? undefined;
        row.active = budget.active;
        if (budget.assetAccountIds.length > 0) {
          row.assetAccountIds = formatFundingAccountIds(budget.assetAccountIds);
        }
        setTimestamps(row, { createdAt: budget.createdAt, updatedAt: budget.updatedAt });
      });
}

export function prepareSyncedBudgetScope(
  existing: BudgetScope | undefined,
  workplaceId: WorkplaceId,
  scope: SyncBudgetScopePayload,
): BudgetScope {
  return existing
    ? existing.prepareUpdate(row => {
        rawOf(row).budget_id = scope.budgetId;
        rawOf(row).account_id = scope.accountId;
        setTimestamps(row, { updatedAt: scope.updatedAt });
      })
    : database.get<BudgetScope>('budget_scopes').prepareCreate(row => {
        row._raw.id = scope.id;
        row.workplaceId = workplaceId;
        rawOf(row).budget_id = scope.budgetId;
        rawOf(row).account_id = scope.accountId;
        setTimestamps(row, { createdAt: scope.createdAt, updatedAt: scope.updatedAt });
      });
}

export function prepareSyncedPlannedPayment(
  existing: PlannedPayment | undefined,
  workplaceId: WorkplaceId,
  plan: SyncPlannedPaymentPayload,
): PlannedPayment {
  return existing
    ? existing.prepareUpdate(row => {
        row.name = plan.name;
        row.description = plan.description ?? undefined;
        row.amount = plan.amount;
        row.currencyCode = plan.currencyCode;
        row.fxMode = plan.fxMode ?? undefined;
        row.destinationAmount = plan.destinationAmount ?? undefined;
        row.fromAccountId = plan.fromAccountId;
        if (plan.toAccountId !== null) row.toAccountId = plan.toAccountId;
        row.intervalN = plan.intervalN;
        row.intervalType = plan.intervalType as PlannedPaymentInterval;
        row.startDate = plan.startDate;
        row.endDate = plan.endDate ?? undefined;
        row.nextOccurrence = plan.nextOccurrence;
        row.status = plan.status as PlannedPaymentStatus;
        row.isAutoPost = plan.isAutoPost;
        row.recurrenceDay = plan.recurrenceDay ?? undefined;
        row.recurrenceMonth = plan.recurrenceMonth ?? undefined;
        setTimestamps(row, { updatedAt: plan.updatedAt, deletedAt: plan.deletedAt });
      })
    : database.get<PlannedPayment>('planned_payments').prepareCreate(row => {
        row._raw.id = plan.id;
        row.workplaceId = workplaceId;
        row.name = plan.name;
        row.description = plan.description ?? undefined;
        row.amount = plan.amount;
        row.currencyCode = plan.currencyCode;
        row.fxMode = plan.fxMode ?? undefined;
        row.destinationAmount = plan.destinationAmount ?? undefined;
        row.fromAccountId = plan.fromAccountId;
        if (plan.toAccountId !== null) row.toAccountId = plan.toAccountId;
        row.intervalN = plan.intervalN;
        row.intervalType = plan.intervalType as PlannedPaymentInterval;
        row.startDate = plan.startDate;
        row.endDate = plan.endDate ?? undefined;
        row.nextOccurrence = plan.nextOccurrence;
        row.status = plan.status as PlannedPaymentStatus;
        row.isAutoPost = plan.isAutoPost;
        row.recurrenceDay = plan.recurrenceDay ?? undefined;
        row.recurrenceMonth = plan.recurrenceMonth ?? undefined;
        setTimestamps(row, {
          createdAt: plan.createdAt,
          updatedAt: plan.updatedAt,
          deletedAt: plan.deletedAt,
        });
      });
}

export function prepareSyncedJournal(
  existing: Journal | undefined,
  workplaceId: WorkplaceId,
  jrn: SyncJournalPayload,
): Journal {
  return existing
    ? existing.prepareUpdate(row => {
        row.journalDate = jrn.journalDate;
        row.description = jrn.description ?? undefined;
        row.notes = jrn.notes ?? undefined;
        row.currencyCode = jrn.currencyCode;
        row.status = jrn.status as JournalStatus;
        row.originalJournalId = jrn.originalJournalId ?? undefined;
        row.reversingJournalId = jrn.reversingJournalId ?? undefined;
        row.plannedPaymentId = jrn.plannedPaymentId ?? undefined;
        row.totalAmount = jrn.totalAmount;
        row.transactionCount = jrn.transactionCount;
        row.displayType = jrn.displayType as JournalDisplayType;
        setTimestamps(row, { updatedAt: jrn.updatedAt, deletedAt: jrn.deletedAt });
      })
    : database.get<Journal>('journals').prepareCreate(row => {
        row._raw.id = jrn.id;
        row.workplaceId = workplaceId;
        row.journalDate = jrn.journalDate;
        row.description = jrn.description ?? undefined;
        row.notes = jrn.notes ?? undefined;
        row.currencyCode = jrn.currencyCode;
        row.status = jrn.status as JournalStatus;
        row.originalJournalId = jrn.originalJournalId ?? undefined;
        row.reversingJournalId = jrn.reversingJournalId ?? undefined;
        row.plannedPaymentId = jrn.plannedPaymentId ?? undefined;
        row.totalAmount = jrn.totalAmount;
        row.transactionCount = jrn.transactionCount;
        row.displayType = jrn.displayType as JournalDisplayType;
        setTimestamps(row, {
          createdAt: jrn.createdAt,
          updatedAt: jrn.updatedAt,
          deletedAt: jrn.deletedAt,
        });
      });
}

export function prepareSyncedTransaction(
  existing: Transaction | undefined,
  workplaceId: WorkplaceId,
  tx: SyncTransactionPayload,
): Transaction {
  return existing
    ? existing.prepareUpdate(row => {
        row.journalId = tx.journalId;
        row.accountId = tx.accountId;
        row.amount = tx.amount;
        row.transactionType = tx.transactionType as TransactionType;
        row.currencyCode = tx.currencyCode;
        row.transactionDate = tx.transactionDate;
        row.notes = tx.notes ?? undefined;
        row.exchangeRate = tx.exchangeRate ?? undefined;
        setTimestamps(row, { updatedAt: tx.updatedAt, deletedAt: tx.deletedAt });
      })
    : database.get<Transaction>('transactions').prepareCreate(row => {
        row._raw.id = tx.id;
        row.workplaceId = workplaceId;
        row.journalId = tx.journalId;
        row.accountId = tx.accountId;
        row.amount = tx.amount;
        row.transactionType = tx.transactionType as TransactionType;
        row.currencyCode = tx.currencyCode;
        row.transactionDate = tx.transactionDate;
        row.notes = tx.notes ?? undefined;
        row.exchangeRate = tx.exchangeRate ?? undefined;
        setTimestamps(row, {
          createdAt: tx.createdAt,
          updatedAt: tx.updatedAt,
          deletedAt: tx.deletedAt,
        });
      });
}

export function prepareSyncedJournalMetadata(
  existing: JournalMetadata | undefined,
  workplaceId: WorkplaceId,
  meta: SyncJournalMetadataPayload,
): JournalMetadata {
  return existing
    ? existing.prepareUpdate(row => {
        rawOf(row).journal_id = meta.journalId;
        if (meta.importSource !== null) row.importSource = meta.importSource;
        row.originalSmsId = meta.originalSmsId ?? undefined;
        row.metadataJson = meta.metadataJson ?? undefined;
        row.referenceNumber = meta.referenceNumber ?? undefined;
        row.captureReviewState = meta.captureReviewState ?? undefined;
        row.hasHistoricalSmsEvidence = meta.hasHistoricalSmsEvidence ?? undefined;
        applyJournalMetadataProjections(row);
        setTimestamps(row, { updatedAt: meta.updatedAt });
      })
    : database.get<JournalMetadata>('journal_metadata').prepareCreate(row => {
        row._raw.id = meta.id;
        row.workplaceId = workplaceId;
        rawOf(row).journal_id = meta.journalId;
        if (meta.importSource !== null) row.importSource = meta.importSource;
        row.originalSmsId = meta.originalSmsId ?? undefined;
        row.metadataJson = meta.metadataJson ?? undefined;
        row.referenceNumber = meta.referenceNumber ?? undefined;
        row.captureReviewState = meta.captureReviewState ?? undefined;
        row.hasHistoricalSmsEvidence = meta.hasHistoricalSmsEvidence ?? undefined;
        applyJournalMetadataProjections(row);
        setTimestamps(row, { createdAt: meta.createdAt, updatedAt: meta.updatedAt });
      });
}

export function prepareSyncedPerson(
  existing: Person | undefined,
  workplaceId: WorkplaceId,
  person: SyncPersonPayload,
): Person {
  return existing
    ? existing.prepareUpdate(row => {
        row.name = person.name;
        row.notes = person.notes ?? undefined;
        row.icon = (person.icon ?? undefined) as Person['icon'];
        row.color = person.color ?? undefined;
        row.defaultCurrencyCode = person.defaultCurrencyCode ?? undefined;
        row.paymentHandle = person.paymentHandle ?? undefined;
        row.phone = person.phone ?? undefined;
        row.email = person.email ?? undefined;
        row.isPinned = person.isPinned ?? undefined;
        row.archivedAt = person.archivedAt !== null ? new Date(person.archivedAt) : undefined;
        setTimestamps(row, { updatedAt: person.updatedAt, deletedAt: person.deletedAt });
      })
    : database.get<Person>('people').prepareCreate(row => {
        row._raw.id = person.id;
        row.workplaceId = workplaceId;
        row.name = person.name;
        row.notes = person.notes ?? undefined;
        row.icon = (person.icon ?? undefined) as Person['icon'];
        row.color = person.color ?? undefined;
        row.defaultCurrencyCode = person.defaultCurrencyCode ?? undefined;
        row.paymentHandle = person.paymentHandle ?? undefined;
        row.phone = person.phone ?? undefined;
        row.email = person.email ?? undefined;
        row.isPinned = person.isPinned ?? undefined;
        if (person.archivedAt !== null) row.archivedAt = new Date(person.archivedAt);
        setTimestamps(row, {
          createdAt: person.createdAt,
          updatedAt: person.updatedAt,
          deletedAt: person.deletedAt,
        });
      });
}

export function prepareSyncedPersonAccount(
  existing: PersonAccount | undefined,
  workplaceId: WorkplaceId,
  link: SyncPersonAccountPayload,
): PersonAccount {
  return existing
    ? existing.prepareUpdate(row => {
        rawOf(row).person_id = link.personId;
        rawOf(row).account_id = link.accountId;
        setTimestamps(row, { updatedAt: link.updatedAt, deletedAt: link.deletedAt });
      })
    : database.get<PersonAccount>('person_accounts').prepareCreate(row => {
        row._raw.id = link.id;
        row.workplaceId = workplaceId;
        rawOf(row).person_id = link.personId;
        rawOf(row).account_id = link.accountId;
        setTimestamps(row, {
          createdAt: link.createdAt,
          updatedAt: link.updatedAt,
          deletedAt: link.deletedAt,
        });
      });
}

export function prepareSyncedOpenItem(
  existing: OpenItem | undefined,
  workplaceId: WorkplaceId,
  item: SyncOpenItemPayload,
): OpenItem {
  return existing
    ? existing.prepareUpdate(row => {
        rawOf(row).person_id = item.personId;
        rawOf(row).originating_journal_id = item.originatingJournalId;
        rawOf(row).account_id = item.accountId;
        row.direction = item.direction;
        row.originalAmount = item.originalAmount;
        row.currencyCode = item.currencyCode;
        setTimestamps(row, { updatedAt: item.updatedAt, deletedAt: item.deletedAt });
      })
    : database.get<OpenItem>('open_items').prepareCreate(row => {
        row._raw.id = item.id;
        row.workplaceId = workplaceId;
        rawOf(row).person_id = item.personId;
        rawOf(row).originating_journal_id = item.originatingJournalId;
        rawOf(row).account_id = item.accountId;
        row.direction = item.direction;
        row.originalAmount = item.originalAmount;
        row.currencyCode = item.currencyCode;
        setTimestamps(row, {
          createdAt: item.createdAt,
          updatedAt: item.updatedAt,
          deletedAt: item.deletedAt,
        });
      });
}

export function prepareSyncedSettlementAllocation(
  existing: SettlementAllocation | undefined,
  workplaceId: WorkplaceId,
  alloc: SyncSettlementAllocationPayload,
): SettlementAllocation {
  return existing
    ? existing.prepareUpdate(row => {
        rawOf(row).person_id = alloc.personId;
        rawOf(row).open_item_id = alloc.openItemId;
        rawOf(row).settlement_journal_id = alloc.settlementJournalId;
        rawOf(row).account_id = alloc.accountId;
        row.allocationKind = alloc.allocationKind;
        row.amount = alloc.amount;
        row.isActive = alloc.isActive;
        setTimestamps(row, { updatedAt: alloc.updatedAt, deletedAt: alloc.deletedAt });
      })
    : database.get<SettlementAllocation>('settlement_allocations').prepareCreate(row => {
        row._raw.id = alloc.id;
        row.workplaceId = workplaceId;
        rawOf(row).person_id = alloc.personId;
        rawOf(row).open_item_id = alloc.openItemId;
        rawOf(row).settlement_journal_id = alloc.settlementJournalId;
        rawOf(row).account_id = alloc.accountId;
        row.allocationKind = alloc.allocationKind;
        row.amount = alloc.amount;
        row.isActive = alloc.isActive;
        setTimestamps(row, {
          createdAt: alloc.createdAt,
          updatedAt: alloc.updatedAt,
          deletedAt: alloc.deletedAt,
        });
      });
}

export function prepareSyncedInboxRecord(
  existing: TransactionInboxRecord | undefined,
  workplaceId: WorkplaceId,
  inbox: SyncInboxRecordPayload,
): TransactionInboxRecord {
  return existing
    ? existing.prepareUpdate(row => {
        row.parseStatus = inbox.parseStatus as InboxParseStatus;
        row.parsedAmount = inbox.parsedAmount ?? undefined;
        row.parsedCurrencyCode = inbox.parsedCurrencyCode ?? undefined;
        row.parsedMerchant = inbox.parsedMerchant ?? undefined;
        row.parsedAccountSource = inbox.parsedAccountSource ?? undefined;
        row.referenceNumber = inbox.referenceNumber ?? undefined;
        row.direction = inbox.direction as TransactionDirection;
        row.processingStatus = inbox.processingStatus as InboxProcessingStatus;
        row.linkedJournalId = inbox.linkedJournalId ?? undefined;
        row.duplicateJournalId = inbox.duplicateJournalId ?? undefined;
        row.duplicateConfidence = inbox.duplicateConfidence ?? undefined;
        row.parseConfidence = inbox.parseConfidence ?? undefined;
        row.parseReason = inbox.parseReason ?? undefined;
        row.metadataJson = inbox.metadataJson ?? undefined;
        row.lastScannedAt = inbox.lastScannedAt;
        row.processedAt = inbox.processedAt ?? undefined;
        setTimestamps(row, { updatedAt: inbox.updatedAt });
      })
    : database.get<TransactionInboxRecord>('transaction_inbox_records').prepareCreate(row => {
        row._raw.id = inbox.id;
        row.workplaceId = workplaceId;
        row.channel = inbox.channel as TransactionChannel;
        row.deviceSourceId = inbox.deviceSourceId;
        row.inputDate = inbox.inputDate;
        row.inputFingerprint = inbox.inputFingerprint;
        row.parseStatus = inbox.parseStatus as InboxParseStatus;
        row.parsedAmount = inbox.parsedAmount ?? undefined;
        row.parsedCurrencyCode = inbox.parsedCurrencyCode ?? undefined;
        row.parsedMerchant = inbox.parsedMerchant ?? undefined;
        row.parsedAccountSource = inbox.parsedAccountSource ?? undefined;
        row.referenceNumber = inbox.referenceNumber ?? undefined;
        row.direction = inbox.direction as TransactionDirection;
        row.processingStatus = inbox.processingStatus as InboxProcessingStatus;
        row.linkedJournalId = inbox.linkedJournalId ?? undefined;
        row.duplicateJournalId = inbox.duplicateJournalId ?? undefined;
        row.duplicateConfidence = inbox.duplicateConfidence ?? undefined;
        row.parseConfidence = inbox.parseConfidence ?? undefined;
        row.parseReason = inbox.parseReason ?? undefined;
        row.metadataJson = inbox.metadataJson ?? undefined;
        row.firstSeenAt = inbox.firstSeenAt;
        row.lastScannedAt = inbox.lastScannedAt;
        row.processedAt = inbox.processedAt ?? undefined;
        setTimestamps(row, { createdAt: inbox.createdAt, updatedAt: inbox.updatedAt });
      });
}
