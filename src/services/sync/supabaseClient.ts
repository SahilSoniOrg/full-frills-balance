import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Platform } from 'react-native';
import { AppConfig } from '@/src/constants/app-config';
import { storage } from '@/src/data/storage/storage';
import { parseSupabaseConfig, SyncError } from './contracts';

function getSupabaseConfig() {
  return parseSupabaseConfig({
    url: AppConfig.supabase.url,
    anonKey: AppConfig.supabase.anonKey,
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
