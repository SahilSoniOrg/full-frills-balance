import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Platform } from 'react-native';
import { storage } from '@/src/data/storage/storage';
import { SyncNotConfiguredError } from './contracts';
import { getSupabaseConfig } from './supabaseConfig';
import { getCachedDeviceEnrollment } from './deviceEnrollmentStore';

let client: SupabaseClient | undefined;
export function getSupabaseClient(): SupabaseClient {
  if (client) return client;
  const config = getSupabaseConfig();
  if (!config) throw new SyncNotConfiguredError('Cloud account is not configured');
  client = createClient(config.url, config.anonKey, {
    global: {
      fetch: (input, init) => {
        const headers = new Headers(init?.headers);
        const enrollment = getCachedDeviceEnrollment();
        if (enrollment) headers.set('x-ffb-device-id', enrollment.deviceId);
        return fetch(input, { ...init, headers });
      },
    },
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
