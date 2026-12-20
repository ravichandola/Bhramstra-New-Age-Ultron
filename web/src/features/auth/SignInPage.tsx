import { Button, Card, Field, Input, Note, PasswordInput } from '@bhramastra/ui';
import { useState, type FormEvent } from 'react';
import { useServices } from '../../application/services';
import { ProviderIcon, type ProviderId } from '../../shared-kernel/providers';
import { Brand, Centered } from '../../shared/layout';

const PROVIDERS: Array<{ id: ProviderId; label: string }> = [
  { id: 'google', label: 'Google' },
  { id: 'microsoft', label: 'Microsoft' },
  { id: 'github', label: 'GitHub' },
];

/** Same accounts as the extension. New accounts are made in the extension; this page only signs in. */
export function SignInPage() {
  const { auth, config } = useServices();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(
    config.configured ? null : 'The Admin Console is not set up: add WXT_SUPABASE_URL and WXT_SUPABASE_ANON_KEY to .env, then restart it.',
  );

  const withProvider = async (p: (typeof PROVIDERS)[number]) => {
    setBusy(p.id);
    setError(null);
    if (!(await auth.signInWithProvider(p.id))) {
      setBusy(null);
      setError(`${p.label} sign-in could not start. Check that ${window.location.origin}/** is in Supabase → Authentication → URL Configuration → Redirect URLs.`);
    }
  };

  const withEmail = async (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) return setError('Enter your email and password.');
    setBusy('email');
    setError(null);
    const failed = await auth.signInWithPassword(email.trim(), password);
    setBusy(null);
    if (failed) setError(failed);
  };

  return (
    <Centered>
      <div className="flex w-full max-w-[400px] flex-col gap-4">
        <Brand className="mb-2 justify-center" />
        <Card>
          <h1 className="m-0 text-[24px] font-bold leading-[1.1]">Sign in</h1>
          <Note>Use the same account as in the Bhramastra extension.</Note>
          {PROVIDERS.map((p) => (
            <Button key={p.id} disabled={!config.configured || busy !== null} onClick={() => void withProvider(p)}>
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
              <PasswordInput autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            <Button type="submit" variant="primary" disabled={!config.configured || busy !== null}>{busy === 'email' ? 'Signing in…' : 'Sign in'}</Button>
          </form>
          {error && <Note tone="error" live="assertive">{error}</Note>}
        </Card>
      </div>
    </Centered>
  );
}
