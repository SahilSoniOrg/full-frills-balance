import { database } from '@/src/data/database/Database';
import { budgetRepository } from '@/src/data/repositories/BudgetRepository';
import { syncOutboxRepository } from '@/src/data/repositories/SyncOutboxRepository';
import { workplaceRepository } from '@/src/data/repositories/WorkplaceRepository';
import { formatRecordKey } from '@/src/domain/sync/keys';
import { createAccount } from '@/src/services/accounts/accountCommands';
import { updateAccount } from '@/src/services/accounts/accountHierarchyCommands';
import { linkWorkplaceToCloud } from '@/src/testing/syncFixtures';
import { resetDatabase } from '@/src/testing/resetDatabase';
import { AccountType } from '@/src/types/enums';
import type { AccountId, BudgetId, WorkplaceId } from '@/src/types/ids';

const wp = 'wp-sync-producers' as WorkplaceId;

describe('Sync producer outbox & atomic rollback (DATA-01, DATA-03, DATA-09)', () => {
  beforeEach(async () => {
    await resetDatabase();
    await workplaceRepository.create({
      id: wp,
      name: 'Producer Books',
      icon: 'briefcase',
      defaultCurrencyCode: 'INR',
    });
    await linkWorkplaceToCloud(wp);
  });

  it('stages account create, hierarchy update, and audit events in sync_outbox_actions (DATA-01)', async () => {
    const parent = await createAccount(wp, {
      name: 'Living Expenses',
      accountType: AccountType.EXPENSE,
      currencyCode: 'INR',
      workplaceId: wp,
    });
    const child = await createAccount(wp, {
      name: 'Groceries',
      accountType: AccountType.EXPENSE,
      currencyCode: 'INR',
      parentAccountId: parent.id,
      workplaceId: wp,
    });
    await updateAccount(wp, child.id, { name: 'Organic Groceries' });

    const actions = await syncOutboxRepository.listActions(wp);
    const parentKey = formatRecordKey('account', parent.id);
    const childKey = formatRecordKey('account', child.id);

    const childCreateAction = actions.find(a =>
      a.writes.some(
        w =>
          w.recordKey === childKey &&
          w.payload &&
          'name' in w.payload &&
          w.payload.name === 'Groceries',
      ),
    );
    expect(childCreateAction).toBeDefined();
    expect(childCreateAction!.dependencies).toContain(parentKey);
    expect(childCreateAction!.auditEvents.length).toBeGreaterThanOrEqual(1);

    const childUpdateAction = actions.find(a =>
      a.writes.some(
        w =>
          w.recordKey === childKey &&
          w.payload &&
          'name' in w.payload &&
          w.payload.name === 'Organic Groceries',
      ),
    );
    expect(childUpdateAction).toBeDefined();
  });

  it('stages budget create, scope update, and delete tombstones in sync_outbox_actions (DATA-03)', async () => {
    const food = await createAccount(wp, {
      name: 'Food',
      accountType: AccountType.EXPENSE,
      currencyCode: 'INR',
      workplaceId: wp,
    });
    const dining = await createAccount(wp, {
      name: 'Dining',
      accountType: AccountType.EXPENSE,
      currencyCode: 'INR',
      workplaceId: wp,
    });

    const budget = await budgetRepository.create(
      wp,
      {
        name: 'Monthly Food',
        amount: 5000,
        currencyCode: 'INR',
        startMonth: '2026-12',
      },
      [food.id as AccountId],
    );
    const budgetKey = formatRecordKey('budget', budget.id);

    await budgetRepository.update(wp, budget, { amount: 6500 }, [dining.id as AccountId]);
    const refreshed = await budgetRepository.find(wp, budget.id as BudgetId);
    expect(refreshed).not.toBeNull();
    await budgetRepository.delete(wp, refreshed!);

    const actions = await syncOutboxRepository.listActions(wp);
    const budgetActions = actions.filter(a => a.writes.some(w => w.recordKey === budgetKey));
    expect(budgetActions.length).toBeGreaterThanOrEqual(3);

    const deleteAction = budgetActions.find(a =>
      a.writes.some(w => w.recordKey === budgetKey && w.deleted === true),
    );
    expect(deleteAction).toBeDefined();
  });

  it('leaves neither local rows nor outbox actions when a database batch fails, and allows later valid edits (DATA-09)', async () => {
    const baselineActions = await syncOutboxRepository.listActions(wp);
    const batchSpy = jest.spyOn(database, 'batch');
    batchSpy.mockRejectedValueOnce(new Error('SQLITE_FULL injected failure'));

    await expect(
      createAccount(wp, {
        name: 'Should Roll Back',
        accountType: AccountType.ASSET,
        currencyCode: 'INR',
        workplaceId: wp,
      }),
    ).rejects.toThrow('SQLITE_FULL injected failure');
    batchSpy.mockRestore();

    expect(await database.collections.get('accounts').query().fetchCount()).toBe(0);
    expect(await syncOutboxRepository.listActions(wp)).toHaveLength(baselineActions.length);

    // A subsequent valid edit must succeed and enqueue cleanly.
    const recovered = await createAccount(wp, {
      name: 'Recovered Account',
      accountType: AccountType.ASSET,
      currencyCode: 'INR',
      workplaceId: wp,
    });
    const afterActions = await syncOutboxRepository.listActions(wp);
    expect(afterActions.length).toBe(baselineActions.length + 1);
    expect(
      afterActions.some(a =>
        a.writes.some(w => w.recordKey === formatRecordKey('account', recovered.id)),
      ),
    ).toBe(true);
  });
});
