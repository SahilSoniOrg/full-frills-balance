import { Platform } from 'react-native';
import { isRecoveryUrl } from './recoveryLink';

type Callback = { code: string | null; flowId: string | null; denied: boolean };

export function webOAuthCallback(consume = false): Callback | null {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || isRecoveryUrl(window.location.href))
    return null;
  const url = new URL(window.location.href);
  const query = url.searchParams;
  const fragment = new URLSearchParams(url.hash.slice(1));
  const hasError = (params: URLSearchParams) =>
    params.has('error') || params.has('error_description');
  const fragmentError = hasError(fragment);
  const denied = hasError(query) || fragmentError;
  if (!denied && !query.has('code')) return null;
  const callback = { code: query.get('code'), flowId: query.get('sb_flow_id'), denied };
  if (consume) {
    for (const key of [
      'code',
      'sb_flow_id',
      'error',
      'error_code',
      'error_description',
      'error_uri',
    ]) {
      query.delete(key);
      fragment.delete(key);
    }
    if (fragmentError) url.hash = fragment.toString();
    window.history.replaceState(window.history.state, '', url.toString());
  }
  return callback;
}

// The first session reader can be a launch check, before the login form mounts.
let failed = false;
const listeners = new Set<() => void>();
export const getWebOAuthFailure = () => failed;
export function subscribeWebOAuthFailure(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function setWebOAuthFailure(value: boolean) {
  if (failed === value) return;
  failed = value;
  for (const listener of listeners) listener();
}
