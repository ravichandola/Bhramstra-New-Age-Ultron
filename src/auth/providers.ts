import type { AuthError, User } from '@supabase/supabase-js';
import { supabase } from '../backend/supabase';
import type { AuthProfile, ProviderId, SignInMethod } from './types';

/**
 * Sign-in through Supabase Auth. Provider secrets live in Supabase; the extension only opens Chrome's
 * sign-in window and trades the code it gets back for a session (PKCE).
 */

export const PROVIDER_ORDER: ProviderId[] = ['google', 'microsoft', 'github'];

export const METHOD_LABEL: Record<SignInMethod, string> = {
  google: 'Google',
  microsoft: 'Microsoft',
  github: 'GitHub',
  email: 'email',
};

const SUPABASE_PROVIDER = { google: 'google', microsoft: 'azure', github: 'github' } as const;
const SCOPES: Partial<Record<ProviderId, string>> = { microsoft: 'openid profile email' };

/** The person closed the sign-in window. Not an error worth showing. */
export class SignInCancelled extends Error {
  constructor() {
    super('Sign-in was closed');
  }
}

/** An earlier sign-in window is still open (Chrome allows one at a time). */
export class SignInBusy extends Error {
  constructor() {
    super('A sign-in window is already open, maybe behind this one. Close it, then try again.');
  }
}

/** The account exists but its email is not confirmed yet: ask for the code. */
export class NeedsEmailCode extends Error {
  constructor(public email: string) {
    super('Enter the code we sent to your email.');
  }
}

export async function signInWithProvider(provider: ProviderId): Promise<AuthProfile> {
  const sb = supabase();
  const { data, error } = await sb.auth.signInWithOAuth({
    provider: SUPABASE_PROVIDER[provider],
    options: {
      redirectTo: chrome.identity.getRedirectURL(),
      skipBrowserRedirect: true,
      scopes: SCOPES[provider],
      queryParams: provider === 'github' ? undefined : { prompt: 'select_account' },
    },
  });
  if (error || !data.url) throw friendly(error, `${METHOD_LABEL[provider]} sign-in could not start.`);

  const back = await openAuthWindow(data.url).catch(async (error: unknown) => {
    throw error instanceof SignInCancelled || error instanceof SignInBusy ? error : await explainStartFailure(provider, data.url, error);
  });
  const params = new URLSearchParams(back.hash.length > 1 ? back.hash.slice(1) : back.search);
  const failure = params.get('error_description') ?? params.get('error');
  if (failure) {
    if (/access_denied|cancel/i.test(failure)) throw new SignInCancelled();
    throw new Error(failure.replace(/\+/g, ' '));
  }
  const code = back.searchParams.get('code');
  if (!code) throw new Error(`${METHOD_LABEL[provider]} did not finish signing you in. Try again.`);

  const session = await sb.auth.exchangeCodeForSession(code);
  if (session.error || !session.data.user) throw friendly(session.error, 'Sign-in failed. Try again.');
  return profileFromUser(session.data.user);
}

export async function signInWithEmail(email: string, password: string): Promise<AuthProfile> {
  const { data, error } = await supabase().auth.signInWithPassword({ email, password });
  if (error?.code === 'email_not_confirmed') {
    await supabase().auth.resend({ type: 'signup', email }).catch(() => undefined);
    throw new NeedsEmailCode(email);
  }
  if (error || !data.user) throw friendly(error, 'Sign-in failed. Try again.');
  return profileFromUser(data.user);
}

/** Creates the account. Returns the profile when no confirmation is needed, else asks for the emailed code. */
export async function signUpWithEmail(email: string, password: string): Promise<AuthProfile> {
  const { data, error } = await supabase().auth.signUp({ email, password });
  if (error) throw friendly(error, 'Could not create the account.');
  if (data.session && data.user) return profileFromUser(data.user);
  throw new NeedsEmailCode(email);
}

export async function confirmEmailCode(email: string, code: string): Promise<AuthProfile> {
  const { data, error } = await supabase().auth.verifyOtp({ email, token: code, type: 'signup' });
  if (error || !data.user) throw friendly(error, 'That code did not work.');
  return profileFromUser(data.user);
}

export async function resendEmailCode(email: string): Promise<void> {
  const { error } = await supabase().auth.resend({ type: 'signup', email });
  if (error) throw friendly(error, 'Could not send a new code.');
}

export async function sendResetCode(email: string): Promise<void> {
  const { error } = await supabase().auth.resetPasswordForEmail(email);
  if (error) throw friendly(error, 'Could not send the code.');
}

