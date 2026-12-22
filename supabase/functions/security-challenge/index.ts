// Isolated verifier. A dedicated non-bypass security_verifier workload token is required.
// Never supply this token to a browser, runner or companion. No service-role fallback.
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { handleSecurityChallenge } from '../_shared/securityChallenge.ts';
import { createSecurityChallengeDeps } from '../_shared/securityChallengeAdapter.ts';

const url = Deno.env.get('SUPABASE_URL') ?? 'https://unconfigured.invalid';
const publishableKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const client = (token: string, signal: AbortSignal) => createClient(url, publishableKey, {
  global: {
    headers: { Authorization: `Bearer ${token}` },
    fetch: (input, init) => fetch(input, { ...init, signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal }),
  },
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});
const deps = createSecurityChallengeDeps({
  authUrl: url,
  origins: (Deno.env.get('SECURITY_ALLOWED_ORIGINS') ?? '').split(',').map((v) => v.trim()).filter((v) => /^https:\/\//.test(v)),
  verifierToken: Deno.env.get('SECURITY_VERIFIER_TOKEN'),
  callerClient: client, verifierClient: client,
});
Deno.serve((req) => handleSecurityChallenge(req, deps));
