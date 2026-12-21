import {
  WORKBENCH_BRIDGE_VERSION,
  workbenchOAuthClearRequestSchema,
  workbenchOAuthStartRequestSchema,
  workbenchOAuthStatusRequestSchema,
  type WorkbenchOAuthClearResponse,
  type WorkbenchOAuthStartResponse,
  type WorkbenchOAuthStatusResponse,
} from '@bhramastra/api-contracts';
import {
  buildAuthorizeUrl, createPkce, newState, oauthEndpointsOk, parseCallback, settingsKey, type OAuth2Values, type TokenResult,
} from '@bhramastra/api-core';
import type { ApprovalStore } from './destinationApprovals';
import { isApproved } from './destinationApprovals';
import { createOAuthClient, settingsFrom } from './oauthProvider';
import type { OAuthPrompt } from './oauthPrompt';
import { tokenFor, type TokenScope, type TokenStorage } from './oauthTokens';
import type { SecretStorage } from './secretStore';
import { isConsoleSender, verifyWorkbenchAccess, type ConsoleSender, type WorkbenchAccess } from './workbenchAccess';

export const OAUTH_CALLBACK_TYPE = 'BHRAMASTRA_WORKBENCH_OAUTH_CALLBACK';

type Reply = WorkbenchOAuthStatusResponse | WorkbenchOAuthStartResponse | WorkbenchOAuthClearResponse;

export interface OAuthBridgeDeps {
  /** The one Console origin this build serves. */
  origin: string;
  access: WorkbenchAccess;
  tokens: Pick<TokenStorage, 'read' | 'save' | 'remove'>;
  secrets: Pick<SecretStorage, 'read'>;
  approvals: { read(): Promise<ApprovalStore>; approve(userId: string, origin: string): Promise<unknown> };
  prompt: OAuthPrompt;
  /** The address the provider sends the person back to, for authorization code. */
  redirectUri(): string;
  /** Shared with the runner, so a Get token during a Send does not make a second token call. */
  inflight?: Map<string, Promise<TokenResult>>;
  fetch?: typeof fetch;
  now?: () => number;
}

function clientFor(deps: Omit<OAuthBridgeDeps, 'origin' | 'redirectUri'>, scope: { userId: string; workspaceId: string; apiOrigin: string }) {
  return createOAuthClient({
    tokens: deps.tokens, secrets: deps.secrets, inflight: deps.inflight, fetch: deps.fetch, now: deps.now, scope,
    isApproved: async (origin) => isApproved(await deps.approvals.read(), scope.userId, origin),
  });
}

/** Where the person's token for these settings stands. */
export function tokenState(
  store: Awaited<ReturnType<TokenStorage['read']>>, scope: { userId: string; workspaceId: string; origin: string }, values: OAuth2Values, now: number,
): Pick<WorkbenchOAuthStatusResponse, 'token' | 'expiresAt' | 'scope'> {
  const record = tokenFor(store, { ...scope, settingsKey: settingsKey(settingsFrom(values)) });
  if (!record) return { token: 'none', expiresAt: null };
  const extra = record.scope === undefined ? {} : { scope: record.scope };
  if (record.usableUntil === null || now < record.usableUntil) return { token: 'valid', expiresAt: record.usableUntil, ...extra };
  return { token: record.refreshToken === undefined ? 'expired' : 'refreshable', expiresAt: record.usableUntil, ...extra };
}

/**
 * The three questions the Console may ask about OAuth 2.0, from its one allowed origin: where is my token, get one,
 * forget it. The Console never sends or receives a token, a code or a client secret. Replies hold a status, a time,
 * the granted scope, and a secret's name or an RFC 6749 error name.
 */
