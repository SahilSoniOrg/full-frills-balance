import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Platform } from 'react-native';
import { AppConfig } from '@/src/constants/app-config';
import { readE2eLaunchConfig } from '@/src/testing/e2eLaunchArgs';
import { parseSupabaseConfig, SyncError } from './contracts';
import { createSupabaseAuthStorage } from './supabaseAuthStorage';

function getSupabaseConfig() {
  const e2eConfig = process.env.EXPO_PUBLIC_E2E === '1' ? readE2eLaunchConfig() : null;
  return parseSupabaseConfig({
    url: e2eConfig?.supabaseUrl ?? AppConfig.supabase.url,
    anonKey: e2eConfig?.supabaseAnonKey ?? AppConfig.supabase.anonKey,
  });
}

export function isSupabaseConfigured(): boolean {
  return getSupabaseConfig() !== null;
}

let client: SupabaseClient | undefined;
export function getSupabaseClient(): SupabaseClient {
  if (client) return client;
  const config = getSupabaseConfig();
  if (!config) throw new SyncError('not_configured', 'Cloud account is not configured');
  client = createClient(config.url, config.anonKey, {
    auth: {
      storage: createSupabaseAuthStorage(),
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: Platform.OS === 'web',
    },
  });
  return client;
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
