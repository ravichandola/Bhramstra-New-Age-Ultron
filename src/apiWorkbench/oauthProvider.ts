import {
  buildTokenRequest, oauthEndpointsOk, parseTokenResponse, settingsKey, usableUntil,
  type AuthDiagnostic, type OAuth2Values, type OAuthSettings, type TokenProvider, type TokenRequestInput, type TokenResult, type TokenSet,
} from '@bhramastra/api-core';
import { createSecretResolver, type SecretStorage } from './secretStore';
import { tokenFor, type StoredToken, type TokenScope, type TokenStorage } from './oauthTokens';

export const TOKEN_ENDPOINT_TIMEOUT_MS = 15_000;
export const TOKEN_RESPONSE_MAX_BYTES = 64 * 1024;

export interface OAuthProviderDeps {
  tokens: Pick<TokenStorage, 'read' | 'save' | 'remove'>;
  secrets: Pick<SecretStorage, 'read'>;
  /** Whether this person approved the origin. A token address that is not approved is never called. */
  isApproved(origin: string): Promise<boolean>;
  /** This account, this workspace and the API a token is for. */
  scope: { userId: string; workspaceId: string; apiOrigin: string };
  fetch?: typeof fetch;
  now?: () => number;
  /** Shared by every execution, so two Sends at once make one token call. Losing it at a restart costs one extra call. */
  inflight?: Map<string, Promise<TokenResult>>;
  timeoutMs?: number;
}

type Call = { ok: true; tokens: TokenSet; obtainedAt: number } | { ok: false; error: AuthDiagnostic };

export const settingsFrom = (values: Readonly<OAuth2Values>): OAuthSettings => ({
  grant: values.grant, tokenUrl: values.tokenUrl, authUrl: values.authUrl, clientId: values.clientId,
  scopes: values.scopes, audience: values.audience, clientAuth: values.clientAuth,
});

const fail = (error: AuthDiagnostic): { ok: false; error: AuthDiagnostic } => ({ ok: false, error });

/** Reads a response body, or gives up (undefined) when it is longer than the limit. */
async function readLimited(response: Response, signal: AbortSignal): Promise<string | undefined> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  const stop = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener('abort', stop, { once: true });
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return text + decoder.decode();
      bytes += chunk.value.byteLength;
      if (bytes > TOKEN_RESPONSE_MAX_BYTES) {
        stop();
        return undefined;
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
  } catch {
    return undefined;
  } finally {
    signal.removeEventListener('abort', stop);
  }
}

/**
 * The token calls of one account and workspace for one API origin. The client secret is read for the token address's
 * origin only, and nothing here posts a token or a secret anywhere but to that token address.
 */
