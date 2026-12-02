import { AppConfig } from '@/src/constants';
import {
  getThemeColors,
  isThemeId,
  Theme,
  ThemeIds,
  type ThemeMode,
} from '@/src/constants/design-tokens';
import { useAppLock } from '@/src/contexts/app-shell/AppLockProvider';
import { useAppReady } from '@/src/contexts/app-shell/appReady';
import { useCopyTone } from '@/src/hooks/useCopyTone';
import { usePrivacyPrefs } from '@/src/hooks/usePrivacyPrefs';
import { useThemePrefs } from '@/src/hooks/useThemePrefs';
import { useTheme } from '@/src/hooks/use-theme';
import { useObservable } from '@/src/hooks/useObservable';
import {
  safeToSpendReadModel,
  SafeToSpendHeadline,
  isSafeToSpendHeadlineCurrent,
} from '@/src/services/simulation/SafeToSpendReadModel';
import type { SafeToSpendPaintSnapshot } from '@/src/services/simulation/safeToSpendSnapshotWriter';
import { CurrencyFormatter } from '@/src/utils/currencyFormatter';
import { snapshotService } from '@/src/data/cache/SnapshotService';
import React from 'react';
import { logger } from '@/src/services/observability/logger';
import { Platform } from 'react-native';
import { EMPTY } from 'rxjs';

import { WorkplaceId } from '@/src/types/ids';
import type {
  WidgetDataSnapshot,
  WidgetThemeAppearance,
  WidgetThemeSchemes,
  WidgetThemeSnapshot,
} from '@/modules/expo-widgets/src/ExpoWidgets.types';
import { widgetProjectionService } from '@/src/services/widgets/WidgetProjectionService';
import { workplaceService } from '@/src/services/WorkplaceService';

