import type { IncomingMessage, ServerResponse } from 'node:http';
import type { SuiteRunRequest } from '../../../src/regression/protocol.ts';
import { PayloadTooLargeError, readJsonBody, sendJson } from '../http.ts';
import { replayOrigin } from '../replay.ts';
import { type AuthStore, type LoginOnceManager, PROFILE_RE, profileForOrigin } from './auth.ts';
import { RunBusyError, type SuiteRunManager } from './runManager.ts';
import { validateSuiteRunRequest } from './validate.ts';

/** Largest request body for starting a suite: it carries every test case and its recording. */
export const MAX_SUITE_BODY_BYTES = 24 * 1024 * 1024;

export interface SuiteRouteContext {
  req: IncomingMessage;
  res: ServerResponse;
  method: string;
  pathname: string;
  manager: SuiteRunManager;
  /** Null when the origin may be tested, else the message to show. Same policy as single replays. */
  originError: (origin: string) => string | null;
  /** A single replay (POST /v1/replays) is running; only one browser job at a time. */
  replayBusy: () => boolean;
  authStore: AuthStore;
  loginOnce: LoginOnceManager;
}

/** Every origin the run would navigate to: the override alone, else each recording's own address. */
export function originsOf(req: SuiteRunRequest): { origins: string[] } | { error: string } {
  if (req.baseUrl) return { origins: [new URL(req.baseUrl).origin] };
  const origins = new Set<string>();
  for (const item of req.items) {
    const origin = replayOrigin(item.testCase.recording!.session);
    if (!origin || !/^https?:/.test(origin)) return { error: `"${item.testCase.title.slice(0, 80)}" must target an http or https address.` };
    origins.add(origin);
  }
  return { origins: [...origins] };
}

const RUN_PATH = /^\/v1\/runs\/([A-Za-z0-9-]{8,64})(\/[a-z]+)?$/;

/** Handles the regression routes. The pairing token and origin checks already ran in the companion. */
export async function handleSuiteRoute(ctx: SuiteRouteContext): Promise<boolean> {
  const { req, res, method, pathname, manager } = ctx;

  if (method === 'POST' && pathname === '/v1/suites') {
    let body: unknown;
    try {
      body = await readJsonBody(req, MAX_SUITE_BODY_BYTES);
    } catch (error) {
      sendJson(res, error instanceof PayloadTooLargeError ? 413 : 400, {
        error: error instanceof PayloadTooLargeError ? 'The suite is too large to run in one request.' : 'Invalid JSON request body',
      });
      return true;
    }
    const validated = validateSuiteRunRequest(body);
    if (!validated.ok) {
      sendJson(res, 400, { error: validated.error });
      return true;
    }
    const found = originsOf(validated.value);
    if ('error' in found) {
      sendJson(res, 400, { error: found.error });
      return true;
    }
    for (const origin of found.origins) {
      const message = ctx.originError(origin);
      if (message) {
        sendJson(res, 403, { error: message });
        return true;
      }
    }
    if (ctx.replayBusy()) {
      sendJson(res, 409, { error: 'A replay is already running in companion.' });
      return true;
    }
    try {
      const state = manager.start(validated.value, validated.value.baseUrl ?? '');
      sendJson(res, 202, { runId: state.runId, tests: state.plan });
    } catch (error) {
      if (error instanceof RunBusyError) {
        sendJson(res, 409, { error: error.message, activeRunId: error.activeRunId });
      } else {
        sendJson(res, 500, { error: 'Could not start the run.' });
      }
    }
    return true;
  }

  if (pathname.startsWith('/v1/auth/')) return handleAuthRoute(ctx);

  const match = RUN_PATH.exec(pathname);
  if (!match?.[1]) return false;
  const runId = match[1];
  const sub = match[2];
  const state = manager.get(runId);

  if (method === 'GET' && !sub) {
    if (!state) sendJson(res, 404, { error: 'Run not found' });
    else sendJson(res, 200, { snapshot: manager.snapshot(state) });
    return true;
  }

  if (method === 'GET' && sub === '/events') {
    if (!state) {
      sendJson(res, 404, { error: 'Run not found' });
      return true;
    }
    res.writeHead(200, {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no',
    });
    let ended = false;
    let unsubscribe: (() => void) | undefined;
    const end = () => {
      if (ended) return;
      ended = true;
      unsubscribe?.();
      res.end();
    };
    unsubscribe = manager.subscribe(runId, (event) => {
      if (ended) return;
      res.write(`${JSON.stringify(event)}\n`);
      if (event.type === 'run-end') end();
    });
    if (state.phase !== 'running') end();
    res.on('close', () => {
      ended = true;
      unsubscribe?.();
    });
    return true;
  }

  if (method === 'POST' && sub === '/stop') {
    if (!state) {
      sendJson(res, 404, { error: 'Run not found' });
      return true;
    }
    await manager.stop(runId);
    sendJson(res, 200, { snapshot: manager.snapshot(state) });
    return true;
  }

  return false;
}

