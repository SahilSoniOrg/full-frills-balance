import { AppConfig } from '@/src/constants';
import { AccountType } from '@/src/types/enums';

import { CalculationInput, Insight } from './insightTypes';

/**
 * Pure calculation logic for identifying financial insights.
 * Designed to be offloadable to a background worklet/thread.
 */
export function calculateInsights(input: CalculationInput): Insight[] {
  const { recurringCandidates, expenseTransactions, accounts, activePlannedPayments, workplaceId } =
    input;

  const insightsConfig = AppConfig.insights;
  const minCount = insightsConfig.minRecurringCount;
  const accountMap = new Map(accounts.map(a => [a.id, a]));
  const patterns: Insight[] = [];

  // 1. Process recurring candidates (Database already grouped by description)
  for (const candidate of recurringCandidates) {
    const acc = accountMap.get(candidate.accountId);
    if (acc?.accountType !== AccountType.EXPENSE) continue;

    const dates = (candidate.transactionDates || '')
      .split(',')
      .map(Number)
      .sort((a: number, b: number) => a - b);

    if (dates.length < minCount) continue;

    const intervals = [];
    for (let i = 1; i < dates.length; i++) {
      intervals.push(dates[i] - dates[i - 1]);
    }

    const isRecurring = intervals.every(interval => {
      const days = interval / AppConfig.time.msPerDay;
      const minD = insightsConfig.minRecurringIntervalDays;
      const maxD = insightsConfig.maxRecurringIntervalDays;
      const minA = insightsConfig.minAnnualRecurringIntervalDays;
      const maxA = insightsConfig.maxAnnualRecurringIntervalDays;
      return (days >= minD && days <= maxD) || (days >= minA && days <= maxA);
    });

    if (isRecurring) {
      const amount = Math.abs(candidate.amount);
      const description = candidate.description || 'Unknown';
      const accountName = acc.name || 'Unknown Spending';

      patterns.push({
        id: `sub_${amount}_${candidate.accountId}_${description.replace(/\s+/g, '_')}`,
        type: 'subscription-amnesiac',
        severity: amount > insightsConfig.spendingSpikeSeverityThreshold ? 'high' : 'medium',
        message: AppConfig.strings.dashboard.hub.subscriptionAmnesia.message,
        description: AppConfig.strings.dashboard.hub.subscriptionAmnesia.description(
          description,
          accountName,
        ),
        suggestion: AppConfig.strings.dashboard.hub.subscriptionAmnesia.suggestion,
        journalIds: (candidate.journalIds || '').split(','),
        context: {
          basis: { kind: 'lookback', days: insightsConfig.lookbackDays },
          triggersCount: (candidate.journalIds || '').split(',').length,
        },
        amount,
        currencyCode: candidate.currencyCode,
        accountSubtype: acc.accountSubtype,
        accountName,
      });
    }
  }

  // 2. Evaluate Leaks and Lifestyle Drift
  const spikeWindow = insightsConfig.spikeWindowDays;
  const last7Days = Date.now() - spikeWindow * AppConfig.time.msPerDay;

  const finalPatterns = patterns.filter((p: Insight) => {
    if (p.type !== 'subscription-amnesiac') return true;
    const account = accounts.find((a: { id: string; name: string }) => a.name === p.accountName);
    if (!account) return true;

    const isAlreadyPlanned = activePlannedPayments.some(
      (pp: { amount: number; fromAccountId?: string; toAccountId?: string }) =>
        Math.abs(pp.amount) === Math.abs(p.amount || 0) &&
        (pp.fromAccountId === account.id || pp.toAccountId === account.id),
    );
    return !isAlreadyPlanned;
  });

  const current = new Map<string, { amount: number; count: number; journalIds: Set<string> }>();
  const history = new Map<string, { total: number; oldest: number | null }>();
  for (const transaction of expenseTransactions) {
    const rawSubtype = accountMap.get(transaction.accountId)?.accountSubtype;
    const subtype = rawSubtype || 'UNKNOWN';
    // Missing subtypes contribute to fallback totals, but only explicit matches
    // establish history or supply evidence for a spike.
    if (transaction.transactionDate >= last7Days) {
      const row = current.get(subtype) ?? { amount: 0, count: 0, journalIds: new Set<string>() };
      row.amount += Math.abs(transaction.amount);
      if (rawSubtype === subtype) {
        row.count++;
        row.journalIds.add(transaction.journalId);
      }
      current.set(subtype, row);
    } else if (transaction.transactionDate < last7Days) {
      const row = history.get(subtype) ?? { total: 0, oldest: null };
      row.total += Math.abs(transaction.amount);
      if (rawSubtype === subtype)
        row.oldest = Math.min(row.oldest ?? Infinity, transaction.transactionDate);
      history.set(subtype, row);
    }
  }

  const MIN_WEEKS = 4;
  const WEEK_MS = 7 * AppConfig.time.msPerDay;
  current.forEach(({ amount, count, journalIds }, subtype) => {
    const previous = history.get(subtype);
    const historyTotal = previous?.total || 0;
    const oldestDate = previous?.oldest;
    const weeksOfHistory = oldestDate ? Math.max(1, (last7Days - oldestDate) / WEEK_MS) : 0;

    if (weeksOfHistory < MIN_WEEKS) return;

    const historyAverage = historyTotal / weeksOfHistory;

    const spikeMultiplier = insightsConfig.spendingSpikeMultiplier;
    if (historyAverage > 0 && amount > historyAverage * spikeMultiplier) {
      const formattedSubtype = subtype
        .replace(/_/g, ' ')
        .toLowerCase()
        .replace(/\b\w/g, l => l.toUpperCase());
      const percentIncrease = Math.round((spikeMultiplier - 1) * 100);
      finalPatterns.push({
        id: `leak_${workplaceId}_${subtype}`,
        type: 'slow-leak',
        severity: 'low',
        message: AppConfig.strings.dashboard.hub.spendingSpike.message,
        description: AppConfig.strings.dashboard.hub.spendingSpike.description(
          formattedSubtype,
          percentIncrease,
        ),
        suggestion: AppConfig.strings.dashboard.hub.spendingSpike.suggestion,
        journalIds: [...journalIds],
        context: {
          basis: { kind: 'lookback', days: insightsConfig.lookbackDays },
          triggersCount: count,
        },
      });
    }
  });

  const assets = accounts.filter(a => a.accountType === AccountType.ASSET);
  if (assets.length > 0) {
    const hasEmergencyFund = assets.some(a => a.accountSubtype === 'EMERGENCY_FUND');
    const hasSignificantAssets = assets.length >= 3;

    if (!hasEmergencyFund && hasSignificantAssets) {
      const { insight: strings } = AppConfig.strings.dashboard.hub.emergencyFund;
      finalPatterns.push({
        id: `no_emergency_fund_${workplaceId}`,
        type: 'lifestyle-drift',
        severity: 'medium',
        message: strings.message,
        description: strings.description,
        suggestion: strings.suggestion,
        journalIds: [],
        context: {
          basis: { kind: 'lookback', days: insightsConfig.lookbackDays },
        },
      });
    }
  }

  return finalPatterns;
}
