import { FontId, ThemeId, type CopyToneId } from '@/src/constants';
import { useAccountDisplayPrefs } from '@/src/hooks/useAccountDisplayPrefs';
import { useCopyTone } from '@/src/hooks/useCopyTone';
import { useDashboardPreferences } from '@/src/hooks/useDashboardPreferences';
import {
  useDeviceReduceMotionPreference,
  useSetDeviceReduceMotion,
} from '@/src/hooks/useDeviceMotionPrefs';
import { useHourCyclePrefs } from '@/src/hooks/useHourCyclePrefs';
import { useThemePrefs } from '@/src/hooks/useThemePrefs';
import { analytics } from '@/src/services/analytics';
import type { HourCyclePreference, ResolvedHourCycle } from '@/src/utils/hourCycle';
import { useCallback } from 'react';

export interface AppearanceSettingsViewModel {
  themePreference: 'system' | 'light' | 'dark';
  setThemePreference: (value: 'system' | 'light' | 'dark') => void;
  themeId: ThemeId;
  setThemeId: (value: ThemeId) => void;
  fontId: FontId;
  setFontId: (value: FontId) => void;
  copyTone: CopyToneId;
  setCopyTone: (value: CopyToneId) => void;
  hourCyclePreference: HourCyclePreference;
  resolvedHourCycle: ResolvedHourCycle;
  setHourCyclePreference: (value: HourCyclePreference) => void;
  showAccountMonthlyStats: boolean;
  onToggleAccountMonthlyStats: () => void;
  useCompactAccountPicker: boolean;
  onToggleCompactAccountPicker: () => void;
  showSafeToSpendChart: boolean;
  onToggleSafeToSpendChart: () => void;
  reduceMotion: boolean;
  onToggleReduceMotion: () => void;
}

export function useAppearanceSettingsViewModel(): AppearanceSettingsViewModel {
  const { themePreference, setThemePreference, themeId, setThemeId, fontId, setFontId } =
    useThemePrefs();
  const { copyTone, setCopyTone } = useCopyTone();
  const { hourCyclePreference, resolvedHourCycle, setHourCyclePreference } = useHourCyclePrefs();
  const {
    showAccountMonthlyStats,
    setShowAccountMonthlyStats,
    useCompactAccountPicker,
    setUseCompactAccountPicker,
  } = useAccountDisplayPrefs();
  const { showSafeToSpendChart, setShowSafeToSpendChart } = useDashboardPreferences();
  const reduceMotion = useDeviceReduceMotionPreference();
  const setReduceMotion = useSetDeviceReduceMotion();

  const handleSetThemePreference = useCallback(
    (value: 'system' | 'light' | 'dark') => {
      setThemePreference(value);
      analytics.trackFeatureUsage('settings', 'change_theme_preference', {
        preference: value,
      });
    },
    [setThemePreference],
  );

  const handleSetThemeId = useCallback(
    (value: ThemeId) => {
      setThemeId(value);
      analytics.trackFeatureUsage('settings', 'change_theme', {
        theme_id: value,
      });
    },
    [setThemeId],
  );

  const handleSetFontId = useCallback(
    (value: FontId) => {
      setFontId(value);
      analytics.trackFeatureUsage('settings', 'change_font', {
        font_id: value,
      });
    },
    [setFontId],
  );

  const handleSetCopyTone = useCallback(
    (value: CopyToneId) => {
      setCopyTone(value);
      analytics.trackFeatureUsage('settings', 'change_wording', {
        copy_tone: value,
      });
    },
    [setCopyTone],
  );

  const onToggleAccountMonthlyStats = useCallback(() => {
    setShowAccountMonthlyStats(!showAccountMonthlyStats);
    analytics.trackFeatureUsage('settings', 'toggle_monthly_stats', {
      new_state: !showAccountMonthlyStats,
    });
  }, [setShowAccountMonthlyStats, showAccountMonthlyStats]);

  const onToggleCompactAccountPicker = useCallback(() => {
    setUseCompactAccountPicker(!useCompactAccountPicker);
    analytics.trackFeatureUsage('settings', 'toggle_compact_account_picker', {
      new_state: !useCompactAccountPicker,
    });
  }, [setUseCompactAccountPicker, useCompactAccountPicker]);

  const onToggleSafeToSpendChart = useCallback(() => {
    setShowSafeToSpendChart(!showSafeToSpendChart);
    analytics.trackFeatureUsage('settings', 'toggle_safe_to_spend_chart', {
      new_state: !showSafeToSpendChart,
    });
  }, [setShowSafeToSpendChart, showSafeToSpendChart]);

  const onToggleReduceMotion = useCallback(() => {
    setReduceMotion(!reduceMotion);
    analytics.trackFeatureUsage('settings', 'toggle_reduce_motion', {
      new_state: !reduceMotion,
    });
  }, [setReduceMotion, reduceMotion]);

  const handleSetHourCyclePreference = useCallback(
    (value: HourCyclePreference) => {
      setHourCyclePreference(value);
      analytics.trackFeatureUsage('settings', 'change_hour_cycle', {
        preference: value,
      });
    },
    [setHourCyclePreference],
  );

  return {
    themePreference,
    setThemePreference: handleSetThemePreference,
    themeId,
    setThemeId: handleSetThemeId,
    fontId,
    setFontId: handleSetFontId,
    copyTone,
    setCopyTone: handleSetCopyTone,
    hourCyclePreference,
    resolvedHourCycle,
    setHourCyclePreference: handleSetHourCyclePreference,
    showAccountMonthlyStats,
    onToggleAccountMonthlyStats,
    useCompactAccountPicker,
    onToggleCompactAccountPicker,
    showSafeToSpendChart,
    onToggleSafeToSpendChart,
    reduceMotion,
    onToggleReduceMotion,
  };
}