export function createOAuthExternalListener(deps: OAuthBridgeDeps) {
  const { origin: consoleOrigin, access } = deps;
  const now = deps.now ?? Date.now;

  return (message: unknown, sender: ConsoleSender, respond: (response: Reply) => void): true | undefined => {
    if (!isConsoleSender(consoleOrigin, sender)) return;

    const status = workbenchOAuthStatusRequestSchema.safeParse(message);
    if (status.success) {
      const { version, userId, workspaceId, origin, oauth } = status.data;
      const reply = (result: WorkbenchOAuthStatusResponse['status'], rest: Partial<WorkbenchOAuthStatusResponse> = {}) => respond({
        type: 'BHRAMASTRA_WORKBENCH_OAUTH_STATUS_RESULT', version: WORKBENCH_BRIDGE_VERSION, status: result,
        token: 'none', expiresAt: null, ...rest,
      } as WorkbenchOAuthStatusResponse);
      if (version !== WORKBENCH_BRIDGE_VERSION) {
        reply('incompatible');
        return;
      }
      void (async () => {
        const result = await verifyWorkbenchAccess(access, userId, workspaceId);
        if (result !== 'ready') return reply(result);
        if (!oauthEndpointsOk(oauth).ok) return reply('invalid_settings');
        const redirect = oauth.grant === 'authorization_code' ? { redirectUri: deps.redirectUri() } : {};
        reply('ready', { ...tokenState(await deps.tokens.read(), { userId, workspaceId, origin }, oauth, now()), ...redirect });
      })().catch(() => reply('check_failed'));
      return true;
    }

    const start = workbenchOAuthStartRequestSchema.safeParse(message);
    if (start.success) {
      const { version, userId, workspaceId, origin, oauth } = start.data;
      const reply = (result: WorkbenchOAuthStartResponse['status'], name?: string) => respond({
        type: 'BHRAMASTRA_WORKBENCH_OAUTH_START_RESULT', version: WORKBENCH_BRIDGE_VERSION, status: result,
        ...(name === undefined ? {} : { name }),
      } as WorkbenchOAuthStartResponse);
      if (version !== WORKBENCH_BRIDGE_VERSION) {
        reply('incompatible');
        return;
      }
      void (async () => {
        const result = await verifyWorkbenchAccess(access, userId, workspaceId);
        if (result !== 'ready') return reply(result);
        if (!oauthEndpointsOk(oauth).ok) return reply('invalid_settings');

        if (oauth.grant === 'client_credentials') {
          const token = await clientFor(deps, { userId, workspaceId, apiOrigin: origin })
            .provider.accessToken(oauth, new AbortController().signal, { renew: true });
          if (token.ok) return reply('ready');
          const error = token.error;
          if (error.code === 'missing_secret') return reply('missing_secret', error.name);
          if (error.code === 'oauth_token_failed') return reply('oauth_token_failed', error.name);
          if (error.code === 'oauth_not_approved' || error.code === 'oauth_token_unreachable') return reply(error.code);
          if (error.code === 'invalid_auth') return reply('invalid_settings');
          return reply('check_failed');
        }

        const workspaceLabel = async () => (await access.workspaces().catch(() => [])).find((w) => w.id === workspaceId)?.name ?? workspaceId;
        if (oauth.grant === 'password') {
          // No sign-in page, state or verifier: the window asks for a user name and password, and sends them to the worker.
          return reply(await deps.prompt.open({
            userId, workspaceId, workspaceName: await workspaceLabel(), consoleOrigin, apiOrigin: origin, settings: oauth,
            state: '', verifier: '', authorizeUrl: '', redirectUri: '',
          }));
        }

        const pkce = await createPkce();
        const state = newState();
        const redirectUri = deps.redirectUri();
        reply(await deps.prompt.open({
          userId, workspaceId, workspaceName: await workspaceLabel(), consoleOrigin, apiOrigin: origin, settings: oauth,
          state, verifier: pkce.verifier, redirectUri,
          authorizeUrl: buildAuthorizeUrl(oauth, { redirectUri, state, challenge: pkce.challenge }),
        }));
      })().catch(() => reply('check_failed'));
      return true;
    }

    const clear = workbenchOAuthClearRequestSchema.safeParse(message);
    if (clear.success) {
      const { version, userId, workspaceId, origin, oauth } = clear.data;
      const reply = (result: WorkbenchOAuthClearResponse['status']) => respond({
        type: 'BHRAMASTRA_WORKBENCH_OAUTH_CLEAR_RESULT', version: WORKBENCH_BRIDGE_VERSION, status: result,
      });
      if (version !== WORKBENCH_BRIDGE_VERSION) {
        reply('incompatible');
        return;
      }
      void (async () => {
        const result = await verifyWorkbenchAccess(access, userId, workspaceId);
        if (result !== 'ready') return reply(result);
        await clientFor(deps, { userId, workspaceId, apiOrigin: origin }).forget(oauth);
        reply('ready');
      })().catch(() => reply('check_failed'));
      return true;
    }
  };
}

