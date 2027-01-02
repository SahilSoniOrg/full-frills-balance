import Budget from '@/src/data/models/Budget';
import { budgetRepository } from '@/src/data/repositories/BudgetRepository';
import { transactionQueryRepository } from '@/src/data/repositories/transaction';
import { accountQueries } from '@/src/services/accounts/accountQueries';
import { exchangeRateService } from '@/src/services/exchange-rate-service';
import { observeActiveBudgetUsages } from '@/src/services/budget/budgetReadService';
import { calculateBudgetListUsage } from '@/src/services/budget/budgetCalculationHelpers';
import { AccountType } from '@/src/types/enums';
import { asAccountId, asBudgetId, asWorkplaceId } from '@/src/types/ids';
import { firstValueFrom, of } from 'rxjs';

jest.mock('@/src/data/repositories/BudgetRepository');
jest.mock('@/src/data/repositories/transaction');
jest.mock('@/src/services/accounts/accountQueries');
jest.mock('@/src/services/exchange-rate-service');
jest.mock('@/src/services/budget/budgetCalculationHelpers', () => ({
  ...jest.requireActual('@/src/services/budget/budgetCalculationHelpers'),
  calculateBudgetListUsage: jest.fn(),
}));

const workplaceId = asWorkplaceId('wp-batch');

describe('observeActiveBudgetUsages', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(exchangeRateService.observeSpotRateUpdates).mockReturnValue(of(''));
    jest.mocked(calculateBudgetListUsage).mockImplementation(async (_wp, requests) =>
      requests.map(request => ({
        spent: 1,
        remaining: request.amount - 1,
        budgetAmount: request.amount,
        usagePercent: request.amount > 0 ? 0.1 : 0,
      })),
    );
  });

  it('skips account and FX subscriptions when the ledger has no budgets', async () => {
    expect(await firstValueFrom(observeActiveBudgetUsages(workplaceId, Date.now(), []))).toEqual(
      [],
    );
    expect(accountQueries.observeAll).not.toHaveBeenCalled();
    expect(exchangeRateService.observeSpotRateUpdates).not.toHaveBeenCalled();
  });

  it('shares one transaction observer per identical scope and period across budgets', async () => {
    const expense = { id: asAccountId('expense-1'), accountType: AccountType.EXPENSE };
    jest.mocked(accountQueries.observeAll).mockReturnValue(of([expense]) as never);
    const budgetA = { id: asBudgetId('b-a'), amount: 10, currencyCode: 'USD' } as Budget;
    const budgetB = { id: asBudgetId('b-b'), amount: 20, currencyCode: 'USD' } as Budget;
    jest.mocked(budgetRepository.observeAllActive).mockReturnValue(of([budgetA, budgetB]));
    jest
      .mocked(budgetRepository.observeScopes)
      .mockImplementation(
        (_wp, budgetId) => of([{ accountId: asAccountId('expense-1'), budgetId }]) as never,
      );
    const txObserve = jest
      .fn()
      .mockReturnValue(of([{ id: 't1', accountId: 'expense-1', journalId: 'j1', amount: 1 }]));
    jest
      .mocked(transactionQueryRepository.observeBudgetTransactionsByJournalDateRange)
      .mockImplementation(txObserve);

    await firstValueFrom(observeActiveBudgetUsages(workplaceId, Date.now()));

    expect(txObserve).toHaveBeenCalledTimes(1);
    expect(calculateBudgetListUsage).toHaveBeenCalledTimes(1);
  });

  it('reuses caller-provided budgets without observeAllActive', async () => {
    const expense = { id: asAccountId('expense-1'), accountType: AccountType.EXPENSE };
    jest.mocked(accountQueries.observeAll).mockReturnValue(of([expense]) as never);
    const budget = { id: asBudgetId('b-only'), amount: 15, currencyCode: 'EUR' } as Budget;
    jest
      .mocked(budgetRepository.observeScopes)
      .mockReturnValue(of([{ accountId: asAccountId('expense-1'), budgetId: budget.id }]) as never);
    jest
      .mocked(transactionQueryRepository.observeBudgetTransactionsByJournalDateRange)
      .mockReturnValue(of([]));

    await firstValueFrom(observeActiveBudgetUsages(workplaceId, Date.now(), [budget]));

    expect(budgetRepository.observeAllActive).not.toHaveBeenCalled();
    expect(calculateBudgetListUsage).toHaveBeenCalledWith(
      workplaceId,
      expect.arrayContaining([expect.objectContaining({ amount: 15, currencyCode: 'EUR' })]),
    );
  });

  it('indexes batch results in budget order for overlapping scopes', async () => {
    const expense = { id: asAccountId('expense-1'), accountType: AccountType.EXPENSE };
    jest.mocked(accountQueries.observeAll).mockReturnValue(of([expense]) as never);
    const budgetA = { id: asBudgetId('b-a'), amount: 10, currencyCode: 'USD' } as Budget;
    const budgetB = { id: asBudgetId('b-b'), amount: 30, currencyCode: 'USD' } as Budget;
    jest.mocked(budgetRepository.observeAllActive).mockReturnValue(of([budgetA, budgetB]));
    jest
      .mocked(budgetRepository.observeScopes)
      .mockImplementation(
        (_wp, budgetId) => of([{ accountId: asAccountId('expense-1'), budgetId }]) as never,
      );
    jest
      .mocked(transactionQueryRepository.observeBudgetTransactionsByJournalDateRange)
      .mockReturnValue(of([]));
    jest.mocked(calculateBudgetListUsage).mockResolvedValueOnce([
      { spent: 2, remaining: 8, budgetAmount: 10, usagePercent: 0.2 },
      { spent: 4, remaining: 26, budgetAmount: 30, usagePercent: 0.13 },
    ]);

    const usages = await firstValueFrom(observeActiveBudgetUsages(workplaceId, Date.now()));

    expect(usages[0]?.budgetAmount).toBe(10);
    expect(usages[1]?.budgetAmount).toBe(30);
  });
});
