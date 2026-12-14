import type { Session } from '@supabase/supabase-js';
import type { AuthGateway } from '../../application/ports';
import type { Me } from '../../domain/workspace';
import type { ProviderId } from '../../shared-kernel/providers';
import type { ClientProvider } from './client';

const OAUTH: Record<ProviderId, { provider: 'google' | 'azure' | 'github'; scopes?: string }> = {
  google: { provider: 'google' },
  microsoft: { provider: 'azure', scopes: 'openid profile email' },
  github: { provider: 'github' },
};

function toMe(session: Session | null): Me | null {
  if (!session) return null;
  const u = session.user;
  const meta = u.user_metadata as Record<string, string | undefined>;
  return { id: u.id, email: u.email ?? '', name: meta.full_name || meta.name || u.email || 'You' };
}

export function supabaseAuthGateway(db: ClientProvider): AuthGateway {
  return {
    async currentUser() {
      const { data } = await db().auth.getSession();
      return toMe(data.session);
    },
    onChange(listener) {
      const { data } = db().auth.onAuthStateChange((_event, session) => listener(toMe(session)));
      return () => data.subscription.unsubscribe();
    },
    async signOut() {
      await db().auth.signOut();
    },
    async signInWithProvider(id) {
      const { provider, scopes } = OAUTH[id];
      const { error } = await db().auth.signInWithOAuth({
        provider,
        options: { redirectTo: window.location.origin + window.location.pathname, scopes },
      });
      return !error;
    },
    async signInWithPassword(email, password) {
      const { error } = await db().auth.signInWithPassword({ email, password });
      if (!error) return null;
      return /invalid/i.test(error.message) ? 'That email and password do not match.' : error.message;
    },
  };
}
