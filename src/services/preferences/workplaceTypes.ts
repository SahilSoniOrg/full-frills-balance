import { DEFAULT_SAFE_TO_SPEND_DAYS } from '@/src/types/syncedWorkplacePreferences';
import type { SyncedWorkplaceSettings } from '@/src/data/repositories/syncedWorkplaceSettings';
import { AccountId } from '@/src/types/ids';

/** Settings that change what a workplace's books mean or write. */
export interface WorkplacePreferences extends SyncedWorkplaceSettings {
  historicalSmsCaptureBackfillVersion?: number;
  historicalSmsMerchantRepairVersion?: number;
  lastSelectedAccountId?: AccountId;
  lastDateRange?: {
    startDate: number;
    endDate: number;
  };
  lastUsedSourceAccountId?: AccountId;
  lastUsedDestinationAccountId?: AccountId;
  accountMatcherRefreshPending?: boolean;
  catchUpSnoozedUntil?: number;
  deferredSetupSections?: ('accounts' | 'income' | 'commitment' | 'budget')[];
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
  'catchUpSnoozedUntil',
  'deferredSetupSections',
  'safeToSpendDays',
] as const;

export type WorkplacePreferenceKey = (typeof WORKPLACE_PREFERENCE_KEYS)[number];

export const WORKPLACE_PREFERENCES_KEY_PREFIX = 'full_frills_balance_workplace_prefs:';
export const LEGACY_WORKPLACE_SETTINGS_BACKFILL_KEY =
  'full_frills_balance_legacy_workplace_settings_backfill';

export function workplacePreferencesStorageKey(workplaceId: string): string {
  return `${WORKPLACE_PREFERENCES_KEY_PREFIX}${workplaceId}`;
}