const LOGIN_PATH_RE = /^\/[^\s\u0000-\u001f]{0,299}$/;

async function handleAuthRoute(ctx: SuiteRouteContext): Promise<boolean> {
  const { req, res, method, pathname, authStore, loginOnce } = ctx;

  if (method === 'GET' && pathname === '/v1/auth/status') {
    const profile = new URL(req.url ?? '/', 'http://x').searchParams.get('profile') ?? '';
    if (!PROFILE_RE.test(profile)) {
      sendJson(res, 400, { error: 'profile is invalid.' });
      return true;
    }
    sendJson(res, 200, authStore.info(profile));
    return true;
  }

  const body = async (): Promise<Record<string, unknown> | null> => {
    try {
      const raw = await readJsonBody(req, 16 * 1024);
      return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  };

  if (method === 'POST' && pathname === '/v1/auth/login-once') {
    const b = await body();
    const baseUrl = typeof b?.baseUrl === 'string' ? b.baseUrl : '';
    let origin: string;
    try {
      const url = new URL(baseUrl);
      if (!/^https?:$/.test(url.protocol) || url.username || url.password) throw new Error('bad');
      origin = url.origin;
    } catch {
      sendJson(res, 400, { error: 'baseUrl must be an http or https address.' });
      return true;
    }
    const loginPath = b?.loginPath === undefined ? '/' : b.loginPath;
    if (typeof loginPath !== 'string' || !LOGIN_PATH_RE.test(loginPath)) {
      sendJson(res, 400, { error: 'loginPath must be a path that starts with /.' });
      return true;
    }
    const profile = b?.profile === undefined ? profileForOrigin(origin) : b.profile;
    if (typeof profile !== 'string' || !PROFILE_RE.test(profile)) {
      sendJson(res, 400, { error: 'profile is invalid.' });
      return true;
    }
    const blocked = ctx.originError(origin);
    if (blocked) {
      sendJson(res, 403, { error: blocked });
      return true;
    }
    if (loginOnce.active) {
      sendJson(res, 409, { error: 'A login window is already open.' });
      return true;
    }
    try {
      const loginId = await loginOnce.start(profile, `${origin}${loginPath}`);
      sendJson(res, 202, { loginId, profile });
    } catch {
      sendJson(res, 500, { error: 'Could not open the login window.' });
    }
    return true;
  }

  const finish = /^\/v1\/auth\/login-once\/([A-Za-z0-9-]{8,64})\/finish$/.exec(pathname);
  if (method === 'POST' && finish?.[1]) {
    const saved = await loginOnce.finish(finish[1]);
    sendJson(res, saved ? 200 : 404, saved ? { saved: true } : { error: 'No login window is open for that request, or nothing was saved.' });
    return true;
  }

  if (method === 'POST' && pathname === '/v1/auth/forget') {
    const b = await body();
    if (typeof b?.profile !== 'string' || !PROFILE_RE.test(b.profile)) {
      sendJson(res, 400, { error: 'profile is invalid.' });
      return true;
    }
    authStore.remove(b.profile);
    sendJson(res, 200, { removed: true });
    return true;
  }

  return false;
}