type PageSender = Pick<chrome.runtime.MessageSender, 'id' | 'url'>;
const fromPage = (sender: PageSender, runtimeId: string, pageUrlPrefix: string) =>
  sender.id === runtimeId && typeof sender.url === 'string' && sender.url.startsWith(pageUrlPrefix);

export const OAUTH_TOKEN_REMOVE_TYPE = 'BHRAMASTRA_WORKBENCH_OAUTH_TOKEN_REMOVE';

/** Removes one token of the signed-in account from the extension's own list. Only the extension's page may ask. */
export function handleTokenRemove(
  message: unknown,
  sender: PageSender,
  runtimeId: string,
  pageUrlPrefix: string,
  deps: { currentUserId(): Promise<string | null>; remove(scope: TokenScope): Promise<unknown> },
  done: (ok: boolean) => void,
): boolean {
  if (typeof message !== 'object' || message === null) return false;
  const { type, workspaceId, origin, settingsKey } = message as Record<string, unknown>;
  if (type !== OAUTH_TOKEN_REMOVE_TYPE) return false;
  if (!fromPage(sender, runtimeId, pageUrlPrefix)) return false;
  if (typeof workspaceId !== 'string' || typeof origin !== 'string' || typeof settingsKey !== 'string') return false;
  void deps.currentUserId()
    .then(async (userId) => {
      if (!userId) return done(false);
      await deps.remove({ userId, workspaceId, origin, settingsKey });
      done(true);
    })
    .catch(() => done(false));
  return true;
}

export type OAuthCallbackReply =
  | { ok: true }
  | { ok: false; code: 'expired' | 'cancelled' | 'redirect_mismatch' | 'state_mismatch' | 'missing_code' | 'provider_error' | 'sign_in_required' | 'account_mismatch' | 'workspace_unavailable' | 'check_failed' | 'invalid_settings' | 'oauth_not_approved' | 'oauth_token_failed' | 'oauth_token_unreachable' | 'missing_secret'; name?: string };

/**
 * The sign-in window sends the address the provider redirected to. Only the extension's own page may. The account comes
 * from the extension's session, and the settings, state and verifier from the pending entry, so the page cannot choose
 * them. The page's "Continue" is the person's approval of the token address, so it is approved here, before the
 * exchange. The reply never carries a code or a token.
 */
export function handleOAuthCallback(
  message: unknown,
  sender: PageSender,
  runtimeId: string,
  pageUrlPrefix: string,
  deps: Omit<OAuthBridgeDeps, 'origin' | 'redirectUri'>,
  done: (reply: OAuthCallbackReply) => void,
): boolean {
  if (typeof message !== 'object' || message === null) return false;
  const { type, id, redirectUrl } = message as Record<string, unknown>;
  if (type !== OAUTH_CALLBACK_TYPE) return false;
  if (!fromPage(sender, runtimeId, pageUrlPrefix) || typeof id !== 'string') return false;

  void (async () => {
    if (typeof redirectUrl !== 'string' || redirectUrl.length > 4096) return done({ ok: false, code: 'redirect_mismatch' });
    const pending = await deps.prompt.readPending(id);
    if (!pending) return done({ ok: false, code: 'expired' });
    // The window may have been open a while: the account or the workspace switch may have changed.
    const access = await verifyWorkbenchAccess(deps.access, pending.userId, pending.workspaceId);
    if (access !== 'ready') {
      await deps.prompt.finish(id, false);
      return done({ ok: false, code: access === 'incompatible' ? 'check_failed' : access });
    }
    const callback = parseCallback(redirectUrl, { redirectUri: pending.redirectUri, state: pending.state });
    if (!callback.ok) {
      await deps.prompt.finish(id, false);
      return done({ ok: false, code: callback.error === 'access_denied' ? 'cancelled' : callback.error });
    }
    if (!oauthEndpointsOk(pending.settings).ok) {
      await deps.prompt.finish(id, false);
      return done({ ok: false, code: 'invalid_settings' });
    }
    await deps.approvals.approve(pending.userId, new URL(pending.settings.tokenUrl).origin);
    const result = await clientFor(deps, { userId: pending.userId, workspaceId: pending.workspaceId, apiOrigin: pending.apiOrigin })
      .exchangeCode(pending.settings, { code: callback.code, verifier: pending.verifier, redirectUri: pending.redirectUri }, new AbortController().signal);
    await deps.prompt.finish(id, false);
    if (result.ok) return done({ ok: true });
    const error = result.error;
    if (error.code === 'missing_secret') return done({ ok: false, code: 'missing_secret', name: error.name });
    if (error.code === 'oauth_token_failed') return done({ ok: false, code: 'oauth_token_failed', name: error.name });
    if (error.code === 'oauth_not_approved' || error.code === 'oauth_token_unreachable') return done({ ok: false, code: error.code });
    return done({ ok: false, code: 'check_failed' });
  })().catch(() => done({ ok: false, code: 'check_failed' }));
  return true;
}

