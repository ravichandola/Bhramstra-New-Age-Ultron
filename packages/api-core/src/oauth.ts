import { parseHttpUrl, type OAuthClientAuth, type OAuthGrant } from '@bhramastra/api-contracts';
import { isCredentialName } from './credentialNames.ts';

/**
 * The OAuth 2.0 protocol, as pure functions: PKCE, the authorization and token requests, and what comes back. It does
 * no network calls and holds no state, so the extension supplies `fetch`, storage and secrets around it.
 */

/** What the protocol needs from a request's saved settings, after `{{var}}` has been filled in. */
export interface OAuthSettings {
  grant: OAuthGrant;
  tokenUrl: string;
  authUrl: string;
  clientId: string;
  scopes: string;
  audience: string;
  clientAuth: OAuthClientAuth;
}

export const OAUTH_TOKEN_LIMITS = {
  /** An access or refresh token longer than this is refused. */
  tokenChars: 8192,
  /** `expires_in` is accepted from one second to one year. */
  maxExpiresInSeconds: 365 * 24 * 60 * 60,
  /** What is kept of a provider's `error_description`. */
  descriptionChars: 200,
} as const;

// ---- PKCE and state (RFC 7636) ----------------------------------------------------------------------------------

export function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** `code_challenge` for the S256 method: base64url(SHA-256(verifier)). */
export async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64Url(new Uint8Array(digest));
}

/** A new verifier (48 random bytes, 64 characters) and its S256 challenge. */
export async function createPkce(): Promise<{ verifier: string; challenge: string }> {
  const verifier = base64Url(crypto.getRandomValues(new Uint8Array(48)));
  return { verifier, challenge: await pkceChallenge(verifier) };
}

/** An unguessable value that ties a callback to the request that started it (32 random bytes). */
export function newState(): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(32)));
}

function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}

// ---- Addresses ------------------------------------------------------------------------------------------------

export type EndpointCheck = { ok: true } | { ok: false; reason: string };

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

function endpointProblem(value: string, label: string): string | undefined {
  const url = parseHttpUrl(value);
  if (!url) return `${label} must be an http or https address.`;
  if (url.protocol === 'http:' && !LOOPBACK.has(url.hostname)) return `${label} must use https (http is only allowed for localhost).`;
  if (url.username || url.password) return `${label} cannot contain a user name or password.`;
  if (url.hash) return `${label} cannot contain a fragment.`;
  for (const key of url.searchParams.keys()) {
    if (isCredentialName(key)) return `${label} cannot carry "${key}" in its query.`;
  }
  return undefined;
}

/**
 * Checks the token URL, and for authorization code the authorization URL, before anything is sent. https only (plain
 * http for localhost), no credentials in the address, no fragment, no credential-like query key.
 */
export function oauthEndpointsOk(settings: Pick<OAuthSettings, 'grant' | 'tokenUrl' | 'authUrl'>): EndpointCheck {
  const token = endpointProblem(settings.tokenUrl, 'The token URL');
  if (token) return { ok: false, reason: token };
  if (settings.grant === 'authorization_code') {
    const auth = endpointProblem(settings.authUrl, 'The authorization URL');
    if (auth) return { ok: false, reason: auth };
  }
  return { ok: true };
}

// ---- Authorization request (RFC 6749 §4.1.1 with PKCE) --------------------------------------------------------------

