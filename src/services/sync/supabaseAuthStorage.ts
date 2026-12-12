import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { createMMKV, type MMKV } from 'react-native-mmkv';

const AUTH_MMKV_ID = 'full-frills-balance-supabase-auth';
const AUTH_KEY_ALIAS = 'ffb.supabase_auth_mmkv_key.v1';
const BASE64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export interface SupabaseAuthStorageAdapter {
  getItem: (key: string) => Promise<string | null> | string | null;
  setItem: (key: string, value: string) => Promise<void> | void;
  removeItem: (key: string) => Promise<void> | void;
}

/**
 * Generates 24 cryptographically random bytes encoded as 32 URL-safe ASCII bytes
 * (192 bits of entropy), matching MMKV's 32-byte key limit for AES-256.
 */
function generateEncryptionKey(): string {
  const bytes = new Uint8Array(24);
  globalThis.crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out +=
      BASE64URL_ALPHABET[(n >>> 18) & 63] +
      BASE64URL_ALPHABET[(n >>> 12) & 63] +
      BASE64URL_ALPHABET[(n >>> 6) & 63] +
      BASE64URL_ALPHABET[n & 63];
  }
  return out;
}

function createWebAuthStorage(): SupabaseAuthStorageAdapter {
  const memoryFallback = new Map<string, string>();
  const getBrowserStorage = (): Storage | null => {
    try {
      return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
    } catch {
      return null;
    }
  };

  return {
    getItem(key) {
      const browserStorage = getBrowserStorage();
      if (browserStorage) {
        try {
          return browserStorage.getItem(key);
        } catch {
          // Fall through to in-memory fallback if storage quota/privacy blocks access.
        }
      }
      return memoryFallback.get(key) ?? null;
    },
    setItem(key, value) {
      const browserStorage = getBrowserStorage();
      if (browserStorage) {
        try {
          browserStorage.setItem(key, value);
          return;
        } catch {
          // Fall through to in-memory fallback.
        }
      }
      memoryFallback.set(key, value);
    },
    removeItem(key) {
      const browserStorage = getBrowserStorage();
      if (browserStorage) {
        try {
          browserStorage.removeItem(key);
        } catch {
          // Ignore browser storage errors on removal.
        }
      }
      memoryFallback.delete(key);
    },
  };
}

function createNativeEncryptedAuthStorage(): SupabaseAuthStorageAdapter {
  let storePromise: Promise<MMKV> | null = null;

  const getEncryptedStore = (): Promise<MMKV> => {
    if (!storePromise) {
      storePromise = (async () => {
        const options: SecureStore.SecureStoreOptions = {
          keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
        };
        let encryptionKey = await SecureStore.getItemAsync(AUTH_KEY_ALIAS, options);
        if (!encryptionKey) {
          encryptionKey = generateEncryptionKey();
          await SecureStore.setItemAsync(AUTH_KEY_ALIAS, encryptionKey, options);
        }
        return createMMKV({
          id: AUTH_MMKV_ID,
          encryptionKey,
          encryptionType: 'AES-256',
        });
      })().catch(error => {
        storePromise = null;
        throw error;
      });
    }
    return storePromise;
  };

  return {
    async getItem(key) {
      const store = await getEncryptedStore();
      return store.getString(key) ?? null;
    },
    async setItem(key, value) {
      const store = await getEncryptedStore();
      store.set(key, value);
    },
    async removeItem(key) {
      const store = await getEncryptedStore();
      store.remove(key);
    },
  };
}

/**
 * Platform-aware Supabase Auth storage:
 * - iOS / Android: AES-256 encrypted MMKV keyed from Keychain / Android Keystore
 *   via `expo-secure-store` (avoids SecureStore's 2 KB item limit while keeping
 *   refresh tokens encrypted at rest).
 * - Web: `window.localStorage` (with in-memory fallback), since MMKV does not
 *   support encryption on web and this build is a static SPA (`output: 'single'`).
 */
export function createSupabaseAuthStorage(): SupabaseAuthStorageAdapter {
  return Platform.OS === 'web' ? createWebAuthStorage() : createNativeEncryptedAuthStorage();
}
