import {
  balancedUsdExpenseTransactions,
  createJournalFixture,
  resetJournalIntegrationWorkplace,
} from '@/src/testing/journalFixtures';
import { JournalStatus, TransactionType } from '@/src/types/enums';
import { asWorkplaceId } from '@/src/types/ids';
import { readReportInputs } from '../reportInputReader';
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
});
