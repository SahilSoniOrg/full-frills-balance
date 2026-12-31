import { useSyncExternalStore } from 'react';
import {
  cloudAuthService,
  isSupabaseConfigured,
  type EnrolledDevice,
  type RemovedDevice,
} from '@/src/services/sync';

export type AccountDevicesState =
  | {
      status: 'unknown' | 'loading' | 'signed_out' | 'unavailable' | 'error';
      accountId: string | null;
      devices: null;
      count: null;
    }
  | {
      status: 'ready';
      accountId: string;
      devices: EnrolledDevice[];
      removed: RemovedDevice[];
      count: number;
    };

const initial: AccountDevicesState = {
  status: 'unknown',
  accountId: null,
  devices: null,
  count: null,
};
let snapshot: AccountDevicesState = initial;
let generation = 0;
let unsubscribeAuth: (() => void) | undefined;
const listeners = new Set<() => void>();

function publish(next: AccountDevicesState) {
  snapshot = next;
  listeners.forEach(listener => listener());
}

/** Reloads the list. Results from a previous auth state or request are discarded. */
export async function refreshAccountDevices(): Promise<void> {
  const request = ++generation;
  if (!isSupabaseConfigured()) {
    publish({ status: 'unavailable', accountId: null, devices: null, count: null });
    return;
  }
  publish({ status: 'loading', accountId: null, devices: null, count: null });
  try {
    const session = await cloudAuthService.getSession();
    if (request !== generation) return;
    if (!session) {
      publish({ status: 'signed_out', accountId: null, devices: null, count: null });
      return;
    }
    const accountId = session.user.id;
    publish({ status: 'loading', accountId, devices: null, count: null });
    const { devices, removed = [] } = await cloudAuthService.listDeviceRegistrations();
    const current = await cloudAuthService.getSession();
    if (request !== generation) return;
    if (current?.user.id !== accountId) {
      void refreshAccountDevices();
      return;
    }
    publish({ status: 'ready', accountId, devices, removed, count: devices.length });
  } catch {
    if (request === generation)
      publish({ status: 'error', accountId: null, devices: null, count: null });
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    if (isSupabaseConfigured()) {
      unsubscribeAuth = cloudAuthService.subscribeToAuthStateChange(() => {
        ++generation;
        publish(initial);
        // Supabase auth callbacks must not await another auth call.
        setTimeout(() => {
          if (listeners.size) void refreshAccountDevices();
        }, 0);
      });
    }
    void refreshAccountDevices();
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      ++generation;
      unsubscribeAuth?.();
      unsubscribeAuth = undefined;
      snapshot = initial;
    }
  };
}

export function useAccountDevices(): AccountDevicesState {
  return useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => snapshot,
  );
}
