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
  | { code: 'missing_secret'; name: string };

export type AuthResult =
  | { ok: true; request: TransportRequest }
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

function failure(code: Exclude<AuthDiagnostic['code'], 'missing_secret'>) {
  return { ok: false as const, error: { code } };
}

function basicValue(username: string, password: string): string | undefined {
  if (controls.test(password)) return;
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `Basic ${btoa(binary)}`;
}

function placementFor(auth: Exclude<CompiledRequest['auth'], { type: 'none' }>): AuthPlacement | undefined {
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

/** Materializes the selected auth after the runner has approved the compiled destination. */
export async function materializeAuth(input: CompiledRequest, resolver: SecretResolver, signal: AbortSignal): Promise<AuthResult> {
  if (signal.aborted) return failure('cancelled');
  const parsed = compiledRequestSchema.safeParse(input);
  if (!parsed.success) return failure('invalid_request');

  // Snapshot the entire request before asynchronous resolution.
  const { auth, ...request } = parsed.data;
  if (auth.type === 'none') return { ok: true, request };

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
