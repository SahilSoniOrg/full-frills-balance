import { SharingProvider } from '@/src/contexts/SharingContext';
import { sharingRuntime } from '@/src/services/SharingService';
import '@/src/services/email/gmailBackgroundTask';
import { useAppLock } from '@/src/contexts/app-shell/AppLockProvider';
import { useAppRestart } from '@/src/contexts/app-shell/AppRestartProvider';
import { usePrivacyPrefs } from '@/src/hooks/usePrivacyPrefs';
import { AppSafeAreaProvider, useWindowSafeAreaLayout } from '@/src/design-system/SafeArea';
import { ChartInteractionProvider } from '@/src/components/charts/ChartInteractionProvider';
import { PlannedPaymentFxReviewContainer } from '@/src/components/overlays/PlannedPaymentFxReviewContainer';
import { AlertContainer } from '@/src/components/overlays/AlertContainer';
import { IncompleteFxDetailsContainer } from '@/src/components/overlays/IncompleteFxDetailsContainer';
import { AppearancePickerHost } from '@/src/components/overlays/AppearancePickerHost';
import { ToastContainer } from '@/src/components/overlays/Toast';
import { JournalCsvExportBusyHost } from '@/src/components/journal/JournalCsvExportButton';
import { ErrorBoundary } from '@/src/components/core';
import { AppConfig } from '@/src/constants/app-config';
import { UIProvider } from '@/src/contexts/UIContext';
import { useAppReady } from '@/src/contexts/app-shell/AppReadyProvider';
import { useWorkplace } from '@/src/contexts/WorkplaceContext';
import { database } from '@/src/data/database/Database';
import { smsReviewNotificationService } from '@/src/services/sms/SmsReviewNotificationService';
import { shortcutSmsIntakeService } from '@/src/services/sms/ShortcutSmsIntakeService';
import { analytics, navigationIntegration } from '@/src/services/analytics';
import { logger } from '@/src/services/observability/logger';
import {
  formatStartupPerformanceLog,
  getStartupElapsed,
} from '@/src/services/observability/startupTiming';
import { DatabaseProvider } from '@nozbe/watermelondb/react';
import * as Sentry from '@sentry/react-native';
import { useNavigationContainerRef } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import React, { useEffect, useSyncExternalStore } from 'react';
import {
  SmsNotificationResponseObserver,
  SmsNotificationNavigation,
} from './hooks/useSmsNotificationLifecycle';
import { preferences } from '@/src/services/preferences';
import { NavigationThemeProvider } from './NavigationThemeProvider';
import { Platform, useColorScheme, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider, initialWindowMetrics } from 'react-native-safe-area-context';
import { AppLockContent, AppLockInterceptor } from './components/AppLockInterceptor';
import { AppContent } from './components/AppNavigation';
import {
  LaunchCoordinatorContent,
  LaunchCoordinatorProvider,
  type LaunchSetupDraft,
  useLaunchCoordinator,
} from './LaunchCoordinator';
import {
  readSetupDraftSnapshot,
  subscribeToSetupDraft,
} from '@/src/services/setup/launchProjection';
import { readBlockingSetupProjection } from '@/src/features/setup';
import { useAppBootstrap } from './hooks/useAppBootstrap';
import { useInstallationChecks } from './hooks/useInstallationChecks';
import { useAppForegroundMaintenance } from './hooks/useAppForegroundMaintenance';
import { useGmailCaptureLifecycle } from './hooks/useGmailCaptureLifecycle';
import { useFonts } from './hooks/useFonts';
import { useTelemetry } from './hooks/useTelemetry';
import { snapshotService } from '@/src/data/cache/SnapshotService';
import { widgetProjectionService } from '@/src/services/widgets/WidgetProjectionService';
import { useWidgetLaunchTracking } from './hooks/useWidgetLaunchTracking';
import { useWidgetSync } from './hooks/useWidgetSync';
import { useCloudRecoveryLinks } from './hooks/useCloudRecoveryLinks';
import { UpdateGate } from './UpdateGate';
import {
  getLaunchBackgroundSnapshot,
  hasMeasuredSafeAreaInsets,
  isRootIndexPending,
  resolveSafeAreaInitialMetrics,
  resolveSplashLaunchState,
  shouldHideNativeSplash,
  subscribeRootIndexPending,
} from './splashHandoff';

