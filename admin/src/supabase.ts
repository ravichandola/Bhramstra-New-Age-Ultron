import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/** The Admin Console's Supabase client. Same project and public anon key as the extension; the session lives in this site's storage. */
const env = import.meta.env as Record<string, string | undefined>;
const URL_ = env.WXT_SUPABASE_URL?.trim();
const KEY = env.WXT_SUPABASE_ANON_KEY?.trim();

/** Shown on the Data page. Not secret; set WXT_SUPABASE_REGION in .env (for example ap-northeast-1). */
export const REGION = env.WXT_SUPABASE_REGION?.trim() || null;

/** Optional https link to install the extension (for example its Chrome Web Store page), used in the invite message you copy. */
export const EXTENSION_URL = env.WXT_EXTENSION_URL?.trim() || null;

/** Where the ci-suites Edge Function answers, shown with each new CI token. */
export const CI_SUITES_URL = URL_ ? `${URL_.replace(/\/+$/, '')}/functions/v1/ci-suites` : null;

export function configured(): boolean {
  return Boolean(URL_ && KEY);
}

let client: SupabaseClient | null = null;

export function sb(): SupabaseClient {
  if (!URL_ || !KEY) throw new Error('The Admin Console is not set up: add WXT_SUPABASE_URL and WXT_SUPABASE_ANON_KEY to .env.');
  client ??= createClient(URL_, KEY, {
    auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'bhramastra-admin:auth' },
  });
  return client;
}
