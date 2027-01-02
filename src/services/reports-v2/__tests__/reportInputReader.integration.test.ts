import { database } from '@/src/data/database/Database';
import { firstValueFrom, skip, timeout } from 'rxjs';
import { observeReportInputChanges } from '../reportInputChanges';
import { reactiveCacheCoordinator } from '@/src/services/reactive/ReactiveCacheCoordinator';
import { accountWriteRepository } from '@/src/data/repositories/account';
import { balanceReadService } from '@/src/services/balance/balanceReadService';
import { exchangeRateService } from '@/src/services/exchange-rate-service';
import {
  balancedUsdExpenseTransactions,
  createJournalFixture,
  resetJournalIntegrationWorkplace,
} from '@/src/testing/journalFixtures';
import { AccountType, JournalStatus, TransactionType } from '@/src/types/enums';
import { asWorkplaceId } from '@/src/types/ids';
import { readReportInputs } from '../reportInputReader';
import { reportsV2Engine } from '../reportQueryEngine';
import type { ReportQuery } from '../types/query';

const allTimeQuery: ReportQuery = {
  workplaceId: asWorkplaceId('wp-1'),
  period: { startDate: 0, endDate: Date.UTC(2026, 9, 13), timeZone: 'UTC' },
  targetCurrency: 'USD',
  basis: 'ACTUAL_PLUS_PLANNED',
  comparison: 'NONE',
  granularity: 'AUTO',
  sections: ['spending'],
};