export const OAUTH_PASSWORD_TYPE = 'BHRAMASTRA_WORKBENCH_OAUTH_PASSWORD';
const PASSWORD_LIMITS = { usernameChars: 256, passwordChars: 1024 } as const;

/**
 * The password grant's window sends the user name and password it just collected. Only the extension's own page may. The
 * values go from here to the token address in one request body and nowhere else: not to storage, not to a log, not
 * back in the reply. The account, settings and token address come from the extension's session and the pending entry.
 * A refused password leaves the window open so the person can type it again.
 */
export function handleOAuthPassword(
  message: unknown,
  sender: PageSender,
  runtimeId: string,
  pageUrlPrefix: string,
  deps: Omit<OAuthBridgeDeps, 'origin' | 'redirectUri'>,
  done: (reply: OAuthCallbackReply) => void,
): boolean {
  if (typeof message !== 'object' || message === null) return false;
  const { type, id, username, password } = message as Record<string, unknown>;
  if (type !== OAUTH_PASSWORD_TYPE) return false;
  if (!fromPage(sender, runtimeId, pageUrlPrefix) || typeof id !== 'string') return false;

  void (async () => {
    const pending = await deps.prompt.readPending(id);
    if (!pending) return done({ ok: false, code: 'expired' });
    if (pending.settings.grant !== 'password') return done({ ok: false, code: 'check_failed' });
    if (
      typeof username !== 'string' || username === '' || username.length > PASSWORD_LIMITS.usernameChars
      || typeof password !== 'string' || password === '' || password.length > PASSWORD_LIMITS.passwordChars
    ) return done({ ok: false, code: 'check_failed' });
    const access = await verifyWorkbenchAccess(deps.access, pending.userId, pending.workspaceId);
    if (access !== 'ready') {
      await deps.prompt.finish(id, false);
      return done({ ok: false, code: access === 'incompatible' ? 'check_failed' : access });
    }
    if (!oauthEndpointsOk(pending.settings).ok) {
      await deps.prompt.finish(id, false);
      return done({ ok: false, code: 'invalid_settings' });
    }
    await deps.approvals.approve(pending.userId, new URL(pending.settings.tokenUrl).origin);
    const result = await clientFor(deps, { userId: pending.userId, workspaceId: pending.workspaceId, apiOrigin: pending.apiOrigin })
      .exchangePassword(pending.settings, { username, password }, new AbortController().signal);
    if (result.ok) {
      await deps.prompt.finish(id, false);
      return done({ ok: true });
    }
    const error = result.error;
    if (error.code === 'missing_secret') return done({ ok: false, code: 'missing_secret', name: error.name });
    if (error.code === 'oauth_token_failed') return done({ ok: false, code: 'oauth_token_failed', name: error.name });
    if (error.code === 'oauth_not_approved' || error.code === 'oauth_token_unreachable') return done({ ok: false, code: error.code });
    return done({ ok: false, code: 'check_failed' });
  })().catch(() => done({ ok: false, code: 'check_failed' }));
  return true;
}
