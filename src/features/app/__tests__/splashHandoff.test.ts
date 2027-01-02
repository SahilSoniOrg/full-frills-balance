import { ThemeIds, ThemeSchemes } from '@/src/constants/design-tokens';
import {
  NATIVE_SPLASH_BACKGROUND,
  NATIVE_SPLASH_BACKGROUND_LIGHT,
  acquireRootIndexSplashHold,
  hasMeasuredSafeAreaInsets,
  isRootIndexPending,
  resolveLaunchBackground,
  resolveSafeAreaInitialMetrics,
  resolveSplashLaunchState,
  shouldHideNativeSplash,
  subscribeRootIndexPending,
} from '@/src/features/app/splashHandoff';
import type { Metrics } from 'react-native-safe-area-context';

const measuredMetrics: Metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, right: 0, bottom: 34, left: 0 },
};

const zeroInsetMetrics: Metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, right: 0, bottom: 0, left: 0 },
};

describe('resolveSafeAreaInitialMetrics', () => {
  it('drops null and missing native metrics so the provider waits for measurement', () => {
    expect(resolveSafeAreaInitialMetrics(null)).toBeNull();
    expect(resolveSafeAreaInitialMetrics(undefined)).toBeNull();
  });

  it('drops a zero-size frame', () => {
    expect(
      resolveSafeAreaInitialMetrics({
        frame: { x: 0, y: 0, width: 0, height: 0 },
        insets: { top: 47, right: 0, bottom: 34, left: 0 },
      }),
    ).toBeNull();
  });

  it('drops synchronous all-zero insets so the first paint cannot be edge-to-edge', () => {
    expect(resolveSafeAreaInitialMetrics(zeroInsetMetrics)).toBeNull();
  });

  it('keeps metrics that already include a real inset', () => {
    expect(resolveSafeAreaInitialMetrics(measuredMetrics)).toEqual(measuredMetrics);
  });
});

describe('shouldHideNativeSplash', () => {
  const ready = {
    isAppReady: true,
    isDataHydrated: true,
    launchState: 'open' as const,
    hasSafeAreaInsets: true,
  };

  it('keeps the splash up until the first safe-area measurement exists', () => {
    expect(shouldHideNativeSplash({ ...ready, hasSafeAreaInsets: false })).toBe(false);
  });

  it('keeps the splash up until UI assets are ready', () => {
    expect(shouldHideNativeSplash({ ...ready, isAppReady: false })).toBe(false);
  });

  it('waits for data hydration when onboarding is already complete', () => {
    expect(shouldHideNativeSplash({ ...ready, isDataHydrated: false })).toBe(false);
  });

  it('hides for a resolved non-books gate without data hydration', () => {
    expect(
      shouldHideNativeSplash({
        ...ready,
        isDataHydrated: false,
        launchState: 'gate',
      }),
    ).toBe(true);
  });

  it('keeps the splash up while Workplace discovery is still loading', () => {
    expect(
      shouldHideNativeSplash({
        ...ready,
        launchState: 'loading',
      }),
    ).toBe(false);
  });

  it('still requires data hydration for an open Workplace', () => {
    expect(
      shouldHideNativeSplash({
        ...ready,
        isDataHydrated: false,
        launchState: 'open',
      }),
    ).toBe(false);
  });

  it('hides only when layout insets and app readiness agree', () => {
    expect(shouldHideNativeSplash(ready)).toBe(true);
  });

  it('maps discovery errors to a gate so the splash cannot cover Retry forever', () => {
    expect(resolveSplashLaunchState('loading')).toBe('loading');
    expect(resolveSplashLaunchState('error')).toBe('gate');
    expect(resolveSplashLaunchState('picker')).toBe('gate');
    expect(resolveSplashLaunchState('setup')).toBe('gate');
    expect(resolveSplashLaunchState('open')).toBe('open');

    expect(
      shouldHideNativeSplash({
        ...ready,
        isDataHydrated: false,
        launchState: resolveSplashLaunchState('error'),
      }),
    ).toBe(true);
    expect(
      shouldHideNativeSplash({
        ...ready,
        isDataHydrated: false,
        launchState: resolveSplashLaunchState('loading'),
      }),
    ).toBe(false);
  });
});

describe('hasMeasuredSafeAreaInsets', () => {
  it('treats a published insets object as measured, including devices with no inset', () => {
    expect(hasMeasuredSafeAreaInsets(undefined)).toBe(false);
    expect(hasMeasuredSafeAreaInsets(null)).toBe(false);
    expect(hasMeasuredSafeAreaInsets({ top: 0, right: 0, bottom: 0, left: 0 })).toBe(true);
    expect(hasMeasuredSafeAreaInsets({ top: 47, right: 0, bottom: 34, left: 0 })).toBe(true);
  });
});

describe('resolveLaunchBackground', () => {
  it('follows explicit light or dark preference using the persisted theme background', () => {
    expect(
      resolveLaunchBackground({
        themeId: ThemeIds.IVY,
        themePreference: 'light',
        systemColorScheme: 'dark',
      }),
    ).toBe(ThemeSchemes[ThemeIds.IVY].light.background);

    expect(
      resolveLaunchBackground({
        themeId: ThemeIds.IVY,
        themePreference: 'dark',
        systemColorScheme: 'light',
      }),
    ).toBe(ThemeSchemes[ThemeIds.IVY].dark.background);
  });

  it('follows system light or dark scheme when theme preference is system', () => {
    expect(
      resolveLaunchBackground({
        themeId: ThemeIds.DEEP_SPACE,
        themePreference: 'system',
        systemColorScheme: 'light',
      }),
    ).toBe(NATIVE_SPLASH_BACKGROUND_LIGHT);

    expect(
      resolveLaunchBackground({
        themeId: ThemeIds.DEEP_SPACE,
        themePreference: 'system',
        systemColorScheme: 'dark',
      }),
    ).toBe(NATIVE_SPLASH_BACKGROUND);
  });

  it('falls back to NATIVE_SPLASH_BACKGROUND when scheme and prefs are unavailable', () => {
    expect(
      resolveLaunchBackground({
        themeId: undefined,
        themePreference: 'system',
        systemColorScheme: null,
      }),
    ).toBe(NATIVE_SPLASH_BACKGROUND);
  });
});

describe('root index splash hold', () => {
  it('tracks active holds until released idempotently', () => {
    const listener = jest.fn();
    const unsubscribe = subscribeRootIndexPending(listener);
    expect(isRootIndexPending()).toBe(false);

    const releaseFirst = acquireRootIndexSplashHold();
    const releaseSecond = acquireRootIndexSplashHold();
    expect(isRootIndexPending()).toBe(true);

    releaseFirst();
    releaseFirst();
    expect(isRootIndexPending()).toBe(true);

    releaseSecond();
    expect(isRootIndexPending()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(4);
    unsubscribe();
  });
});
