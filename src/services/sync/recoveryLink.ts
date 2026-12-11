let currentUrl: string | null = null;
let consumed = false;
const listeners = new Set<() => void>();

export function captureRecoveryLink(url: string | null): void {
  if (!url || !/reset-password(?:[?#]|$)/.test(url) || url === currentUrl) return;
  currentUrl = url;
  consumed = false;
  for (const listener of listeners) listener();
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
}

export function isRecoveryLinkConsumed(): boolean {
  return consumed;
}

if (typeof window !== 'undefined' && window.location?.href)
  captureRecoveryLink(window.location.href);
