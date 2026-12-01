import { shortcutSmsIntakeService } from '@/src/services/sms/ShortcutSmsIntakeService';
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { AppState } from 'react-native';

type ShortcutSmsStatus = NonNullable<
  Awaited<ReturnType<typeof shortcutSmsIntakeService.getStatus>>
>;

export function useShortcutSmsStatus(enabled = true) {
  const [status, setStatus] = useState<ShortcutSmsStatus | 'loading' | 'unavailable'>('loading');

  useFocusEffect(
    useCallback(() => {
      if (!enabled || !shortcutSmsIntakeService.canSetUp) return;

      let generation = 0;
      const refresh = async () => {
        const request = ++generation;
        const next = await shortcutSmsIntakeService.getStatus().catch(() => undefined);
        if (request === generation) setStatus(next ?? 'unavailable');
      };
      void refresh();
      const subscription = AppState.addEventListener('change', state => {
        if (state === 'active') void refresh();
      });
      return () => {
        generation++;
        subscription.remove();
      };
    }, [enabled]),
  );

  const isImportActive =
    typeof status === 'object' &&
    status.captureEnabled !== false &&
    status.firstReceivedAt !== null;
  return { status, setStatus, isImportActive };
}
