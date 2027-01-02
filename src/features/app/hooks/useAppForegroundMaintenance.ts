import { rebuildQueueService } from '@/src/services/RebuildQueueService';
import { workplaceSyncWorker } from '@/src/services/sync/WorkplaceSyncWorker';
import { logger } from '@/src/services/observability/logger';
import { snapshotService } from '@/src/data/cache/SnapshotService';
import { widgetProjectionService } from '@/src/services/widgets/WidgetProjectionService';
import { automaticSmsImportService } from '@/src/services/sms/AutomaticSmsImportService';
import { shortcutSmsIntakeService } from '@/src/services/sms/ShortcutSmsIntakeService';
import { analytics } from '@/src/services/analytics';
import { runAfterInteractions } from '@/src/utils/scheduler';
import { useEffect, useRef } from 'react';
import { AppState, AppStateStatus, Platform } from 'react-native';

const RESUME_FLUSH_DEBOUNCE_MS = 500;

export function useAppForegroundMaintenance() {
  const appStateRef = useRef(AppState.currentState);
  const wentToBackgroundRef = useRef(AppState.currentState === 'background');
  const flushTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const stopRebuildWorker = rebuildQueueService.start();
    const stopSyncWorker = workplaceSyncWorker.start();
    // Defer the cold-launch rebuild drain so first-screen SQLite (dashboard STS + accounts)
    // is not contending with durable queue scans on the same adapter.
    const cancelStartupFlush = runAfterInteractions(() => {
      rebuildQueueService.flush().catch(error => {
        logger.warn('[ForegroundMaintenance] Startup rebuild queue flush failed', { error });
      });
    });
    const scheduleFlush = () => {
      if (flushTimeoutRef.current) {
        clearTimeout(flushTimeoutRef.current);
      }
      flushTimeoutRef.current = setTimeout(() => {
        flushTimeoutRef.current = null;
        rebuildQueueService.flush().catch(error => {
          logger.warn('[ForegroundMaintenance] Rebuild queue flush failed', { error });
        });
        void Promise.all([
          Promise.resolve().then(() => snapshotService.retryPendingCleanup()),
          Platform.OS === 'web'
            ? Promise.resolve()
            : widgetProjectionService.recoverPendingCleanup(),
        ]).catch(error =>
          logger.warn('[ForegroundMaintenance] Projection cleanup retry failed', { error }),
        );
        if (Platform.OS === 'android') {
          void automaticSmsImportService
            .processPending()
            .catch(error =>
              logger.warn('[ForegroundMaintenance] SMS inbox catch-up failed', { error }),
            );
        }
        void shortcutSmsIntakeService
          .process()
          .catch(error =>
            logger.warn('[ForegroundMaintenance] Shortcut SMS intake failed', { error }),
          );
      }, RESUME_FLUSH_DEBOUNCE_MS);
    };

    const subscription = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      const prev = appStateRef.current;
      if (prev !== 'background' && nextState === 'background') {
        wentToBackgroundRef.current = true;
        analytics.onAppBackground();
      } else if (nextState === 'active' && wentToBackgroundRef.current) {
        wentToBackgroundRef.current = false;
        analytics.onAppForeground();
        scheduleFlush();
      }
      appStateRef.current = nextState;
    });

    return () => {
      subscription.remove();
      cancelStartupFlush();
      stopRebuildWorker();
      stopSyncWorker();
      if (flushTimeoutRef.current) {
        clearTimeout(flushTimeoutRef.current);
      }
    };
  }, []);
}
