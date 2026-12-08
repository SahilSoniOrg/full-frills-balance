import { unionSuppressions } from '@/src/types/syncedWorkplacePreferences';
import type { AccountId } from '@/src/types/ids';
import { Icon } from '@/src/types/domainIcons';
import {
  AccountType,
  TransactionType,
  JournalDisplayType,
  JournalStatus,
  AuditAction,
  PlannedPaymentInterval,
  PlannedPaymentStatus,
} from '@/src/types/enums';
import { WorkplaceId } from '@/src/types/ids';
/**
 * Account command lifecycle (integration).
 */

import { database } from '@/src/data/database/Database';
import AccountMetadata from '@/src/data/models/AccountMetadata';
import BalanceSnapshot from '@/src/data/models/BalanceSnapshot';
import Journal from '@/src/data/models/Journal';
import Transaction from '@/src/data/models/Transaction';

import { accountQueryRepository, accountWriteRepository } from '@/src/data/repositories/account';
import { auditRepository } from '@/src/data/repositories/AuditRepository';
import { workplaceRepository } from '@/src/data/repositories/WorkplaceRepository';
import { budgetRepository } from '@/src/data/repositories/BudgetRepository';
import { plannedPaymentRepository } from '@/src/data/repositories/PlannedPaymentRepository';
import { accountMatcherRepository } from '@/src/data/repositories/AccountMatcherRepository';
import { createJournalFixture } from '@/src/testing/journalFixtures';
import { transactionQueryRepository } from '@/src/data/repositories/transaction';
import { Q } from '@nozbe/watermelondb';
import { applyAccountArchiveChanges } from '@/src/services/accounts/accountArchiveCommands';
import { createAccount } from '@/src/services/accounts/accountCommands';
import { mergeAccounts } from '@/src/services/accounts/accountMergeCommands';
import { assertNoLiveAccountReferences } from '@/src/services/accounts/accountReferenceGraph';
import { resetDatabase } from '@/src/testing/resetDatabase';
import {
  saveAccountMatcher,
  setAccountMatcherEnabled,
} from '@/src/services/accounts/accountMatcherCommands';
import { preferences } from '@/src/services/preferences';
import { conditionsKeyFor } from '@/src/services/sms/recognition/accountMatcherDefinition';

const WP = 'wp-acct-cmd' as WorkplaceId;


function seedMatcherSuppression(
  workplaceId: WorkplaceId,
  accountId: AccountId,
  conditionsKey: string,
  reason: 'forgotten' | 'dismissed',
): void {
  preferences.workplace.update(workplaceId, {
    accountMatcherSuppressions: unionSuppressions([
      ...preferences.accountMatchers.list(workplaceId),
      { accountId, conditionsKey, reason },
    ]),
  });
}