export async function resetPassword(email: string, code: string, password: string): Promise<AuthProfile> {
  const sb = supabase();
  const verified = await sb.auth.verifyOtp({ email, token: code, type: 'recovery' });
  if (verified.error || !verified.data.user) throw friendly(verified.error, 'That code did not work.');
  const updated = await sb.auth.updateUser({ password });
  if (updated.error || !updated.data.user) throw friendly(updated.error, 'Could not set the new password.');
  return profileFromUser(updated.data.user);
}

export async function currentProfile(): Promise<AuthProfile | null> {
  const { data } = await supabase().auth.getSession();
  return data.session?.user ? profileFromUser(data.session.user) : null;
}

export async function signOutEverywhere(): Promise<void> {
  // Local scope: signs this browser out even when offline.
  await supabase().auth.signOut({ scope: 'local' });
}

export function onAuthChange(listener: (profile: AuthProfile | null) => void): () => void {
  const { data } = supabase().auth.onAuthStateChange((_event, session) => {
    listener(session?.user ? profileFromUser(session.user) : null);
  });
  return () => data.subscription.unsubscribe();
}

export function profileFromUser(user: User): AuthProfile {
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  const text = (key: string) => (typeof meta[key] === 'string' && (meta[key] as string).trim()) || undefined;
  const provider = String(user.app_metadata?.provider ?? 'email');
  const method: SignInMethod = provider === 'azure' ? 'microsoft' : provider === 'google' || provider === 'github' ? provider : 'email';
  const email = user.email ?? undefined;
  return {
    id: user.id,
    method,
    name: text('full_name') ?? text('name') ?? text('user_name') ?? email?.split('@')[0] ?? 'Tester',
    email,
    avatarUrl: text('avatar_url') ?? text('picture'),
  };
}

async function openAuthWindow(url: string): Promise<URL> {
  try {
    const result = await chrome.identity.launchWebAuthFlow({ url, interactive: true });
    if (!result) throw new SignInCancelled();
    return new URL(result);
  } catch (error) {
    if (error instanceof SignInCancelled) throw error;
    const message = error instanceof Error ? error.message : String(error);
    if (/did not approve|cancel|closed/i.test(message)) throw new SignInCancelled();
    if (/only one web auth flow/i.test(message)) {
      throw new SignInBusy();
    }
    throw new Error(message);
  }
}

/**
 * Chrome only says "Authorization page could not be loaded". Ask Supabase what went wrong, so the person
 * (often the one who set it up) knows what to fix.
 */
async function explainStartFailure(provider: ProviderId, url: string, error: unknown): Promise<Error> {
  const label = METHOD_LABEL[provider];
  try {
    const response = await fetch(url, { redirect: 'manual' });
    if (response.status >= 400) {
      const body = (await response.json().catch(() => null)) as { msg?: string } | null;
      if (/not enabled/i.test(body?.msg ?? '')) {
        return new Error(`${label} sign-in is switched off. Turn it on in Supabase → Authentication → Sign In / Providers.`);
      }
      if (body?.msg) return new Error(`${label} sign-in could not start: ${body.msg}`);
    }
  } catch {
    return new Error('No connection to the sign-in server. Check your internet.');
  }
  const message = error instanceof Error ? error.message : String(error);
  if (/could not be loaded/i.test(message)) {
    // The window stopped on a page it could not load: a provider error, or Supabase sending the person to its Site URL.
    return new Error(
      `${label} sign-in stopped before it finished. The reason is in Supabase → Logs → Auth. ` +
        `Also check that ${chrome.identity.getRedirectURL()}** is in Authentication → URL Configuration → Redirect URLs.`
    );
  }
  return new Error(message);
}

/** Supabase messages, in the words a tester would use. */
function friendly(error: AuthError | null, fallback: string): Error {
  if (!error) return new Error(fallback);
  switch (error.code) {
    case 'invalid_credentials':
      return new Error('Email or password is wrong.');
    case 'user_already_exists':
    case 'email_exists':
      return new Error('An account with this email already exists. Sign in instead.');
    case 'weak_password':
      return new Error('Choose a longer password: at least 8 characters.');
    case 'otp_expired':
      return new Error('That code has expired or is wrong. Ask for a new one.');
    case 'over_email_send_rate_limit':
    case 'over_request_rate_limit':
      return new Error('Too many tries. Wait a minute and try again.');
    case 'provider_disabled':
    case 'email_provider_disabled':
      return new Error('This sign-in method is switched off for this workspace.');
  }
  if (/fetch|network/i.test(error.message)) return new Error('No connection to the sign-in server. Check your internet.');
  return new Error(error.message || fallback);
}
