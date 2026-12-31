import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';
import { cloudAuthService } from '@/src/services/sync/CloudAuthService';
import { getSupabaseClient, isSupabaseConfigured } from '@/src/services/sync/supabaseClient';
import { subscribeInstallationChecks } from '@/src/services/sync/installationChecks';
import { workplaceSyncWorker } from '@/src/services/sync/WorkplaceSyncWorker';
import { logger } from '@/src/services/observability/logger';
import { toast } from '@/src/services/feedback/alerts';
import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';

export function useInstallationChecks() {
  useEffect(() => {
    if (!isSupabaseConfigured()) return;
    let stopped = false;
    let pending = false;
    let checking = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Supabase callbacks hold the auth lock. Defer and coalesce checks, keeping
    // one follow-up if a new session arrives during a request.
    function schedule() {
      if (stopped || timer !== undefined) return;
      if (checking) {
        pending = true;
        return;
      }
      timer = setTimeout(async () => {
        timer = undefined;
        checking = true;
        try {
          const result = await cloudAuthService.checkInstallation();
          if (stopped) return;
          if (result === 'signed_out') {
            toast.warning(CLOUD_ACCOUNT_STRINGS.deviceSignedOut, { retainOnRemount: true });
          } else if (result === 'resumed') {
            await workplaceSyncWorker.catchUpAll('manual');
          }
        } catch (error) {
          logger.warn('[Device] Installation check failed', { error });
        } finally {
          checking = false;
          if (pending) {
            pending = false;
            schedule();
          }
        }
      }, 0);
    }
    const unsubscribe = subscribeInstallationChecks(schedule);
    const { data } = getSupabaseClient().auth.onAuthStateChange((event, session) => {
      if (session && (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED')) schedule();
    });
    const app = AppState.addEventListener('change', state => {
      if (state === 'active') schedule();
    });
    const web = Platform.OS === 'web' && typeof window !== 'undefined';
    if (web) window.addEventListener('online', schedule);
    // Also catch idle foreground devices and native reconnects without Realtime.
    const interval = setInterval(() => {
      if (AppState.currentState === 'active') schedule();
    }, 60_000);
    schedule();
    return () => {
      stopped = true;
      clearTimeout(timer);
      clearInterval(interval);
      if (web) window.removeEventListener('online', schedule);
      app.remove();
      data.subscription.unsubscribe();
      unsubscribe();
    };
  }, []);
}
