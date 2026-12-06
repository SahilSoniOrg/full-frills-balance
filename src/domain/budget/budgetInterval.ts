export const DEFAULT_BUDGET_INTERVAL_TYPE = 'MONTHLY';
export const DEFAULT_BUDGET_INTERVAL_N = 1;

export function normalizeBudgetIntervalType(value: unknown): string {
  return typeof value === 'string' && value.trim().length > 0
    ? value.trim()
    : DEFAULT_BUDGET_INTERVAL_TYPE;
}

export function normalizeBudgetIntervalN(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
    ? value
    : DEFAULT_BUDGET_INTERVAL_N;
}
