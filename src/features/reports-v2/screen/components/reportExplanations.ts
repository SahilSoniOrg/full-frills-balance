import type { ReportVisualization, ReportWarning } from '@/src/services/reports-v2/types/result';
import type { ExplanationContextItem } from '@/src/components/shared/ContextualExplanation';
import type { ReportsV2FiltersViewModel } from '../../types';

export interface ReportsV2ExplanationContext {
  periodLabel: string;
  accountScopeLabel: string;
  basisLabel: string;
  comparisonLabel: string;
  archivedAccountsLabel: string;
  currencyCode: string;
}

export interface ReportExplanationCopy {
  title: string;
  meaning: string;
  interpretation: string;
  unit?: string;
  basisNote?: string;
}

type MetricExplanationMap = Readonly<Record<string, ReportExplanationCopy>>;

const metricExplanations: Readonly<Record<string, MetricExplanationMap>> = {
  overview: {
    'gross-income': {
      title: 'Gross income',
      meaning: 'The total of entries that increased income in the selected income accounts.',
      interpretation: 'Net income subtracts entries that reduced income, such as corrections.',
      unit: 'Report currency',
    },
    'net-income': {
      title: 'Net income',
      meaning: 'Income in the selected accounts after subtracting entries that reduced it.',
      interpretation: 'For changes in cash and bank balances, see the Cash flow report.',
      unit: 'Report currency',
    },
    'net-expense': {
      title: 'Net spending',
      meaning: 'Total spending in the selected accounts after subtracting refunds.',
      interpretation: 'If refunds exceed spending, the total is below zero.',
      unit: 'Report currency',
    },
    'net-flow': {
      title: 'Net flow',
      meaning:
        'Net income minus net spending. Income reflects corrections, and spending reflects refunds.',
      interpretation:
        'Above zero means income was higher than spending. Below zero means spending was higher than income.',
      unit: 'Report currency',
    },
    'savings-rate': {
      title: 'Savings rate',
      meaning:
        'The share of your net income left after subtracting net spending. No rate is shown when net income is zero or negative.',
      interpretation:
        'A rate of 20% means net spending used 80% of net income. A negative rate means net spending exceeded net income.',
      unit: 'Percent of net income',
    },
  },
  'cash-flow': {
    'cash-inflows': {
      title: 'Cash inflows',
      meaning: 'The total of entries that added money to the selected cash and bank accounts.',
      interpretation:
        'Transfers into those accounts and money you borrowed can count toward this total.',
      unit: 'Report currency',
    },
    'cash-outflows': {
      title: 'Cash outflows',
      meaning:
        'The total of entries that took money out of the selected cash and bank accounts, shown as a positive amount.',
      interpretation:
        'Transfers out, debt payments, and purchases paid from those accounts can count toward this total.',
      unit: 'Report currency',
    },
    'cash-net': {
      title: 'Net cash movement',
      meaning: 'Cash inflows minus cash outflows in the selected cash and bank accounts.',
      interpretation:
        'Above zero means more money came in than went out. Transfers and borrowing count when they change the total in those accounts.',
      unit: 'Report currency',
    },
    'opening-cash': {
      title: 'Opening cash',
      meaning:
        'The total available balance in the selected cash and bank accounts when the period began.',
      interpretation:
        'Missing account balances can make the total incomplete. If no balances are available, the report shows zero.',
      unit: 'Report currency',
      basisNote: 'Uses actual balances just before the selected period.',
    },
    'closing-cash': {
      title: 'Closing cash',
      meaning:
        'The total available balance in the selected cash and bank accounts when the period ended.',
      interpretation:
        'Missing account balances can make the total incomplete. If no balances are available, the report shows zero.',
      unit: 'Report currency',
      basisNote: 'Uses actual balances at the end of the selected period.',
    },
  },
  spending: {
    'gross-spending': {
      title: 'Gross spending',
      meaning: 'Total spending in the selected accounts before subtracting refunds.',
      interpretation: 'Refunds are shown separately and reduce net spending.',
      unit: 'Report currency',
    },
    refunds: {
      title: 'Refunds',
      meaning: 'The total of entries that reduced spending in the selected accounts.',
      interpretation:
        'The report shows refunds as a positive amount and subtracts them from gross spending.',
      unit: 'Report currency',
    },
    'net-spending': {
      title: 'Net spending',
      meaning: 'Total spending in the selected accounts after subtracting refunds.',
      interpretation: 'If refunds exceed spending, the total is below zero.',
      unit: 'Report currency',
    },
    'spending-journals': {
      title: 'Spending transactions',
      meaning: 'The number of transactions with activity in the selected spending accounts.',
      interpretation:
        'A transaction counts once even if you split it across several spending categories.',
      unit: 'Transactions',
    },
    'average-spend': {
      title: 'Average transaction',
      meaning:
        'Total spending before refunds, divided by the number of entries in the selected spending accounts.',
      interpretation:
        'Each part of a split purchase counts as a separate entry. Refund entries also count toward the number of entries.',
      unit: 'Report currency per spending entry',
    },
  },
  income: {
    'gross-income-detail': {
      title: 'Gross income',
      meaning: 'The total of entries that increased income in the selected income accounts.',
      interpretation: 'Net income subtracts entries that reduced income, such as corrections.',
      unit: 'Report currency',
    },
    'income-reversals': {
      title: 'Income reversals',
      meaning:
        'The total of entries that reduced income in the selected accounts, such as corrections.',
      interpretation:
        'The report shows reversals as a positive amount and subtracts them from gross income.',
      unit: 'Report currency',
    },
    'net-income-detail': {
      title: 'Net income',
      meaning: 'Income in the selected accounts after subtracting entries that reduced it.',
      interpretation: 'For changes in cash and bank balances, see the Cash flow report.',
      unit: 'Report currency',
    },
    'income-journals': {
      title: 'Income transactions',
      meaning: 'The number of transactions with activity in the selected income accounts.',
      interpretation:
        'A transaction counts once even if you split it across several income categories.',
      unit: 'Transactions',
    },
  },
  'net-worth': {
    assets: {
      title: 'Assets',
      meaning:
        'The value of what you owned, using the balances available at the end of the period.',
      interpretation:
        'This can include accounts such as cash, bank accounts, and investments. Missing balances can make the total incomplete.',
      unit: 'Report currency',
      basisNote: 'Uses actual balances at the end of the selected period.',
    },
    liabilities: {
      title: 'Liabilities',
      meaning: 'What you owed at the end of the period, based on the available debt balances.',
      interpretation:
        'This can include credit card balances and loans. Missing balances can make the total incomplete.',
      unit: 'Report currency',
      basisNote: 'Uses actual balances at the end of the selected period.',
    },
    'net-worth': {
      title: 'Net worth',
      meaning: 'The value of what you owned minus what you owed at the end of the period.',
      interpretation:
        'Below zero means you owed more than you owned. Missing balances or exchange rates can make the total incomplete.',
      unit: 'Report currency',
      basisNote: 'Uses actual balances at the end of the selected period.',
    },
    'net-worth-change': {
      title: 'Net worth change',
      meaning: 'Net worth at the end of the period minus net worth just before the period began.',
      interpretation:
        'Above zero means your reported net worth grew. Changes in account values, such as exchange rate changes, can affect this figure too. Missing balances can make it incomplete.',
      unit: 'Report currency',
      basisNote: 'Compares actual balances at the start and end of the period.',
    },
  },
  budgets: {
    budgeted: {
      title: 'Budgeted',
      meaning:
        'For each included budget, the report adds the amount for every budget period that overlaps the selected dates.',
      interpretation:
        'The full amount counts even if the report covers only part of a budget period.',
      unit: 'Report currency',
    },
    'budget-actual': {
      title: 'Actual spending',
      meaning: 'Recorded spending during the selected period after subtracting refunds.',
      interpretation:
        'The total includes spending outside your budgets. Planned spending appears separately.',
      unit: 'Report currency',
    },
    'budget-planned': {
      title: 'Planned spending',
      meaning: 'Scheduled spending during the selected period after subtracting scheduled refunds.',
      interpretation:
        'The total includes scheduled spending outside your budgets. Only actual spending counts toward the percentage used.',
      unit: 'Report currency',
    },
  },
  debt: {
    'debt-opening': {
      title: 'Opening debt',
      meaning: 'What you owed in the selected debt accounts when the period began.',
      interpretation:
        'An account starts at zero if its starting balance is missing. This can make the total too low.',
      unit: 'Report currency',
    },
    'debt-closing': {
      title: 'Closing debt',
      meaning:
        'What you owed at the start of the period, plus any recorded increases and minus any decreases.',
      interpretation:
        'This balance uses actual activity only. Missing starting balances or exchange rates can make it incomplete.',
      unit: 'Report currency',
    },
    'debt-borrowings': {
      title: 'Borrowings',
      meaning: 'The total of recorded increases in what you owe across the selected debt accounts.',
      interpretation:
        'New loans, credit card charges, and other changes that increase the balance can count.',
      unit: 'Report currency',
    },
    'debt-payments': {
      title: 'Debt payments',
      meaning: 'The total of recorded debt payments and other changes that lowered what you owe.',
      interpretation:
        'The report shows changes to debt balances as a positive amount. Interest or fees recorded in separate accounts are not included.',
      unit: 'Report currency',
    },
    'debt-utilization': {
      title: 'Debt as a share of credit limits',
      meaning:
        'Total debt at the end of the period divided by the combined credit limits on file, shown as a percentage.',
      interpretation:
        'Debt from accounts without a credit limit still counts. The percentage appears only when the combined limit is above zero.',
      unit: 'Percent of recorded credit limits',
    },
  },
  forecast: {
    'scheduled-inflows': {
      title: 'Scheduled inflows',
      meaning: 'The total scheduled to come into the selected cash accounts during the period.',
      interpretation: 'Money scheduled to go out is shown separately.',
      unit: 'Report currency',
      basisNote: 'Uses scheduled activity when the report includes it.',
    },
    'scheduled-outflows': {
      title: 'Scheduled outflows',
      meaning: 'The total scheduled to go out of the selected cash accounts during the period.',
      interpretation: 'Money scheduled to come in is shown separately.',
      unit: 'Report currency',
      basisNote: 'Uses scheduled activity when the report includes it.',
    },
    'projected-closing-cash': {
      title: 'Projected closing cash',
      meaning:
        'An estimate of the cash balance at the end of the period. It starts with the opening balance and adds or subtracts actual and scheduled amounts.',
      interpretation:
        'Missing starting balances or scheduled transactions can make the estimate incomplete.',
      unit: 'Report currency',
      basisNote: 'Uses scheduled activity when the report includes it.',
    },
  },
  health: {
    'health-errors': {
      title: 'Report errors',
      meaning: 'The number of errors found when checking the data and preparing the report.',
      interpretation:
        'Open Report health to see which data is affected. Errors can leave some totals incomplete.',
      unit: 'Errors',
    },
    'health-warnings': {
      title: 'Report warnings',
      meaning: 'The number of warnings found when checking the data and preparing the report.',
      interpretation: 'Open Report health to see which accounts or transactions may need a look.',
      unit: 'Warnings',
    },
    'health-info': {
      title: 'Report information',
      meaning: 'The number of notes from checking the data and preparing the report.',
      interpretation: 'Open Report health to see details about how the report was calculated.',
      unit: 'Notes',
    },
  },
};

