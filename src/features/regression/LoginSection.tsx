import { Button, ThemedSelect } from '@bhramastra/ui';
import { ChevronDown, Eye, EyeOff, KeyRound } from 'lucide-react';
import { useState } from 'react';
import { useRegressionStore } from '../../store/useRegressionStore';
import { useSuiteStore } from '../../store/useSuiteStore';
import { field } from '../repository/ui';

/** Type a username and password for this run, or sign in yourself in a browser window that is then remembered. */
export type LoginMode = 'password' | 'browser';

const MODES: { id: LoginMode; label: string; testId: string }[] = [
  { id: 'password', label: 'Username & password', testId: 'reg-enter-credentials' },
  { id: 'browser', label: 'Sign in myself', testId: 'reg-mode-browser' },
];

interface Props {
  busy: boolean;
  mode: LoginMode;
  onModeChange: (mode: LoginMode) => void;
  loginPath: string;
  loginPathError: string | null;
  onLoginPathChange: (path: string) => void;
  onLoginPathSave: () => void;
  onBrowserLogin: () => void;
  browserLoginBlocked: boolean;
  /** Recorded steps type the same password. */
  typesPassword: boolean;
}

export function LoginSection({ busy, mode, onModeChange, loginPath, loginPathError, onLoginPathChange, onLoginPathSave, onBrowserLogin, browserLoginBlocked, typesPassword }: Props) {
  const suite = useSuiteStore((s) => s.suite);
  const setLogin = useSuiteStore((s) => s.setLogin);
  const credentials = useRegressionStore((s) => s.credentials);
  const setCredentials = useRegressionStore((s) => s.setCredentials);
  const savedLogin = useRegressionStore((s) => s.savedLogin);
  const loginPhase = useRegressionStore((s) => s.loginPhase);
  const setNeedsLogin = useRegressionStore((s) => s.setNeedsLogin);
  const finishLogin = useRegressionStore((s) => s.finishLogin);
  const forgetLogin = useRegressionStore((s) => s.forgetLogin);
  const [showPassword, setShowPassword] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // A field is marked wrong only after the person has left it, not while they are still typing.
  const [left, setLeft] = useState({ username: false, password: false });
  if (!suite) return null;

  const needsLogin = !!suite.authProfile;
  const windowOpen = loginPhase === 'waiting' || loginPhase === 'saving';
  const usernameError = left.username && !credentials.username.trim() && credentials.password ? 'Enter the username that goes with this password.' : null;
  const passwordError = left.password && !credentials.password && credentials.username.trim() ? 'Enter the password for this username.' : null;
  const savedAt = savedLogin?.savedAt ? ` from ${new Date(savedLogin.savedAt).toLocaleString()}` : '';
  const settingsShown = settingsOpen || Boolean(loginPathError);

  return (
    <div className={`flex flex-col gap-2 px-3 ${needsLogin ? 'pb-3' : ''}`} data-testid="reg-login">
      <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 text-[12.5px] font-semibold text-text">
        <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={needsLogin} disabled={busy} data-testid="reg-login-toggle" onChange={(e) => void setNeedsLogin(e.target.checked)} />
        <KeyRound size={13} aria-hidden="true" /> This app needs a login
      </label>

      {needsLogin && (
        <>
          <div role="radiogroup" aria-label="How to sign in" className="grid grid-cols-2 gap-1 rounded-[var(--radius-btn)] border border-line bg-bg p-1">
            {MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={mode === m.id}
                data-testid={m.testId}
                disabled={busy || windowOpen}
                onClick={() => onModeChange(m.id)}
                className={`min-h-[44px] rounded-[calc(var(--radius-btn)-2px)] px-1 text-[12px] font-semibold ${mode === m.id ? 'bg-accent/15 text-accent-text' : 'text-muted hover:text-text'}`}
              >
                {m.label}
              </button>
            ))}
          </div>

          {mode === 'password' ? (
            <div className="flex flex-col gap-2" data-testid="reg-credentials">
              <label className="flex flex-col gap-1 text-[12px] font-medium text-muted">
                Username or email
                <input className={`${field} min-h-[44px]`} autoComplete="off" spellCheck={false} autoCapitalize="none" value={credentials.username} data-testid="reg-login-user" disabled={busy} aria-invalid={Boolean(usernameError)} onBlur={() => setLeft((l) => ({ ...l, username: true }))} onChange={(e) => setCredentials({ username: e.target.value })} />
              </label>
              {usernameError && <span role="alert" data-testid="reg-credentials-error" className="-mt-1 text-[11.5px] text-danger">{usernameError}</span>}
              <label className="flex flex-col gap-1 text-[12px] font-medium text-muted">
                Password
                <span className="relative">
                  <input className={`${field} min-h-[44px] pr-12`} type={showPassword ? 'text' : 'password'} autoComplete="new-password" value={credentials.password} data-testid="reg-login-pass" disabled={busy} aria-invalid={Boolean(passwordError)} onBlur={() => setLeft((l) => ({ ...l, password: true }))} onChange={(e) => setCredentials({ password: e.target.value })} />
                  <button type="button" className="absolute inset-y-0 right-0 flex min-w-[44px] items-center justify-center text-muted hover:text-text" aria-label={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword((v) => !v)}>
                    {showPassword ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                  </button>
                </span>
              </label>
              {passwordError && <span role="alert" data-testid="reg-credentials-error" className="-mt-1 text-[11.5px] text-danger">{passwordError}</span>}
              <p className="m-0 text-[11.5px] text-muted" data-testid="reg-login-status">
                {savedLogin?.exists ? `Leave both empty to use the saved login${savedAt}. ` : ''}
                {typesPassword ? 'This password also fills recorded password steps. ' : ''}
                Used for this run only, never saved.
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <p data-testid="reg-login-status" className="m-0 text-[12px] text-muted">
                {windowOpen
                  ? 'A browser window is open. Sign in there, then come back and press the button.'
                  : savedLogin?.exists
                    ? `Saved login found${savedAt}. It is checked before every run.`
                    : 'No saved login yet. Best for single sign-on and two-step verification.'}
              </p>
              {windowOpen ? (
                <Button variant="primary" block data-testid="reg-login-done" disabled={loginPhase === 'saving'} onClick={() => void finishLogin()}>
                  {loginPhase === 'saving' ? 'Saving…' : "Done, I'm signed in"}
                </Button>
              ) : (
                <Button block data-testid="reg-login-once" disabled={busy || loginPhase === 'opening' || browserLoginBlocked} onClick={onBrowserLogin}>
                  <KeyRound size={14} aria-hidden="true" /> {loginPhase === 'opening' ? 'Opening…' : savedLogin?.exists ? 'Sign in again' : 'Open sign-in window'}
                </Button>
              )}
              {savedLogin?.exists && !windowOpen && (
                <button type="button" className="min-h-[44px] self-start text-[12px] text-muted underline hover:text-danger disabled:opacity-50" data-testid="reg-login-forget" disabled={busy} onClick={() => void forgetLogin()}>Forget saved login</button>
              )}
            </div>
          )}

          <button type="button" aria-expanded={settingsShown} aria-controls="reg-login-settings" data-testid="reg-login-settings-toggle" onClick={() => setSettingsOpen((v) => !v)} className="flex min-h-[44px] items-center gap-1.5 self-start rounded-[var(--radius-btn)] text-[12px] font-medium text-accent-text">
            <ChevronDown size={15} aria-hidden="true" className={settingsShown ? '' : '-rotate-90'} />
            Sign-in page and method
          </button>
          {settingsShown && (
            <div id="reg-login-settings" className="flex flex-col gap-2">
              <label className="flex flex-col gap-1 text-[12px] font-medium text-muted">
                Sign-in page path
                <input className={`${field} min-h-[44px]`} value={loginPath} placeholder="/login" maxLength={300} data-testid="reg-login-path" disabled={busy} aria-invalid={Boolean(loginPathError)} onChange={(e) => onLoginPathChange(e.target.value)} onBlur={onLoginPathSave} />
              </label>
              {loginPathError && <span role="alert" data-testid="reg-login-path-error" className="-mt-1 text-[11.5px] text-danger">{loginPathError}</span>}
              <div className="flex flex-col gap-1 text-[12px] font-medium text-muted">
                Sign-in method
                <ThemedSelect
                  id="reg-login-provider"
                  testId="reg-login-provider"
                  ariaLabel="Sign-in method"
                  value={suite.login?.provider ?? 'form'}
                  disabled={busy}
                  options={[
                    { value: 'form', label: 'Username and password form' },
                    { value: 'github', label: 'GitHub' },
                    { value: 'microsoft', label: 'Microsoft' },
                    { value: 'google', label: 'Google' },
                  ]}
                  onChange={(provider) => void setLogin({ ...suite.login, provider: provider as 'form' })}
                />
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
