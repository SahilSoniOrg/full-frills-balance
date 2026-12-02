import type {
  ForecastInput,
  ForecastResult,
  ForecastTimelinePoint,
  PlanningAccount,
  PlanningFact,
} from './planningContracts';
import {
  DEFAULT_PRECISION,
  inPeriod,
  lookupNumber,
  roundAmount,
  selectActualFacts,
  selectPlannedFacts,
  signedDelta,
  upper,
} from './planningUtils';

const DAY_MS = 86_400_000;

function inferredCashIds(accounts: readonly PlanningAccount[] | undefined): string[] {
  return (accounts ?? [])
    .filter(
      account =>
        account.isCashEquivalent ||
        (upper(account.accountType) === 'ASSET' &&
          ['CASH', 'WALLET', 'BANK_CHECKING', 'BANK_SAVINGS', 'MONEY_MARKET'].includes(
            upper(account.accountSubtype),
          )),
    )
    .map(account => account.id);
}

type ForecastDay = {
  date: string;
  startDate: number;
  endExclusive: number;
};

function offsetAt(timestamp: number, formatter: Intl.DateTimeFormat): number {
  const parts = formatter.formatToParts(timestamp);
  const part = (type: string) => Number(parts.find(value => value.type === type)?.value);
  const localAsUtc = Date.UTC(
    part('year'),
    part('month') - 1,
    part('day'),
    part('hour'),
    part('minute'),
    part('second'),
  );
  return localAsUtc - Math.floor(timestamp / 1000) * 1000;
}

function firstOffsetChange(
  before: number,
  after: number,
  offset: number,
  formatter: Intl.DateTimeFormat,
): number {
  before = Math.floor(before);
  after = Math.ceil(after);
  while (after - before > 1) {
    const midpoint = before + Math.floor((after - before) / 2);
    if (offsetAt(midpoint, formatter) === offset) before = midpoint;
    else after = midpoint;
  }
  return after;
}

function forecastDays({ startDate, endDate, timeZone }: ForecastInput['period']): ForecastDay[] {
  const days: ForecastDay[] = [];
  if (startDate > endDate) return days;

  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timeZone || 'UTC',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  let cursor = startDate;
  let offset = offsetAt(cursor, formatter);
  while (cursor <= endDate) {
    const localDayStart = Math.floor((cursor + offset) / DAY_MS) * DAY_MS;
    const midnight = localDayStart + DAY_MS - offset;
    const probe = Math.min(midnight, endDate);
    const nextOffset = offsetAt(probe, formatter);
    // Intl exposes offsets at instants. The search assumes at most one change before the probe,
    // which is no more than 24 hours away. The spans cover the period even if a change is missed.
    const next =
      nextOffset === offset
        ? Math.min(midnight, endDate + 1)
        : firstOffsetChange(cursor, probe, offset, formatter);
    const date = new Date(localDayStart).toISOString().slice(0, 10);
    const previous = days[days.length - 1];
    if (previous?.date === date) previous.endExclusive = next;
    else days.push({ date, startDate: cursor, endExclusive: next });
    cursor = next;
    offset = nextOffset;
  }
  return days;
}

