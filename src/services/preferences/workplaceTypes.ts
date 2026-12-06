import {
  DEFAULT_SAFE_TO_SPEND_DAYS,
  unionSuppressions,
  type AccountMatcherSuppression,
  type AutomaticTransactionCapturePreferences,
} from '@/src/types/syncedWorkplacePreferences';
import { AccountId } from '@/src/types/ids';
import type { CaptureCategoryDefault } from '@/src/domain/transaction-intelligence/categoryDefaults';
export type {
  AccountMatcherSuppression,
  AutomaticTransactionCapturePreferences,
} from '@/src/types/syncedWorkplacePreferences';
export { unionSuppressions };

/** Settings that change what a workplace's books mean or write. */
export interface WorkplacePreferences {
  autoSettlePeopleBalances?: boolean;
  automaticTransactionCapture?: AutomaticTransactionCapturePreferences;
  /** Merchant identities for which suggestions and automatic defaults are disabled. */
  openCaptureMerchants?: string[];
  captureDescriptionDefaults?: Record<string, string>;
  captureCategoryDefaults?: CaptureCategoryDefault[];
  historicalSmsCaptureBackfillVersion?: number;
  historicalSmsMerchantRepairVersion?: number;
  lastSelectedAccountId?: AccountId;
  lastDateRange?: {
    startDate: number;
    endDate: number;
  };
  lastUsedSourceAccountId?: AccountId;
  lastUsedDestinationAccountId?: AccountId;
  dismissedPatternIds: string[];
  accountMatcherSuppressions?: AccountMatcherSuppression[];
  accountMatcherRefreshPending?: boolean;
  safeToSpendDays: number;
}

export const DEFAULT_WORKPLACE_PREFERENCES: WorkplacePreferences = {
  dismissedPatternIds: [],
  accountMatcherRefreshPending: true,
  safeToSpendDays: DEFAULT_SAFE_TO_SPEND_DAYS,
};

export const WORKPLACE_PREFERENCE_KEYS = [
  'autoSettlePeopleBalances',
  'automaticTransactionCapture',
  'openCaptureMerchants',
  'captureDescriptionDefaults',
  'captureCategoryDefaults',
  'historicalSmsCaptureBackfillVersion',
  'historicalSmsMerchantRepairVersion',
  'lastSelectedAccountId',
  'lastDateRange',
  'lastUsedSourceAccountId',
  'lastUsedDestinationAccountId',
  'dismissedPatternIds',
  'accountMatcherSuppressions',
  'accountMatcherRefreshPending',
  'safeToSpendDays',
] as const;

export type WorkplacePreferenceKey = (typeof WORKPLACE_PREFERENCE_KEYS)[number];

export const WORKPLACE_PREFERENCES_KEY_PREFIX = 'full_frills_balance_workplace_prefs:';

export function workplacePreferencesStorageKey(workplaceId: string): string {
  return `${WORKPLACE_PREFERENCES_KEY_PREFIX}${workplaceId}`;
}