describe('account commands (integration)', () => {
  beforeEach(async () => {
    await resetDatabase();
    await workplaceRepository.create({
      id: WP,
      name: 'Test Workplace',
      icon: 'briefcase',
      defaultCurrencyCode: 'USD',
    });
    preferences.workplace.clear(WP);
  }, 15000);

  afterEach(() => {
    jest.restoreAllMocks();
    preferences.workplace.clear(WP);
  });

  it('mergeAccounts rejects incompatible account types', async () => {
    const asset = await createAccount(WP, {
      name: 'Asset',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      workplaceId: WP,
    });
    const expense = await createAccount(WP, {
      name: 'Expense',
      accountType: AccountType.EXPENSE,
      currencyCode: 'USD',
      workplaceId: WP,
    });

    await expect(mergeAccounts(WP, asset.id, [expense.id])).rejects.toThrow('different categories');
  });

  it('rejects cross-currency account merges without changing either account', async () => {
    const target = await createAccount(WP, {
      name: 'USD account',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      workplaceId: WP,
    });
    const source = await createAccount(WP, {
      name: 'EUR account',
      accountType: AccountType.ASSET,
      currencyCode: 'EUR',
      workplaceId: WP,
    });

    await expect(mergeAccounts(WP, target.id, [source.id])).rejects.toThrow('different currencies');
    expect(await accountQueryRepository.find(WP, source.id)).toBeTruthy();
    expect(await accountQueryRepository.find(WP, target.id)).toBeTruthy();
  });

  it('rejects merging an ancestor into its descendant', async () => {
    const source = await createAccount(WP, {
      name: 'Parent',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      workplaceId: WP,
    });
    const target = await createAccount(WP, {
      name: 'Child',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      parentAccountId: source.id,
      workplaceId: WP,
    });
    await createAccount(WP, {
      name: 'Grandchild',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      parentAccountId: target.id,
      workplaceId: WP,
    });

    await expect(mergeAccounts(WP, target.id, [source.id])).rejects.toThrow('descendants');
    expect((await accountQueryRepository.find(WP, target.id))?.parentAccountId).toBe(source.id);
  });

  it('rejects merging parents with leaves in either direction without writing', async () => {
    const parent = await createAccount(WP, {
      name: 'Group',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      workplaceId: WP,
    });
    const child = await createAccount(WP, {
      name: 'Group child',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      workplaceId: WP,
      parentAccountId: parent.id,
    });
    const leaf = await createAccount(WP, {
      name: 'Standalone leaf',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      workplaceId: WP,
    });
    const batchSpy = jest.spyOn(database, 'batch');
    await expect(mergeAccounts(WP, leaf.id, [parent.id])).rejects.toThrow(
      'Parent accounts can only',
    );
    await expect(mergeAccounts(WP, parent.id, [leaf.id])).rejects.toThrow(
      'Parent accounts can only',
    );
    expect(batchSpy).not.toHaveBeenCalled();
    expect((await accountQueryRepository.find(WP, child.id))?.parentAccountId).toBe(parent.id);
    expect(await accountQueryRepository.find(WP, parent.id)).toBeTruthy();
    expect(await accountQueryRepository.find(WP, leaf.id)).toBeTruthy();
  });

  it('reindexes moved children after existing target children', async () => {
    const target = await createAccount(WP, {
      name: 'Target parent',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      workplaceId: WP,
    });
    const source = await createAccount(WP, {
      name: 'Source parent',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      workplaceId: WP,
    });
    const existing = await createAccount(WP, {
      name: 'Existing child',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      parentAccountId: target.id,
      workplaceId: WP,
    });
    const moved = await createAccount(WP, {
      name: 'Moved child',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      parentAccountId: source.id,
      workplaceId: WP,
    });

    await mergeAccounts(WP, target.id, [source.id]);

    expect((await accountQueryRepository.find(WP, existing.id))?.orderNum).toBe(0);
    expect((await accountQueryRepository.find(WP, moved.id))?.orderNum).toBe(1);
  });

  it('mergeAccounts rewrites and audits in one write', async () => {
    const target = await createAccount(WP, {
      name: 'Keep',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      workplaceId: WP,
    });
    const source = await createAccount(WP, {
      name: 'Fold',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      workplaceId: WP,
    });
    const writeSpy = jest.spyOn(database, 'write');
    const batchSpy = jest.spyOn(database, 'batch');
    await mergeAccounts(WP, target.id, [source.id]);
    // Merge batch plus a follow-up recognition refresh write (no pending SMS ⇒ no second batch).
    expect(writeSpy).toHaveBeenCalledTimes(2);
    expect(batchSpy).toHaveBeenCalledTimes(1);
    writeSpy.mockRestore();
    batchSpy.mockRestore();

    const audits = await auditRepository.findByEntity('account', target.id, WP);
    expect(audits.some(a => a.action === AuditAction.UPDATE)).toBe(true);
    const deletedSource = await accountQueryRepository.findWithDeleted(WP, source.id);
    expect(deletedSource?.deletedAt).toBeInstanceOf(Date);
  });

  it('mergeAccounts retargets every live reference before deleting the source', async () => {
    const target = await createAccount(WP, {
      name: 'Keep',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      workplaceId: WP,
    });
    const source = await createAccount(WP, {
      name: 'Fold',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      workplaceId: WP,
    });
    await createAccount(WP, {
      name: 'Existing target child',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      parentAccountId: target.id,
      workplaceId: WP,
    });
    const child = await createAccount(WP, {
      name: 'Fold child',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      parentAccountId: source.id,
      workplaceId: WP,
    });
    const equity = await accountWriteRepository.create({
      name: 'Equity',
      accountType: AccountType.EQUITY,
      currencyCode: 'USD',
      workplaceId: WP,
    });

    await createJournalFixture(
      {
        description: 'Source transaction',
        journalDate: Date.now(),
        currencyCode: 'USD',
        totalAmount: 25,
        displayType: JournalDisplayType.EXPENSE,
        transactions: [
          {
            accountId: source.id,
            amount: 25,
            transactionType: TransactionType.DEBIT,
          },
          {
            accountId: equity.id,
            amount: 25,
            transactionType: TransactionType.CREDIT,
          },
        ],
        calculatedBalances: new Map([
          [source.id, 25],
          [equity.id, 25],
        ]),
      },
      WP,
    );

    const sourceTransaction = (
      await transactionQueryRepository.findAllByAccountIds(WP, [source.id])
    )[0];
    if (!sourceTransaction) throw new Error('Expected source transaction to exist');
    await database.write(async () => {
      await database.collections.get<AccountMetadata>('account_metadata').create(metadata => {
        metadata.workplaceId = WP;
        metadata.accountId = target.id;
        metadata.payFromAccountId = source.id;
        metadata.createdAt = new Date();
        metadata.updatedAt = new Date();
      });
      await database.collections.get<AccountMetadata>('account_metadata').create(metadata => {
        metadata.workplaceId = WP;
        metadata.accountId = source.id;
        metadata.notes = 'Source-only metadata';
        metadata.createdAt = new Date();
        metadata.updatedAt = new Date();
      });
      await sourceTransaction.update(transaction => {
        transaction.currencyCode = 'EUR';
        transaction.exchangeRate = 0.9;
      });
      await database.collections.get<BalanceSnapshot>('balance_snapshots').create(snapshot => {
        snapshot.workplaceId = WP;
        snapshot.accountId = source.id;
        snapshot.transactionId = sourceTransaction.id;
        snapshot.transactionDate = Date.now();
        snapshot.absoluteBalance = 25;
        snapshot.transactionCount = 1;
      });
    });

    const budget = await budgetRepository.create(
      WP,
      {
        name: 'Source budget',
        amount: 100,
        currencyCode: 'USD',
        startMonth: '2026-08',
        assetAccountIds: [source.id],
      },
      [source.id],
    );
    const plannedPayment = await plannedPaymentRepository.create(WP, {
      name: 'Source planned payment',
      amount: 10,
      currencyCode: 'USD',
      fromAccountId: source.id,
      toAccountId: source.id,
      intervalN: 1,
      intervalType: PlannedPaymentInterval.MONTHLY,
      startDate: Date.now(),
      nextOccurrence: Date.now(),
      status: PlannedPaymentStatus.ACTIVE,
      isAutoPost: false,
    });
    await mergeAccounts(WP, target.id, [source.id]);

    const transactions = await transactionQueryRepository.findAllByAccountIds(WP, [source.id]);
    expect(transactions).toHaveLength(0);
    const targetTransactions = await transactionQueryRepository.findAllByAccountIds(WP, [
      target.id,
    ]);
    expect(targetTransactions).toHaveLength(1);
    expect(targetTransactions[0].currencyCode).toBe('EUR');
    expect(targetTransactions[0].exchangeRate).toBe(0.9);
    expect(targetTransactions[0].runningBalance).toBeNull();

    const refreshedChild = await accountQueryRepository.find(WP, child.id);
    expect(refreshedChild?.parentAccountId).toBe(target.id);

    const scopes = await budgetRepository.getScopes(WP, budget.id);
    expect(scopes.map(scope => scope.accountId)).toEqual([target.id]);
    const refreshedBudget = await budgetRepository.find(WP, budget.id);
    expect(refreshedBudget?.assetAccountIds).toBe(JSON.stringify([target.id]));

    const refreshedPayment = await plannedPaymentRepository.find(WP, plannedPayment.id);
    expect(refreshedPayment?.fromAccountId).toBe(target.id);
    expect(refreshedPayment?.toAccountId).toBe(target.id);

    const metadata = await accountQueryRepository.findMetadata(WP, target.id);
    expect(metadata?.payFromAccountId).toBe(target.id);
    expect(await accountQueryRepository.findMetadata(WP, source.id)).toBeNull();
    const snapshots = await database.collections
      .get<BalanceSnapshot>('balance_snapshots')
      .query(Q.where('workplace_id', WP), Q.where('account_id', Q.oneOf([source.id, target.id])))
      .fetch();
    expect(snapshots).toHaveLength(0);
  });

  it('rejects an unbalanced posted journal before changing any merge references', async () => {
    const target = await createAccount(WP, {
      name: 'Keep unbalanced merge',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      workplaceId: WP,
    });
    const source = await createAccount(WP, {
      name: 'Fold unbalanced merge',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      workplaceId: WP,
    });
    const equity = await accountWriteRepository.create({
      name: 'Unbalanced merge equity',
      accountType: AccountType.EQUITY,
      currencyCode: 'USD',
      workplaceId: WP,
    });
    await database.write(async () => {
      const journal = await database.collections.get<Journal>('journals').create(record => {
        record.workplaceId = WP;
        record.journalDate = Date.now();
        record.description = 'Legacy unbalanced posted journal';
        record.currencyCode = 'USD';
        record.status = JournalStatus.POSTED;
        record.totalAmount = 25;
        record.transactionCount = 2;
        record.displayType = JournalDisplayType.TRANSFER;
        record.createdAt = new Date();
        record.updatedAt = new Date();
      });
      const transactions = database.collections.get<Transaction>('transactions');
      await transactions.create(record => {
        record.workplaceId = WP;
        record.journalId = journal.id;
        record.accountId = source.id;
        record.amount = 25;
        record.transactionType = TransactionType.DEBIT;
        record.currencyCode = 'USD';
        record.transactionDate = Date.now();
        record.createdAt = new Date();
        record.updatedAt = new Date();
      });
      await transactions.create(record => {
        record.workplaceId = WP;
        record.journalId = journal.id;
        record.accountId = equity.id;
        record.amount = 24;
        record.transactionType = TransactionType.CREDIT;
        record.currencyCode = 'USD';
        record.transactionDate = Date.now();
        record.createdAt = new Date();
        record.updatedAt = new Date();
      });
    });
    const budget = await budgetRepository.create(
      WP,
      {
        name: 'Merge stays intact on balance failure',
        amount: 100,
        currencyCode: 'USD',
        startMonth: '2026-09',
        assetAccountIds: [source.id],
      },
      [source.id],
    );
    const batchSpy = jest.spyOn(database, 'batch');

    await expect(mergeAccounts(WP, target.id, [source.id])).rejects.toThrow(/differ by/);

    expect(batchSpy).not.toHaveBeenCalled();
    expect(await accountQueryRepository.find(WP, source.id)).toBeTruthy();
    expect(await transactionQueryRepository.findAllByAccountIds(WP, [source.id])).toHaveLength(1);
    expect(await transactionQueryRepository.findAllByAccountIds(WP, [target.id])).toHaveLength(0);
    expect((await budgetRepository.find(WP, budget.id))?.assetAccountIds).toBe(
      JSON.stringify([source.id]),
    );
    expect((await budgetRepository.getScopes(WP, budget.id)).map(scope => scope.accountId)).toEqual(
      [source.id],
    );
    const targetAudits = await auditRepository.findByEntity('account', target.id, WP);
    expect(targetAudits.some(audit => audit.changes.includes('MERGE_ACCOUNTS'))).toBe(false);
  });

  it('merges multiple sources without duplicating colliding budget scopes or funding ids', async () => {
    const target = await createAccount(WP, {
      name: 'Keep',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      workplaceId: WP,
    });
    const sourceA = await createAccount(WP, {
      name: 'Fold A',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      workplaceId: WP,
    });
    const sourceB = await createAccount(WP, {
      name: 'Fold B',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      workplaceId: WP,
    });

    const budget = await budgetRepository.create(
      WP,
      {
        name: 'Colliding budget',
        amount: 100,
        currencyCode: 'USD',
        startMonth: '2026-08',
        assetAccountIds: [target.id, sourceA.id, sourceB.id],
      },
      [target.id, sourceA.id, sourceB.id],
    );
    const paymentData = {
      name: 'Shared payment',
      amount: 50,
      currencyCode: 'USD',
      intervalN: 1,
      intervalType: PlannedPaymentInterval.MONTHLY,
      startDate: 1_700_000_000_000,
      nextOccurrence: 1_700_000_000_000,
      status: PlannedPaymentStatus.ACTIVE,
      isAutoPost: true,
    } as const;
    const targetPayment = await plannedPaymentRepository.create(WP, {
      ...paymentData,
      fromAccountId: target.id,
      toAccountId: target.id,
    });
    const sourcePayment = await plannedPaymentRepository.create(WP, {
      ...paymentData,
      fromAccountId: sourceA.id,
      toAccountId: sourceA.id,
    });

    await mergeAccounts(WP, target.id, [sourceA.id, sourceB.id]);

    const scopes = await budgetRepository.getScopes(WP, budget.id);
    expect(scopes).toHaveLength(1);
    expect(scopes[0].accountId).toBe(target.id);
    expect((await budgetRepository.find(WP, budget.id))?.assetAccountIds).toBe(
      JSON.stringify([target.id]),
    );
    expect((await plannedPaymentRepository.find(WP, targetPayment.id))?.status).toBe(
      PlannedPaymentStatus.ACTIVE,
    );
    expect((await plannedPaymentRepository.find(WP, sourcePayment.id))?.status).toBe(
      PlannedPaymentStatus.PAUSED,
    );
  });

  it('is safe to retry a completed merge without creating new references', async () => {
    const target = await createAccount(WP, {
      name: 'Keep',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      workplaceId: WP,
    });
    const source = await createAccount(WP, {
      name: 'Fold',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      workplaceId: WP,
    });

    await mergeAccounts(WP, target.id, [source.id]);
    await expect(mergeAccounts(WP, target.id, [source.id])).rejects.toThrow();

    expect(await accountQueryRepository.findWithDeleted(WP, source.id)).toEqual(
      expect.objectContaining({ deletedAt: expect.any(Date) }),
    );
    expect(
      (await auditRepository.findByEntity('account', target.id, WP)).filter(
        audit => audit.action === AuditAction.UPDATE,
      ),
    ).toHaveLength(1);
  });

  it('does not partially mutate when dependent merge preparation fails', async () => {
    const target = await createAccount(WP, {
      name: 'Keep',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      workplaceId: WP,
    });
    const source = await createAccount(WP, {
      name: 'Fold',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      workplaceId: WP,
    });
    const budget = await budgetRepository.create(
      WP,
      {
        name: 'Rollback budget',
        amount: 100,
        currencyCode: 'USD',
        startMonth: '2026-08',
        assetAccountIds: [source.id],
      },
      [source.id],
    );
    const equity = await accountWriteRepository.create({
      name: 'Rollback equity',
      accountType: AccountType.EQUITY,
      currencyCode: 'USD',
      workplaceId: WP,
    });
    await createJournalFixture(
      {
        description: 'Rollback transaction',
        journalDate: Date.now(),
        currencyCode: 'USD',
        totalAmount: 25,
        displayType: JournalDisplayType.EXPENSE,
        transactions: [
          { accountId: source.id, amount: 25, transactionType: TransactionType.DEBIT },
          { accountId: equity.id, amount: 25, transactionType: TransactionType.CREDIT },
        ],
        calculatedBalances: new Map([
          [source.id, 25],
          [equity.id, 25],
        ]),
      },
      WP,
    );
    const fetchSpy = jest
      .spyOn(budgetRepository, 'findAllWithAssetAccountIds')
      .mockRejectedValueOnce(new Error('boom'));

    await expect(mergeAccounts(WP, target.id, [source.id])).rejects.toThrow('boom');
    fetchSpy.mockRestore();

    expect(await accountQueryRepository.find(WP, source.id)).toBeTruthy();
    expect(await transactionQueryRepository.findAllByAccountIds(WP, [source.id])).toHaveLength(1);
    expect(await transactionQueryRepository.findAllByAccountIds(WP, [target.id])).toHaveLength(0);
    expect((await budgetRepository.find(WP, budget.id))?.assetAccountIds).toBe(
      JSON.stringify([source.id]),
    );
    expect(
      (await auditRepository.findByEntity('account', target.id, WP)).filter(
        audit => audit.action === AuditAction.UPDATE,
      ),
    ).toHaveLength(0);
  });

  it('does not corrupt references when the same merge is requested concurrently', async () => {
    const target = await createAccount(WP, {
      name: 'Keep',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      workplaceId: WP,
    });
    const source = await createAccount(WP, {
      name: 'Fold',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      workplaceId: WP,
    });

    const results = await Promise.allSettled([
      mergeAccounts(WP, target.id, [source.id]),
      mergeAccounts(WP, target.id, [source.id]),
    ]);

    expect(results.some(result => result.status === 'fulfilled')).toBe(true);
    expect(await accountQueryRepository.find(WP, source.id)).toBeNull();
    expect(await assertNoLiveAccountReferences(WP, [source.id])).toBeUndefined();
  });

  it('retargets unique source matchers to the target account', async () => {
    const target = await createAccount(WP, {
      name: 'Keep',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      workplaceId: WP,
    });
    const source = await createAccount(WP, {
      name: 'Fold',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      workplaceId: WP,
    });
    const matcher = await saveAccountMatcher(WP, {
      accountId: source.id,
      definition: { version: 1, sender: { op: 'contains', value: 'BANK-UNIQUE' } },
    });

    await mergeAccounts(WP, target.id, [source.id]);

    const retargeted = await accountMatcherRepository.find(WP, matcher.id);
    expect(retargeted?.accountId).toBe(target.id);
    expect(retargeted?.isEnabled).toBe(true);
    await expect(assertNoLiveAccountReferences(WP, [source.id])).resolves.toBeUndefined();
  });

  it('keeps the target duplicate, earliest creation time, and disables if either copy is disabled', async () => {
    const target = await createAccount(WP, {
      name: 'Keep',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      workplaceId: WP,
    });
    const source = await createAccount(WP, {
      name: 'Fold',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      workplaceId: WP,
    });
    const definition = {
      version: 1 as const,
      sender: { op: 'contains' as const, value: 'BANK-DUP' },
    };
    const sourceMatcher = await saveAccountMatcher(WP, {
      accountId: source.id,
      definition,
    });
    await setAccountMatcherEnabled(WP, sourceMatcher.id, false);
    const targetMatcher = await saveAccountMatcher(WP, {
      accountId: target.id,
      definition,
    });
    const earliestCreatedAt = sourceMatcher.createdAt.getTime();

    await mergeAccounts(WP, target.id, [source.id]);

    const kept = await accountMatcherRepository.find(WP, targetMatcher.id);
    expect(kept?.accountId).toBe(target.id);
    expect(kept?.isEnabled).toBe(false);
    expect(kept?.createdAt.getTime()).toBe(earliestCreatedAt);
    expect(await accountMatcherRepository.find(WP, sourceMatcher.id)).toBeNull();
    const audits = await auditRepository.findByEntity('account_matcher', targetMatcher.id, WP);
    expect(audits.some(audit => audit.eventType === 'account_matcher.disabled')).toBe(true);
  });

  it('unions source dismissals onto target without removing an accepted target matcher', async () => {
    const target = await createAccount(WP, {
      name: 'Keep',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      workplaceId: WP,
    });
    const source = await createAccount(WP, {
      name: 'Fold',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      workplaceId: WP,
    });
    const dismissedDefinition = {
      version: 1 as const,
      sender: { op: 'contains' as const, value: 'BANK-DISMISSED' },
    };
    const acceptedDefinition = {
      version: 1 as const,
      sender: { op: 'contains' as const, value: 'BANK-ACCEPTED' },
    };
    const existingTargetDismissal = {
      version: 1 as const,
      sender: { op: 'contains' as const, value: 'BANK-TARGET-DISMISSED' },
    };
    const accepted = await saveAccountMatcher(WP, {
      accountId: target.id,
      definition: acceptedDefinition,
    });
    seedMatcherSuppression(WP, source.id, conditionsKeyFor(dismissedDefinition), 'dismissed');
    seedMatcherSuppression(WP, target.id, conditionsKeyFor(existingTargetDismissal), 'dismissed');

    await mergeAccounts(WP, target.id, [source.id]);

    expect((await accountMatcherRepository.find(WP, accepted.id))?.accountId).toBe(target.id);
    expect(preferences.accountMatchers.list(WP, target.id)).toEqual([
      {
        accountId: target.id,
        conditionsKey: conditionsKeyFor(dismissedDefinition),
        reason: 'dismissed',
      },
      {
        accountId: target.id,
        conditionsKey: conditionsKeyFor(existingTargetDismissal),
        reason: 'dismissed',
      },
    ]);
  });

  it('post-merge invariant catches a matcher row left on a source account', async () => {
    const source = await createAccount(WP, {
      name: 'Stale source',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      workplaceId: WP,
    });
    await saveAccountMatcher(WP, {
      accountId: source.id,
      definition: { version: 1, sender: { op: 'contains', value: 'BANK-STALE' } },
    });

    await expect(assertNoLiveAccountReferences(WP, [source.id])).rejects.toThrow(
      'account_matchers',
    );
  });

  it('applyAccountArchiveChanges archives primary + child in one write', async () => {
    const parent = await createAccount(WP, {
      name: 'Cash',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      workplaceId: WP,
      icon: Icon.Wallet,
    });
    const child = await createAccount(WP, {
      name: 'Cash Sub',
      accountType: AccountType.ASSET,
      currencyCode: 'USD',
      workplaceId: WP,
      parentAccountId: parent.id,
      icon: Icon.Wallet,
    });

    const applied = await applyAccountArchiveChanges(WP, {
      toArchive: [parent.id, child.id],
      toUnarchive: [],
    });

    expect(applied).toBe(true);
    const updated = await accountQueryRepository.find(WP, parent.id);
    expect(updated?.archivedAt).toBeTruthy();
    const refreshedChild = await accountQueryRepository.find(WP, child.id);
    expect(refreshedChild?.archivedAt).toBeTruthy();
  });
});
