import type { AccountId } from '@/src/types/ids';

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
