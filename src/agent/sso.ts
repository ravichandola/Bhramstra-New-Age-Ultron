import type { AgentSecrets } from './types';

/**
 * Single sign-on through a well-known identity provider. The tester picks one; the run then treats that provider's
 * sign-in pages as part of the site under test, so the agent can complete the login there and come back.
 * Only code-based MFA being switched off for the test account is supported: the agent never handles a second factor.
 */
export const SSO_PROVIDERS = ['microsoft', 'github', 'google'] as const;
export type SsoProvider = (typeof SSO_PROVIDERS)[number];

export const SSO_LABEL: Record<SsoProvider, string> = {
  microsoft: 'Microsoft',
  github: 'GitHub',
  google: 'Google',
};

const ORIGINS: Record<SsoProvider, string[]> = {
  microsoft: [
    'https://login.microsoftonline.com',
    'https://login.microsoft.com',
    'https://login.live.com',
    'https://account.live.com',
  ],
  github: ['https://github.com'],
  google: ['https://accounts.google.com'],
};

/** The only origins besides the app's own that the run may visit for this provider. */
export function ssoOrigins(provider: SsoProvider): string[] {
  return ORIGINS[provider];
}

/** What the model is told about the provider's sign-in pages. Placeholders only, never a credential. */
export function ssoGuidance(provider: SsoProvider, secrets?: AgentSecrets): string {
  const label = SSO_LABEL[provider];
  const hasLogin = Boolean(secrets?.username && secrets?.password);
  const steps: Record<SsoProvider, string> = {
    microsoft:
      'Enter {{username}}, click Next, enter {{password}}, click Sign in. If asked "Stay signed in?", choose No.',
    github:
      'Enter {{username}} in "Username or email address" and {{password}} in "Password", then click Sign in. If GitHub asks to "Authorize" the app, that is expected: allow it.',
    google:
      'Enter {{username}}, click Next, enter {{password}}, click Next. If a "Not now" / "Skip" offer for passkeys or recovery info appears, skip it.',
  };
  return [
    `SIGN-IN: this app uses ${label} single sign-on.`,
    hasLogin
      ? `Start by clicking the "Sign in with ${label}" (or similar) control. On the ${label} page: ${steps[provider]}`
      : `No credentials were given, so do not try to sign in: report it once and test what you can.`,
    `${label} pages are part of the test only while signing in. Two-step verification is switched off for this account, so you should never see a code prompt. If you do (a code, an approval request, a passkey or a CAPTCHA), do not guess: report_bug once titled "Sign-in needs a second factor", then finish with done.`,
    `Never type {{password}} anywhere except the ${label} password field.`,
  ].join(' ');
}
