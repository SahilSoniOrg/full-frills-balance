import { AppConfig } from '@/src/constants/app-config';
import { parseSupabaseConfig } from './contracts';

export function getSupabaseConfig() {
  return parseSupabaseConfig({
    url: AppConfig.supabase.url,
    anonKey: AppConfig.supabase.anonKey,
  });
}
export function isSupabaseConfigured(): boolean {
  return getSupabaseConfig() !== null;
}
export function isCloudWorkplaceUploadEnabled(): boolean {
  return AppConfig.features.cloudWorkplaceUploadEnabled;
}
