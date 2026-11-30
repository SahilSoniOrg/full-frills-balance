import { Box } from '@/src/design-system';
import { useTheme } from '@/src/hooks/use-theme';
import { useThemePrefs } from '@/src/hooks/useThemePrefs';
import { ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React, { useMemo } from 'react';
import { buildNavigationTheme } from './navigationTheme';
import {
  useAppearanceSchemeSync,
  useNotificationAccentSync,
  useSystemBackgroundSync,
  useWebThemeSync,
} from './hooks/useNativeThemeSync';

/**
 * Feeds the navigator and native surfaces from the app's own theme and mode.
 * Must render inside UIProvider, since useTheme reads the app-ready and theme-override contexts.
 */
export function NavigationThemeProvider({ children }: { children: React.ReactNode }) {
  const { theme, themeMode } = useTheme();
  const { themePreference } = useThemePrefs();
  const isDark = themeMode === 'dark';
  const navigationTheme = useMemo(() => buildNavigationTheme(theme, isDark), [theme, isDark]);

  useAppearanceSchemeSync(themePreference);
  useSystemBackgroundSync(theme.background);
  useWebThemeSync(theme.background, themeMode);
  useNotificationAccentSync(theme.primary);

  return (
    <ThemeProvider value={navigationTheme}>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <Box flex={1} background="background">
        {children}
      </Box>
    </ThemeProvider>
  );
}
