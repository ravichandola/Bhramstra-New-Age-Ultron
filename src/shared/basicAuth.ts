/**
 * HTTP basic authentication: the browser's own sign-in dialog. It is not part of the page, so the recorder
 * cannot see it; the background notes that the server asked, and the export signs in through Playwright's
 * `httpCredentials` with a user and password given at run time. The password is never recorded or stored.
 */
export const BASIC_AUTH_LABEL = 'Sign in with browser dialog';

export function isBasicAuthStep(action: { label: string }): boolean {
  return action.label === BASIC_AUTH_LABEL;
}

/** The Playwright config for a run that meets the dialog, or nothing when the recording never did. */
export function basicAuthLines(actions: readonly { label: string }[]): string[] {
  if (!actions.some(isBasicAuthStep)) return [];
  return [
    '// The app asked for a browser sign-in dialog (HTTP basic auth). Give the login when you run; it is never saved in this file.',
    '//   BASIC_AUTH_USER=<user> BASIC_AUTH_PASS=<password> npx playwright test',
    '// Sent only to the app\'s own origin, never to another site the run visits.',
    'test.use({ httpCredentials: process.env.BASIC_AUTH_USER ? { username: process.env.BASIC_AUTH_USER, password: process.env.BASIC_AUTH_PASS ?? \'\', origin: new URL(BASE_URL).origin } : undefined });',
    '',
  ];
}

/** The origin a challenge came from, for noting it once per origin; null for a proxy or an unreadable address. */
export function basicAuthOrigin(details: { isProxy?: boolean; url: string; scheme?: string }): string | null {
  if (details.isProxy) return null;
  if (details.scheme && !/^basic$/i.test(details.scheme)) return null;
  try {
    return new URL(details.url).origin;
  } catch {
    return null;
  }
}

/**
 * The origin to note for a challenge, or null: not recording, another tab, a proxy, another site, or already noted
 * (by this worker's own set, which closes the gap while storage is still being written, or by the stored list).
 */
export function basicAuthToNote(
  binding: { status: string; allowedOrigin: string; followOrigins?: string[]; authOrigins?: string[] },
  details: { isProxy?: boolean; url: string; scheme?: string },
  inSession: boolean,
  noted: Set<string>
): string | null {
  if (binding.status !== 'recording' || !inSession) return null;
  const origin = basicAuthOrigin(details);
  if (!origin || (origin !== binding.allowedOrigin && !(binding.followOrigins ?? []).includes(origin))) return null;
  if (noted.has(origin) || (binding.authOrigins ?? []).includes(origin)) return null;
  noted.add(origin);
  return origin;
}
