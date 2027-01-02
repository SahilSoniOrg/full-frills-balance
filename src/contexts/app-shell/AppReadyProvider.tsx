import { FontId, FontIds } from '@/src/constants/design-tokens';
import { AppReadyContext, type AppReadyValue } from '@/src/contexts/app-shell/appReady';
import { logger } from '@/src/services/observability/logger';
import { formatStartupPerformanceLog } from '@/src/services/observability/startupTiming';
import { workplaceSettingsRepository } from '@/src/data/repositories/WorkplaceSettingsRepository';
import { preferences } from '@/src/services/preferences';
import React, { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';

export {
  AppReadyContext,
  useAppReady,
  type AppReadyValue,
} from '@/src/contexts/app-shell/appReady';

const INITIAL_READY = {
  isLoading: false,
  isInitialized: false,
  fontsReady: false,
  loadedFontId: null as FontId | null,
  isDataHydrated: false,
};

export function AppReadyProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(INITIAL_READY);

  const fontId = useSyncExternalStore(
    onStoreChange => {
      const sub = preferences.observe('fontId').subscribe(() => onStoreChange());
      return () => sub.unsubscribe();
    },
    () => preferences.getSnapshot().fontId || FontIds.DEEP_SPACE,
    () => preferences.getSnapshot().fontId || FontIds.DEEP_SPACE,
  );

  useEffect(() => {
    const loadPreferences = async () => {
      const start = performance.now();
      try {
        setReady(prev => ({ ...prev, isLoading: true }));
        await preferences.loadPreferences();
        await workplaceSettingsRepository.hydratePreferencesStore();
        if (process.env.EXPO_PUBLIC_E2E === '1') {
          const { readE2eLaunchConfig } = await import('@/src/testing/e2eLaunchArgs');
          if (readE2eLaunchConfig()) {
            const { ensureE2eBootstrap } = await import('@/src/testing/e2eBootstrap');
            await ensureE2eBootstrap();
            await preferences.loadPreferences();
            await workplaceSettingsRepository.hydratePreferencesStore();
          }
        }
        setReady(prev => ({ ...prev, isLoading: false, isInitialized: true }));
        logger.info(
          formatStartupPerformanceLog('Startup.PreferencesReady', performance.now() - start, true),
        );
      } catch (error) {
        logger.warn('[UIProvider] Failed to load preferences', { error });
        setReady(prev => ({ ...prev, isLoading: false, isInitialized: true }));
        logger.info(
          formatStartupPerformanceLog('Startup.PreferencesReady', performance.now() - start, true),
        );
      }
    };

    loadPreferences();
  }, []);

  const setFontsReady = useCallback(
    (fontsReady: boolean, nextFontId?: FontId | null) => {
      setReady(prev => ({
        ...prev,
        fontsReady,
        loadedFontId: fontsReady ? (nextFontId === undefined ? fontId : nextFontId) : null,
      }));
    },
    [fontId],
  );

  const setDataHydrated = useCallback((isDataHydrated: boolean) => {
    setReady(prev => ({ ...prev, isDataHydrated }));
  }, []);

  const isAppReady = ready.isInitialized && ready.fontsReady;

  const value = useMemo<AppReadyValue>(
    () => ({
      ...ready,
      isAppReady,
      setFontsReady,
      setDataHydrated,
    }),
    [ready, isAppReady, setFontsReady, setDataHydrated],
  );

  return <AppReadyContext.Provider value={value}>{children}</AppReadyContext.Provider>;
}
