/**
 * Native splash / safe-area handoff (FUL-42).
 *
 * Manual check: cold-launch iOS and Android, light and dark. The first visible
 * frame should already sit in the final safe-area layout — no one-frame jump
 * from edge-to-edge. Repeat after backgrounding and after a theme change.
 */
import {
  getThemeColors,
  isThemeId,
  ThemeIds,
  type ThemeId,
  type ThemeMode,
} from '@/src/constants/design-tokens';
import { preferences, type ThemeAppearance } from '@/src/services/preferences';
import type { ColorSchemeName } from 'react-native';
import type { EdgeInsets, Metrics } from 'react-native-safe-area-context';

/** Matches the `light` expo-splash-screen backgroundColor in app.config.ts. */
export const NATIVE_SPLASH_BACKGROUND_LIGHT = '#F5F5FA';

/** Matches the `dark` expo-splash-screen backgroundColor in app.config.ts. */
export const NATIVE_SPLASH_BACKGROUND = '#0A0A0C';

export function resolveLaunchBackground({
  themeId,
  themePreference,
  systemColorScheme,
}: {
  themeId?: ThemeId | string;
  themePreference?: ThemeAppearance | string;
  systemColorScheme?: ColorSchemeName | null;
}): string {
  const resolvedMode: ThemeMode =
    themePreference === 'light' || themePreference === 'dark'
      ? themePreference
      : systemColorScheme === 'light'
        ? 'light'
        : 'dark';

  try {
    const resolvedThemeId = isThemeId(themeId) ? themeId : ThemeIds.DEEP_SPACE;
    return getThemeColors(resolvedThemeId, resolvedMode).background;
  } catch {
    return resolvedMode === 'light' ? NATIVE_SPLASH_BACKGROUND_LIGHT : NATIVE_SPLASH_BACKGROUND;
  }
}

export function getLaunchBackgroundSnapshot(systemColorScheme?: ColorSchemeName | null): string {
  try {
    const snapshot = preferences.getSnapshot();
    return resolveLaunchBackground({
      themeId: snapshot.themeId,
      themePreference: snapshot.theme,
      systemColorScheme,
    });
  } catch {
    return systemColorScheme === 'light'
      ? NATIVE_SPLASH_BACKGROUND_LIGHT
      : NATIVE_SPLASH_BACKGROUND;
  }
}

export function hasMeasuredSafeAreaInsets(
  insets: EdgeInsets | null | undefined,
): insets is EdgeInsets {
  return insets != null;
}

/**
 * Fabric often reports a window frame with all-zero insets from getConstants()
 * before native measurement. Passing those as initialMetrics lets the tree
 * paint edge-to-edge, then jump when real insets arrive.
 */
export function resolveSafeAreaInitialMetrics(metrics: Metrics | null | undefined): Metrics | null {
  if (!metrics) {
    return null;
  }

  const { insets, frame } = metrics;
  if (frame.width <= 0 || frame.height <= 0) {
    return null;
  }

  const hasAnyInset = insets.top > 0 || insets.right > 0 || insets.bottom > 0 || insets.left > 0;
  if (!hasAnyInset) {
    return null;
  }

  return metrics;
}

export function resolveSplashLaunchState(
  kind: 'loading' | 'error' | 'open' | 'picker' | 'setup',
): 'loading' | 'open' | 'gate' {
  if (kind === 'open') return 'open';
  if (kind === 'loading') return 'loading';
  // Error renders a visible Retry screen, not a spinner; keeping it mapped to
  // 'loading' would trap the user behind the native splash indefinitely.
  return 'gate';
}

export function shouldHideNativeSplash({
  isAppReady,
  isDataHydrated,
  launchState,
  hasSafeAreaInsets,
}: {
  isAppReady: boolean;
  isDataHydrated: boolean;
  /** Launch gates do not require books hydration; an open Workplace does. */
  launchState: 'loading' | 'open' | 'gate';
  hasSafeAreaInsets: boolean;
}): boolean {
  if (launchState === 'loading') return false;
  const requiresDataHydration = launchState === 'open';
  const isFullyReady = isAppReady && (!requiresDataHydration || isDataHydrated);
  return isFullyReady && hasSafeAreaInsets;
}

let rootIndexPendingCount = 0;
const rootIndexListeners = new Set<() => void>();

export function acquireRootIndexSplashHold(): () => void {
  rootIndexPendingCount += 1;
  rootIndexListeners.forEach(listener => listener());
  let released = false;
  return () => {
    if (released) return;
    released = true;
    rootIndexPendingCount = Math.max(0, rootIndexPendingCount - 1);
    rootIndexListeners.forEach(listener => listener());
  };
}

export function subscribeRootIndexPending(listener: () => void): () => void {
  rootIndexListeners.add(listener);
  return () => {
    rootIndexListeners.delete(listener);
  };
}

export function isRootIndexPending(): boolean {
  return rootIndexPendingCount > 0;
}
