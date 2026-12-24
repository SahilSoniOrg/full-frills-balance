import { database } from '@/src/data/database/Database';
import { accountWriteRepository } from '@/src/data/repositories/account';
import { budgetRepository } from '@/src/data/repositories/BudgetRepository';
import { plannedPaymentRepository } from '@/src/data/repositories/PlannedPaymentRepository';
import { deleteAccount } from '@/src/services/accounts/accountDeleteCommands';
import { balanceReadService } from '@/src/services/balance/balanceReadService';
import { budgetWriteService } from '@/src/services/budget/budgetWriteService';
import {
  createPlannedPayment,
  deletePlannedPayment,
  updatePlannedPayment,
} from '@/src/services/planned-payment/plannedPaymentCommands';
import { rebuildQueueService } from '@/src/services/RebuildQueueService';
import { resetJournalIntegrationWorkplace } from '@/src/testing/journalFixtures';
import { AccountType, JournalStatus, PlannedPaymentInterval } from '@/src/types/enums';
import type { AccountId, BudgetId, PlannedPaymentId, WorkplaceId } from '@/src/types/ids';
import { Q } from '@nozbe/watermelondb';
import { fuzzStateMachine } from './explore';
import { withLeakGuard } from './leakGuard';

type CommitmentModel = {
  workplace: WorkplaceId;
  cashAccountId: AccountId;
  expenseAccountId: AccountId;
  deletedAccountId: AccountId;
  plannedIds: PlannedPaymentId[];
  budgetIds: BudgetId[];
  seq: number;
};

type CommitmentAction =
  | { type: 'createPlanned'; amount: number; intervalN: number }
  | { type: 'updatePlanned'; index: number; amount: number }
  | { type: 'deletePlanned'; index: number }
  | { type: 'createBudget'; amount: number; intervalN: number }
  | { type: 'updateBudget'; index: number; amount: number }
  | { type: 'deleteBudget'; index: number }
  | { type: 'rejectInvalidPlanned'; badIntervalN: number }
  | { type: 'rejectInvalidBudget'; badIntervalN: number }
  | { type: 'rejectDeletedAccountWrite' }
  | { type: 'rejectBlockedAccountDelete' };

const tableCounts = () =>
  Promise.all(
    [
      'planned_payments',
      'budgets',
      'budget_scopes',
      'journals',
      'transactions',
      'audit_logs',
      'accounts',
    ].map(table => database.collections.get(table).query().fetchCount()),
  );

