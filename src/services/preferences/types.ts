import { AppConfig } from '@/src/constants/app-config';
import { DEFAULT_COPY_TONE_ID } from '@/src/constants/copy/copyTone';
import { FontIds, ThemeIds } from '@/src/constants/design-tokens';
import { ShareFormat } from '@/src/types/sharing';
import type { PrivacyPolicyAcknowledgement, UIPreferences } from '@/src/types/preferences';

export type {
  PrivacyPolicyAcknowledgement,
  ThemeAppearance,
  UIPreferences,
} from '@/src/types/preferences';

export const DEFAULT_UI_PREFERENCES: UIPreferences = {
  userName: '',
  theme: 'system',
  isPrivacyMode: false,
  isWidgetPrivacyEnabled: false,
  privacyPolicyAcknowledgement: undefined,
  showAccountMonthlyStats: true,
  useCompactAccountPicker: false,
  advancedMode: false,
  themeId: ThemeIds.DEEP_SPACE,
  fontId: FontIds.DEEP_SPACE,
  copyTone: DEFAULT_COPY_TONE_ID,
  hourCyclePreference: 'system',
  notificationCadence: 'none',
  notificationHour: AppConfig.defaults.notifications.defaultHour,
  notificationMinute: AppConfig.defaults.notifications.defaultMinute,
  notificationWeekday: AppConfig.defaults.notifications.defaultWeekday,
  defaultShareFormat: ShareFormat.TEXT,
  showSafeToSpendChart: true,
};

export const USER_PREFERENCE_KEYS = [
  'userName',
  'theme',
  'hourCyclePreference',
  'themeId',
  'fontId',
  'copyTone',
  'isPrivacyMode',
  'isWidgetPrivacyEnabled',
  'privacyPolicyAcknowledgement',
  'showAccountMonthlyStats',
  'useCompactAccountPicker',
  'advancedMode',
  'notificationCadence',
  'notificationHour',
  'notificationMinute',
  'notificationWeekday',
  'defaultShareFormat',
  'showSafeToSpendChart',
] as const;
export const PREFERENCES_KEY = 'full_frills_balance_ui_preferences';
export const USER_PREFERENCES_KEY = 'full_frills_balance_user_preferences';
export const PREFERENCE_SPLIT_MIGRATION_KEY = 'full_frills_balance_preference_split_v1';
export const LEGACY_PREFERENCE_KEYS = ['defaultCurrencyCode', 'defaultCurrency'] as const;
/** Dropped keys stripped on load so they leave MMKV. */
export const REMOVED_PREFERENCE_KEYS = [
  'isNativeAiEnabled',
  'preferredAiModelId',
  'aiInferenceMode',
  'archetype',
  'homeScreenVersion',
] as const;

export function isPrivacyPolicyAcknowledgement(
  value: unknown,
): value is PrivacyPolicyAcknowledgement {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;

  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.version === 'string' &&
    candidate.version.length > 0 &&
    typeof candidate.acknowledgedAt === 'string' &&
    Number.isFinite(Date.parse(candidate.acknowledgedAt))
  );
}
