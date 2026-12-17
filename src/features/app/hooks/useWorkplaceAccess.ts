import { observeAllWorkplaceSyncStates } from '@/src/services/sync';
import type { WorkplaceSyncStateRecord } from '@/src/domain/sync/outboxState';
import { cloudAuthService } from '@/src/services/sync/CloudAuthService';
import { isSupabaseConfigured } from '@/src/services/sync/supabaseClient';
import {
  getAccountTransitionSnapshot,
  subscribeAccountTransition,
} from '@/src/services/sync/accountTransitionLock';
import { retrySyncStatusObservation } from '@/src/hooks/useSyncStatus';
import { useEffect, useState, useSyncExternalStore } from 'react';

function transitionSnapshot(): string {
  const { generation, pending } = getAccountTransitionSnapshot();
  return `${generation}:${pending ? 'pending' : 'settled'}`;
}

export function useWorkplaceAccess(enabled: boolean, retryToken: number) {
  const [states, setStates] = useState<WorkplaceSyncStateRecord[] | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [accountError, setAccountError] = useState(false);
  const [account, setAccount] = useState<{ transition: string; id: string | null } | null>(null);
  const transition = useSyncExternalStore(
    subscribeAccountTransition,
    transitionSnapshot,
    transitionSnapshot,
  );

  useEffect(() => {
    if (!enabled) return;
    // A retry must not expose the previous observation while reconnecting.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStates(null);
    setError(null);
    const subscription = observeAllWorkplaceSyncStates().subscribe({
      next: setStates,
      error: cause => setError(cause instanceof Error ? cause : new Error(String(cause))),
    });
    return () => subscription.unsubscribe();
  }, [enabled, retryToken]);

  useEffect(() => {
    if (!enabled) return;
    if (!isSupabaseConfigured()) {
      // An unconfigured client has no account to observe.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setAccount({ transition, id: null });
      return;
    }
    let live = true;
    let revision = 0;
    const refresh = () => {
      const current = ++revision;
      setAccount(null);
      setAccountError(false);
      retrySyncStatusObservation();
      if (getAccountTransitionSnapshot().pending) return;
      // Supabase callbacks run under its auth lock. Read the session in a later task.
      void new Promise<void>(resolve => setTimeout(resolve, 0))
        .then(() => cloudAuthService.getSession(false))
        .then(session => {
          if (live && current === revision && transitionSnapshot() === transition) {
            setAccount({ transition, id: session?.user.id ?? null });
          }
        })
        .catch(() => {
          if (live && current === revision) setAccountError(true);
        });
    };
    const unsubscribe = cloudAuthService.subscribeToAuthStateChange(refresh);
    refresh();
    return () => {
      live = false;
      unsubscribe();
    };
  }, [enabled, retryToken, transition]);

  return {
    states,
    accountId:
      account?.transition === transition && !getAccountTransitionSnapshot().pending
        ? account.id
        : undefined,
    accountError,
    error,
  };
}