describe('Planned payments & budgets functional + rollback fuzzing', () => {
  it('never leaks planned payments into posted ledger balances and rolls back invalid mutations atomically', async () => {
    await withLeakGuard(
      async () => {
        await fuzzStateMachine<CommitmentModel, CommitmentAction>({
          initialModel: async () => {
            const { cashAccountId, expenseAccountId } = await resetJournalIntegrationWorkplace();
            const workplace = 'wp-1' as WorkplaceId;
            const deleted = await accountWriteRepository.create({
              name: 'Deleted Scope',
              accountType: AccountType.EXPENSE,
              currencyCode: 'USD',
              workplaceId: workplace,
            });
            await deleteAccount(deleted.id, workplace);
            return {
              workplace,
              cashAccountId,
              expenseAccountId,
              deletedAccountId: deleted.id,
              plannedIds: [],
              budgetIds: [],
              seq: 1,
            };
          },
          boundaryActions: [
            { type: 'rejectInvalidPlanned', badIntervalN: 0 },
            { type: 'rejectInvalidPlanned', badIntervalN: 10000 },
            { type: 'rejectInvalidBudget', badIntervalN: -1 },
            { type: 'rejectDeletedAccountWrite' },
            { type: 'createPlanned', amount: 120, intervalN: 1 },
            { type: 'createBudget', amount: 500, intervalN: 1 },
            { type: 'rejectBlockedAccountDelete' },
          ],
          actions: [
            {
              name: 'createPlanned',
              generate: rng => ({
                type: 'createPlanned',
                amount: rng.pick([15, 100, 450, 1200] as const),
                intervalN: rng.pick([1, 2, 4, 12] as const),
              }),
              run: async (model, action) => {
                if (action.type !== 'createPlanned') return;
                const created = await createPlannedPayment(model.workplace, {
                  name: `Plan-${model.seq++}`,
                  amount: action.amount,
                  currencyCode: 'USD',
                  fromAccountId: model.cashAccountId,
                  toAccountId: model.expenseAccountId,
                  intervalN: action.intervalN,
                  intervalType: PlannedPaymentInterval.MONTHLY,
                  startDate: Date.now() + 7 * 24 * 60 * 60 * 1000,
                  isAutoPost: false,
                });
                model.plannedIds.push(created.id);
              },
            },
            {
              name: 'updatePlanned',
              canRun: model => model.plannedIds.length > 0,
              generate: (rng, model) => ({
                type: 'updatePlanned',
                index: rng.int(0, model.plannedIds.length - 1),
                amount: rng.pick([50, 225, 899] as const),
              }),
              run: async (model, action) => {
                if (action.type !== 'updatePlanned') return;
                const id = model.plannedIds[action.index];
                await updatePlannedPayment(model.workplace, id, {
                  name: `Plan-updated-${model.seq++}`,
                  amount: action.amount,
                  currencyCode: 'USD',
                  fromAccountId: model.cashAccountId,
                  toAccountId: model.expenseAccountId,
                  intervalN: 1,
                  intervalType: PlannedPaymentInterval.MONTHLY,
                  startDate: Date.now() + 10 * 24 * 60 * 60 * 1000,
                  isAutoPost: false,
                });
              },
            },
            {
              name: 'deletePlanned',
              canRun: model => model.plannedIds.length > 0,
              generate: (rng, model) => ({
                type: 'deletePlanned',
                index: rng.int(0, model.plannedIds.length - 1),
              }),
              run: async (model, action) => {
                if (action.type !== 'deletePlanned') return;
                const [id] = model.plannedIds.splice(action.index, 1);
                await deletePlannedPayment(model.workplace, id);
              },
            },
            {
              name: 'createBudget',
              generate: rng => ({
                type: 'createBudget',
                amount: rng.pick([100, 350, 1000] as const),
                intervalN: rng.pick([1, 2, 3] as const),
              }),
              run: async (model, action) => {
                if (action.type !== 'createBudget') return;
                const budget = await budgetWriteService.createBudget(
                  model.workplace,
                  {
                    name: `Budget-${model.seq++}`,
                    amount: action.amount,
                    currencyCode: 'USD',
                    startMonth: '2026-10',
                    intervalN: action.intervalN,
                  },
                  [model.expenseAccountId],
                );
                model.budgetIds.push(budget.id);
              },
            },
            {
              name: 'updateBudget',
              canRun: model => model.budgetIds.length > 0,
              generate: (rng, model) => ({
                type: 'updateBudget',
                index: rng.int(0, model.budgetIds.length - 1),
                amount: rng.pick([250, 750, 1500] as const),
              }),
              run: async (model, action) => {
                if (action.type !== 'updateBudget') return;
                const id = model.budgetIds[action.index];
                await budgetWriteService.updateBudget(
                  model.workplace,
                  id,
                  { amount: action.amount },
                  [model.expenseAccountId],
                );
              },
            },
            {
              name: 'deleteBudget',
              canRun: model => model.budgetIds.length > 0,
              generate: (rng, model) => ({
                type: 'deleteBudget',
                index: rng.int(0, model.budgetIds.length - 1),
              }),
              run: async (model, action) => {
                if (action.type !== 'deleteBudget') return;
                const [id] = model.budgetIds.splice(action.index, 1);
                await budgetWriteService.deleteBudget(model.workplace, id);
              },
            },
            {
              name: 'rejectInvalidPlanned',
              generate: rng => ({
                type: 'rejectInvalidPlanned',
                badIntervalN: rng.pick([0, -1, 1.5, 10000] as const),
              }),
              run: async (model, action) => {
                if (action.type !== 'rejectInvalidPlanned') return;
                const before = await tableCounts();
                await expect(
                  createPlannedPayment(model.workplace, {
                    name: 'BadPlan',
                    amount: 100,
                    currencyCode: 'USD',
                    fromAccountId: model.cashAccountId,
                    toAccountId: model.expenseAccountId,
                    intervalN: action.badIntervalN,
                    intervalType: PlannedPaymentInterval.MONTHLY,
                    startDate: Date.now() + 7 * 24 * 60 * 60 * 1000,
                    isAutoPost: false,
                  }),
                ).rejects.toThrow();
                expect(await tableCounts()).toEqual(before);
              },
            },
            {
              name: 'rejectInvalidBudget',
              generate: rng => ({
                type: 'rejectInvalidBudget',
                badIntervalN: rng.pick([0, -2, 1.25, 10001] as const),
              }),
              run: async (model, action) => {
                if (action.type !== 'rejectInvalidBudget') return;
                const before = await tableCounts();
                await expect(
                  budgetWriteService.createBudget(
                    model.workplace,
                    {
                      name: 'BadBudget',
                      amount: 500,
                      currencyCode: 'USD',
                      startMonth: '2026-10',
                      intervalN: action.badIntervalN,
                    },
                    [model.expenseAccountId],
                  ),
                ).rejects.toThrow();
                expect(await tableCounts()).toEqual(before);
              },
            },
            {
              name: 'rejectDeletedAccountWrite',
              generate: () => ({ type: 'rejectDeletedAccountWrite' }),
              run: async model => {
                const before = await tableCounts();
                await expect(
                  budgetWriteService.createBudget(
                    model.workplace,
                    {
                      name: 'DeletedAccountBudget',
                      amount: 500,
                      currencyCode: 'USD',
                      startMonth: '2026-10',
                    },
                    [model.deletedAccountId],
                  ),
                ).rejects.toThrow(/missing or deleted account/i);
                expect(await tableCounts()).toEqual(before);
              },
            },
            {
              name: 'rejectBlockedAccountDelete',
              canRun: model => model.plannedIds.length > 0 || model.budgetIds.length > 0,
              generate: () => ({ type: 'rejectBlockedAccountDelete' }),
              run: async model => {
                const before = await tableCounts();
                await expect(
                  deleteAccount(model.expenseAccountId, model.workplace),
                ).rejects.toThrow(/cannot be deleted/i);
                expect(await tableCounts()).toEqual(before);
              },
            },
          ],
          assertInvariants: async model => {
            await rebuildQueueService.flush();

            // Planned payments must NEVER mutate active POSTED ledger balances or create posted journals.
            const postedCount = await database.collections
              .get('journals')
              .query(
                Q.where('workplace_id', model.workplace),
                Q.where('status', JournalStatus.POSTED),
                Q.where('deleted_at', Q.eq(null)),
              )
              .fetchCount();
            expect(postedCount).toBe(0);

            const cash = await balanceReadService.getAccountBalance(
              model.cashAccountId,
              model.workplace,
            );
            const expense = await balanceReadService.getAccountBalance(
              model.expenseAccountId,
              model.workplace,
            );
            expect(cash.balance).toBe(0);
            expect(expense.balance).toBe(0);

            const activePlanned = await plannedPaymentRepository.findAllActive(model.workplace);
            expect(activePlanned.map(p => p.id).sort()).toEqual([...model.plannedIds].sort());

            const activeBudgets = await budgetRepository.findAllActive(model.workplace);
            expect(activeBudgets.map(b => b.id).sort()).toEqual([...model.budgetIds].sort());
          },
          teardown: async () => {
            rebuildQueueService.stop();
          },
        });
      },
      { checkTimers: false },
    );
  }, 90000);
});