const visualizationExplanations: Readonly<Record<string, ReportExplanationCopy>> = {
  overview: {
    title: 'Income and spending by period',
    meaning:
      'Each group shows income after reversals and spending after refunds for the same dates.',
    interpretation:
      'The spending bar points down when spending exceeds refunds. It points up when refunds exceed spending.',
    unit: 'Report currency per group',
  },
  'cash-flow': {
    title: 'Net cash movement by period',
    meaning:
      'Each point shows money added to the selected cash and bank accounts minus money taken out.',
    interpretation:
      'Above zero means the accounts gained cash overall for those dates. Transfers and borrowing can affect the total.',
    unit: 'Report currency per point',
  },
  spending: {
    title: 'Net spending by period',
    meaning: 'Each bar shows spending after subtracting refunds for those dates.',
    interpretation: 'A bar below zero means refunds exceeded spending for those dates.',
    unit: 'Report currency per bar',
  },
  income: {
    title: 'Net income by period',
    meaning: 'Each bar shows income after subtracting reversals for those dates.',
    interpretation:
      'A bar below zero means income was reduced by more than was recorded as earned for those dates.',
    unit: 'Report currency per bar',
  },
  'net-worth': {
    title: 'Net worth over time',
    meaning:
      'The chart starts with what you owned minus what you owed when the period began. Each point includes account changes through the end of its time interval.',
    interpretation: 'Missing balances or transactions can make these estimates incomplete.',
    unit: 'Report currency',
    basisNote: 'Includes scheduled changes when the report includes planned activity.',
  },
  forecast: {
    title: 'Projected cash over time',
    meaning:
      'Each point estimates the cash balance for that date using the starting balance, actual activity, and scheduled activity.',
    interpretation: 'Missing starting balances or scheduled transactions can affect the estimate.',
    unit: 'Report currency',
    basisNote: 'Uses scheduled activity when the report includes it.',
  },
};

