import {
  parseCategoryDefaults,
  type CaptureCategoryDefault,
} from '@/src/domain/transaction-intelligence/categoryDefaults';
import {
  DEFAULT_SAFE_TO_SPEND_DAYS,
  unionSuppressions,
  type AccountMatcherSuppression,
  type AutomaticTransactionCapturePreferences,
} from '@/src/types/syncedWorkplacePreferences';

export interface SyncedWorkplaceSettings {
  autoSettlePeopleBalances?: boolean;
  automaticTransactionCapture?: AutomaticTransactionCapturePreferences;
  openCaptureMerchants?: string[];
  captureDescriptionDefaults?: Record<string, string>;
  captureCategoryDefaults?: CaptureCategoryDefault[];
  dismissedPatternIds: string[];
  accountMatcherSuppressions?: AccountMatcherSuppression[];
  safeToSpendDays: number;
}

export type WorkplaceSettingsUpdater =
  | Partial<SyncedWorkplaceSettings>
  | ((current: SyncedWorkplaceSettings) => Partial<SyncedWorkplaceSettings> | null);

export const SYNCED_WORKPLACE_PREFERENCE_KEYS = [
  'autoSettlePeopleBalances',
  'automaticTransactionCapture',
  'openCaptureMerchants',
  'captureDescriptionDefaults',
  'captureCategoryDefaults',
  'dismissedPatternIds',
  'accountMatcherSuppressions',
  'safeToSpendDays',
] as const;

const DEFAULT_SYNCED_WORKPLACE_SETTINGS: SyncedWorkplaceSettings = {
  dismissedPatternIds: [],
  safeToSpendDays: DEFAULT_SAFE_TO_SPEND_DAYS,
};

function pickSyncedWorkplaceSettings(
  input: Record<string, unknown>,
): Partial<SyncedWorkplaceSettings> {
  const picked: Partial<SyncedWorkplaceSettings> = {};
  for (const key of SYNCED_WORKPLACE_PREFERENCE_KEYS) {
    if (key in input) (picked as Record<string, unknown>)[key] = input[key];
  }
  return picked;
}

export function hasSyncedWorkplacePreferenceValues(
  input: Partial<SyncedWorkplaceSettings>,
): boolean {
  return SYNCED_WORKPLACE_PREFERENCE_KEYS.some(key => key in input);
}

export function sanitizeSyncedWorkplaceSettings(
  input: Partial<SyncedWorkplaceSettings>,
): Partial<SyncedWorkplaceSettings> {
  const sanitized = pickSyncedWorkplaceSettings(input as Record<string, unknown>);
  if ('autoSettlePeopleBalances' in sanitized) {
    sanitized.autoSettlePeopleBalances =
      typeof sanitized.autoSettlePeopleBalances === 'boolean'
        ? sanitized.autoSettlePeopleBalances
        : undefined;
  }
  if ('captureCategoryDefaults' in sanitized) {
    sanitized.captureCategoryDefaults = parseCategoryDefaults(sanitized.captureCategoryDefaults);
  }
  if ('captureDescriptionDefaults' in sanitized) {
    const value = sanitized.captureDescriptionDefaults;
    sanitized.captureDescriptionDefaults =
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(
            Object.entries(value).filter(
              ([key, description]) =>
                !!key &&
                typeof description === 'string' &&
                !!description.trim() &&
                description.length <= 200,
            ),
          )
        : {};
  }
  if ('openCaptureMerchants' in sanitized) {
    sanitized.openCaptureMerchants = Array.isArray(sanitized.openCaptureMerchants)
      ? [
          ...new Set(
            sanitized.openCaptureMerchants
              .filter((value): value is string => typeof value === 'string' && !!value.trim())
              .map(value => value.trim().toLowerCase()),
          ),
        ]
      : [];
  }
  if ('automaticTransactionCapture' in sanitized) {
    const value = sanitized.automaticTransactionCapture;
    if (value === undefined) sanitized.automaticTransactionCapture = undefined;
    else {
      const enabledAt = value?.enabledAt;
      sanitized.automaticTransactionCapture = {
        enabled:
          value?.enabled === true &&
          typeof enabledAt === 'number' &&
          Number.isFinite(enabledAt) &&
          enabledAt > 0,
        enabledAt:
          typeof enabledAt === 'number' && Number.isFinite(enabledAt) && enabledAt > 0
            ? enabledAt
            : undefined,
        uncategorizedAccountIds: Object.fromEntries(
          Object.entries(value?.uncategorizedAccountIds ?? {}).filter(
            ([key, id]) =>
              /^(expense|income):[A-Z]{3}$/.test(key) && typeof id === 'string' && id.length > 0,
          ),
        ),
      };
    }
  }
  if ('dismissedPatternIds' in sanitized) {
    sanitized.dismissedPatternIds = Array.isArray(sanitized.dismissedPatternIds)
      ? [
          ...new Set(
            sanitized.dismissedPatternIds.filter(
              (id): id is string => typeof id === 'string' && id.length > 0,
            ),
          ),
        ]
      : [];
  }
  if ('accountMatcherSuppressions' in sanitized) {
    const value = sanitized.accountMatcherSuppressions;
    sanitized.accountMatcherSuppressions = Array.isArray(value)
      ? unionSuppressions(
          value.filter(
            item =>
              !!item &&
              typeof item.accountId === 'string' &&
              item.accountId.length > 0 &&
              typeof item.conditionsKey === 'string' &&
              (item.reason === 'dismissed' || item.reason === 'forgotten'),
          ),
        )
      : [];
  }
  if ('safeToSpendDays' in sanitized && ![30, 60, 90].includes(sanitized.safeToSpendDays ?? 0)) {
    sanitized.safeToSpendDays = DEFAULT_SAFE_TO_SPEND_DAYS;
  }
  return sanitized;
}

export function normalizeSyncedWorkplaceSettings(
  input: Partial<SyncedWorkplaceSettings>,
): SyncedWorkplaceSettings {
  return { ...DEFAULT_SYNCED_WORKPLACE_SETTINGS, ...sanitizeSyncedWorkplaceSettings(input) };
}
