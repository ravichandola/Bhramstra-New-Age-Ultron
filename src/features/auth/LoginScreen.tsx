import { Eye, EyeOff, Lock } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  confirmEmailCode,
  METHOD_LABEL,
  NeedsEmailCode,
  PROVIDER_ORDER,
  resendEmailCode,
  resetPassword,
  sendResetCode,
  SignInCancelled,
  signInWithEmail,
  signInWithProvider,
  signUpWithEmail,
} from '../../auth/providers';
import type { AuthProfile, ProviderId } from '../../auth/types';
import { useAuthStore } from '../../store/useAuthStore';
import { ProviderIcon } from './ProviderIcons';
import { ShieldEmblem } from './ShieldEmblem';
import { playIntro, startBackdrop } from './shieldIntro';
import './shield.css';

type Mode = 'signin' | 'signup' | 'code' | 'forgot' | 'reset';
type BtnState = 'idle' | 'loading' | 'success';
type FieldName = 'email' | 'password' | 'code' | 'newPassword';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const COPY: Record<Mode, { title: string; sub: (email: string) => string; button: string; busy: string }> = {
  signin: { title: 'Sign in', sub: () => 'Pick up your test runs where you left them.', button: 'Sign in', busy: 'Signing in…' },
  signup: { title: 'Create your account', sub: () => 'Free to start. Your recordings stay on this computer.', button: 'Create account', busy: 'Creating account…' },
  code: { title: 'Check your email', sub: (e) => `Enter the 6-digit code we sent to ${e}.`, button: 'Confirm', busy: 'Checking…' },
  forgot: { title: 'Reset your password', sub: () => 'We will email you a 6-digit code.', button: 'Send code', busy: 'Sending…' },
  reset: { title: 'Set a new password', sub: (e) => `Enter the code sent to ${e} and choose a new password.`, button: 'Set password and sign in', busy: 'Saving…' },
};

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

export function LoginScreen() {
  const introSeen = useAuthStore((s) => s.introSeen);
  const markIntroSeen = useAuthStore((s) => s.markIntroSeen);
  const [reduced] = useState(prefersReducedMotion);
  // Decided once: the full intro plays the first time only.
  const [withIntro] = useState(() => !introSeen && !reduced);
  const [settled, setSettled] = useState(!withIntro);

  const rootRef = useRef<HTMLDivElement>(null);
  const bgRef = useRef<HTMLCanvasElement>(null);
  const fxRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const stageInRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLParagraphElement>(null);
  const slotRef = useRef<HTMLDivElement>(null);
  const skipRef = useRef<() => void>(() => undefined);

  useEffect(() => (bgRef.current ? startBackdrop(bgRef.current, reduced) : undefined), [reduced]);

  useEffect(() => {
    if (!withIntro) return;
    const { root, fx, stage, stageIn, title, slot } = {
      root: rootRef.current, fx: fxRef.current, stage: stageRef.current, stageIn: stageInRef.current, title: titleRef.current, slot: slotRef.current,
    };
    if (!root || !fx || !stage || !stageIn || !title || !slot) return;
    const intro = playIntro({ root, fx, stage, stageIn, title, logoSlot: slot }, () => {
      setSettled(true);
      markIntroSeen();
    });
    skipRef.current = intro.skip;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && intro.skip();
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      intro.dispose();
    };
  }, [withIntro, markIntroSeen]);

  return (
    <div
      ref={rootRef}
      className={`shield-login${withIntro ? '' : ' show-app leaving settled quick'}`}
      data-testid="login-screen"
    >
      <div className="sl-grid" aria-hidden="true" />
      <canvas ref={bgRef} className="sl-layer" aria-hidden="true" />
      <div className="sl-vignette" aria-hidden="true" />

      {withIntro && !settled && (
        <>
          <canvas ref={fxRef} className="sl-layer sl-fx" aria-hidden="true" />
          <button type="button" className="sl-skip" onClick={() => skipRef.current()} data-testid="login-skip">
            Skip intro
          </button>
          <div ref={stageRef} className="sl-stage" aria-hidden="true">
            <div ref={stageInRef} className="sl-stage-in">
              <ShieldEmblem />
            </div>
          </div>
          <div className="sl-intro-text" aria-hidden="true">
            <p ref={titleRef} className="sl-title" />
            <p className="sl-tag">No bug gets through.</p>
          </div>
        </>
      )}

      <main className="sl-app">
        <div className="sl-wrap">
          <header className="sl-brand">
            <div ref={slotRef} className="sl-logo-slot" role="img" aria-label="Bhramastra emblem: an arrow through a bug, inside a shield">
              <ShieldEmblem className="sl-final" />
            </div>
            <div className="sl-brand-text">
              <h1 className="sl-wordmark">BHRAMASTRA</h1>
              <p className="sl-brand-tag">No bug gets through.</p>
            </div>
          </header>
          <SignInCard reduced={reduced} />
          <p className="sl-foot">
            <Lock size={13} aria-hidden="true" />
            Your recordings stay on this computer.
          </p>
        </div>
      </main>
    </div>
  );
}

