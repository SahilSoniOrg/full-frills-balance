import { AppConfig } from '@/src/constants/app-config';
import { parseSupabaseConfig } from './contracts';

export function getSupabaseConfig() {
  return parseSupabaseConfig({
    url: AppConfig.supabase.url,
    anonKey: AppConfig.supabase.anonKey,
    appEnv: AppConfig.supabase.appEnv,
  });
}
export function isSupabaseConfigured(): boolean {
  return getSupabaseConfig() !== null;
}