describe('Reports V2 input period', () => {
  it('refreshes the report after a balance rebuild that keeps the same transaction count', async () => {
    const { cashAccountId, expenseAccountId } = await resetJournalIntegrationWorkplace();
    const { workplaceId } = allTimeQuery;
    const journal = await createJournalFixture(
      {
        journalDate: Date.UTC(2026, 9, 10),
        currencyCode: 'USD',
        transactions: balancedUsdExpenseTransactions(cashAccountId, expenseAccountId, 10),
      },
      workplaceId,
    );
    const [line] = await journal.transactions.fetch();
    try {
      const changed = firstValueFrom(
        observeReportInputChanges(workplaceId).pipe(skip(1), timeout(2000)),
      );
      await database.write(() =>
        line.update(record => {
          record.runningBalance = 30;
        }),
      );
      await expect(changed).resolves.toBeUndefined();
    } finally {
      reactiveCacheCoordinator.clearAll(workplaceId);
    }
  });

  it('reads opening and closing leaf balances without lifetime counts or spot conversions', async () => {
    const { cashAccountId, expenseAccountId } = await resetJournalIntegrationWorkplace();
    const startDate = Date.UTC(2026, 9, 10);
    for (const [date, amount] of [
      [startDate - 1, 100],
      [startDate, 90],
    ]) {
      await createJournalFixture(
        {
          journalDate: date,
          status: JournalStatus.POSTED,
          currencyCode: 'USD',
          transactions: balancedUsdExpenseTransactions(cashAccountId, expenseAccountId, 10),
          calculatedBalances: new Map([[cashAccountId, amount]]),
        },
        allTimeQuery.workplaceId,
      );
    }
    const fullRead = jest.spyOn(balanceReadService, 'getAccountBalances');
    const rate = jest
      .spyOn(exchangeRateService, 'getHistoricalRate')
      .mockImplementation(async (_from, _to, date) => ({
        rate: date < startDate ? 0.8 : 0.9,
        requestedDate: date,
        effectiveDate: date,
        source: 'test',
      }));
    try {
      const inputs = await readReportInputs({
        ...allTimeQuery,
        period: { ...allTimeQuery.period, startDate },
        accountIds: [cashAccountId],
        sections: ['overview'],
        targetCurrency: 'EUR',
      });
      expect(inputs.opening.balances).toMatchObject([{ balance: 100, reportCurrencyBalance: 80 }]);
      expect(inputs.closing.balances).toMatchObject([{ balance: 90, reportCurrencyBalance: 81 }]);
      expect(fullRead).not.toHaveBeenCalled();
    } finally {
      rate.mockRestore();
      fullRead.mockRestore();
    }
  });

  it('includes a scheduled cash movement before the first posted journal on All time', async () => {
    const { cashAccountId, expenseAccountId } = await resetJournalIntegrationWorkplace();
    const { workplaceId, period } = allTimeQuery;
    const plannedDate = Date.UTC(2026, 9, 7);
    const postedDate = Date.UTC(2026, 9, 10);
    const transactions = balancedUsdExpenseTransactions(cashAccountId, expenseAccountId, 20);
    const planned = await createJournalFixture(
      {
        journalDate: plannedDate,
        status: JournalStatus.PLANNED,
        currencyCode: 'USD',
        transactions,
      },
      workplaceId,
    );
    await createJournalFixture(
      { journalDate: postedDate, status: JournalStatus.POSTED, currencyCode: 'USD', transactions },
      workplaceId,
    );

    const withPlanned = await readReportInputs(allTimeQuery);
    expect(withPlanned.period).toEqual({ ...period, startDate: plannedDate });
    expect(withPlanned.currentFacts).toContainEqual(
      expect.objectContaining({
        journalId: planned.id,
        accountId: cashAccountId,
        signedBalanceDelta: -20,
      }),
    );

    const actualOnly = await readReportInputs({ ...allTimeQuery, basis: 'ACTUAL' });
    expect(actualOnly.period).toEqual({ ...period, startDate: postedDate });
    expect(actualOnly.snapshot.plannedFacts).toEqual([]);
  });

  it('anchors a planned-only account scope even when health reads the whole workplace', async () => {
    const { cashAccountId, expenseAccountId, incomeAccountId } =
      await resetJournalIntegrationWorkplace();
    const { workplaceId, period } = allTimeQuery;
    await createJournalFixture(
      {
        journalDate: Date.UTC(2026, 9, 5),
        status: JournalStatus.PLANNED,
        currencyCode: 'USD',
        transactions: balancedUsdExpenseTransactions(cashAccountId, expenseAccountId, 10),
      },
      workplaceId,
    );
    const plannedDate = Date.UTC(2026, 9, 7);
    await createJournalFixture(
      {
        journalDate: plannedDate,
        status: JournalStatus.PLANNED,
        currencyCode: 'USD',
        transactions: [
          { accountId: cashAccountId, amount: 30, transactionType: TransactionType.DEBIT },
          { accountId: incomeAccountId, amount: 30, transactionType: TransactionType.CREDIT },
        ],
      },
      workplaceId,
    );
    const scopedQuery: ReportQuery = {
      ...allTimeQuery,
      sections: ['income', 'health'],
      accountIds: [incomeAccountId],
    };

    const scoped = await readReportInputs(scopedQuery);
    expect(scoped.period).toEqual({ ...period, startDate: plannedDate });
    expect(scoped.currentFacts.map(fact => fact.accountId)).toEqual([incomeAccountId]);

    const empty = await readReportInputs({ ...scopedQuery, basis: 'ACTUAL' });
    expect(empty.period).toEqual(period);
    expect(empty.currentFacts).toEqual([]);
  });

  it('nets scoped cash legs before rounding a scheduled transfer in the report currency', async () => {
    const { cashAccountId } = await resetJournalIntegrationWorkplace();
    const { workplaceId } = allTimeQuery;
    const createCashAccount = (name: string) =>
      accountWriteRepository.create({
        name,
        accountType: AccountType.ASSET,
        currencyCode: 'USD',
        workplaceId,
      });
    const first = await createCashAccount('Cash one');
    const second = await createCashAccount('Cash two');
    const journalDate = Date.UTC(2026, 9, 7);
    await createJournalFixture(
      {
        journalDate,
        status: JournalStatus.PLANNED,
        currencyCode: 'USD',
        transactions: [
          { accountId: cashAccountId, amount: 0.06, transactionType: TransactionType.CREDIT },
          { accountId: first.id, amount: 0.03, transactionType: TransactionType.DEBIT },
          { accountId: second.id, amount: 0.03, transactionType: TransactionType.DEBIT },
        ],
      },
      workplaceId,
    );
    const query: ReportQuery = { ...allTimeQuery, targetCurrency: 'EUR', sections: ['forecast'] };
    const historicalRate = jest.spyOn(exchangeRateService, 'getHistoricalRate').mockResolvedValue({
      rate: 0.84,
      requestedDate: journalDate,
      effectiveDate: journalDate,
      source: 'test',
    });
    try {
      const allCash = await reportsV2Engine.run(query);
      expect(allCash.measures.scheduledInflows).toMatchObject({ amount: 0 });
      expect(allCash.measures.scheduledOutflows).toMatchObject({ amount: 0 });
      expect(allCash.measures.projectedClosingCash).toMatchObject({ amount: 0 });
      expect(allCash.sections.find(section => section.id === 'forecast')?.rows).toEqual([]);

      const incomingCash = await reportsV2Engine.run({
        ...query,
        accountIds: [first.id, second.id],
      });
      expect(incomingCash.measures.scheduledInflows).toMatchObject({ amount: 0.05 });
      expect(incomingCash.measures.projectedClosingCash).toMatchObject({ amount: 0.05 });
      expect(incomingCash.sections.find(section => section.id === 'forecast')?.rows).toMatchObject([
        { value: { amount: 0.05 } },
      ]);
    } finally {
      historicalRate.mockRestore();
    }
  });
});
