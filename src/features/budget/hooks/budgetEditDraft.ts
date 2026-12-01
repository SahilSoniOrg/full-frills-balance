import { budgetFormStrings } from '@/src/constants/copy/domains/budgetFormStrings';
import { parseBudgetAssetAccountIds } from '@/src/domain/budget/fundingAccountIds';
import {
  DEFAULT_INTERVAL_TYPE,
  type IntervalType,
  resolveIntervalPolicy,
} from '@/src/domain/recurrence/intervalPolicy';
import { getCurrencyPrecision } from '@/src/domain/money/currencyPrecision';
import { roundToPrecision } from '@/src/domain/money/money';
import { AccountId, BudgetId } from '@/src/types/ids';
import { PlainBudget, PlainBudgetScope } from '@/src/types/plainDtos';

const DEFAULT_BUDGET_SCHEDULE = {
  intervalType: DEFAULT_INTERVAL_TYPE,
  intervalN: 1,
  recurrenceDay: 1,
} as const;

export type BudgetSpendingPeriod = {
  label: string;
  startDate: number;
  endDate: number;
  spent: number;
};

export function formatBudgetAmountLabel(intervalType: string, intervalN: number): string {
  const intervalUnitLabels: Record<IntervalType, string> = {
    DAILY: budgetFormStrings.intervalUnits.day,
    WEEKLY: budgetFormStrings.intervalUnits.week,
    MONTHLY: budgetFormStrings.intervalUnits.month,
    YEARLY: budgetFormStrings.intervalUnits.year,
  };
  const unit = intervalUnitLabels[resolveIntervalPolicy(intervalType).type];
  return intervalN > 1
    ? budgetFormStrings.limitEvery(intervalN, unit)
    : budgetFormStrings.limitEach(unit);
}

export function calculateAverageSpend(
  periods: BudgetSpendingPeriod[],
  transactionCounts: number[],
  currencyCode: string,
  unvaluedPeriods: boolean[] = [],
) {
  if (unvaluedPeriods.slice(0, -1).some(Boolean)) return null;
  const completed = periods.slice(0, -1).filter((_, index) => transactionCounts[index] > 0);
  if (completed.length === 0) return null;
  const precision = getCurrencyPrecision(currencyCode);
  return roundToPrecision(
    completed.reduce((sum, period) => sum + period.spent, 0) / completed.length,
    precision,
  );
}

export interface BudgetEditDraft {
  name: string;
  amount: string;
  currencyCode: string;
  startMonth: Date;
  intervalType: string;
  intervalN: number;
  recurrenceDay?: number;
  recurrenceMonth?: number;
  startDate: number | undefined;
  selectedAccountIds: AccountId[];
  assetAccountIds: AccountId[];
}

export function createEmptyBudgetDraft(preview: {
  name?: string;
  amount?: string;
  currencyCode: string;
}): BudgetEditDraft {
  return {
    name: preview.name || '',
    amount: preview.amount || '',
    currencyCode: preview.currencyCode,
    startMonth: new Date(),
    ...DEFAULT_BUDGET_SCHEDULE,
    startDate: undefined,
    selectedAccountIds: [],
    assetAccountIds: [],
  };
}

export function mapBudgetToEditDraft(
  budget: PlainBudget,
  scopes: PlainBudgetScope[],
  fallbackCurrency: string,
): BudgetEditDraft {
  const [year, month] = (budget.startMonth ?? '').split('-');
  const intervalType = budget.intervalType || DEFAULT_BUDGET_SCHEDULE.intervalType;
  const policy = resolveIntervalPolicy(intervalType);
  return {
    name: budget.name,
    amount: budget.amount.toString(),
    currencyCode: budget.currencyCode || fallbackCurrency,
    startMonth: new Date(parseInt(year, 10), parseInt(month, 10) - 1, 1),
    intervalType,
    intervalN: budget.intervalN || DEFAULT_BUDGET_SCHEDULE.intervalN,
    ...(policy.recurrenceDayKind !== 'none' && {
      recurrenceDay: budget.recurrenceDay ?? DEFAULT_BUDGET_SCHEDULE.recurrenceDay,
    }),
    ...(policy.usesRecurrenceMonth && { recurrenceMonth: budget.recurrenceMonth || 1 }),
    startDate: budget.startDate,
    selectedAccountIds: scopes.map(s => s.accountId),
    assetAccountIds: parseBudgetAssetAccountIds(budget.assetAccountIds),
  };
}

/**
 * Seed once per budgetId when the observed record first arrives.
 * Later observe ticks must NOT re-seed (preserves dirty draft).
 */
export function shouldSeedBudgetDraft(args: {
  budgetId: BudgetId | undefined;
  seededBudgetId: BudgetId | null;
  observedBudget: PlainBudget | null;
  scopesReady: boolean;
}): boolean {
  const { budgetId, seededBudgetId, observedBudget, scopesReady } = args;
  if (!budgetId || !scopesReady || !observedBudget) return false;
  if (observedBudget.id !== budgetId) return false;
  return seededBudgetId !== budgetId;
}
