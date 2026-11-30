import type { ThemeMode } from '@/src/constants/design-tokens';
import type { ThemeAppearance } from '@/src/services/preferences';
import { notificationService } from '@/src/services/notification/NotificationService';
import { logger } from '@/src/services/observability/logger';
import * as SystemUI from 'expo-system-ui';
import { useEffect } from 'react';
import { Appearance, Platform } from 'react-native';

/**
 * Mirrors the app's appearance preference onto React Native's native appearance override
 * so OS-managed chrome (UIKit DatePickers, alerts, Android AppCompat night mode) follows
 * explicit light/dark choices and resets to the device scheme when set to `system`.
 */
export function useAppearanceSchemeSync(themePreference: ThemeAppearance) {
  useEffect(() => {
    if (Platform.OS === 'web' || typeof Appearance.setColorScheme !== 'function') {
      return;
    }

    const targetScheme =
      themePreference === 'light' || themePreference === 'dark' ? themePreference : 'auto';
    try {
      Appearance.setColorScheme(targetScheme);
    } catch (error) {
      logger.warn('[useAppearanceSchemeSync] Failed to set appearance color scheme', { error });
    }
  }, [themePreference]);
}

/**
 * Paints the native root view (behind modals, the keyboard and Android system-bar areas)
 * with the active theme background. expo-system-ui is a no-op-safe setter on web.
 *
 * Limit: `expo-navigation-bar` is not installed in this repo, and `expo-system-ui` only
 * exposes root background color (not `WindowInsetsControllerCompat.isAppearanceLightNavigationBars`).
 * Edge-to-edge Android navigation bar button contrast is initialized at activity creation
 * from AppCompat night mode; `useAppearanceSchemeSync` keeps AppCompat night mode aligned
 * for native views/dialogs, while live nav-bar icon tinting remains limited to `expo-system-ui`'s
 * background fill behind the transparent navigation bar.
 */
export function useSystemBackgroundSync(background: string) {
  useEffect(() => {
    SystemUI.setBackgroundColorAsync(background).catch(error => {
      logger.warn('[useSystemBackgroundSync] Failed to set system background', { error });
    });
  }, [background]);
}

/** Keeps the notification accent colour on the active theme's primary. */
export function useNotificationAccentSync(primary: string) {
  useEffect(() => {
    notificationService.setAccentColor(primary);
  }, [primary]);
}

function upsertMetaTag(name: string, content: string) {
  if (typeof document === 'undefined' || !document.head) {
    return;
  }
  const existing = document.querySelector(`meta[name="${name}"]`);
  if (existing) {
    existing.setAttribute('content', content);
    if (existing.hasAttribute('media')) {
      existing.removeAttribute('media');
    }
    return;
  }
  const meta = document.createElement('meta');
  meta.setAttribute('name', name);
  meta.setAttribute('content', content);
  document.head.appendChild(meta);
}

/** Keeps web document `color-scheme`, background, and browser theme-color meta tags in sync. */
export function useWebThemeSync(background: string, themeMode: ThemeMode) {
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') {
      return;
    }

    const root = document.documentElement;
    if (root) {
      root.style.colorScheme = themeMode;
      root.style.backgroundColor = background;
    }
    upsertMetaTag('color-scheme', themeMode);
    upsertMetaTag('theme-color', background);
    upsertMetaTag(
      'apple-mobile-web-app-status-bar-style',
      themeMode === 'dark' ? 'black-translucent' : 'default',
    );
  }, [background, themeMode]);
}
