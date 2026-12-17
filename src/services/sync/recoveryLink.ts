let currentUrl: string | null = null;
let consumed = false;
const listeners = new Set<() => void>();

export function isRecoveryUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.hostname === 'reset-password' || /(?:^|\/)reset-password\/?$/.test(parsed.pathname)
    );
  } catch {
    return false;
  }
}

export function captureRecoveryLink(url: string | null): boolean {
  if (!url || !isRecoveryUrl(url) || url === currentUrl) return false;
  const parsed = new URL(url);
  if (!parsed.search && !parsed.hash) return false;
  currentUrl = url;
  consumed = false;
  // Retain the callback only in memory, not in browser history or the address bar.
  if (typeof window !== 'undefined' && window.location.href === url) {
    window.history.replaceState(window.history.state, '', window.location.pathname);
  }
  for (const listener of listeners) listener();
  return true;
}

export function subscribeRecoveryLink(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getRecoveryLink(): string | null {
  return currentUrl;
}

export function clearRecoveryLink(): void {
  currentUrl = null;
  consumed = true;
  for (const listener of listeners) listener();
}

export function isRecoveryLinkConsumed(): boolean {
  return consumed;
}

if (typeof window !== 'undefined' && window.location?.href)
  captureRecoveryLink(window.location.href);
