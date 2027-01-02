import { useAppReady } from '@/src/contexts/app-shell/AppReadyProvider';
import { useTheme } from '@/src/hooks/use-theme';
import { useLaunchCoordinator } from './LaunchCoordinator';
import { acquireRootIndexSplashHold } from './splashHandoff';
import { getBoundedInitialURL } from './initialUrl';
import * as Linking from 'expo-linking';
import { isRecoveryLinkConsumed } from '@/src/services/sync/recoveryLink';
import { Redirect, useIsFocused } from 'expo-router';
import { useEffect, useLayoutEffect, useState } from 'react';
import { View } from 'react-native';

/**
 * Root Index - Entry point for the application.
 * Routes an open Workplace into tabs, or stays a themed carrier while launch resolves.
 *
 * On cold start with a widget deeplink (e.g. fullfrillsbalance://journal-entry?...),
 * we detect the pending URL and skip the redirect so Expo Router can resolve
 * the deeplink path directly.
 */
export function RootIndexScreen() {
  const { isAppReady } = useAppReady();
  const launch = useLaunchCoordinator();
  const { theme } = useTheme();
  const isFocused = useIsFocused();
  // undefined = still loading, null = no initial URL
  const [initialUrl, setInitialUrl] = useState<string | null | undefined>(undefined);
  const carrier = <View style={{ flex: 1, backgroundColor: theme.background }} />;

  useEffect(() => {
    let active = true;
    getBoundedInitialURL()
      .then(url => {
        if (active) setInitialUrl(url ?? null);
      })
      .catch(() => {
        if (active) setInitialUrl(null);
      });
    return () => {
      active = false;
    };
  }, []);

  const canResolve = isAppReady && launch.kind === 'open' && initialUrl !== undefined;
  const isResetPassword =
    canResolve && Boolean(initialUrl && /(?:\/\/|\/)reset-password(?:[?#]|$)/.test(initialUrl));
  const parsedInitial =
    canResolve && !isResetPassword && initialUrl ? Linking.parse(initialUrl) : null;
  const hasInitialSubpath = Boolean(
    parsedInitial?.path && parsedInitial.path !== '/' && parsedInitial.path !== '',
  );
  const isPassthroughDeepLink =
    (isResetPassword && !isRecoveryLinkConsumed()) ||
    (hasInitialSubpath &&
      launch.kind === 'open' &&
      parsedInitial?.queryParams?.workplaceId === launch.workplaceId);

  const isMismatchedSubpath = Boolean(
    hasInitialSubpath &&
    parsedInitial &&
    launch.kind === 'open' &&
    parsedInitial.queryParams?.workplaceId !== launch.workplaceId,
  );
  const shouldHoldSplash =
    isFocused && launch.kind === 'open' && !isPassthroughDeepLink && !isMismatchedSubpath;

  useLayoutEffect(() => {
    if (!shouldHoldSplash) return;
    return acquireRootIndexSplashHold();
  }, [shouldHoldSplash]);

  if (!isAppReady || launch.kind === 'loading' || launch.kind === 'error') {
    return carrier;
  }
  if (launch.kind !== 'open') return carrier;
  if (initialUrl === undefined) return carrier;
  if (isResetPassword) {
    if (!isRecoveryLinkConsumed()) return null;
    return <Redirect href="/(tabs)" />;
  }

  // Bare books deep links are ambiguous before a Workplace is open. Only links
  // carrying the exact resolved Workplace identity may pass through.
  if (hasInitialSubpath && parsedInitial) {
    const linkedWorkplaceId = parsedInitial.queryParams?.workplaceId;
    if (linkedWorkplaceId !== launch.workplaceId) return <Redirect href="/" />;
    return null;
  }

  return <Redirect href="/(tabs)" />;
}
