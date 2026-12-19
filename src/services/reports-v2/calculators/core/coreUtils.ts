import { balanceSign } from '@/src/domain/accounting/BalanceEffects';
import { isReportLiquidAssetSubtype } from '@/src/domain/accounts/accountSubtypes';
import {
  AccountSubtype,
  AccountType,
  JournalDisplayType,
  SemanticType,
  TransactionType,
} from '@/src/types/enums';
import { roundToPrecision } from '@/src/domain/money/money';

import type {
  CalculatorQuery,
  CalculatorPeriod,
  ReportBalanceInput,
  ReportBucket,
  ReportComparison,
  ReportGranularity,
  ReportingFact,
} from './coreTypes';

export const PRECISION = 2;

export const INTERNAL_TRANSFER_SEMANTICS = new Set<string>([
  SemanticType.TRANSFER,
  SemanticType.LIABILITY_TRANSFER,
  SemanticType.EQUITY_TRANSFER,
  SemanticType.SAVINGS_ALLOCATION,
  SemanticType.EXPENSE_RECLASSIFICATION,
  SemanticType.INCOME_RECLASSIFICATION,
]);

export const CREDIT_CARD_SUBTYPE = AccountSubtype.CREDIT_CARD;

export function round(value: number): number {
  return roundToPrecision(Number.isFinite(value) ? value : 0, PRECISION);
}

export function sum(values: readonly number[]): number {
  return round(values.reduce((total, value) => total + value, 0));
}

export function amountInReportCurrency(fact: ReportingFact): number {
  const amount = fact.historicalBaseAmount ?? fact.amount;
  return Math.abs(Number.isFinite(amount) ? amount : 0);
}

function normalizedAccountType(fact: ReportingFact): AccountType | null {
  return Object.values(AccountType).includes(fact.accountType as AccountType)
    ? (fact.accountType as AccountType)
    : null;
}

function normalizedTransactionType(fact: ReportingFact): TransactionType | null {
  return Object.values(TransactionType).includes(fact.transactionType as TransactionType)
    ? (fact.transactionType as TransactionType)
    : null;
}

export function signedDelta(fact: ReportingFact): number {
  if (Number.isFinite(fact.signedBalanceDelta)) return round(fact.signedBalanceDelta as number);

  const accountType = normalizedAccountType(fact);
  const transactionType = normalizedTransactionType(fact);
  if (!accountType || !transactionType) return 0;

  const amount = amountInReportCurrency(fact);
  return round(amount * balanceSign(accountType, transactionType));
}

export function semantic(fact: ReportingFact): string | undefined {
  return fact.semanticType == null ? undefined : String(fact.semanticType);
}

export function isIncomeFact(fact: ReportingFact): boolean {
  return fact.accountType === AccountType.INCOME;
}

export function isExpenseFact(fact: ReportingFact): boolean {
  return fact.accountType === AccountType.EXPENSE;
}

export function isLiquidAssetFact(fact: ReportingFact): boolean {
  return fact.accountType === AccountType.ASSET && isReportLiquidAssetSubtype(fact.accountSubtype);
}

export function isCreditCardFact(fact: ReportingFact): boolean {
  return fact.accountType === AccountType.LIABILITY && fact.accountSubtype === CREDIT_CARD_SUBTYPE;
}

export function isDebtPaymentSemantic(fact: ReportingFact): boolean {
  const type = semantic(fact);
  return type === SemanticType.DEBT_PAYMENT || type === SemanticType.DEBT_PAYDOWN;
}

/**
 * Reclassifications and explicit transfers are not economic spending/income.
 * A display-type transfer is only excluded when the journal has no P&L line;
 * debt payments remain cash flow events and credit-card purchases remain
 * spending events.
 */
export function isNonEconomicFlowJournal(facts: readonly ReportingFact[]): boolean {
  if (facts.some(fact => INTERNAL_TRANSFER_SEMANTICS.has(semantic(fact) ?? ''))) return true;
  const hasIncomeOrExpense = facts.some(fact => isIncomeFact(fact) || isExpenseFact(fact));
  return (
    facts.some(fact => fact.journalDisplayType === JournalDisplayType.TRANSFER) &&
    !hasIncomeOrExpense
  );
}

export function resolveComparisonPeriod(
  query: Pick<CalculatorQuery, 'comparison'> & { comparisonPeriod?: CalculatorPeriod | null },
  current: CalculatorPeriod,
): CalculatorPeriod | null {
  if (query.comparisonPeriod) return query.comparisonPeriod;
  const comparison = String(query.comparison ?? 'NONE') as ReportComparison;
  if (comparison === 'NONE') return null;

  if (comparison === 'PREVIOUS_YEAR') {
    const start = new Date(current.startDate);
    const end = new Date(current.endDate);
    start.setUTCFullYear(start.getUTCFullYear() - 1);
    end.setUTCFullYear(end.getUTCFullYear() - 1);
    return { startDate: start.getTime(), endDate: end.getTime(), timeZone: current.timeZone };
  }

  const duration = current.endDate - current.startDate;
  const endDate = current.startDate - 1;
  return {
    startDate: endDate - duration,
    endDate,
    timeZone: current.timeZone,
  };
}

