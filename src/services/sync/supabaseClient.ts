import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Platform } from 'react-native';
import { AppConfig } from '@/src/constants/app-config';
import { storage } from '@/src/data/storage/storage';
import { readE2eLaunchConfig } from '@/src/testing/e2eLaunchArgs';
import { parseSupabaseConfig, SyncError } from './contracts';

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
      storage: {
        getItem: key => storage.getString(key) ?? null,
        setItem: (key, value) => storage.set(key, value),
        removeItem: key => {
          storage.remove(key);
        },
      },
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: Platform.OS === 'web',
    },
  });
  return client;
}
