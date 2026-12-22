import {
  compiledRequestSchema,
  httpHeaderNameSchema,
  httpHeaderValueSchema,
  type CompiledRequest,
  type SecretRef,
} from '@bhramastra/api-contracts';

export interface SecretResolver {
  resolve(ref: Readonly<SecretRef>, signal: AbortSignal): Promise<string | undefined>;
}

/** Runner-local request. Its URL or headers can contain credentials. */
export type TransportRequest = Omit<CompiledRequest, 'auth'>;

export type AuthDiagnostic =
  | { code: 'invalid_request' | 'invalid_auth' | 'auth_conflict' | 'invalid_secret' | 'secret_lookup_failed' | 'cancelled' }
  | { code: 'missing_secret'; name: string }
  // OAuth 2.0: no token yet (authorization code needs Get token), the token address is not approved, the token
  // endpoint could not be reached, or it refused (`name` is the RFC 6749 error, never a description or a value).
  | { code: 'oauth_token_required' | 'oauth_not_approved' | 'oauth_token_unreachable' }
  | { code: 'oauth_token_failed'; name: string };

export type OAuth2Values = Extract<CompiledRequest['auth'], { type: 'oauth2' }>['values'];

export type TokenResult =
  | {
    ok: true;
    token: string;
    /** True when this call got the token from the provider's server, false when it came from the cache. */
    fresh: boolean;
    /** Every secret this call handled (access token, refresh token), for masking the response. */
    redact: readonly string[];
  }
  | { ok: false; error: AuthDiagnostic };

/**
 * Gives the runner an access token for OAuth 2.0 settings. The extension implements it with its token store and the
 * token endpoint; the runner never sees how. `renew` asks for a new token even if a cached one looks valid.
 */
export interface TokenProvider {
  accessToken(values: Readonly<OAuth2Values>, signal: AbortSignal, options: { renew: boolean }): Promise<TokenResult>;
}

export interface MaterializeOptions {
  tokens?: TokenProvider;
  renew?: boolean;
  /** Called immediately when a secret or token is obtained so the redactor masks it in all later output. */
  onSecret?: (value: string) => void;
}

export type AuthResult =
  | { ok: true; request: TransportRequest; token?: { fresh: boolean; redact: readonly string[] } }
  | { ok: false; error: AuthDiagnostic };

type SecretLookup =
  | { ok: true; value: string }
  | { ok: false; error: AuthDiagnostic };

interface AuthPlacement {
  ref: SecretRef;
  location: 'header' | 'query';
  name: string;
  format(secret: string): string | undefined;
}

const reservedHeaders = new Set([
  'connection', 'content-length', 'host', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
  'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade',
]);
const controls = /[\x00-\x1f\x7f]/;

function failure(code: Exclude<AuthDiagnostic['code'], 'missing_secret' | 'oauth_token_failed'>) {
  return { ok: false as const, error: { code } };
}

function basicValue(username: string, password: string): string | undefined {
  if (controls.test(password)) return;
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `Basic ${btoa(binary)}`;
}

function placementFor(auth: Exclude<CompiledRequest['auth'], { type: 'none' | 'profile' }>): AuthPlacement | undefined {
  switch (auth.type) {
    case 'api_key': {
      const { location, name, value: ref } = auth.values;
      if (!name.isWellFormed()) return;
      if (location === 'header' && (
        reservedHeaders.has(name.toLowerCase()) || !httpHeaderNameSchema.safeParse(name).success
      )) return;
      return {
        ref,
        location,
        name,
        format(secret) {
          if (!secret) return;
          if (location === 'header' && (
            secret !== secret.trim() || !httpHeaderValueSchema.safeParse(secret).success
          )) return;
          return secret;
        },
      };
    }
    case 'bearer':
      return {
        ref: auth.values.token,
        location: 'header',
        name: 'Authorization',
        format: (secret) => /^[A-Za-z0-9._~+/\-]+=*$/.test(secret) ? `Bearer ${secret}` : undefined,
      };
    case 'basic': {
      const { username, password } = auth.values;
      if (username.includes(':') || controls.test(username) || !username.isWellFormed()) return;
      return {
        ref: password,
        location: 'header',
        name: 'Authorization',
        format: (secret) => basicValue(username, secret),
      };
    }
  }
}