export function explanationForMetric(
  sectionId: string,
  metricId: string,
): ReportExplanationCopy | undefined {
  return metricExplanations[sectionId]?.[metricId];
}

export function explanationForVisualization(
  sectionId: string,
  visualization: ReportVisualization,
): ReportExplanationCopy | undefined {
  const copy = visualizationExplanations[sectionId];
  if (!copy) return undefined;
  if (visualization.kind === 'STACKED_BAR') {
    return {
      ...copy,
      interpretation: `${copy.interpretation} Each bar combines the amounts for those dates in one stack.`,
    };
  }
  return copy;
}

export function explanationForBudgetUtilization(): ReportExplanationCopy {
  return {
    title: 'Percent of budget used',
    meaning:
      'For each budget, actual spending after refunds as a percentage of the budget. The full budget amount counts for each budget period that overlaps the selected dates.',
    interpretation:
      '100% means you used the full budget. Above 100% means you went over. Only actual spending counts. A zero budget has no percentage.',
    unit: 'Percent of budget',
  };
}

export function explanationContextItems(
  context: ReportsV2ExplanationContext,
  basisNote?: string,
): ExplanationContextItem[] {
  return [
    { label: 'Period', value: context.periodLabel },
    { label: 'Accounts', value: context.accountScopeLabel },
    { label: 'Selected activity setting', value: context.basisLabel },
    ...(basisNote ? [{ label: 'Calculation details', value: basisNote }] : []),
    { label: 'Comparison', value: context.comparisonLabel },
    { label: 'Archived accounts', value: context.archivedAccountsLabel },
  ];
}