export function factsInPeriod(
  facts: readonly ReportingFact[],
  period: CalculatorPeriod,
): ReportingFact[] {
  return facts.filter(
    fact => fact.journalDate >= period.startDate && fact.journalDate <= period.endDate,
  );
}

export function granularityFor(
  query: CalculatorQuery,
  period: CalculatorPeriod,
): ReportGranularity {
  if (query.granularity && query.granularity !== 'AUTO') return query.granularity;
  const days = (period.endDate - period.startDate) / 86_400_000;
  if (days <= 31) return 'DAY';
  if (days <= 120) return 'WEEK';
  return 'MONTH';
}

type ZonedDateParts = { year: number; month: number; day: number; weekday: number };

// Keep only the last report zone so switching zones cannot grow the cache.
let cachedFormatters:
  | {
      timeZone: string;
      date: Intl.DateTimeFormat;
      dateTime: Intl.DateTimeFormat;
    }
  | undefined;

function reportFormatters(timeZone: string) {
  if (cachedFormatters?.timeZone === timeZone) return cachedFormatters;
  const options: Intl.DateTimeFormatOptions = {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  };
  cachedFormatters = {
    timeZone,
    date: new Intl.DateTimeFormat('en-US', { ...options, weekday: 'short' }),
    dateTime: new Intl.DateTimeFormat('en-US', {
      ...options,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }),
  };
  return cachedFormatters;
}

function zonedParts(timestamp: number, timeZone: string): ZonedDateParts {
  const parts = reportFormatters(timeZone).date.formatToParts(timestamp);
  const value = (type: string) => parts.find(part => part.type === type)?.value ?? '';
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(value('weekday'));
  return {
    year: Number(value('year')),
    month: Number(value('month')),
    day: Number(value('day')),
    weekday: weekday < 0 ? 0 : weekday,
  };
}

/** Converts a local calendar midnight in an IANA zone to its UTC timestamp. */
function zonedMidnight(parts: Omit<ZonedDateParts, 'weekday'>, timeZone: string): number {
  const desired = Date.UTC(parts.year, parts.month - 1, parts.day);
  let candidate = desired;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const actual = zonedPartsWithTime(candidate, timeZone);
    const actualAsUtc = Date.UTC(
      actual.year,
      actual.month - 1,
      actual.day,
      actual.hour,
      actual.minute,
      actual.second,
    );
    const corrected = candidate + desired - actualAsUtc;
    if (corrected === candidate) break;
    candidate = corrected;
  }
  return candidate;
}

function zonedPartsWithTime(timestamp: number, timeZone: string) {
  const parts = reportFormatters(timeZone).dateTime.formatToParts(timestamp);
  const value = (type: string) => Number(parts.find(part => part.type === type)?.value ?? 0);
  return {
    year: value('year'),
    month: value('month'),
    day: value('day'),
    hour: value('hour'),
    minute: value('minute'),
    second: value('second'),
  };
}

function calendarStart(
  timestamp: number,
  granularity: CalendarGranularity,
  timeZone: string,
): number {
  const date = zonedParts(timestamp, timeZone);
  if (granularity === 'YEAR') return zonedMidnight({ year: date.year, month: 1, day: 1 }, timeZone);
  if (granularity === 'MONTH')
    return zonedMidnight({ year: date.year, month: date.month, day: 1 }, timeZone);
  const daysFromMonday = (date.weekday + 6) % 7;
  const monday = new Date(Date.UTC(date.year, date.month - 1, date.day - daysFromMonday));
  if (granularity === 'WEEK') {
    return zonedMidnight(
      { year: monday.getUTCFullYear(), month: monday.getUTCMonth() + 1, day: monday.getUTCDate() },
      timeZone,
    );
  }
  return zonedMidnight({ year: date.year, month: date.month, day: date.day }, timeZone);
}

function nextCalendarStart(
  date: ZonedDateParts,
  granularity: CalendarGranularity,
  timeZone: string,
): number {
  const utcDate = new Date(Date.UTC(date.year, date.month - 1, date.day));
  if (granularity === 'YEAR') utcDate.setUTCFullYear(utcDate.getUTCFullYear() + 1, 0, 1);
  else if (granularity === 'MONTH') utcDate.setUTCMonth(utcDate.getUTCMonth() + 1, 1);
  else utcDate.setUTCDate(utcDate.getUTCDate() + (granularity === 'WEEK' ? 7 : 1));
  return zonedMidnight(
    { year: utcDate.getUTCFullYear(), month: utcDate.getUTCMonth() + 1, day: utcDate.getUTCDate() },
    timeZone,
  );
}

