import * as Linking from 'expo-linking';

let cachedInitialUrlPromise: Promise<string | null> | null = null;

/**
 * Launch-scoped shared read of the initial deep-link URL so startup hooks
 * do not issue duplicate native bridge calls. Never log the resolved URL.
 */
export function getSharedInitialURL(): Promise<string | null> {
  if (!cachedInitialUrlPromise) {
    cachedInitialUrlPromise = Promise.resolve()
      .then(() => Linking.getInitialURL())
      .then(url => url ?? null);
  }
  return cachedInitialUrlPromise;
}

/**
 * Bounds the initial URL wait for redirect gates so a stalled native promise
 * cannot hold the splash screen indefinitely. Late recovery and widget links
 * continue listening through {@link getSharedInitialURL}.
 */
export function getBoundedInitialURL(timeoutMs = 150): Promise<string | null> {
  const initialUrlPromise = getSharedInitialURL();
  return new Promise<string | null>(resolve => {
    let settled = false;
    const finish = (url: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(url);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    initialUrlPromise.then(finish, () => finish(null));
  });
}

export function resetInitialUrlCacheForTests(): void {
  cachedInitialUrlPromise = null;
}
