import { AccountType, JournalDisplayType, JournalStatus, TransactionType } from '@/src/types/enums';
import { asAccountId, asJournalId, asTransactionId, asWorkplaceId } from '@/src/types/ids';
import { buildSections, ReportsV2Engine } from './reportQueryEngine';
import type { ReportingFact } from './types/fact';
import type { ReportQuery } from './types/query';

describe('Reports V2 result rows', () => {
  it('runs section gating through the reader-to-engine seam', async () => {
    const query: ReportQuery = {
      workplaceId: asWorkplaceId('workplace-1'),
      period: { startDate: 0, endDate: 1, timeZone: 'UTC' },
      targetCurrency: 'INR',
      basis: 'ACTUAL',
      comparison: 'NONE',
      granularity: 'AUTO',
      sections: ['spending'],
    } as const;
    const inputReader = jest.fn(async () => ({
      snapshot: { actualFacts: [], plannedFacts: [], accounts: [], warnings: [] },
      period: query.period,
      comparisonPeriod: null,
      currentFacts: [],
      comparisonFacts: undefined,
      opening: { balances: [], warnings: [] },
      closing: { balances: [], warnings: [] },
      cashBalances: { openingBalances: [], closingBalances: [] },
      cashAccountIds: [],
      budgetRead: { budgets: [], warnings: [] },
      healthSnapshot: { actualFacts: [], plannedFacts: [], accounts: [], warnings: [] },
      planningAccounts: [],
      healthAccounts: [],
    }));
    const engine = new ReportsV2Engine(inputReader);

    const result = await engine.run(query);

    expect(inputReader).toHaveBeenCalledWith(query);
    expect(result.sections.map(section => section.id)).toEqual(['spending']);
  });

  it('keeps the opening balance without generating decades of empty forecast points', async () => {
    const endDate = Date.UTC(2026, 0, 1);
    const query: ReportQuery = {
      workplaceId: asWorkplaceId('workplace-1'),
      period: { startDate: 0, endDate, timeZone: 'UTC' },
      targetCurrency: 'USD',
      basis: 'ACTUAL',
      comparison: 'NONE',
      granularity: 'AUTO',
      sections: ['forecast'],
    };
    const snapshot = { actualFacts: [], plannedFacts: [], accounts: [], warnings: [] };
    const openingBalances = [
      { accountId: asAccountId('checking'), balance: 125, accountType: AccountType.ASSET },
    ];
    const engine = new ReportsV2Engine(async () => ({
      snapshot,
      period: query.period,
      comparisonPeriod: null,
      currentFacts: [],
      comparisonFacts: undefined,
      opening: { balances: openingBalances, warnings: [] },
      closing: { balances: [], warnings: [] },
      cashBalances: { openingBalances, closingBalances: [] },
      cashAccountIds: [asAccountId('checking')],
      budgetRead: { budgets: [], warnings: [] },
      healthSnapshot: snapshot,
      planningAccounts: [],
      healthAccounts: [],
    }));

    const result = await engine.run(query);
    const forecast = result.sections.find(section => section.id === 'forecast');
    expect(result.measures.projectedClosingCash).toMatchObject({ amount: 125 });
    expect(forecast?.visualizations).toMatchObject([
      { kind: 'LINE', series: [{ points: [{ date: endDate, value: { amount: 125 } }] }] },
    ]);
  });

  it('keeps KWD precision and excludes internal transfers from the 20 upcoming rows', async () => {
    const startDate = Date.UTC(2026, 0, 1);
    const query: ReportQuery = {
      workplaceId: asWorkplaceId('workplace-1'),
      period: { startDate, endDate: Date.UTC(2026, 0, 2) - 1, timeZone: 'UTC' },
      targetCurrency: 'KWD',
      basis: 'ACTUAL_PLUS_PLANNED',
      comparison: 'NONE',
      granularity: 'DAY',
      sections: ['forecast'],
    };
    const accountId = asAccountId('checking');
    const savingsId = asAccountId('savings');
    const plannedFact = (
      id: string,
      journalDate: number,
      signedBalanceDelta: number,
    ): ReportingFact => ({
      workplaceId: query.workplaceId,
      journalId: asJournalId(id),
      transactionId: asTransactionId(id),
      journalDate,
      transactionDate: journalDate,
      journalStatus: JournalStatus.PLANNED,
      accountId,
      accountType: AccountType.ASSET,
      accountPath: [accountId],
      isLeafAccount: true,
      transactionType: signedBalanceDelta > 0 ? TransactionType.DEBIT : TransactionType.CREDIT,
      journalDisplayType:
        signedBalanceDelta > 0 ? JournalDisplayType.INCOME : JournalDisplayType.EXPENSE,
      amount: Math.abs(signedBalanceDelta),
      currencyCode: query.targetCurrency,
      signedBalanceDelta,
    });
    const paymentDate = Date.UTC(2026, 0, 1, 18);
    const snapshot = {
      actualFacts: [],
      plannedFacts: [
        {
          ...plannedFact('transfer', startDate, -5.432),
          journalDisplayType: JournalDisplayType.TRANSFER,
        },
        {
          ...plannedFact('transfer', startDate, 5.432),
          transactionId: asTransactionId('transfer-destination'),
          accountId: savingsId,
          accountPath: [savingsId],
          journalDisplayType: JournalDisplayType.TRANSFER,
        },
        plannedFact('receipt', Date.UTC(2026, 0, 1, 9), 0.007),
        plannedFact('payment', paymentDate, -0.002),
        ...Array.from({ length: 19 }, (_, index) =>
          plannedFact(`payment-${index + 2}`, paymentDate + index + 1, -0.001),
        ),
      ],
      accounts: [],
      warnings: [],
    };
    const openingBalances = [{ accountId, balance: 1.234, accountType: AccountType.ASSET }];
    const engine = new ReportsV2Engine(async () => ({
      snapshot,
      period: query.period,
      comparisonPeriod: null,
      currentFacts: snapshot.plannedFacts,
      comparisonFacts: undefined,
      opening: { balances: openingBalances, warnings: [] },
      closing: { balances: [], warnings: [] },
      cashBalances: { openingBalances, closingBalances: [] },
      cashAccountIds: [accountId, savingsId],
      budgetRead: { budgets: [], warnings: [] },
      healthSnapshot: snapshot,
      planningAccounts: [],
      healthAccounts: [],
    }));

    const result = await engine.run(query);
    const forecast = result.sections.find(section => section.id === 'forecast');
    const money = (amount: number) => ({ kind: 'MONEY', amount, currencyCode: 'KWD' });

    expect(result.measures).toMatchObject({
      scheduledInflows: money(0.007),
      scheduledOutflows: money(0.021),
      projectedClosingCash: money(1.22),
    });
    expect(forecast?.visualizations).toMatchObject([
      { kind: 'LINE', series: [{ points: [{ date: startDate, value: money(1.22) }] }] },
    ]);
    expect(forecast?.rows).toHaveLength(20);
    expect(forecast?.rows?.slice(0, 2)).toMatchObject([
      { id: 'receipt-0', journalIds: ['receipt'], value: money(0.007) },
      { id: 'payment-1', journalIds: ['payment'], value: money(-0.002) },
    ]);
    expect(forecast?.rows?.at(-1)).toMatchObject({
      journalIds: ['payment-19'],
      value: money(-0.001),
    });
  });

  it('preserves unavailable percentages instead of converting them to zero', () => {
    const query = {
      workplaceId: 'workplace-1',
      period: { startDate: 0, endDate: 1, timeZone: 'UTC' },
      targetCurrency: 'INR',
      basis: 'ACTUAL',
      comparison: 'NONE',
      granularity: 'AUTO',
    } as unknown as ReportQuery;
    const result = buildSections({
      query,
      overview: {
        grossIncome: 0,
        netIncome: 0,
        netExpense: 0,
        netFlow: 0,
        savingsRate: null,
        buckets: [],
        topSpendingCategories: [],
        comparison: null,
      } as never,
      cashFlow: {
        cashInflows: 0,
        cashOutflows: 0,
        netCashFlow: 0,
        openingCashBalance: 0,
        closingCashBalance: 0,
        buckets: [],
        bySubtype: [],
      } as never,
      spending: {
        grossExpense: 0,
        refunds: 0,
        netExpense: 0,
        journalCount: 0,
        averageTransactionSize: 0,
        buckets: [],
        bySubtype: [],
      } as never,
      income: {
        grossIncome: 0,
        incomeReversals: 0,
        netIncome: 0,
        journalCount: 0,
        buckets: [],
        bySubtype: [],
      } as never,
      netWorth: { closing: null, change: { netWorth: 0 }, history: [] } as never,
      budget: {
        totals: { budgetedAmount: 0, actualNetExpense: 0, plannedNetExpense: 0 },
        budgets: [],
      } as never,
      debt: {
        totals: {
          openingBalance: 0,
          closingBalance: 0,
          borrowings: 0,
          totalPayments: 0,
          utilizationPercent: null,
        },
        accounts: [],
      } as never,
      forecast: {
        totals: { plannedInflow: 0, plannedOutflow: 0, endingProjectedBalance: 0 },
        timeline: [],
        upcoming: [],
      } as never,
      health: {
        summary: { errorCount: 0, warningCount: 0, infoCount: 0 },
        diagnostics: [],
      } as never,
      visualizations: { overview: [], spending: [] },
    });

    expect(
      result.sections
        .find(section => section.id === 'overview')
        ?.metrics?.find(metric => metric.id === 'savings-rate')?.value,
    ).toEqual({
      kind: 'PERCENTAGE',
      value: null,
    });
  });

  it('keeps report-health diagnostics as counts instead of currency', () => {
    const query = {
      workplaceId: 'workplace-1',
      period: { startDate: 0, endDate: 1, timeZone: 'UTC' },
      targetCurrency: 'INR',
      basis: 'ACTUAL',
      comparison: 'NONE',
      granularity: 'AUTO',
    } as unknown as ReportQuery;
    const health = {
      summary: { errorCount: 2, warningCount: 0, infoCount: 0 },
      diagnostics: [
        {
          code: 'UNBALANCED_JOURNAL',
          severity: 'ERROR',
          message: 'A journal does not balance to zero.',
          count: 2,
          journalIds: ['journal-1', 'journal-2'],
        },
      ],
    };
    const additionalWarnings = [
      {
        code: 'MISSING_EXCHANGE_RATE' as const,
        severity: 'WARNING' as const,
        message: 'Some cross-currency activity was omitted.',
        count: 3,
      },
    ];
    const emptyOverview = {
      grossIncome: 0,
      netIncome: 0,
      netExpense: 0,
      netFlow: 0,
      savingsRate: null,
      buckets: [],
      topSpendingCategories: [],
      comparison: null,
    };
    const emptyCashFlow = {
      cashInflows: 0,
      cashOutflows: 0,
      netCashFlow: 0,
      openingCashBalance: 0,
      closingCashBalance: 0,
      buckets: [],
      bySubtype: [],
    };
    const emptySpending = {
      grossExpense: 0,
      refunds: 0,
      netExpense: 0,
      journalCount: 0,
      averageTransactionSize: 0,
      buckets: [],
      bySubtype: [],
    };
    const emptyIncome = {
      grossIncome: 0,
      incomeReversals: 0,
      netIncome: 0,
      journalCount: 0,
      buckets: [],
      bySubtype: [],
    };
    const emptyNetWorth = { closing: null, change: { netWorth: 0 }, history: [] };
    const emptyBudget = {
      totals: { budgetedAmount: 0, actualNetExpense: 0, plannedNetExpense: 0 },
      budgets: [],
    };
    const emptyDebt = {
      totals: {
        openingBalance: 0,
        closingBalance: 0,
        borrowings: 0,
        totalPayments: 0,
        utilizationPercent: null,
      },
      accounts: [],
    };
    const emptyForecast = {
      totals: { plannedInflow: 0, plannedOutflow: 0, endingProjectedBalance: 0 },
      timeline: [],
      upcoming: [],
    };

    const result = buildSections({
      query,
      overview: emptyOverview as never,
      cashFlow: emptyCashFlow as never,
      spending: emptySpending as never,
      income: emptyIncome as never,
      netWorth: emptyNetWorth as never,
      budget: emptyBudget as never,
      debt: emptyDebt as never,
      forecast: emptyForecast as never,
      health: health as never,
      additionalWarnings,
      visualizations: { overview: [], spending: [] },
    });
    const healthRow = result.sections.find(section => section.id === 'health')?.rows?.[0];
    const healthWarnings = result.sections
      .find(section => section.id === 'health')
      ?.metrics?.find(metric => metric.id === 'health-warnings');

    expect(healthRow?.value).toEqual({ kind: 'COUNT', value: 2 });
    expect(healthWarnings?.value).toEqual({ kind: 'COUNT', value: 3 });
  });

  it('builds only the requested report sections', () => {
    const query = {
      workplaceId: 'workplace-1',
      period: { startDate: 0, endDate: 1, timeZone: 'UTC' },
      targetCurrency: 'INR',
      basis: 'ACTUAL',
      comparison: 'NONE',
      granularity: 'AUTO',
      sections: ['spending'],
    } as unknown as ReportQuery;

    const result = buildSections({
      query,
      spending: {
        grossExpense: 10,
        refunds: 0,
        netExpense: 10,
        journalCount: 1,
        averageTransactionSize: 10,
        buckets: [],
        bySubtype: [],
      } as never,
      visualizations: { overview: [], spending: [] },
    });

    expect(result.sections.map(section => section.id)).toEqual(['spending']);
    expect(result.measures).toEqual(
      expect.objectContaining({
        grossSpending: { kind: 'MONEY', amount: 10, currencyCode: 'INR' },
      }),
    );
    expect(result.measures).not.toHaveProperty('grossIncome');
  });
});
