import { Box } from '@/src/design-system';
import { useTheme } from '@/src/hooks/use-theme';
import { ThemeProvider } from 'expo-router';
import React, { useMemo } from 'react';
import { buildNavigationTheme } from './navigationTheme';
import { useNotificationAccentSync, useSystemBackgroundSync } from './hooks/useNativeThemeSync';

/**
 * Feeds the navigator and native surfaces from the app's own theme and mode.
 * Must render inside UIProvider, since useTheme reads the app-ready and theme-override contexts.
 */
export function NavigationThemeProvider({ children }: { children: React.ReactNode }) {
  const { theme, themeMode } = useTheme();
  const isDark = themeMode === 'dark';
  const navigationTheme = useMemo(() => buildNavigationTheme(theme, isDark), [theme, isDark]);

  useSystemBackgroundSync(theme.background);
  useNotificationAccentSync(theme.primary);

  return (
    <ThemeProvider value={navigationTheme}>
      <Box flex={1} background="background">
        {children}
      </Box>
    </ThemeProvider>
  );
}
