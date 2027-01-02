// Polyfill secure randomness for libraries like PostHog (Fixes RangeError on Huawei/Hermes)
import 'react-native-get-random-values';
import { AppRegistry } from 'react-native';

// Hold the native splash before expo-router boots. Too late and the first
// full-screen frame is visible before safe-area insets apply (FUL-42).
import '@/src/features/app/preventSplashAutoHide';

import { analytics } from '@/src/services/analytics';
import { logger } from './src/services/observability/logger';
import {
  formatStartupPerformanceLog,
  getStartupElapsed,
  markStartupJsEntry,
} from './src/services/observability/startupTiming';

markStartupJsEntry();

if (process.env.EXPO_OS !== 'web') {
  AppRegistry.registerHeadlessTask('AutomaticSmsImport', () => async data => {
    const { automaticSmsImportService } =
      await import('./src/services/sms/AutomaticSmsImportService');
    await automaticSmsImportService.processHeadlessArrival(data?.retryWhenEmpty === true);
  });
  require('react-native-quick-crypto').install();
}

if (process.env.EXPO_OS === 'ios') {
  const shortcutSmsModule = require('./modules/expo-sms-inbox/shortcut').default;
  if (shortcutSmsModule?.finishImportRequest) {
    shortcutSmsModule.addListener('onImportRequested', async ({ requestId }) => {
      try {
        const { shortcutSmsIntakeService } =
          await import('./src/services/sms/ShortcutSmsIntakeService');
        await shortcutSmsIntakeService.processInBackground();
      } catch {
        logger.warn('[ShortcutSmsIntake] Background import will retry');
      } finally {
        await shortcutSmsModule.finishImportRequest(requestId);
      }
    });
  }
}

logger.info('[Boot] JS execution started');

analytics.earlyInitializeSentry();

// Keep router module side effects behind Sentry initialization so failures in
// route/bootstrap evaluation are captured by the early error boundary.
require('expo-router/entry');

const routerElapsed = getStartupElapsed();
if (routerElapsed) {
  logger.info(formatStartupPerformanceLog('Startup.RouterReady', routerElapsed.ms, true));
}
