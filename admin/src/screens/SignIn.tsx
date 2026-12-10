import { Button, Card, Field, Input, Note } from '@bhramastra/ui';
import { useState, type FormEvent } from 'react';
import { ProviderIcon } from '../../../src/features/auth/ProviderIcons';
import type { ProviderId } from '../../../src/auth/types';
import { configured, sb } from '../supabase';
import { Brand, Centered } from '../ui';

const PROVIDERS: Array<{ id: ProviderId; label: string; supabase: 'google' | 'azure' | 'github'; scopes?: string }> = [
  { id: 'google', label: 'Google', supabase: 'google' },
  { id: 'microsoft', label: 'Microsoft', supabase: 'azure', scopes: 'openid profile email' },
  { id: 'github', label: 'GitHub', supabase: 'github' },
];

/** Same accounts as the extension. New accounts are made in the extension; this page only signs in. */
export function SignIn() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(
    configured() ? null : 'The Admin Console is not set up: add WXT_SUPABASE_URL and WXT_SUPABASE_ANON_KEY to .env, then restart it.',
  );

  const withProvider = async (p: (typeof PROVIDERS)[number]) => {
    setBusy(p.id);
    setError(null);
    const { error: err } = await sb().auth.signInWithOAuth({
      provider: p.supabase,
      options: { redirectTo: window.location.origin + window.location.pathname, scopes: p.scopes },
    });
    if (err) {
      setBusy(null);
      setError(`${p.label} sign-in could not start. Check that ${window.location.origin}/** is in Supabase → Authentication → URL Configuration → Redirect URLs.`);
    }
  };

  const withEmail = async (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) return setError('Enter your email and password.');
    setBusy('email');
    setError(null);
    const { error: err } = await sb().auth.signInWithPassword({ email: email.trim(), password });
    setBusy(null);
    if (err) setError(/invalid/i.test(err.message) ? 'That email and password do not match.' : err.message);
  };

  return (
    <Centered>
      <div className="flex w-full max-w-[400px] flex-col gap-4">
        <Brand className="mb-2 justify-center" />
        <Card>
          <h1 className="m-0 text-[24px] font-bold leading-[1.1]">Sign in</h1>
          <Note>Use the same account as in the Bhramastra extension.</Note>
          {PROVIDERS.map((p) => (
            <Button key={p.id} disabled={!configured() || busy !== null} onClick={() => void withProvider(p)}>
              <ProviderIcon provider={p.id} />
              {busy === p.id ? `Opening ${p.label}…` : `Continue with ${p.label}`}
            </Button>
          ))}
          <div className="flex items-center gap-3 text-[12px] text-muted before:h-px before:flex-1 before:bg-line before:content-[''] after:h-px after:flex-1 after:bg-line after:content-['']">or</div>
          <form onSubmit={(e) => void withEmail(e)} className="flex flex-col gap-3">
            <Field label="Email" id="si-email">
              <Input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            <Field label="Password" id="si-password">
              <Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            <Button type="submit" variant="primary" disabled={!configured() || busy !== null}>{busy === 'email' ? 'Signing in…' : 'Sign in'}</Button>
          </form>
          {error && <Note tone="error" live="assertive">{error}</Note>}
        </Card>
      </div>
    </Centered>
  );
}