export function buildAuthorizeUrl(
  settings: Pick<OAuthSettings, 'authUrl' | 'clientId' | 'scopes' | 'audience'>,
  input: { redirectUri: string; state: string; challenge: string },
): string {
  const url = new URL(settings.authUrl);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', settings.clientId);
  url.searchParams.set('redirect_uri', input.redirectUri);
  url.searchParams.set('state', input.state);
  url.searchParams.set('code_challenge', input.challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  if (settings.scopes) url.searchParams.set('scope', settings.scopes);
  if (settings.audience) url.searchParams.set('audience', settings.audience);
  return url.toString();
}

export type CallbackResult =
  | { ok: true; code: string }
  | { ok: false; error: 'access_denied' | 'redirect_mismatch' | 'state_mismatch' | 'missing_code' | 'provider_error' };

/**
 * Reads the address the provider redirected to. It must start with the redirect URI that was sent (so a different
 * address, or a longer path on the same host, is refused) and carry the same `state`.
 */
export function parseCallback(redirectUrl: string, expected: { redirectUri: string; state: string }): CallbackResult {
  const prefix = expected.redirectUri;
  if (!redirectUrl.startsWith(prefix) || !['', '?', '#'].includes(redirectUrl.charAt(prefix.length))) {
    return { ok: false, error: 'redirect_mismatch' };
  }
  let url: URL;
  try {
    url = new URL(redirectUrl);
  } catch {
    return { ok: false, error: 'redirect_mismatch' };
  }
  const query = url.searchParams;
  const state = query.get('state');
  if (state === null || !sameText(state, expected.state)) return { ok: false, error: 'state_mismatch' };
  const error = query.get('error');
  if (error !== null) return { ok: false, error: error === 'access_denied' ? 'access_denied' : 'provider_error' };
  const code = query.get('code');
  if (!code) return { ok: false, error: 'missing_code' };
  return { ok: true, code };
}

// ---- Token request (RFC 6749 §4.1.3, §4.4.2, §6) -------------------------------------------------------------------

/** `application/x-www-form-urlencoded` encoding of one value, as RFC 6749 Appendix B asks (space becomes +). */
function formEncode(value: string): string {
  return encodeURIComponent(value).replace(/%20/g, '+').replace(/[!'()~]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

function basicCredentials(id: string, secret: string): string {
  const bytes = new TextEncoder().encode(`${formEncode(id)}:${formEncode(secret)}`);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `Basic ${btoa(binary)}`;
}

export type TokenRequestInput =
  | { kind: 'client_credentials' }
  | { kind: 'authorization_code'; code: string; verifier: string; redirectUri: string }
  | { kind: 'password'; username: string; password: string }
  | { kind: 'refresh_token'; refreshToken: string };

export interface TokenRequest {
  headers: Record<string, string>;
  /** The form body. It holds secrets, so it is never logged. */
  body: string;
}

/**
 * The POST for one of the four token calls. `clientSecret` is the value the extension resolved for the token URL's
 * origin, or undefined for a public client (which then sends only its client id).
 */
export function buildTokenRequest(settings: OAuthSettings, input: TokenRequestInput, clientSecret: string | undefined): TokenRequest {
  const form = new URLSearchParams();
  const headers: Record<string, string> = {
    'Content-Type': 'application/x-www-form-urlencoded',
    Accept: 'application/json',
  };
  if (input.kind === 'client_credentials') {
    form.set('grant_type', 'client_credentials');
    if (settings.scopes) form.set('scope', settings.scopes);
    if (settings.audience) form.set('audience', settings.audience);
  } else if (input.kind === 'password') {
    // RFC 6749 §4.3. RFC 9700 discourages this grant; the person types these once and they are never kept.
    form.set('grant_type', 'password');
    form.set('username', input.username);
    form.set('password', input.password);
    if (settings.scopes) form.set('scope', settings.scopes);
    if (settings.audience) form.set('audience', settings.audience);
  } else if (input.kind === 'authorization_code') {
    form.set('grant_type', 'authorization_code');
    form.set('code', input.code);
    form.set('redirect_uri', input.redirectUri);
    form.set('code_verifier', input.verifier);
  } else {
    form.set('grant_type', 'refresh_token');
    form.set('refresh_token', input.refreshToken);
  }
  if (clientSecret === undefined) {
    form.set('client_id', settings.clientId);
  } else if (settings.clientAuth === 'basic') {
    headers.Authorization = basicCredentials(settings.clientId, clientSecret);
  } else {
    form.set('client_id', settings.clientId);
    form.set('client_secret', clientSecret);
  }
  return { headers, body: form.toString() };
}

// ---- Token response (RFC 6749 §5) --------------------------------------------------------------------------------

export interface TokenSet {
  accessToken: string;
  refreshToken?: string;
  /** Lifetime in seconds from `expires_in`, when the provider said. */
  expiresInSeconds?: number;
  scope?: string;
}

const TOKEN_ERRORS = new Set([
  'invalid_request', 'invalid_client', 'invalid_grant', 'unauthorized_client', 'unsupported_grant_type',
  'invalid_scope', 'access_denied', 'server_error', 'temporarily_unavailable',
]);

export type TokenResponseResult =
  | { ok: true; tokens: TokenSet }
  | { ok: false; error: string; description?: string };

const BEARER_TOKEN = /^[A-Za-z0-9\-._~+/]+=*$/;
const PRINTABLE = /^[\x21-\x7e]+$/;

/** Removes each secret from the text, then keeps printable characters only, cut to the description limit. */
function safeDescription(text: string, secrets: readonly string[]): string | undefined {
  let masked = text;
  for (const secret of secrets) if (secret.length >= 4) masked = masked.split(secret).join('***');
  const cleaned = masked.replace(/[^\x20-\x7e]/g, '').trim().slice(0, OAUTH_TOKEN_LIMITS.descriptionChars);
  return cleaned || undefined;
}

/**
 * Reads a token endpoint's answer. Anything that is not exactly a Bearer token response, or an RFC 6749 error, is
 * `invalid_response`. `secrets` are masked out of the description that may be shown to a person.
 */
export function parseTokenResponse(status: number, text: string, secrets: readonly string[] = []): TokenResponseResult {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, error: 'invalid_response' };
  }
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return { ok: false, error: 'invalid_response' };
  const body = json as Record<string, unknown>;

  if (status < 200 || status >= 300 || typeof body.error === 'string') {
    const error = typeof body.error === 'string' && TOKEN_ERRORS.has(body.error) ? body.error : 'invalid_response';
    const description = typeof body.error_description === 'string' ? safeDescription(body.error_description, secrets) : undefined;
    return description ? { ok: false, error, description } : { ok: false, error };
  }

  const { access_token: access, refresh_token: refresh, token_type: type, expires_in: expires, scope } = body;
  if (typeof access !== 'string' || access.length > OAUTH_TOKEN_LIMITS.tokenChars || !BEARER_TOKEN.test(access)) {
    return { ok: false, error: 'invalid_response' };
  }
  if (typeof type !== 'string' || type.toLowerCase() !== 'bearer') return { ok: false, error: 'invalid_response' };

  const tokens: TokenSet = { accessToken: access };
  if (refresh !== undefined && refresh !== null) {
    if (typeof refresh !== 'string' || refresh.length > OAUTH_TOKEN_LIMITS.tokenChars || !PRINTABLE.test(refresh)) {
      return { ok: false, error: 'invalid_response' };
    }
    tokens.refreshToken = refresh;
  }
  if (expires !== undefined && expires !== null) {
    if (typeof expires !== 'number' || !Number.isFinite(expires) || expires < 1 || expires > OAUTH_TOKEN_LIMITS.maxExpiresInSeconds) {
      return { ok: false, error: 'invalid_response' };
    }
    tokens.expiresInSeconds = Math.floor(expires);
  }
  if (typeof scope === 'string') {
    // Only well-formed scope names, and never one that holds a value we sent: the Console shows this text.
    tokens.scope = scope.split(/\s+/)
      .filter((name) => /^[\x21\x23-\x5b\x5d-\x7e]+$/.test(name) && !secrets.some((value) => value !== '' && name.includes(value)))
      .join(' ').slice(0, 1024);
  }
  return { ok: true, tokens };
}

// ---- Keeping tokens ----------------------------------------------------------------------------------------------

/**
 * A token belongs to the settings it was obtained with. Two requests with the same grant, URLs, client id, scopes
 * (in any order) and audience share a token; any difference means a different one.
 */
export function settingsKey(settings: OAuthSettings): string {
  const scopes = [...new Set(settings.scopes.split(' ').filter(Boolean))].sort().join(' ');
  return JSON.stringify([settings.grant, settings.tokenUrl, settings.authUrl, settings.clientId, scopes, settings.audience]);
}

/**
 * When a token stops being used: its expiry minus a margin of 60 seconds or 10% of its lifetime, whichever is less.
 * `null` means the provider gave no lifetime, so it is used until the API answers 401.
 */
export function usableUntil(obtainedAtMs: number, expiresInSeconds: number | undefined): number | null {
  if (expiresInSeconds === undefined) return null;
  const lifetime = expiresInSeconds * 1000;
  return obtainedAtMs + lifetime - Math.min(60_000, lifetime * 0.1);
}
