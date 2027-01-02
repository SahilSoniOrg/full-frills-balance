import { AppConfig } from '@/src/constants/app-config';
import { useAppReady } from '@/src/contexts/app-shell/appReady';
import { analytics } from '@/src/services/analytics';
import * as Application from 'expo-application';
import { ensureAnonymizedId } from '@/src/services/analytics/anonymizedIdentity';
import { currencyInitService } from '@/src/services/currency-init-service';
import { currencyReadService } from '@/src/services/currency-read-service';
import { logger } from '@/src/services/observability/logger';
import { onDashboardFirstUsable } from '@/src/services/observability/startupTiming';
import { preferences } from '@/src/services/preferences';
import { runAfterInteractions } from '@/src/utils/scheduler';
import { useEffect } from 'react';

// Cache Warmup Imports
import { accountQueries } from '@/src/services/accounts/accountQueries';
import { exchangeRateService } from '@/src/services/exchange-rate-service';
import { insightService } from '@/src/services/insight/InsightService';
import { reactiveDataService } from '@/src/services/ReactiveDataService';
import { sharingService } from '@/src/services/SharingService';
import { cleanupGhostWorkplaces, runStartupCheck } from '@/src/services/integrity';
import { processDuePlannedPayments } from '@/src/services/planned-payment/plannedPaymentOrchestration';
import { smsPrivacyService } from '@/src/services/sms/SmsPrivacyService';
import { notificationService } from '@/src/services/notification/NotificationService';
import { WorkplaceId } from '@/src/types/ids';
import { runAppBootstrapSideEffects } from '../bootstrap';
import { checkJournalBalancesOnStartup } from '../journalBalanceStartupCheck';
import { purgeLocalAiCachesOnce } from '../purgeLocalAiCaches';
import { widgetProjectionService } from '@/src/services/widgets/WidgetProjectionService';
import { snapshotService } from '@/src/data/cache/SnapshotService';
import { automaticSmsImportService } from '@/src/services/sms/AutomaticSmsImportService';
import { shortcutSmsIntakeService } from '@/src/services/sms/ShortcutSmsIntakeService';

let hasTrackedAppOpenThisLaunch = false;

export function resetAppOpenTrackingForTests(): void {
  hasTrackedAppOpenThisLaunch = false;
}

/**
 * Bootstraps app-wide side effects and data hydration.
 * Optimized for fast initial render and background readiness.
 */
