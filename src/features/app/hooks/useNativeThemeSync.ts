import { notificationService } from '@/src/services/notification/NotificationService';
import { logger } from '@/src/services/observability/logger';
import * as SystemUI from 'expo-system-ui';
import { useEffect } from 'react';

/**
 * Paints the native root view (behind modals, the keyboard and Android system-bar areas)
 * with the active theme background. expo-system-ui is a no-op-safe setter on web.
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