function bucketLabel(date: ZonedDateParts, granularity: CalendarGranularity): string {
  const iso = `${date.year}-${String(date.month).padStart(2, '0')}-${String(date.day).padStart(2, '0')}`;
  if (granularity === 'YEAR') return String(date.year);
  if (granularity === 'MONTH') return iso.slice(0, 7);
  if (granularity === 'WEEK') return `Week of ${iso}`;
  return iso;
}

/** Chart and history series stay small enough for SVG layout on low-memory devices. */
export const MAX_REPORT_BUCKETS = 48;

type CalendarGranularity = 'DAY' | 'WEEK' | 'MONTH' | 'YEAR';

const COARSER_GRANULARITY: Record<CalendarGranularity, CalendarGranularity | null> = {
  DAY: 'WEEK',
  WEEK: 'MONTH',
  MONTH: 'YEAR',
  YEAR: null,
};

function asCalendarGranularity(granularity: ReportGranularity): CalendarGranularity {
  if (granularity === 'WEEK') return 'WEEK';
  if (granularity === 'MONTH') return 'MONTH';
  return 'DAY';
}

function mergeAdjacentBuckets(buckets: readonly ReportBucket[], max: number): ReportBucket[] {
  if (buckets.length <= max) return [...buckets];
  const groupSize = Math.ceil(buckets.length / max);
  const result: ReportBucket[] = [];
  for (let index = 0; index < buckets.length; index += groupSize) {
    const group = buckets.slice(index, index + groupSize);
    const first = group[0];
    const last = group[group.length - 1];
    result.push({
      startDate: first.startDate,
      endDate: last.endDate,
      label: first.label,
    });
  }
  return result;
}

function calendarBuckets(
  period: CalculatorPeriod,
  granularity: CalendarGranularity,
  timeZone: string,
): ReportBucket[] {
  const buckets: ReportBucket[] = [];
  let cursor = calendarStart(period.startDate, granularity, timeZone);
  const finalBucketStart = calendarStart(period.endDate, granularity, timeZone);

  while (cursor <= finalBucketStart) {
    const date = zonedParts(cursor, timeZone);
    const next = nextCalendarStart(date, granularity, timeZone);
    if (next <= cursor) break;
    buckets.push({
      startDate: Math.max(cursor, period.startDate),
      endDate: Math.min(next - 1, period.endDate),
      label: bucketLabel(date, granularity),
    });
    // Over-limit series are discarded and rebuilt at a coarser granularity.
    // At the coarsest level, merging still needs the complete series.
    if (buckets.length > MAX_REPORT_BUCKETS && COARSER_GRANULARITY[granularity]) break;
    cursor = next;
  }
  return buckets;
}

export function makeBuckets(
  period: CalculatorPeriod,
  granularity: ReportGranularity,
): ReportBucket[] {
  const timeZone = period.timeZone || 'UTC';
  let current = asCalendarGranularity(granularity);
  let buckets = calendarBuckets(period, current, timeZone);
  while (buckets.length > MAX_REPORT_BUCKETS) {
    const next = COARSER_GRANULARITY[current];
    if (!next) return mergeAdjacentBuckets(buckets, MAX_REPORT_BUCKETS);
    current = next;
    buckets = calendarBuckets(period, current, timeZone);
  }
  return buckets;
}

export function bucketIndexForDate(buckets: readonly ReportBucket[], timestamp: number): number {
  let low = 0;
  let high = buckets.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const bucket = buckets[mid];
    if (timestamp < bucket.startDate) high = mid - 1;
    else if (timestamp > bucket.endDate) low = mid + 1;
    else return mid;
  }
  return -1;
}

export function comparisonMetric(
  current: number,
  previous: number | null,
): {
  current: number;
  previous: number | null;
  change: number | null;
  percentChange: number | null;
} {
  const roundedCurrent = round(current);
  if (previous === null) {
    return { current: roundedCurrent, previous: null, change: null, percentChange: null };
  }
  const roundedPrevious = round(previous);
  const change = round(roundedCurrent - roundedPrevious);
  return {
    current: roundedCurrent,
    previous: roundedPrevious,
    change,
    percentChange: roundedPrevious === 0 ? null : round((change / Math.abs(roundedPrevious)) * 100),
  };
}

export function isBalanceLeaf(balance: ReportBalanceInput): boolean {
  return balance.isLeafAccount !== false;
}

export function balancePath(balance: ReportBalanceInput): string[] {
  return [...(balance.accountPath ?? [balance.accountId])];
}
