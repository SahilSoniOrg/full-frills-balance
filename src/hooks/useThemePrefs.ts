import { FontId, getThemeDefaultFontId, ThemeId, ThemeMode } from '@/src/constants/design-tokens';
import { DEFAULT_UI_PREFERENCES } from '@/src/services/preferences';
import type { ThemeAppearance } from '@/src/services/preferences';
import { usePreference } from '@/src/hooks/usePreference';
import { commitFontIdAfterLoad } from '@/src/services/fonts/loadFontSet';
import { logger } from '@/src/services/observability/logger';
import { useCallback, useMemo } from 'react';
import { useColorScheme } from 'react-native';

export type ThemePrefsState = {
  themePreference: ThemeAppearance;
  /** Resolved light/dark after applying system preference. */
  themeMode: ThemeMode;
  themeId: ThemeId;
  fontId: FontId;
  setThemePreference: (theme: ThemeAppearance) => void;
  setThemeId: (themeId: ThemeId) => void;
  setFontId: (fontId: FontId) => void;
};

/**
 * Scoped theme / typography prefs — expandable without growing UIContext.
 */
export function useThemePrefs(): ThemePrefsState {
  const systemColorScheme = useColorScheme();

  const { value: storedThemePreference, setValue: setStoredThemePreference } =
    usePreference('theme');
  const { value: storedThemeId, setValue: setStoredThemeId } = usePreference('themeId');
  const { value: storedFontId, setValue: setStoredFontId } = usePreference('fontId');
  const themePreference = storedThemePreference ?? DEFAULT_UI_PREFERENCES.theme;
  const themeId = storedThemeId ?? DEFAULT_UI_PREFERENCES.themeId;
  const fontId = storedFontId ?? DEFAULT_UI_PREFERENCES.fontId;

  const themeMode = useMemo<ThemeMode>(() => {
    return themePreference === 'system'
      ? systemColorScheme === 'dark'
        ? 'dark'
        : 'light'
      : themePreference;
  }, [themePreference, systemColorScheme]);

  const setThemePreference = useCallback(
    (theme: ThemeAppearance) => {
      setStoredThemePreference(theme);
    },
    [setStoredThemePreference],
  );

  const setFontId = useCallback(
    (nextFontId: FontId) => {
      void commitFontIdAfterLoad(nextFontId, id => {
        setStoredFontId(id as FontId);
      }).catch(error => logger.error(`[Fonts] Failed to select font set: ${nextFontId}`, error));
    },
    [setStoredFontId],
  );

  // Picking a theme brings its typography along. The font setting can still change it after.
  const setThemeId = useCallback(
    (nextThemeId: ThemeId) => {
      setStoredThemeId(nextThemeId);
      setFontId(getThemeDefaultFontId(nextThemeId));
    },
    [setStoredThemeId, setFontId],
  );

  return useMemo(
    () => ({
      themePreference,
      themeMode,
      themeId,
      fontId,
      setThemePreference,
      setThemeId,
      setFontId,
    }),
    [themePreference, themeMode, themeId, fontId, setThemePreference, setThemeId, setFontId],
  );
}
