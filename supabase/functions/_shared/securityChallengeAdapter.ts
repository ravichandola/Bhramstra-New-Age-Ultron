import type { SupabaseClient } from '@supabase/supabase-js';
import type { ActionIntent, ChallengeIdentity, SecurityChallengeDeps } from './securityChallenge.ts';

type ClientFactory = (token: string, signal: AbortSignal) => SupabaseClient;
const fail = (): never => { throw new Error('security_challenge_unavailable'); };

/** Uses only supported Auth methods. Neither decoding an unverified JWT nor token issuance time establishes MFA. */
export function createSecurityChallengeDeps(config: {
  authUrl: string; origins: readonly string[]; verifierToken?: string;
  callerClient: ClientFactory; verifierClient: ClientFactory;
}): SecurityChallengeDeps {
  const issuer = new URL('/auth/v1', config.authUrl).href;
  const configured = new URL(config.authUrl).protocol === 'https:' && !!config.verifierToken;
  const verifierRpc = async <T>(fn: string, args: Record<string, unknown>, signal: AbortSignal): Promise<T> => {
    if (!config.verifierToken || signal.aborted) fail();
    const { data, error } = await config.verifierClient(config.verifierToken!, signal).rpc(fn, args).abortSignal(signal);
    if (error || signal.aborted) fail();
    return data as T;
  };
  const identityArgs = (intent: ActionIntent) => ({ p_intent: intent.intentId, p_actor: intent.actorId, p_session: intent.sessionId });
  return {
    configured, origins: config.origins,
    caller(token, signal) {
      const db = config.callerClient(token, signal);
      return {
        async identity(upgradedToken = token): Promise<ChallengeIdentity> {
          const [claims, user] = await Promise.all([db.auth.getClaims(upgradedToken), db.auth.getUser(upgradedToken)]);
          if (claims.error || user.error || !claims.data || !user.data.user || signal.aborted) fail();
          const c = claims.data!.claims;
          const audience = Array.isArray(c.aud) ? c.aud : [c.aud];
          if (c.iss !== issuer || !audience.includes('authenticated') || c.sub !== user.data.user!.id
            || typeof c.exp !== 'number' || c.exp * 1000 <= Date.now() || typeof c.session_id !== 'string'
            || !/^[0-9a-f-]{36}$/i.test(c.session_id) || !['aal1', 'aal2'].includes(String(c.aal))) fail();
          return { userId: c.sub, sessionId: c.session_id as string, assurance: c.aal as 'aal1' | 'aal2' };
        },
        async intent(id) {
          const { data, error } = await db.rpc('security_action_intent_get', { p_intent: id }).abortSignal(signal);
          if (error) fail();
          return data as ActionIntent | null;
        },
        async challenge(factorId) {
          const { data, error } = await db.auth.mfa.challenge({ factorId });
          if (error || !data || signal.aborted) fail();
          return data!.id;
        },
        async verify(factorId, challengeId, code) {
          const { data, error } = await db.auth.mfa.verify({ factorId, challengeId, code });
          if (error || !data?.access_token || !data.refresh_token || signal.aborted) fail();
          return { accessToken: data!.access_token, refreshToken: data!.refresh_token };
        },
      };
    },
    bind: async (intent, factorId, challengeId, signal) => {
      await verifierRpc('security_challenge_bind', { ...identityArgs(intent), p_factor: factorId, p_challenge: challengeId }, signal);
    },
    attempt: (intent, signal) => verifierRpc('security_challenge_attempt', identityArgs(intent), signal),
    complete: (intent, attemptId, signal) => verifierRpc('security_challenge_complete', { ...identityArgs(intent), p_attempt: attemptId }, signal),
    fail: async (intent, attemptId, signal) => { await verifierRpc('security_challenge_fail', { ...identityArgs(intent), p_attempt: attemptId }, signal); },
  };
}