export function createOAuthClient(deps: OAuthProviderDeps) {
  const doFetch = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now;
  const inflight = deps.inflight ?? new Map<string, Promise<TokenResult>>();
  const timeoutMs = deps.timeoutMs ?? TOKEN_ENDPOINT_TIMEOUT_MS;
  const { userId, workspaceId, apiOrigin } = deps.scope;

  const scopeFor = (values: Readonly<OAuth2Values>): TokenScope => ({
    userId, workspaceId, origin: apiOrigin, settingsKey: settingsKey(settingsFrom(values)),
  });

  async function clientSecret(values: Readonly<OAuth2Values>, tokenOrigin: string, signal: AbortSignal): Promise<{ ok: true; value?: string } | { ok: false; error: AuthDiagnostic }> {
    if (values.clientSecret === null) return { ok: true };
    const value = await createSecretResolver(deps.secrets, { userId, workspaceId, origin: tokenOrigin })
      .resolve(values.clientSecret, signal);
    if (signal.aborted) return fail({ code: 'cancelled' });
    return value === undefined ? fail({ code: 'missing_secret', name: values.clientSecret.secret }) : { ok: true, value };
  }

  /** One POST to the token endpoint. A redirect, a slow or huge answer, or a network failure is `oauth_token_unreachable`. */
  async function call(settings: OAuthSettings, input: TokenRequestInput, secret: string | undefined, outer: AbortSignal): Promise<Call> {
    const request = buildTokenRequest(settings, input, secret);
    const controller = new AbortController();
    const abort = () => controller.abort();
    outer.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, timeoutMs);
    const obtainedAt = now();
    try {
      let response: Response;
      try {
        response = await doFetch(settings.tokenUrl, {
          method: 'POST', headers: request.headers, body: request.body, redirect: 'manual', credentials: 'omit',
          cache: 'no-store', referrerPolicy: 'no-referrer', signal: controller.signal,
        });
      } catch {
        return fail({ code: outer.aborted ? 'cancelled' : 'oauth_token_unreachable' });
      }
      if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
        void response.body?.cancel().catch(() => undefined);
        return fail({ code: 'oauth_token_unreachable' });
      }
      const text = await readLimited(response, controller.signal);
      if (outer.aborted) return fail({ code: 'cancelled' });
      if (text === undefined) return fail({ code: 'oauth_token_unreachable' });
      const masked = [secret, input.kind === 'refresh_token' ? input.refreshToken : undefined,
        input.kind === 'password' ? input.password : undefined, input.kind === 'password' ? input.username : undefined,
        input.kind === 'authorization_code' ? input.code : undefined, input.kind === 'authorization_code' ? input.verifier : undefined]
        .filter((value): value is string => typeof value === 'string');
      const parsed = parseTokenResponse(response.status, text, masked);
      if (!parsed.ok) return fail({ code: 'oauth_token_failed', name: parsed.error });
      return { ok: true, tokens: parsed.tokens, obtainedAt };
    } finally {
      clearTimeout(timer);
      outer.removeEventListener('abort', abort);
    }
  }

  async function keep(values: Readonly<OAuth2Values>, tokenOrigin: string, result: Extract<Call, { ok: true }>, previous?: StoredToken): Promise<TokenResult> {
    const { tokens, obtainedAt } = result;
    // A refresh answer may leave the refresh token out: the old one stays valid (RFC 6749 §6).
    const refreshToken = tokens.refreshToken ?? previous?.refreshToken;
    const scope = tokens.scope ?? previous?.scope;
    const record: StoredToken = {
      ...scopeFor(values), tokenOrigin, grant: values.grant, accessToken: tokens.accessToken,
      obtainedAt, usableUntil: usableUntil(obtainedAt, tokens.expiresInSeconds),
      ...(refreshToken === undefined ? {} : { refreshToken }),
      ...(scope === undefined ? {} : { scope }),
    };
    try {
      await deps.tokens.save(record);
    } catch {
      return fail({ code: 'secret_lookup_failed' });
    }
    return { ok: true, token: tokens.accessToken, fresh: true, redact: refreshToken === undefined ? [tokens.accessToken] : [tokens.accessToken, refreshToken] };
  }

  /** The shared result, or `cancelled` as soon as this caller's own signal fires. */
  function waitFor(shared: Promise<TokenResult>, signal: AbortSignal): Promise<TokenResult> {
    if (signal.aborted) return Promise.resolve(fail({ code: 'cancelled' }));
    return new Promise((resolve) => {
      const onAbort = () => resolve(fail({ code: 'cancelled' }));
      signal.addEventListener('abort', onAbort, { once: true });
      void shared.then(resolve, () => resolve(fail({ code: 'oauth_token_unreachable' })))
        .finally(() => signal.removeEventListener('abort', onAbort));
    });
  }

  function once(key: string, work: () => Promise<TokenResult>): Promise<TokenResult> {
    const running = inflight.get(key);
    if (running) return running;
    const started = work().finally(() => { inflight.delete(key); });
    inflight.set(key, started);
    return started;
  }

  /** The token origin for these settings, after the checks every call repeats. */
  async function tokenOriginFor(values: Readonly<OAuth2Values>): Promise<{ ok: true; origin: string } | { ok: false; error: AuthDiagnostic }> {
    if (!oauthEndpointsOk(values).ok) return fail({ code: 'invalid_auth' });
    const origin = new URL(values.tokenUrl).origin;
    if (!(await deps.isApproved(origin))) return fail({ code: 'oauth_not_approved' });
    return { ok: true, origin };
  }

  async function clientCredentials(values: Readonly<OAuth2Values>, signal: AbortSignal): Promise<TokenResult> {
    const target = await tokenOriginFor(values);
    if (!target.ok) return target;
    const secret = await clientSecret(values, target.origin, signal);
    if (!secret.ok) return secret;
    const result = await call(settingsFrom(values), { kind: 'client_credentials' }, secret.value, signal);
    return result.ok ? keep(values, target.origin, result) : result;
  }

  async function refresh(values: Readonly<OAuth2Values>, record: StoredToken, signal: AbortSignal): Promise<TokenResult> {
    const target = await tokenOriginFor(values);
    if (!target.ok) return target;
    const secret = await clientSecret(values, target.origin, signal);
    if (!secret.ok) return secret;
    const result = await call(settingsFrom(values), { kind: 'refresh_token', refreshToken: record.refreshToken ?? '' }, secret.value, signal);
    return result.ok ? keep(values, target.origin, result, record) : result;
  }

  /** Exchanges the code from a sign-in for tokens and keeps them. The caller has checked `state` and the redirect. */
  async function exchangeCode(
    values: Readonly<OAuth2Values>, input: { code: string; verifier: string; redirectUri: string }, signal: AbortSignal,
  ): Promise<TokenResult> {
    const target = await tokenOriginFor(values);
    if (!target.ok) return target;
    const secret = await clientSecret(values, target.origin, signal);
    if (!secret.ok) return secret;
    const result = await call(settingsFrom(values), { kind: 'authorization_code', ...input }, secret.value, signal);
    return result.ok ? keep(values, target.origin, result) : result;
  }

  /**
   * The password grant: trades a user name and password, typed once in the extension's window, for tokens, and keeps
   * only the tokens. The two values live in this call's arguments and in the one request body, nowhere else.
   */
  async function exchangePassword(
    values: Readonly<OAuth2Values>, input: { username: string; password: string }, signal: AbortSignal,
  ): Promise<TokenResult> {
    if (values.grant !== 'password') return fail({ code: 'invalid_auth' });
    const target = await tokenOriginFor(values);
    if (!target.ok) return target;
    const secret = await clientSecret(values, target.origin, signal);
    if (!secret.ok) return secret;
    const result = await call(settingsFrom(values), { kind: 'password', username: input.username, password: input.password }, secret.value, signal);
    return result.ok ? keep(values, target.origin, result) : result;
  }

  async function forget(values: Readonly<OAuth2Values>): Promise<void> {
    await deps.tokens.remove(scopeFor(values));
  }

  const provider: TokenProvider = {
    async accessToken(values, signal, { renew }) {
      const scope = scopeFor(values);
      const record = tokenFor(await deps.tokens.read(), scope);
      if (record && !renew && (record.usableUntil === null || now() < record.usableUntil)) {
        return {
          ok: true, token: record.accessToken, fresh: false,
          redact: record.refreshToken === undefined ? [record.accessToken] : [record.accessToken, record.refreshToken],
        };
      }
      // The call is shared by everyone waiting for this token, so it must not be stopped by one caller's cancel: it has
      // its own timeout. Each caller stops waiting when its own signal fires, and the token (and a rotated refresh
      // token) is still kept for the others.
      const shared = once(JSON.stringify(scope), async () => {
        const signal = new AbortController().signal;
        if (record?.refreshToken !== undefined) {
          const refreshed = await refresh(values, record, signal);
          if (refreshed.ok) return refreshed;
          if (refreshed.error.code !== 'oauth_token_failed' || refreshed.error.name !== 'invalid_grant') return refreshed;
          // Another worker may have used this refresh token and stored a newer one a moment ago.
          const latest = tokenFor(await deps.tokens.read(), scope);
          if (latest && latest.obtainedAt > record.obtainedAt && (latest.usableUntil === null || now() < latest.usableUntil)) {
            return {
              ok: true, token: latest.accessToken, fresh: true,
              redact: latest.refreshToken === undefined ? [latest.accessToken] : [latest.accessToken, latest.refreshToken],
            };
          }
          await deps.tokens.remove(scope).catch(() => undefined);
        }
        if (values.grant === 'client_credentials') return clientCredentials(values, signal);
        return fail({ code: 'oauth_token_required' });
      });
      return waitFor(shared, signal);
    },
  };

  return { provider, exchangeCode, exchangePassword, forget, scopeFor, tokenOriginFor };
}

export type OAuthClient = ReturnType<typeof createOAuthClient>;
