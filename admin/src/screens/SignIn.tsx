import { useState, type FormEvent } from 'react';
import { ProviderIcon } from '../../../src/features/auth/ProviderIcons';
import type { ProviderId } from '../../../src/auth/types';
import { configured, sb } from '../supabase';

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
    <div className="center">
      <div className="signin">
        <div className="brand">
          <img src="/icon.png" alt="" />
          <span><b>BHRAMASTRA</b><small>Admin console</small></span>
        </div>
        <div className="card">
          <h1 style={{ fontSize: 24 }}>Sign in</h1>
          <p className="note">Use the same account as in the Bhramastra extension.</p>
          {PROVIDERS.map((p) => (
            <button key={p.id} type="button" className="btn" disabled={!configured() || busy !== null} onClick={() => void withProvider(p)}>
              <ProviderIcon provider={p.id} />
              {busy === p.id ? `Opening ${p.label}…` : `Continue with ${p.label}`}
            </button>
          ))}
          <div className="or">or</div>
          <form onSubmit={(e) => void withEmail(e)} className="card" style={{ padding: 0, border: 0, background: 'none' }}>
            <div className="field">
              <label htmlFor="si-email">Email</label>
              <input id="si-email" className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="si-password">Password</label>
              <input id="si-password" className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
            <button type="submit" className="btn primary" disabled={!configured() || busy !== null}>{busy === 'email' ? 'Signing in…' : 'Sign in'}</button>
          </form>
          {error && <p className="note error" role="alert">{error}</p>}
        </div>
      </div>
    </div>
  );
}