const subscribeToLaunchTheme = (onStoreChange: () => void) => {
  const themeSub = preferences.observe('theme').subscribe(() => onStoreChange());
  const themeIdSub = preferences.observe('themeId').subscribe(() => onStoreChange());
  return () => {
    themeSub.unsubscribe();
    themeIdSub.unsubscribe();
  };
};

/**
 * Root Layout
 */
function RootLayout() {
  useCloudRecoveryLinks();
  const navigationRef = useNavigationContainerRef();
  const systemColorScheme = useColorScheme();
  const launchBackground = useSyncExternalStore(
    subscribeToLaunchTheme,
    () => getLaunchBackgroundSnapshot(systemColorScheme),
    () => getLaunchBackgroundSnapshot(systemColorScheme),
  );
  const setupDraftSnapshot = useSyncExternalStore(
    subscribeToSetupDraft,
    readSetupDraftSnapshot,
    readSetupDraftSnapshot,
  );
  const setupDraft = React.useMemo<LaunchSetupDraft | undefined>(
    () => readBlockingSetupProjection(setupDraftSnapshot),
    [setupDraftSnapshot],
  );

  useEffect(() => {
    if (navigationRef && AppConfig.features.enableSentry) {
      navigationIntegration.registerNavigationContainer(navigationRef);
    }
  }, [navigationRef]);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <View style={{ flex: 1, backgroundColor: launchBackground }}>
        <ChartInteractionProvider>
          <SafeAreaProvider
            initialMetrics={resolveSafeAreaInitialMetrics(initialWindowMetrics)}
            style={{ flex: 1, backgroundColor: launchBackground }}
          >
            <AppSafeAreaProvider>
              <ErrorBoundary>
                <DatabaseProvider database={database}>
                  <UIProvider>
                    <EarlyBootstrap />
                    <SmsNotificationResponseObserver />
                    <NavigationThemeProvider>
                      <LaunchCoordinatorProvider setupDraft={setupDraft}>
                        <SplashOrchestrator />
                        <ToastContainer />
                        <AppearancePickerHost />
                        <SharingProvider>
                          <SharingLifecycle />
                          <AppLockInterceptor>
                            <UpdateGate>
                              <LaunchCoordinatorContent
                                gateChildren={<AppContent />}
                                sessionChildren={<AppSessionMaintenance />}
                              >
                                <WorkplaceBootstrap />
                                <AppLockContent>
                                  <SmsNotificationNavigation />
                                  <AppContent />
                                </AppLockContent>
                              </LaunchCoordinatorContent>
                            </UpdateGate>
                            <AlertContainer />
                            <IncompleteFxDetailsContainer />
                            <PlannedPaymentFxReviewContainer />
                            <JournalCsvExportBusyHost />
                          </AppLockInterceptor>
                        </SharingProvider>
                      </LaunchCoordinatorProvider>
                    </NavigationThemeProvider>
                  </UIProvider>
                </DatabaseProvider>
              </ErrorBoundary>
            </AppSafeAreaProvider>
          </SafeAreaProvider>
        </ChartInteractionProvider>
      </View>
    </GestureHandlerRootView>
  );
}

function EarlyBootstrap() {
  useInstallationChecks();
  useFonts();
  useTelemetry();
  useWidgetLaunchTracking();
  useEffect(() => {
    const retryWidgetCleanup =
      Platform.OS === 'web' ? Promise.resolve() : widgetProjectionService.recoverPendingCleanup();
    void Promise.all([
      retryWidgetCleanup,
      Promise.resolve().then(() => snapshotService.retryPendingCleanup()),
      Platform.OS === 'web' ? Promise.resolve() : smsReviewNotificationService.reconcilePrivacy(),
    ])
      .then(([_, snapshotsCleared]) => {
        if (!snapshotsCleared)
          logger.warn('[EarlyBootstrap] Snapshot cleanup retry remains pending');
      })
      .catch(error => logger.warn('[EarlyBootstrap] Projection cleanup retry failed', { error }));
    void shortcutSmsIntakeService.recoverQueue().catch(error => {
      logger.warn('[EarlyBootstrap] Shortcut SMS queue recovery failed', { error });
    });
  }, []);
  return null;
}