export function explanationContextFromFilters(
  filters: Pick<
    ReportsV2FiltersViewModel,
    | 'periodLabel'
    | 'accountScopeLabel'
    | 'basis'
    | 'comparison'
    | 'includeArchivedAccounts'
    | 'targetCurrency'
  >,
): ReportsV2ExplanationContext {
  return {
    periodLabel: filters.periodLabel,
    accountScopeLabel: filters.accountScopeLabel,
    basisLabel: filters.basis === 'ACTUAL_PLUS_PLANNED' ? 'Actual + planned' : 'Actual',
    comparisonLabel:
      filters.comparison === 'NONE'
        ? 'None'
        : filters.comparison === 'PREVIOUS_YEAR'
          ? 'Previous year'
          : 'Previous period',
    archivedAccountsLabel: filters.includeArchivedAccounts ? 'Included' : 'Active only',
    currencyCode: filters.targetCurrency,
  };
}

export function reportExplanationDataNotes(warnings: readonly ReportWarning[]): string[] {
  const warningCodes = new Set(warnings.map(warning => warning.code));
  return [
    'Amounts are shown in the report currency. The report uses historical exchange rates when converting amounts.',
    warningCodes.has('MISSING_EXCHANGE_RATE')
      ? 'The report skips amounts it cannot convert because an exchange rate is missing. Totals may be incomplete.'
      : undefined,
    warningCodes.has('MISSING_ACCOUNT')
      ? 'The report may skip transactions linked to missing accounts.'
      : undefined,
    warningCodes.has('STALE_BALANCE_PROJECTION')
      ? 'Some saved balances differ from the balances calculated from transactions. Check Report health for details.'
      : undefined,
    warningCodes.has('INVALID_AMOUNT')
      ? 'Some amounts could not be used. Totals that rely on them may be incomplete.'
      : undefined,
  ].filter((note): note is string => Boolean(note));
}
