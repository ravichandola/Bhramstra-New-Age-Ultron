import { timingSafeEqual } from 'node:crypto';

/**
 * Checks every request to the local test runner must pass (docs/plans/2026-12-16-functional-tests-console.md,
 * Security). Pure: headers in, a refusal or null out.
 */

export type Headers = Record<string, string | string[] | undefined>;
export interface Refusal {
  status: number;
  error: string;
}

export const TOKEN_HEADER = 'x-bhramastra-functional';

const LOCAL_NAMES = ['localhost', '127.0.0.1', '[::1]'];

const one = (value: string | string[] | undefined): string | undefined => (Array.isArray(value) ? value[0] : value);

/** The Host header names this computer on the dev server's port. Anything else may be DNS rebinding. */
export function isLocalHost(host: string | undefined, port: number): boolean {
  return !!host && LOCAL_NAMES.some((name) => host === `${name}:${port}`);
}

/** Vite's `server.host`: the runner stays off when the dev server listens on the network. */
export function hostOptionIsLocal(host: string | boolean | undefined): boolean {
  return host === undefined || host === false || host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

/** An Origin header, when the browser sends one, must be the dev server itself. */
export function originAllowed(origin: string | undefined, host: string): boolean {
  return origin === undefined || origin === `http://${host}`;
}

/** A request another site started (cross-site) or another localhost port started (same-site) is refused. */
export function fetchSiteAllowed(site: string | undefined): boolean {
  return site === undefined || site === 'same-origin' || site === 'none';
}

/** Compares the token in constant time. */
export function tokenMatches(given: string | undefined, expected: string): boolean {
  if (!given || !expected) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function checkBrowser(headers: Headers, port: number): Refusal | null {
  const host = one(headers.host);
  if (!isLocalHost(host, port)) return { status: 403, error: 'Open the console at localhost to run tests.' };
  if (!originAllowed(one(headers.origin), host!)) return { status: 403, error: 'Requests from other sites are refused.' };
  if (!fetchSiteAllowed(one(headers['sec-fetch-site']))) return { status: 403, error: 'Requests from other sites are refused.' };
  return null;
}

/** For the API: a local Host, no other site, and the token. A POST must also be JSON. */
export function checkApiRequest(method: string, headers: Headers, port: number, token: string): Refusal | null {
  const refused = checkBrowser(headers, port);
  if (refused) return refused;
  if (!tokenMatches(one(headers[TOKEN_HEADER]), token)) {
    return { status: 403, error: 'The dev server restarted. Reload this page.' };
  }
  if (method === 'POST' && !/^application\/json\b/i.test(one(headers['content-type']) ?? '')) {
    return { status: 415, error: 'Send JSON.' };
  }
  return null;
}

/** For report files, opened by a link and so without the token header: a local Host and no other site. */
export function checkReportRequest(method: string, headers: Headers, port: number): Refusal | null {
  if (method !== 'GET' && method !== 'HEAD') return { status: 405, error: 'Reports are read only.' };
  return checkBrowser(headers, port);
}