function SignInCard({ reduced }: { reduced: boolean }) {
  const lastMethod = useAuthStore((s) => s.lastMethod);
  const lastEmail = useAuthStore((s) => s.lastEmail);
  const completeSignIn = useAuthStore((s) => s.completeSignIn);
  const enterApp = useAuthStore((s) => s.enterApp);
  const continueAsGuest = useAuthStore((s) => s.continueAsGuest);

  const [mode, setMode] = useState<Mode>('signin');
  const [values, setValues] = useState<Record<FieldName, string>>({ email: lastEmail ?? '', password: '', code: '', newPassword: '' });
  const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({});
  const [shake, setShake] = useState(0);
  const [formError, setFormError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [btn, setBtn] = useState<BtnState>('idle');
  const [provider, setProvider] = useState<{ id: ProviderId; state: BtnState } | null>(null);
  const cardRef = useRef<HTMLElement>(null);
  const firstRender = useRef(true);

  const busy = btn !== 'idle' || provider !== null;
  const copy = COPY[mode];

  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    cardRef.current?.querySelector<HTMLInputElement>('input')?.focus();
  }, [mode]);

  const set = (name: FieldName, value: string) => {
    setValues((v) => ({ ...v, [name]: value }));
    if (errors[name]) setErrors((e) => ({ ...e, [name]: undefined }));
    if (formError) setFormError(null);
  };

  const go = (next: Mode, message: string | null = null) => {
    setMode(next);
    setErrors({});
    setFormError(null);
    setInfo(message);
  };

  const succeed = async (profile: AuthProfile, email?: string) => {
    await completeSignIn(profile, email);
    window.setTimeout(enterApp, reduced ? 300 : 900);
  };

  const fail = (message: string) => {
    setFormError(message);
    setShake((n) => n + 1);
  };

  const validate = (): boolean => {
    const next: Partial<Record<FieldName, string>> = {};
    const email = values.email.trim();
    const needs = {
      email: mode === 'signin' || mode === 'signup' || mode === 'forgot',
      password: mode === 'signin' || mode === 'signup',
      code: mode === 'code' || mode === 'reset',
      newPassword: mode === 'reset',
    };
    if (needs.email) {
      if (!email) next.email = 'Enter your email.';
      else if (!EMAIL_RE.test(email)) next.email = 'That email doesn’t look right. Check for a missing @ or dot.';
    }
    if (needs.password) {
      if (!values.password) next.password = 'Enter your password.';
      else if (mode === 'signup' && values.password.length < 8) next.password = 'Use at least 8 characters.';
    }
    if (needs.code && !/^\d{6}$/.test(values.code.trim())) next.code = 'Enter the 6 digits from the email.';
    if (needs.newPassword && values.newPassword.length < 8) next.newPassword = 'Use at least 8 characters.';
    setErrors(next);
    const first = (Object.keys(next) as FieldName[])[0];
    if (first) {
      setShake((n) => n + 1);
      cardRef.current?.querySelector<HTMLInputElement>(`#sl-${first}`)?.focus();
      return false;
    }
    return true;
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !validate()) return;
    const email = values.email.trim();
    setBtn('loading');
    setFormError(null);
    try {
      if (mode === 'forgot') {
        await sendResetCode(email);
        setBtn('idle');
        go('reset', 'Code sent. It can take a minute to arrive.');
        return;
      }
      const profile =
        mode === 'signin' ? await signInWithEmail(email, values.password)
          : mode === 'signup' ? await signUpWithEmail(email, values.password)
            : mode === 'code' ? await confirmEmailCode(email, values.code.trim())
              : await resetPassword(email, values.code.trim(), values.newPassword);
      setBtn('success');
      await succeed(profile, email);
    } catch (error) {
      setBtn('idle');
      if (error instanceof NeedsEmailCode) {
        go('code', mode === 'signin' ? 'Your email is not confirmed yet. We sent a new code.' : null);
        return;
      }
      fail(error instanceof Error ? error.message : String(error));
    }
  };

  const onProvider = async (id: ProviderId) => {
    if (busy) return;
    setProvider({ id, state: 'loading' });
    setFormError(null);
    try {
      const profile = await signInWithProvider(id);
      setProvider({ id, state: 'success' });
      await succeed(profile);
    } catch (error) {
      setProvider(null);
      if (!(error instanceof SignInCancelled)) fail(error instanceof Error ? error.message : String(error));
    }
  };

  const resend = async () => {
    try {
      if (mode === 'reset') await sendResetCode(values.email.trim());
      else await resendEmailCode(values.email.trim());
      setInfo('A new code is on its way.');
    } catch (error) {
      fail(error instanceof Error ? error.message : String(error));
    }
  };

  const showSso = mode === 'signin' || mode === 'signup';

  return (
    <section ref={cardRef} className="sl-card" aria-labelledby="sl-card-title">
      <h2 id="sl-card-title" className="sl-card-title">{copy.title}</h2>
      <p className="sl-sub">{copy.sub(values.email.trim())}</p>
      {info && <p className="sl-info" role="status">{info}</p>}

      <form onSubmit={(e) => void onSubmit(e)} noValidate>
        {(mode === 'signin' || mode === 'signup' || mode === 'forgot') && (
          <Field name="email" label="Email" type="email" autoComplete="email" placeholder="you@company.com"
            value={values.email} error={errors.email} shake={shake} onChange={set} disabled={busy} />
        )}
        {(mode === 'signin' || mode === 'signup') && (
          <Field name="password" label="Password" type="password" placeholder={mode === 'signup' ? 'At least 8 characters' : 'Your password'}
            autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
            value={values.password} error={errors.password} shake={shake} onChange={set} disabled={busy}
            aside={mode === 'signin' ? <button type="button" className="sl-link-sm" onClick={() => go('forgot')} disabled={busy}>Forgot password?</button> : undefined} />
        )}
        {(mode === 'code' || mode === 'reset') && (
          <Field name="code" label="6-digit code" type="text" inputMode="numeric" autoComplete="one-time-code" placeholder="123456"
            value={values.code} error={errors.code} shake={shake} onChange={(n, v) => set(n, v.replace(/\D/g, '').slice(0, 6))} disabled={busy} mono />
        )}
        {mode === 'reset' && (
          <Field name="newPassword" label="New password" type="password" autoComplete="new-password" placeholder="At least 8 characters"
            value={values.newPassword} error={errors.newPassword} shake={shake} onChange={set} disabled={busy} />
        )}

        <button type="submit" className={`sl-primary ${btn}`} disabled={busy} aria-busy={btn === 'loading'} data-testid="login-submit">
          <StateIcon />
          <span>{btn === 'loading' ? copy.busy : btn === 'success' ? 'Signed in' : copy.button}</span>
        </button>
      </form>

      {formError && (
        <p key={shake} role="alert" className="sl-form-error" data-testid="login-error">{formError}</p>
      )}

      {(mode === 'code' || mode === 'reset') && (
        <div className="sl-row-links">
          <button type="button" className="sl-link" onClick={() => void resend()} disabled={busy}>Send a new code</button>
          <button type="button" className="sl-link" onClick={() => go(mode === 'code' ? 'signup' : 'signin')} disabled={busy}>
            {mode === 'code' ? 'Use a different email' : 'Back to sign in'}
          </button>
        </div>
      )}
      {mode === 'forgot' && (
        <div className="sl-row-links">
          <button type="button" className="sl-link" onClick={() => go('signin')} disabled={busy}>Back to sign in</button>
        </div>
      )}

      {showSso && (
        <>
          <div className="sl-divider" role="separator"><span>or</span></div>
          <div className="sl-sso" role="group" aria-label="Continue with">
            {PROVIDER_ORDER.map((id) => {
              const state = provider?.id === id ? provider.state : 'idle';
              return (
                <button key={id} type="button" className={state} disabled={busy && provider?.id !== id}
                  aria-busy={state === 'loading'} onClick={() => void onProvider(id)} data-testid={`login-${id}`}>
                  <span className="sl-ico">{state === 'idle' ? <ProviderIcon provider={id} /> : <StateIcon />}</span>
                  <span className="sl-sso-label">
                    {state === 'loading' ? `Opening ${METHOD_LABEL[id]}…` : state === 'success' ? `Signed in with ${METHOD_LABEL[id]}` : `Continue with ${METHOD_LABEL[id]}`}
                  </span>
                  {lastMethod === id && state === 'idle' && <span className="sl-badge">Last used</span>}
                </button>
              );
            })}
          </div>
          <p className="sl-switch">
            {mode === 'signin' ? 'New to Bhramastra?' : 'Already have an account?'}{' '}
            <button type="button" className="sl-link" onClick={() => go(mode === 'signin' ? 'signup' : 'signin')} disabled={busy} data-testid="login-switch">
              {mode === 'signin' ? 'Create account' : 'Sign in'}
            </button>
          </p>
          <button type="button" className="sl-guest" onClick={() => void continueAsGuest()} disabled={busy} data-testid="login-guest">
            Continue without account
          </button>
        </>
      )}
    </section>
  );
}

