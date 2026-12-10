import { createClient, type SupabaseClient, type SupportedStorage } from '@supabase/supabase-js';

/**
 * The one Supabase client of the extension. It is switched on by two build-time values (see docs/sign-in.md);
 * without them the extension runs local-only, exactly as before.
 *
 * The anon key is public by design: what a signed-in person can read or change is decided by row-level
 * security in the database. The service-role key never ships in the extension.
 */
const env = import.meta.env as Record<string, string | undefined>;

export const SUPABASE_URL = env.WXT_SUPABASE_URL?.trim() || undefined;
const SUPABASE_ANON_KEY = env.WXT_SUPABASE_ANON_KEY?.trim() || undefined;

export function backendConfigured(): boolean {
  return Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
}

/** Keeps the session in chrome.storage.local, so it survives a Chrome restart and is shared by the panel's pages. */
const chromeStorage: SupportedStorage = {
  async getItem(key) {
    const value = (await chrome.storage.local.get(key))[key];
    return typeof value === 'string' ? value : null;
  },
  async setItem(key, value) {
    await chrome.storage.local.set({ [key]: value });
  },
  async removeItem(key) {
    await chrome.storage.local.remove(key);
  },
};

let client: SupabaseClient | null = null;

export function supabase(): SupabaseClient {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    throw new Error('Sign-in is not set up in this build.');
  }
  client ??= createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
      flowType: 'pkce',
      storage: typeof chrome !== 'undefined' && chrome.storage?.local ? chromeStorage : undefined,
      storageKey: 'bhramastra:supabase-auth',
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
  });
  return client;
}