export function useAppBootstrap(workplaceId: WorkplaceId, defaultCurrencyCode: string) {
  const { isAppReady, setDataHydrated } = useAppReady();

  // Register audit revert handlers once on cold start (idempotent).
  runAppBootstrapSideEffects();

  useEffect(() => {
    if (workplaceId) {
      widgetProjectionService.resumeWorkplace(workplaceId);
      snapshotService.resumeSnapshotsForWorkplace(workplaceId);
      analytics.syncActiveWorkplace(workplaceId, defaultCurrencyCode);
    }

    logger.info(`[Bootstrap] Starting initialization for workplace ${workplaceId}`);

    // Unblock UI immediately so cached dashboard can paint. Currency seeding
    // and precision warmup share the delayed batch below — a 50ms timer is
    // Detox-tracked and contended with first-paint SQLite.
    setDataHydrated(true);

    // Kick FX after Dashboard reaches first usable state (plus idle) so cold
    // launch network/DB work never competes with initial screen rendering.
    const earlyFx = new AbortController();
    let cancelEarlyFxIdle = () => {};
    const cancelEarlyFxGate = onDashboardFirstUsable(() => {
      if (earlyFx.signal.aborted) return;
      cancelEarlyFxIdle = runAfterInteractions(() => {
        if (earlyFx.signal.aborted) return;
        void (async () => {
          try {
            const accountCurrencyBases = await accountQueries
              .findAll(workplaceId)
              .then(accounts => accounts.map(account => account.currencyCode));
            if (earlyFx.signal.aborted) return;
            await exchangeRateService.refreshSpotBasesInBackground([
              defaultCurrencyCode,
              ...accountCurrencyBases,
            ]);
          } catch (error) {
            logger.warn('[Bootstrap] Early FX refresh failed', { error });
          }
        })();
      });
    });

    return () => {
      earlyFx.abort();
      cancelEarlyFxGate();
      cancelEarlyFxIdle();
    };
  }, [workplaceId, defaultCurrencyCode, setDataHydrated]);

  // App-open analytics and device identity are app-lifetime work. Keep them out
  // of the workplace-scoped stabilization effect below.
  useEffect(() => {
    if (!isAppReady || hasTrackedAppOpenThisLaunch) return;

    let isActive = true;
    hasTrackedAppOpenThisLaunch = true;
    const trackInitialEvents = async () => {
      try {
        analytics.delayedInitializePostHog();
        const versionProperties = {
          version: Application.nativeApplicationVersion || AppConfig.appVersion,
          app_version: Application.nativeApplicationVersion || AppConfig.appVersion,
          build: Application.nativeBuildVersion || '1',
          app_build: Application.nativeBuildVersion || '1',
        };
        const anonId = ensureAnonymizedId(preferences.device.anonymizedId);
        if (anonId !== preferences.device.anonymizedId) {
          preferences.device.setAnonymizedId(anonId);
        }
        analytics.identify(anonId);
        analytics.track('app_opened', versionProperties);

        // Native lifecycle capture is disabled for privacy, so record the first
        // open of each install explicitly. Persist only after the event is
        // accepted so a disabled/offline PostHog client retries on next launch.
        if (!preferences.device.hasTrackedInstall) {
          let installAgeMs: number | undefined;
          try {
            const installedAt = await Application.getInstallationTimeAsync();
            if (installedAt) installAgeMs = Math.max(0, Date.now() - installedAt.getTime());
          } catch {
            // Attribution is optional; installation age must not block the event.
          }
          if (!isActive) return;
          const accepted = analytics.track('app_installed', {
            ...versionProperties,
            ...(installAgeMs !== undefined ? { install_age_ms: installAgeMs } : {}),
          });
          if (accepted) preferences.device.setHasTrackedInstall(true);
        }
        await analytics.flush();
      } catch {
        // Analytics is best-effort and must not interrupt app startup.
      }
    };
    void trackInitialEvents();

    return () => {
      isActive = false;
    };
  }, [isAppReady]);

  // Background stabilization tasks - run once the app is ready and idle
  useEffect(() => {
    if (!isAppReady) return;

    const controller = new AbortController();
    let stabilizationTimeoutId: ReturnType<typeof setTimeout> | undefined;

    const cancelInitialIdle = runAfterInteractions(() => {
      if (controller.signal.aborted) {
        logger.info('[Bootstrap] Stabilization cancelled (workspace changed or unmounted)');
        return;
      }

      // Keep the delay cancellable so a workplace switch cannot leave a stale timer behind.
      stabilizationTimeoutId = setTimeout(() => {
        void (async () => {
          if (controller.signal.aborted) return;

          logger.info(
            `[Bootstrap] Running delayed background tasks for workplace ${workplaceId}...`,
          );

          // Workplace-scoped stabilization
          const {
            notificationCadence,
            notificationHour: notifHour,
            notificationMinute: notifMinute,
            notificationWeekday: notifWeekday,
          } = preferences.getSnapshot();
          const notifCadence = notificationCadence || 'none';
          const runTask = (name: string, task: () => unknown): Promise<void> => {
            if (controller.signal.aborted) return Promise.resolve();
            return new Promise(resolve => {
              let cancelIdle = () => {};
              const finish = () => {
                controller.signal.removeEventListener('abort', onAbort);
                resolve();
              };
              const onAbort = () => {
                cancelIdle();
                finish();
              };
              controller.signal.addEventListener('abort', onAbort, { once: true });
              cancelIdle = runAfterInteractions(() => {
                if (controller.signal.aborted) return finish();
                void Promise.resolve()
                  .then(() => {
                    if (!controller.signal.aborted) return task();
                  })
                  .catch(error => logger.warn(`[Bootstrap] ${name} failed`, { error }))
                  .finally(finish);
              });
            });
          };

          // Independent platform setup must not wait for filesystem cleanup,
          // forecast emissions or an exchange-rate network request.
          await Promise.allSettled([
            runTask('Legacy AI cleanup', () => purgeLocalAiCachesOnce()),
            runTask('Sharing setup', () => sharingService.init()),
            runTask('Reminder setup', () =>
              notificationService.scheduleReminder(
                notifCadence,
                notifHour,
                notifMinute,
                notifWeekday,
              ),
            ),
            runTask('SMS setup', () => automaticSmsImportService.synchronizeOnAppStart()),
            runTask('Shortcut SMS intake', () => shortcutSmsIntakeService.process(workplaceId)),
            (async () => {
              // Serialize expensive maintenance and yield between tasks. Writes
              // precede optional cache warming to avoid immediately rebuilding it.
              await runTask('Currency initialization', () => currencyInitService.initialize());
              await runTask('Currency precision warmup', () =>
                currencyReadService.getAllPrecisions(),
              );
              await runTask('Due planned payments', () =>
                processDuePlannedPayments(workplaceId, controller.signal),
              );
              await runTask('Startup integrity check', () =>
                runStartupCheck(workplaceId, controller.signal),
              );
              await runTask('Workplace cleanup', () => cleanupGhostWorkplaces());
              await runTask('Legacy SMS cleanup', () => smsPrivacyService.cleanupLegacyContent());
              await runTask('Journal balance check', () =>
                checkJournalBalancesOnStartup(workplaceId, controller.signal),
              );

              // Only optional valuation caches depend on completed FX warmup.
              await runTask('FX cache warmup', async () => {
                const accounts = await accountQueries.findAll(workplaceId);
                if (controller.signal.aborted) return;
                await exchangeRateService.preWarmCache(
                  defaultCurrencyCode,
                  accounts.map(account => account.currencyCode),
                );
              });
              await runTask('Account cache warmup', () =>
                reactiveDataService.preWarm(defaultCurrencyCode, workplaceId),
              );
              await runTask('Insights warmup', () => insightService.preWarm(workplaceId));
            })(),
          ]);

          if (!controller.signal.aborted) {
            logger.info(`[Bootstrap] Workplace ${workplaceId} fully stabilized.`);
          }
        })();
      }, 3000);
    });

    return () => {
      controller.abort();
      cancelInitialIdle();
      if (stabilizationTimeoutId) clearTimeout(stabilizationTimeoutId);
    };
  }, [isAppReady, workplaceId, defaultCurrencyCode]);
}
