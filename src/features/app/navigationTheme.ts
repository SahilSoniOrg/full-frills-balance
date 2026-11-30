import type { Theme } from '@/src/constants/design-tokens';
import { DarkTheme, DefaultTheme, type Theme as NavigationTheme } from 'expo-router';

/**
 * Maps the app's resolved theme onto the navigator theme so containers, cards and
 * transition gaps follow the in-app palette and mode rather than the device scheme.
 * Fonts stay on the stock React Navigation values.
 */
export function buildNavigationTheme(theme: Theme, isDark: boolean): NavigationTheme {
  const stock = isDark ? DarkTheme : DefaultTheme;
  return {
    dark: isDark,
    colors: {
      primary: theme.primary,
      background: theme.background,
      card: theme.surface,
      text: theme.text,
      border: theme.border,
      notification: theme.error,
    },
    fonts: stock.fonts,
  };
}
