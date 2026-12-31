// RPC failures can arrive while the account transition lock is held. Signal
// the app to recheck the current session outside that lock.
const listeners = new Set<() => void>();

export function requestInstallationCheck() {
  for (const listener of listeners) listener();
}

export function subscribeInstallationChecks(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