function AppSessionMaintenance() {
  useAppForegroundMaintenance();
  return null;
}

function WorkplaceBootstrap() {
  const { workplaceId, defaultCurrencyCode } = useWorkplace();
  useAppBootstrap(workplaceId, defaultCurrencyCode);
  useGmailCaptureLifecycle();
  useWidgetSync(workplaceId, defaultCurrencyCode);
  return null;
}

function SplashOrchestrator() {
  const { isAppReady, isDataHydrated } = useAppReady();
  const launch = useLaunchCoordinator();
  const { insets } = useWindowSafeAreaLayout();
  const rootIndexPending = useSyncExternalStore(
    subscribeRootIndexPending,
    isRootIndexPending,
    isRootIndexPending,
  );
  const hasTrackedColdStartRef = React.useRef(false);

  const launchState = resolveSplashLaunchState(launch.kind);
  const canHideSplash =
    (launchState !== 'open' || !rootIndexPending) &&
    shouldHideNativeSplash({
      isAppReady,
      isDataHydrated,
      launchState,
      hasSafeAreaInsets: hasMeasuredSafeAreaInsets(insets),
    });

  useEffect(() => {
    logger.debug(
      `[Splash] Status update: isAppReady=${isAppReady}, isDataHydrated=${isDataHydrated}, canHideSplash=${canHideSplash}`,
    );
  }, [isAppReady, isDataHydrated, canHideSplash]);

  useEffect(() => {
    if (!canHideSplash) {
      return;
    }

    let cancelled = false;
    const hideStart = performance.now();
    const startElapsed = getStartupElapsed(hideStart);
    logger.info(
      `[Splash] Hiding splash screen at ${startElapsed?.ms ?? 0}ms (origin: ${startElapsed?.origin ?? 'unknown'}, isAppReady: ${isAppReady}, isDataHydrated: ${isDataHydrated})`,
    );

    const hideAfterLayout = requestAnimationFrame(() => {
      if (cancelled) {
        return;
      }
      SplashScreen.hideAsync()
        .then(() => {
          const now = performance.now();
          const hideDurationMs = Math.max(0, Math.round(now - hideStart));
          const elapsed = getStartupElapsed(now);
          const splashHiddenMs = elapsed?.ms ?? hideDurationMs;
          logger.info(
            `[Splash] Splash screen hidden in ${hideDurationMs}ms (elapsed: ${splashHiddenMs}ms, origin: ${elapsed?.origin ?? 'unknown'})`,
          );

          if (!hasTrackedColdStartRef.current) {
            hasTrackedColdStartRef.current = true;
            logger.info(formatStartupPerformanceLog('Startup.SplashHidden', splashHiddenMs, true));
            analytics.track('app_cold_start', {
              splash_hidden_ms: splashHiddenMs,
              splash_hidden_sec: Math.round(splashHiddenMs / 1000),
              is_data_hydrated: isDataHydrated,
            });
          }
        })
        .catch(err => {
          logger.warn('[Splash] Failed to hide splash screen', err);
        });
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(hideAfterLayout);
    };
  }, [canHideSplash, isAppReady, isDataHydrated]);

  return null;
}

export default Sentry.wrap(RootLayout);

function SharingLifecycle() {
  const { isInitialized } = useAppReady();
  const { isUnlocked, isAppActive } = useAppLock();
  const { isAppLockEnabled } = usePrivacyPrefs();
  const { isRestartRequired, isResetInProgress } = useAppRestart();
  React.useLayoutEffect(() => {
    sharingRuntime.setLifecycle({
      ready: isInitialized,
      locked: isAppLockEnabled && !isUnlocked,
      active: isAppActive,
      restartRequired: isRestartRequired || isResetInProgress,
    });
  }, [
    isInitialized,
    isAppLockEnabled,
    isUnlocked,
    isAppActive,
    isRestartRequired,
    isResetInProgress,
  ]);
  React.useEffect(
    () => () => {
      sharingRuntime.setLifecycle({ ready: false, locked: false, restartRequired: false });
    },
    [],
  );
  return null;
}