export function calculateForecast(input: ForecastInput): ForecastResult {
  const precision = input.precision ?? DEFAULT_PRECISION;
  const cashAccountIds = Array.from(input.cashAccountIds ?? inferredCashIds(input.accounts));
  const cashIds = new Set(cashAccountIds);
  const cashFactsInOrder = (facts: readonly PlanningFact[]) =>
    facts
      .filter(fact => cashIds.has(fact.accountId) && inPeriod(fact, input.period))
      .sort((left, right) => left.journalDate - right.journalDate);
  const actual = cashFactsInOrder(selectActualFacts(input));
  const plannedByJournal = new Map<string, { fact: PlanningFact; movement: number }>();
  for (const fact of cashFactsInOrder(selectPlannedFacts(input))) {
    const movement = fact.signedBalanceDeltaBeforeTargetRounding ?? signedDelta(fact);
    const journal = plannedByJournal.get(fact.journalId);
    if (journal) journal.movement += movement;
    else plannedByJournal.set(fact.journalId, { fact, movement });
  }
  const planned = Array.from(plannedByJournal.values());
  const startingCashBalance =
    input.startingCashBalance ??
    cashAccountIds.reduce(
      (total, id) => total + (lookupNumber(input.startingCashBalances, id) ?? 0),
      0,
    );
  let actualBalance = startingCashBalance;
  let projectedBalance = startingCashBalance;
  let actualIndex = 0;
  let plannedIndex = 0;
  const warnings: ForecastResult['warnings'] = [];
  const upcoming: ForecastResult['upcoming'] = [];
  const timeline: ForecastTimelinePoint[] = forecastDays(input.period).map(day => {
    let actualNetMovement = 0;
    while (actualIndex < actual.length && actual[actualIndex].journalDate < day.endExclusive) {
      actualNetMovement += signedDelta(actual[actualIndex]);
      actualIndex += 1;
    }
    const actualInflow = Math.max(0, actualNetMovement);
    const actualOutflow = Math.max(0, -actualNetMovement);
    let plannedInflow = 0;
    let plannedOutflow = 0;
    let plannedNetMovement = 0;
    while (
      plannedIndex < planned.length &&
      planned[plannedIndex].fact.journalDate < day.endExclusive
    ) {
      const { fact, movement } = planned[plannedIndex];
      plannedIndex += 1;
      const magnitude = roundAmount(Math.abs(movement), precision);
      const amount = movement < 0 ? -magnitude : magnitude;
      if (amount === 0) continue;
      plannedInflow += Math.max(0, amount);
      plannedOutflow += Math.max(0, -amount);
      plannedNetMovement += amount;
      upcoming.push({
        journalId: fact.journalId,
        date: day.date,
        timestamp: fact.journalDate,
        amount,
        plannedPaymentId: fact.plannedPaymentId,
        description: fact.description,
      });
    }
    actualBalance = roundAmount(actualBalance + actualNetMovement, precision);
    projectedBalance = roundAmount(
      projectedBalance + actualNetMovement + plannedNetMovement,
      precision,
    );
    if (input.lowBalanceThreshold !== undefined && projectedBalance < input.lowBalanceThreshold) {
      warnings.push({
        code: 'LOW_PROJECTED_BALANCE',
        date: day.date,
        balance: projectedBalance,
        threshold: input.lowBalanceThreshold,
      });
    }
    return {
      date: day.date,
      timestamp: day.startDate,
      actualInflow: roundAmount(actualInflow, precision),
      actualOutflow: roundAmount(actualOutflow, precision),
      actualNetMovement: roundAmount(actualNetMovement, precision),
      plannedInflow: roundAmount(plannedInflow, precision),
      plannedOutflow: roundAmount(plannedOutflow, precision),
      plannedNetMovement: roundAmount(plannedNetMovement, precision),
      actualBalance,
      projectedBalance,
    };
  });
  const actualInflow = timeline.reduce((total, point) => total + point.actualInflow, 0);
  const actualOutflow = timeline.reduce((total, point) => total + point.actualOutflow, 0);
  const plannedInflow = timeline.reduce((total, point) => total + point.plannedInflow, 0);
  const plannedOutflow = timeline.reduce((total, point) => total + point.plannedOutflow, 0);
  const plannedNetMovement = timeline.reduce((total, point) => total + point.plannedNetMovement, 0);
  return {
    cashAccountIds,
    startingCashBalance: roundAmount(startingCashBalance, precision),
    timeline,
    upcoming,
    warnings,
    totals: {
      actualInflow: roundAmount(actualInflow, precision),
      actualOutflow: roundAmount(actualOutflow, precision),
      actualNetMovement: roundAmount(actualInflow - actualOutflow, precision),
      plannedInflow: roundAmount(plannedInflow, precision),
      plannedOutflow: roundAmount(plannedOutflow, precision),
      plannedNetMovement: roundAmount(plannedNetMovement, precision),
      endingActualBalance: roundAmount(actualBalance, precision),
      endingProjectedBalance: roundAmount(projectedBalance, precision),
    },
  };
}
