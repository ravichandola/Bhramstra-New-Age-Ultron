import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { friendlyRpcError } from '../../shared-kernel/workspaces';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '../config';

/** Where the repositories get their client. Tests pass their own. */
export type ClientProvider = () => SupabaseClient;

let client: SupabaseClient | null = null;

/** Same project as the extension; the session lives in this site's storage. */
export const browserClient: ClientProvider = () => {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    throw new Error('The Admin Console is not set up: add WXT_SUPABASE_URL and WXT_SUPABASE_ANON_KEY to .env.');
  }
  client ??= createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'bhramastra-admin:auth' },
  });
  return client;
};

/** The data of a response, or its error worded for people. */
export function check<T>({ data, error }: { data: T; error: { message: string; code?: string } | null }): T {
  if (error) throw friendlyRpcError(error);
  return data;
}
