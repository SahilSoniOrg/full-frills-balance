import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import { AppConfig } from '@/src/constants/app-config';
import { readE2eLaunchConfig } from '@/src/testing/e2eLaunchArgs';
import { parseSupabaseConfig, SyncError } from './contracts';
import { clearDeviceEnrollment } from './deviceEnrollmentStore';
import { createSupabaseAuthStorage } from './supabaseAuthStorage';
import { isRecoveryUrl } from './recoveryLink';

function getSupabaseConfig() {
  const appVariant = Constants.expoConfig?.extra?.appVariant;
  const e2eConfig =
    appVariant === 'development' && process.env.EXPO_PUBLIC_E2E === '1'
      ? readE2eLaunchConfig()
      : null;
  const config = parseSupabaseConfig({
    url: e2eConfig?.supabaseUrl ?? AppConfig.supabase.url,
    anonKey: e2eConfig?.supabaseAnonKey ?? AppConfig.supabase.anonKey,
  });
  return config;
}

export function isSupabaseConfigured(): boolean {
  return getSupabaseConfig() !== null;
}

let client: SupabaseClient | undefined;
let oauthClient: SupabaseClient | undefined;
const OAUTH_STORAGE_KEY = 'full-frills-balance-supabase-oauth';
let oauthStorage: ReturnType<typeof createSupabaseAuthStorage> | undefined;
let oauthFlowPending = false;

function getOAuthStorage() {
  if (!oauthStorage) oauthStorage = createSupabaseAuthStorage();
  return oauthStorage;
}

function hasOAuthCodeInCurrentUrl(): boolean {
  return (
    Platform.OS === 'web' &&
    typeof window !== 'undefined' &&
    !isRecoveryUrl(window.location.href) &&
    new URL(window.location.href).searchParams.has('code')
  );
}

export function getSupabaseClient(): SupabaseClient {
  if (client) return client;
  const config = getSupabaseConfig();
  if (!config) throw new SyncError('not_configured', 'Cloud account is not configured');
  const oauthCallbackPending = hasOAuthCodeInCurrentUrl();
  if (oauthCallbackPending) clearDeviceEnrollment();
  client = createClient(config.url, config.anonKey, {
    auth: {
      storage: createSupabaseAuthStorage(),
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl:
        Platform.OS === 'web' && !oauthCallbackPending && !isRecoveryUrl(window.location.href),
    },
  });
  return client;
}

// Social sign-in uses PKCE without changing the existing email confirmation flow.
export function getOAuthSupabaseClient(): SupabaseClient {
  if (oauthClient) return oauthClient;
  const config = getSupabaseConfig();
  if (!config) throw new SyncError('not_configured', 'Cloud account is not configured');
  oauthClient = createClient(config.url, config.anonKey, {
    auth: {
      storage: getOAuthStorage(),
      storageKey: OAUTH_STORAGE_KEY,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: Platform.OS === 'web' && !isRecoveryUrl(window.location.href),
      flowType: 'pkce',
    },
  });
  return oauthClient;
}

export async function clearOAuthSessionLocally(): Promise<void> {
  await getOAuthStorage().removeItem(OAUTH_STORAGE_KEY);
}

export function setOAuthFlowPending(pending: boolean): void {
  oauthFlowPending = pending;
}

export function isOAuthFlowPending(): boolean {
  return oauthFlowPending || hasOAuthCodeInCurrentUrl();
}

// updateUser reads the active session again. Pin this request to the account that began the edit.
export async function saveProfileName(accessToken: string, displayName: string): Promise<void> {
  const config = getSupabaseConfig();
  if (!config) throw new SyncError('not_configured', 'Cloud account is not configured');
  const response = await fetch(config.url.replace(/\/$/, '') + '/auth/v1/user', {
    method: 'PUT',
    headers: {
      apikey: config.anonKey,
      Authorization: 'Bearer ' + accessToken,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ data: { display_name: displayName } }),
  });
  if (!response.ok) throw new Error('Could not save your display name. Try again.');
}

// Only PKCE verifiers survive a restart. Recovery sessions stay in memory and
// never overwrite the user's normal signed-in session.
const RECOVERY_STORAGE_KEY = 'full-frills-balance-supabase-recovery';
let recoveryClient: SupabaseClient | undefined;
let recoverySession: string | null = null;

export function getRecoverySupabaseClient(): SupabaseClient {
  if (recoveryClient) return recoveryClient;
  const config = getSupabaseConfig();
  if (!config) throw new SyncError('not_configured', 'Cloud account is not configured');
  const persistent = createSupabaseAuthStorage();
  recoveryClient = createClient(config.url, config.anonKey, {
    auth: {
      storageKey: RECOVERY_STORAGE_KEY,
      storage: {
        getItem: key => (key === RECOVERY_STORAGE_KEY ? recoverySession : persistent.getItem(key)),
        setItem: (key, value) => {
          if (key === RECOVERY_STORAGE_KEY) recoverySession = value;
          else return persistent.setItem(key, value);
        },
        removeItem: key => {
          if (key === RECOVERY_STORAGE_KEY) recoverySession = null;
          else return persistent.removeItem(key);
        },
      },
      persistSession: true,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      flowType: 'pkce',
    },
  });
  return recoveryClient;
}

export function clearRecoverySessionLocally(): void {
  recoverySession = null;
}

export async function saveRecoveryPassword(accessToken: string, password: string): Promise<void> {
  const config = getSupabaseConfig();
  if (!config) throw new SyncError('not_configured', 'Cloud account is not configured');
  const response = await fetch(config.url.replace(/\/$/, '') + '/auth/v1/user', {
    method: 'PUT',
    headers: {
      apikey: config.anonKey,
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ password }),
  });
  if (!response.ok) throw new Error('Could not update your password. Try again.');
}
