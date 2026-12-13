import { AppConfig } from '@/src/constants';
import {
  booksGapDays,
  type SpendableAccountFreshness,
} from '@/src/services/simulation/booksFreshness';
import type { SafeToSpendStaleReason } from '@/src/services/simulation/safeToSpendDashboardProjection';

export type SafeToSpendAmountTone =
  'shortfall' | 'uncertain' | 'incomplete' | 'available' | 'neutral';

export interface SafeToSpendNotice {
  id: string;
  message: string;
}

function lowConfidenceAge(
  latestActiveJournalAt: number | null | undefined,
  now: number,
): number | null {
  const gap = booksGapDays(latestActiveJournalAt, now);
  if (gap === null || gap < AppConfig.defaults.safeToSpendLowConfidenceAfterDays) return null;
  return gap;
}

/** Sentences that tell the user this Safe to Spend figure may be wrong. */
export function safeToSpendNotices(input: {
  quality: 'ready' | 'stale' | 'unavailable';
  staleReason?: SafeToSpendStaleReason;
  latestActiveJournalAt?: number | null;
  accountFreshness?: SpendableAccountFreshness[];
  now?: number;
}): SafeToSpendNotice[] {
  const notices: SafeToSpendNotice[] = [];
  const now = input.now ?? Date.now();
  const ages = input.accountFreshness
    ?.map(account => lowConfidenceAge(account.latestEvidenceAt, now))
    .filter((age): age is number => age !== null);
  const age =
    input.quality === 'unavailable'
      ? null
      : ages
        ? ages.length
          ? Math.max(...ages)
          : null
        : lowConfidenceAge(input.latestActiveJournalAt, now);
  const withoutEvidence =
    input.accountFreshness?.filter(account => account.latestEvidenceAt === null).length ?? 0;
  if (age !== null) {
    notices.push({
      id: 'safe-to-spend-low-confidence',
      message: input.accountFreshness
        ? AppConfig.strings.dashboard.accountRecordsOld(age)
        : AppConfig.strings.dashboard.lowConfidenceWarning(age),
    });
  }
  if (withoutEvidence > 0 && input.quality !== 'unavailable') {
    notices.push({
      id: 'safe-to-spend-no-records',
      message: AppConfig.strings.dashboard.accountRecordsMissing(withoutEvidence),
    });
  }
  if (input.quality === 'stale' && input.staleReason === 'failed') {
    notices.push({
      id: 'safe-to-spend-stale-warning',
      message: AppConfig.strings.dashboard.safeToSpendUi.forecastStale,
    });
  }
  if (input.quality === 'stale' && input.staleReason === 'saved') {
    notices.push({
      id: 'safe-to-spend-stale-warning',
      message: AppConfig.strings.dashboard.safeToSpendConstraint.staleNote,
    });
  }
  return notices;
}

/** One tone for the hero amount. Forecast staleness and old books share `uncertain`. */
export function safeToSpendAmountTone(input: {
  isOverCommitted: boolean;
  isPositiveSafeToSpend: boolean;
  quality: 'ready' | 'stale' | 'unavailable';
  latestActiveJournalAt?: number | null;
  accountFreshness?: SpendableAccountFreshness[];
  now?: number;
  incomplete: boolean;
}): SafeToSpendAmountTone {
  if (input.isOverCommitted) return 'shortfall';
  if (
    input.quality === 'stale' ||
    (input.accountFreshness
      ? input.accountFreshness.some(
          account => lowConfidenceAge(account.latestEvidenceAt, input.now ?? Date.now()) !== null,
        )
      : lowConfidenceAge(input.latestActiveJournalAt, input.now ?? Date.now()) !== null)
  )
    return 'uncertain';
  if (input.incomplete) return 'incomplete';
  if (input.isPositiveSafeToSpend) return 'available';
  return 'neutral';
}