interface FieldProps {
  name: FieldName;
  label: string;
  type: 'email' | 'password' | 'text';
  value: string;
  error?: string;
  shake: number;
  onChange: (name: FieldName, value: string) => void;
  autoComplete: string;
  placeholder: string;
  disabled: boolean;
  inputMode?: 'numeric';
  aside?: ReactNode;
  mono?: boolean;
}

function Field({ name, label, type, value, error, shake, onChange, autoComplete, placeholder, disabled, inputMode, aside, mono }: FieldProps) {
  const [reveal, setReveal] = useState(false);
  const id = `sl-${name}`;
  const isPassword = type === 'password';
  return (
    <div className={`sl-field${error ? ' invalid' : ''}`}>
      <div className="sl-label-row">
        <label htmlFor={id}>{label}</label>
        {aside}
      </div>
      <div key={error ? shake : 'ok'} className={`sl-input-wrap${error ? ' shake' : ''}`}>
        <input
          id={id}
          type={isPassword && reveal ? 'text' : type}
          value={value}
          onChange={(e) => onChange(name, e.target.value)}
          autoComplete={autoComplete}
          placeholder={placeholder}
          inputMode={inputMode}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-err` : undefined}
          className={`${isPassword ? 'has-eye' : ''}${mono ? ' mono' : ''}`}
          data-testid={`login-${name}`}
        />
        {isPassword && (
          <button type="button" className="sl-eye" aria-label={reveal ? 'Hide password' : 'Show password'} aria-pressed={reveal} onClick={() => setReveal((r) => !r)}>
            {reveal ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
          </button>
        )}
      </div>
      {error && <p id={`${id}-err`} className="sl-err">{error}</p>}
    </div>
  );
}

/** A spinner that turns into a tick when its button gets the `success` class. */
function StateIcon() {
  return (
    <svg className="sl-state-icon" viewBox="0 0 24 24" aria-hidden="true">
      <circle className="ring" cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" pathLength={100} />
      <path className="tick" d="M7.5 12.5l3 3 6-6.5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" pathLength={100} />
    </svg>
  );
}