function clampChannel(value: number) {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function normalizeHexColor(color: string) {
  const sanitized = color.trim().replace('#', '');
  if (sanitized.length === 3) {
    return `#${sanitized
      .split('')
      .map(char => char + char)
      .join('')
      .toUpperCase()}`;
  }
  if (sanitized.length === 6) {
    return `#${sanitized.toUpperCase()}`;
  }
  return '#FFFFFF';
}

function parseHexColor(color: string) {
  const normalized = normalizeHexColor(color).slice(1);
  return {
    r: parseInt(normalized.slice(0, 2), 16),
    g: parseInt(normalized.slice(2, 4), 16),
    b: parseInt(normalized.slice(4, 6), 16),
  };
}

function toHexColor({ r, g, b }: { r: number; g: number; b: number }) {
  return `#${[r, g, b]
    .map(channel => clampChannel(channel).toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()}`;
}

function mixHexColors(base: string, overlay: string, overlayWeight: number) {
  const safeWeight = Math.max(0, Math.min(1, overlayWeight));
  const baseRgb = parseHexColor(base);
  const overlayRgb = parseHexColor(overlay);

  return toHexColor({
    r: baseRgb.r * (1 - safeWeight) + overlayRgb.r * safeWeight,
    g: baseRgb.g * (1 - safeWeight) + overlayRgb.g * safeWeight,
    b: baseRgb.b * (1 - safeWeight) + overlayRgb.b * safeWeight,
  });
}

export function buildWidgetThemeSnapshot(
  themeId: string,
  themeMode: 'light' | 'dark',
  theme: Theme,
): WidgetThemeSnapshot {
  const backgroundStartColor = normalizeHexColor(theme.surface);

  return {
    themeId,
    themeMode,
    backgroundStartColor,
    titleColor: normalizeHexColor(theme.primary),
    primaryTextColor: normalizeHexColor(theme.text),
    secondaryTextColor: normalizeHexColor(theme.textSecondary),
    actionIconColor: normalizeHexColor(theme.primary),
    incomeAccentColor: mixHexColors(theme.income, theme.pure, themeMode === 'dark' ? 0.28 : 0.82),
    expenseAccentColor: mixHexColors(theme.expense, theme.pure, themeMode === 'dark' ? 0.28 : 0.82),
    transferAccentColor: mixHexColors(
      theme.transfer,
      theme.pure,
      themeMode === 'dark' ? 0.24 : 0.84,
    ),
  };
}

export function buildWidgetThemeSchemes(
  themeId: string,
  activeMode?: ThemeMode,
  activeTheme?: Theme,
): WidgetThemeSchemes {
  const resolvedThemeId = isThemeId(themeId) ? themeId : ThemeIds.DEEP_SPACE;
  const lightTheme =
    activeMode === 'light' && activeTheme ? activeTheme : getThemeColors(resolvedThemeId, 'light');
  const darkTheme =
    activeMode === 'dark' && activeTheme ? activeTheme : getThemeColors(resolvedThemeId, 'dark');

  return {
    light: buildWidgetThemeSnapshot(themeId, 'light', lightTheme),
    dark: buildWidgetThemeSnapshot(themeId, 'dark', darkTheme),
  };
}

export function useWidgetSync(workplaceId: WorkplaceId, defaultCurrencyCode: string) {
  const { themeId, themePreference: rawThemePreference } = useThemePrefs();
  const themePreference: WidgetThemeAppearance = rawThemePreference ?? 'system';
  const { isWidgetPrivacyEnabled } = usePrivacyPrefs();
  const { isAppCurrentlyLocked } = useAppLock();
  const { isAppReady } = useAppReady();
  const { theme, themeMode } = useTheme();
  const { copyTone } = useCopyTone();

  // Delay safeToSpend calculation until the app is ready to avoid blocking hydration
  const { data: headline } = useObservable<SafeToSpendHeadline | null>(
    () => (isAppReady ? safeToSpendReadModel.forWorkplace(workplaceId).watchHeadline() : EMPTY),
    [workplaceId, isAppReady],
    null,
  );

  const safeToSpend = headline?.safeToSpend;
  const shortfall = headline?.shortfall;
  const trajectoryMinBalance = headline?.trajectoryMinBalance;
  const firstMajorInflowDayFromData = headline?.firstMajorInflowDay;
  const hasUnvaluedEntries = headline?.hasUnvaluedEntries === true;
  const rawCurrencyCode = headline?.currencyCode;

  // Bulletproof data presence check: ensure both headline and currency exist
  const isDataPresent =
    isSafeToSpendHeadlineCurrent(headline) &&
    headline.workplaceId === workplaceId &&
    rawCurrencyCode === defaultCurrencyCode;
  const currencyCode = rawCurrencyCode || defaultCurrencyCode;

  React.useEffect(() => {
    const lease = widgetProjectionService.begin(workplaceId);

    if (Platform.OS === 'web' || isAppCurrentlyLocked || !isAppReady) {
      return () => lease.cancel();
    }

    const bootstrapWidgets = async () => {
      if (!lease.isCurrent()) return;

      const isShortfall = (shortfall ?? 0) > 0;
      const displayAmount = isShortfall ? (shortfall ?? 0) : (safeToSpend ?? 0);
      const workplaces = await workplaceService.getAllWorkplaces();
      if (!lease.isCurrent()) return;
      const safeToSpendByWorkplace: NonNullable<WidgetDataSnapshot['safeToSpendByWorkplace']> = {};

      workplaces.forEach(workplace => {
        const stored = snapshotService.getCustomSnapshotWithMetadata<SafeToSpendPaintSnapshot>(
          workplace.id,
          'safe_to_spend',
        );
        const cached = stored?.data;
        if (!cached) return;
        if (
          workplace.id === workplaceId &&
          (!isDataPresent ||
            cached.quality !== 'ready' ||
            cached.currencyCode !== defaultCurrencyCode)
        ) {
          return;
        }

        const cachedShortfall = cached.summary.shortfall > 0;
        const cachedAmount = cachedShortfall
          ? cached.summary.shortfall
          : cached.summary.safeToSpend;
        safeToSpendByWorkplace[workplace.id] = {
          amount: cachedAmount,
          currencyCode: cached.currencyCode,
          formattedAmount: CurrencyFormatter.format(cachedAmount, cached.currencyCode, {
            minimumFractionDigits: 0,
            maximumFractionDigits: 0,
          }),
          title: cachedShortfall
            ? AppConfig.strings.dashboard.shortfall
            : AppConfig.strings.dashboard.safeToSpendTitle,
          subtitle: cachedShortfall
            ? AppConfig.strings.dashboard.shortfallSubtitle
            : cached.hasUnvaluedEntries
              ? AppConfig.strings.dashboard.safeToSpendUi.incompleteEstimateWarning
              : AppConfig.strings.dashboard.afterObligations,
          updatedAt: cached.generatedAt || stored.timestamp,
        };
      });

      if (isDataPresent) {
        safeToSpendByWorkplace[workplaceId] = {
          amount: displayAmount,
          currencyCode,
          formattedAmount: CurrencyFormatter.format(displayAmount, currencyCode, {
            minimumFractionDigits: 0,
            maximumFractionDigits: 0,
          }),
          title: isShortfall
            ? AppConfig.strings.dashboard.shortfall
            : AppConfig.strings.dashboard.safeToSpendTitle,
          subtitle: isShortfall
            ? AppConfig.strings.dashboard.shortfallSubtitle
            : hasUnvaluedEntries
              ? AppConfig.strings.dashboard.safeToSpendUi.incompleteEstimateWarning
              : AppConfig.strings.dashboard.afterObligations,
          updatedAt: headline?.generatedAt ?? 0,
        };
      }

      const themeSchemes = buildWidgetThemeSchemes(themeId, themeMode, theme);
      const snapshot: WidgetDataSnapshot = {
        workplaceId,
        workplaces: workplaces.map(workplace => ({ id: workplace.id, name: workplace.name })),
        safeToSpendByWorkplace,
        safeToSpend: safeToSpendByWorkplace[workplaceId],
        theme: themeSchemes[themeMode],
        themePreference,
        themeSchemes,
        isPrivacyEnabled: isWidgetPrivacyEnabled,
      };

      await lease.publish(snapshot);
    };

    // Use a small timeout to debounce rapid changes (e.g. during batch operations)
    const timeoutId = setTimeout(() => {
      void bootstrapWidgets().catch((err: Error | unknown) => {
        if (lease.isCurrent()) {
          logger.warn('[useWidgetSync] Failed to sync widget data:', { error: err });
        }
      });
    }, 500);

    return () => {
      lease.cancel();
      clearTimeout(timeoutId);
    };
  }, [
    theme,
    theme.expense,
    theme.income,
    theme.primary,
    theme.primaryLight,
    theme.pure,
    theme.surface,
    theme.text,
    theme.textSecondary,
    theme.transfer,
    themeId,
    themeMode,
    themePreference,
    isWidgetPrivacyEnabled,
    isAppCurrentlyLocked,
    safeToSpend,
    shortfall,
    trajectoryMinBalance,
    firstMajorInflowDayFromData,
    headline?.generatedAt,
    headline?.workplaceId,
    hasUnvaluedEntries,
    currencyCode,
    defaultCurrencyCode,
    isDataPresent,
    isAppReady,
    workplaceId,
    copyTone,
  ]);
}