async function lookupSecret(ref: SecretRef, resolver: SecretResolver, signal: AbortSignal): Promise<SecretLookup> {
  // Capture the identifier before handing the reference to an adapter.
  const name = ref.secret;
  try {
    const value = await resolver.resolve(ref, signal);
    if (signal.aborted) return failure('cancelled');
    if (value === undefined) return { ok: false, error: { code: 'missing_secret', name } };
    return typeof value === 'string' ? { ok: true, value } : failure('invalid_secret');
  } catch {
    return failure(signal.aborted ? 'cancelled' : 'secret_lookup_failed');
  }
}

async function resolveUntilAborted(ref: SecretRef, resolver: SecretResolver, signal: AbortSignal): Promise<SecretLookup> {
  if (signal.aborted) return failure('cancelled');

  let onAbort: (() => void) | undefined;
  const cancellation = new Promise<SecretLookup>((resolve) => {
    onAbort = () => resolve(failure('cancelled'));
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    return await Promise.race([cancellation, lookupSecret(ref, resolver, signal)]);
  } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort);
  }
}

const BEARER_TOKEN = /^[A-Za-z0-9._~+/-]+=*$/;

async function materializeOAuth(
  request: TransportRequest, values: OAuth2Values, signal: AbortSignal, options: MaterializeOptions,
): Promise<AuthResult> {
  // Without a token provider nothing can be sent for OAuth 2.0, so it is refused rather than sent without a token.
  if (!options.tokens) return failure('invalid_auth');
  if (request.headers.some(([name]) => name.toLowerCase() === 'authorization')) return failure('auth_conflict');
  let result: TokenResult;
  try {
    result = await options.tokens.accessToken(values, signal, { renew: options.renew === true });
  } catch {
    return failure(signal.aborted ? 'cancelled' : 'secret_lookup_failed');
  }
  if (signal.aborted) return failure('cancelled');
  if (!result.ok) return result;
  options.onSecret?.(result.token);
  for (const secret of result.redact) options.onSecret?.(secret);
  if (!BEARER_TOKEN.test(result.token)) return failure('invalid_secret');
  request.headers.push(['Authorization', `Bearer ${result.token}`]);
  return { ok: true, request, token: { fresh: result.fresh, redact: result.redact } };
}

/** Materializes the selected auth after the runner has approved the compiled destination. */
export async function materializeAuth(
  input: CompiledRequest, resolver: SecretResolver, signal: AbortSignal, options: MaterializeOptions = {},
): Promise<AuthResult> {
  if (signal.aborted) return failure('cancelled');
  const parsed = compiledRequestSchema.safeParse(input);
  if (!parsed.success) return failure('invalid_request');

  // Snapshot the entire request before asynchronous resolution.
  const { auth, ...request } = parsed.data;
  if (auth.type === 'none') return { ok: true, request };
  if (auth.type === 'profile') return failure('invalid_auth');
  if (auth.type === 'oauth2') return materializeOAuth(request, auth.values, signal, options);

  const placement = placementFor(auth);
  if (!placement) return failure('invalid_auth');

  const url = new URL(request.url);
  const headerName = placement.name.toLowerCase();
  const occupied = placement.location === 'header'
    ? request.headers.some(([name]) => name.toLowerCase() === headerName)
    : url.searchParams.has(placement.name);
  if (occupied) return failure('auth_conflict');

  const secret = await resolveUntilAborted(placement.ref, resolver, signal);
  if (signal.aborted) return failure('cancelled');
  if (!secret.ok) return secret;
  options.onSecret?.(secret.value);

  if (!secret.value.isWellFormed()) return failure('invalid_secret');
  const value = placement.format(secret.value);
  if (value === undefined) return failure('invalid_secret');

  if (placement.location === 'header') {
    request.headers.push([placement.name, value]);
  } else {
    const query = new URLSearchParams([[placement.name, value]]).toString();
    url.search = url.search ? `${url.search}&${query}` : query;
    request.url = url.href;
  }
  return { ok: true, request };
}
