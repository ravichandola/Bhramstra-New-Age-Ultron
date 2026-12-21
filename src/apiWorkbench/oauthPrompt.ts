import { workbenchOAuthStartRequestSchema } from '@bhramastra/api-contracts';
import type { OAuth2Values } from '@bhramastra/api-core';

export const OAUTH_PENDING_KEY = 'bhramastra:workbench:oauth-pending';
export const OAUTH_PENDING_MS = 10 * 60_000;

const settingsSchema = workbenchOAuthStartRequestSchema.shape.oauth;

/**
 * What the OAuth sign-in window shows and what finishes the exchange. It lives in session storage, not in the worker's
 * memory, so a worker that restarts while the person signs in can still finish. `state` and `verifier` stay here, in
 * the extension, and are never sent to the Console. For the password grant they are empty, and the window holds the
 * user name and password only in the page's memory while the person types: they are never in this entry.
 */
export interface PendingOAuth {
  id: string;
  windowId?: number;
  userId: string;
  workspaceId: string;
  workspaceName: string;
  consoleOrigin: string;
  /** The API the token is for. */
  apiOrigin: string;
  /** The compiled settings. The client secret is a name. */
  settings: OAuth2Values;
  state: string;
  verifier: string;
  authorizeUrl: string;
  redirectUri: string;
  expiresAt: number;
}

export type OAuthPromptRequest = Omit<PendingOAuth, 'id' | 'windowId' | 'expiresAt'>;

interface Deps {
  session: Pick<chrome.storage.StorageArea, 'get' | 'set' | 'remove'>;
  windows: {
    create(options: { url: string; type: 'popup'; width: number; height: number }): Promise<{ id?: number } | undefined>;
    get(windowId: number): Promise<unknown>;
    remove(windowId: number): Promise<void>;
  };
  pageUrl(id: string): string;
  newId(): string;
  now(): number;
}

/** A complete, unexpired entry, or null. Pure, so the window and the tests share it. */
export function readPendingOAuth(stored: unknown, now: number, id?: string): PendingOAuth | null {
  if (typeof stored !== 'object' || stored === null) return null;
  const p = stored as Partial<PendingOAuth>;
  const strings = [p.id, p.userId, p.workspaceId, p.workspaceName, p.consoleOrigin, p.apiOrigin];
  // The password grant has no sign-in page: its state, verifier and addresses are empty. Every other grant needs them.
  const signIn = [p.state, p.verifier, p.authorizeUrl, p.redirectUri];
  const needsSignIn = (p.settings as { grant?: unknown } | undefined)?.grant !== 'password';
  if (strings.some((s) => typeof s !== 'string' || s === '') || typeof p.expiresAt !== 'number') return null;
  if (signIn.some((s) => typeof s !== 'string' || (needsSignIn && s === ''))) return null;
  if (id !== undefined && p.id !== id) return null;
  if (p.windowId !== undefined && typeof p.windowId !== 'number') return null;
  if (!settingsSchema.safeParse(p.settings).success) return null;
  return p.expiresAt > now ? (p as PendingOAuth) : null;
}

/** One OAuth sign-in window at a time. */
export function createOAuthPrompt(deps: Deps) {
  /** Claimed synchronously, so two requests in the same tick cannot both open a window. */
  let claiming = false;

  async function readPending(id?: string): Promise<PendingOAuth | null> {
    const items = await deps.session.get(OAUTH_PENDING_KEY);
    return readPendingOAuth(items[OAUTH_PENDING_KEY], deps.now(), id);
  }

  /** A window the person closed while the worker was stopped leaves its entry behind; it must not block for 10 minutes. */
  async function isLive(pending: PendingOAuth): Promise<boolean> {
    if (pending.windowId === undefined) return true;
    try {
      await deps.windows.get(pending.windowId);
      return true;
    } catch {
      return false;
    }
  }

  async function open(info: OAuthPromptRequest): Promise<'opened' | 'busy'> {
    if (claiming) return 'busy';
    claiming = true;
    try {
      const existing = await readPending();
      if (existing && (await isLive(existing))) return 'busy';
      const id = deps.newId();
      const pending: PendingOAuth = { ...info, id, expiresAt: deps.now() + OAUTH_PENDING_MS };
      await deps.session.set({ [OAUTH_PENDING_KEY]: pending });
      const win = await deps.windows.create({ url: deps.pageUrl(id), type: 'popup', width: 520, height: 640 });
      if (win?.id === undefined) {
        await deps.session.remove(OAUTH_PENDING_KEY);
        return 'busy';
      }
      await deps.session.set({ [OAUTH_PENDING_KEY]: { ...pending, windowId: win.id } });
      return 'opened';
    } catch {
      await deps.session.remove(OAUTH_PENDING_KEY).catch(() => {});
      return 'busy';
    } finally {
      claiming = false;
    }
  }

  /** Ends the pending entry, and closes its window unless the person already did. */
  async function finish(id: string, closeWindow = true): Promise<void> {
    const pending = await readPending(id);
    await deps.session.remove(OAUTH_PENDING_KEY).catch(() => {});
    if (pending?.windowId !== undefined && closeWindow) await deps.windows.remove(pending.windowId).catch(() => {});
  }

  /** Called when any window closes: the entry of that window is over. */
  async function windowClosed(windowId: number): Promise<void> {
    const items = await deps.session.get(OAUTH_PENDING_KEY);
    const stored = items[OAUTH_PENDING_KEY] as { windowId?: unknown } | undefined;
    if (stored && stored.windowId === windowId) await deps.session.remove(OAUTH_PENDING_KEY).catch(() => {});
  }

  return { open, readPending, finish, windowClosed };
}

export type OAuthPrompt = ReturnType<typeof createOAuthPrompt>;

export function createChromeOAuthPrompt(): OAuthPrompt {
  const prompt = createOAuthPrompt({
    session: chrome.storage.session,
    windows: chrome.windows,
    pageUrl: (id) => chrome.runtime.getURL(`/workbench-approval.html#oauth:${id}`),
    newId: () => crypto.randomUUID(),
    now: () => Date.now(),
  });
  chrome.windows.onRemoved.addListener((windowId) => { void prompt.windowClosed(windowId); });
  return prompt;
}
