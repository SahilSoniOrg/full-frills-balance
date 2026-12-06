import type { AccountId } from '@/src/types/ids';

export const DEFAULT_SAFE_TO_SPEND_DAYS = 30;

export interface AutomaticTransactionCapturePreferences {
  enabled: boolean;
  enabledAt?: number;
  /** Durable roles keyed by economic kind and currency, e.g. expense:INR. */
  uncategorizedAccountIds: Record<string, AccountId>;
}

export interface AccountMatcherSuppression {
  accountId: AccountId;
  conditionsKey: string;
  reason: 'dismissed' | 'forgotten';
}

/** Same account and conditions collapse to one row. Forgotten beats dismissed. */
export function unionSuppressions(
  suppressions: readonly AccountMatcherSuppression[],
): AccountMatcherSuppression[] {
  const byKey = new Map<string, AccountMatcherSuppression>();
  for (const suppression of suppressions) {
    const key = JSON.stringify([suppression.accountId, suppression.conditionsKey]);
    const existing = byKey.get(key);
    if (!existing || suppression.reason === 'forgotten') byKey.set(key, suppression);
  }
  return [...byKey.values()];
}
