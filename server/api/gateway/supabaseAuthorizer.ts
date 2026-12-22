import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { GatewayAuthorizer } from './ports.ts';

/** No service key: the RPC runs with the caller's token and derives identity and membership itself. */
export function createSupabaseAuthorizer(
  url: string,
  publishableKey: string,
  client: (token: string) => Pick<SupabaseClient, 'auth' | 'rpc'> = (token) => createClient(url, publishableKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  }),
): GatewayAuthorizer {
  const endpoint = new URL(url);
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
    throw new Error('Hosted identity requires an HTTPS endpoint.');
  }
  return {
    async authorize(token, workspaceId, signal) {
      if (signal.aborted) return { ok: false, reason: 'unavailable' };
      try {
        const db = client(token);
        // getSession/local JWT decoding is insufficient here: verify against the supported Auth API.
        const identity = await db.auth.getUser(token);
        if (signal.aborted) return { ok: false, reason: 'unavailable' };
        if (identity.error || !identity.data.user) return { ok: false, reason: 'unauthenticated' };
        const result = await db.rpc('security_authorize', { p_workspace: workspaceId, p_action: 'run.execute', p_resource: null }).abortSignal(signal);
        if (signal.aborted || result.error) return { ok: false, reason: 'unavailable' };
        const data: unknown = result.data;
        if (!data || typeof data !== 'object') return { ok: false, reason: 'unavailable' };
        const decision = data as Record<string, unknown>;
        if (decision.decision !== 'ALLOW') return { ok: false, reason: 'forbidden' };
        if (decision.userId !== identity.data.user.id || typeof decision.role !== 'string') return { ok: false, reason: 'unavailable' };
        return { ok: true, userId: identity.data.user.id, role: decision.role };
      } catch {
        return { ok: false, reason: 'unavailable' };
      }
    },
  };
}
