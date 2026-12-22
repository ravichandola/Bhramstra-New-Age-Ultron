import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { executionEventSchema, type ExecutionEvent } from '@bhramastra/api-contracts';
import {
  compileRequest, createRunner, createTokenBuckets, validateGatewayRequest, GATEWAY_LIMITS, type Resolver,
} from '@bhramastra/api-core';
import { PayloadTooLargeError, readJsonBody, sendJson } from '../../scan/http.ts';
import { createGuardedTransport } from './guardedTransport.ts';
import type { GatewayAuthorizer, GatewayLogger, PinnedTransport } from './ports.ts';

export interface GatewayOptions {
  authorizer: GatewayAuthorizer;
  /** The cloud runner's network port. Wrapped in the destination guard here; never used directly. */
  transport: PinnedTransport;
  resolver: Resolver;
  logger: GatewayLogger;
  /** Exact console origins allowed to call the gateway from a browser. */
  allowedOrigins?: readonly string[];
  /** Wall clock in milliseconds, for the rate limits. */
  now?: () => number;
  maxBodyBytes?: number;
  maxConcurrentPerWorkspace?: number;
  maxConcurrentTotal?: number;
  perHostPerSecond?: number;
  perWorkspacePerSecond?: number;
  /** Bound the lifetime of an open stream after membership/session revocation. */
  authorizationRecheckMs?: number;
}

interface Live { userId: string; controller: AbortController }

const BEARER = /^Bearer ([A-Za-z0-9._~+/-]+=*)$/;

function bearer(req: IncomingMessage): string | undefined {
  const header = req.headers.authorization;
  return typeof header === 'string' ? BEARER.exec(header)?.[1] : undefined;
}

export function createGatewayServer(options: GatewayOptions): Server {
  const { authorizer, transport, resolver, logger } = options;
  const origins = new Set(options.allowedOrigins ?? []);
  const maxBodyBytes = options.maxBodyBytes ?? 1024 * 1024;
  const maxPerWorkspace = options.maxConcurrentPerWorkspace ?? 10;
  const maxTotal = options.maxConcurrentTotal ?? 200;
  const buckets = createTokenBuckets({
    now: options.now ?? Date.now,
    perHostPerSecond: options.perHostPerSecond ?? GATEWAY_LIMITS.perHostPerSecond,
    perWorkspacePerSecond: options.perWorkspacePerSecond ?? GATEWAY_LIMITS.perWorkspacePerSecond,
  });
  const live = new Map<string, Live>();
  const perWorkspace = new Map<string, number>();
  const key = (workspaceId: string, executionId: string) => `${workspaceId}\u0000${executionId}`;

  function cors(req: IncomingMessage, res: ServerResponse) {
    res.setHeader('Vary', 'Origin');
    const origin = req.headers.origin;
    if (typeof origin === 'string' && origins.has(origin)) res.setHeader('Access-Control-Allow-Origin', origin);
  }

  function reject(res: ServerResponse, status: number, code: string, message: string, ids: { executionId?: string; workspaceId?: string } = {}, extra: Record<string, unknown> = {}) {
    logger.log({ event: 'rejected', status, code, ...ids });
    sendJson(res, status, { code, message, ...extra });
  }

  async function authorize(req: IncomingMessage, res: ServerResponse, workspaceId: string, signal: AbortSignal, ids: { executionId?: string; workspaceId?: string }) {
    const token = bearer(req);
    if (!token) { reject(res, 401, 'unauthenticated', 'Sign in again.', ids); return undefined; }
    let verdict;
    try {
      verdict = await authorizer.authorize(token, workspaceId, signal);
    } catch {
      verdict = { ok: false as const, reason: 'unavailable' as const };
    }
    if (verdict.ok) return verdict;
    if (verdict.reason === 'unauthenticated') reject(res, 401, 'unauthenticated', 'Sign in again.', ids);
    else if (verdict.reason === 'forbidden') reject(res, 403, 'forbidden', 'This workspace cannot use the cloud runner.', ids);
    else reject(res, 503, 'unavailable', 'The cloud runner is not available right now.', ids);
    return undefined;
  }

  async function readBody(req: IncomingMessage, res: ServerResponse): Promise<unknown | undefined> {
    try {
      return await readJsonBody(req, maxBodyBytes);
    } catch (error) {
      if (error instanceof PayloadTooLargeError) reject(res, 413, 'payload_too_large', 'The request is too large.');
      else reject(res, 400, 'invalid_request', 'The request is not valid JSON.');
      return undefined;
    }
  }

  async function execute(req: IncomingMessage, res: ServerResponse) {
    if (!bearer(req)) { reject(res, 401, 'unauthenticated', 'Sign in again.'); return; }
    const body = await readBody(req, res);
    if (body === undefined) return;
    const parsed = validateGatewayRequest(body);
    if (!parsed.ok) {
      reject(res, parsed.code === 'invalid_request' ? 400 : 422, parsed.code, parsed.message);
      return;
    }
    const { executionId, workspaceId, definition, scopes } = parsed.value;
    const ids = { executionId, workspaceId };
    const controller = new AbortController();
    const user = await authorize(req, res, workspaceId, controller.signal, ids);
    if (!user) return;

    const liveKey = key(workspaceId, executionId);
    if (live.has(liveKey)) { reject(res, 409, 'duplicate_execution', 'That execution is already running.', ids); return; }
    if (live.size >= maxTotal || (perWorkspace.get(workspaceId) ?? 0) >= maxPerWorkspace) {
      res.setHeader('Retry-After', '1');
      reject(res, 429, 'too_many_executions', 'Too many requests are running. Try again in a moment.', ids);
      return;
    }

    const compileOptions = scopes ? { scopes } : undefined;
    const compiled = compileRequest(definition, compileOptions);
    let host: string | undefined;
    if (compiled.ok) {
      try { host = new URL(compiled.request.url).hostname.toLowerCase(); } catch { host = undefined; }
    }
    if (host !== undefined) {
      const taken = buckets.take(workspaceId, host);
      if (!taken.ok) {
        res.setHeader('Retry-After', String(Math.max(1, Math.ceil(taken.retryAfterMs / 1000))));
        logger.log({ event: 'rate_limited', executionId, workspaceId, host, scope: taken.scope });
        sendJson(res, 429, { code: 'rate_limited', message: taken.message, retryAfterMs: taken.retryAfterMs });
        return;
      }
    }

    live.set(liveKey, { userId: user.userId, controller });
    perWorkspace.set(workspaceId, (perWorkspace.get(workspaceId) ?? 0) + 1);
    const started = performance.now();
    let checkingAuthorization = false;
    const revocationTimer = setInterval(() => {
      if (checkingAuthorization || controller.signal.aborted) return;
      checkingAuthorization = true;
      const token = bearer(req);
      const deadline = setTimeout(() => controller.abort(), 5_000);
      void Promise.resolve().then(() => token
        ? authorizer.authorize(token, workspaceId, controller.signal)
        : { ok: false as const, reason: 'unauthenticated' as const })
        .then((decision) => { if (!decision.ok || decision.userId !== user.userId) controller.abort(); })
        .catch(() => controller.abort())
        .finally(() => { clearTimeout(deadline); checkingAuthorization = false; });
    }, Math.max(10, options.authorizationRecheckMs ?? 5_000));
    let bytes = 0;
    let status: number | undefined;
    let waitMs: number | undefined;
    let outcome = 'unknown';

    res.writeHead(200, {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.on('close', () => { if (!res.writableEnded) controller.abort(); });

    const guarded = createGuardedTransport({
      inner: transport,
      resolver,
      onRefused: (reason, refusedHost) => logger.log({ event: 'guard_refused', executionId, workspaceId, host: refusedHost ?? host, reason }),
      takeToken: (hopHost) => buckets.take(workspaceId, hopHost).ok,
      reauthorize: async () => {
        const token = bearer(req);
        if (!token) return false;
        const decision = await authorizer.authorize(token, workspaceId, controller.signal);
        return decision.ok && decision.userId === user.userId;
      },
    });
    const runner = createRunner({
      transport: guarded,
      // Cloud sends with auth secrets are refused during validation until hosted secrets exist (plan 14).
      secrets: { resolve: async () => undefined },
      // The authoritative check is the guarded transport, which resolves once and pins the address.
      checkDestination: async () => true,
    });
    const sink = {
      emit(event: ExecutionEvent) {
        const safe = executionEventSchema.parse(event);
        const line = `${JSON.stringify(safe)}\n`;
        bytes += Buffer.byteLength(line);
        if (safe.type === 'headers') status = safe.data.status;
        if (safe.type === 'timing' && safe.data.phase === 'wait' && safe.data.state === 'measured') waitMs = safe.data.ms;
        if (safe.type === 'completed') outcome = safe.data.outcome;
        if (safe.type === 'error') outcome = safe.data.outcome === 'config_error' ? `config_error:${safe.data.code}` : safe.data.outcome;
        if (!res.writableEnded && !res.destroyed) res.write(line);
      },
    };
    try {
      await runner.execute({ executionId, definition, compileOptions }, sink, controller.signal);
    } catch {
      outcome = 'tool_error';
    } finally {
      clearInterval(revocationTimer);
      live.delete(liveKey);
      const count = (perWorkspace.get(workspaceId) ?? 1) - 1;
      if (count <= 0) perWorkspace.delete(workspaceId); else perWorkspace.set(workspaceId, count);
      if (!res.writableEnded) res.end();
      logger.log({
        event: 'execution', executionId, workspaceId, ...(host !== undefined ? { host } : {}), outcome,
        ...(status !== undefined ? { status } : {}), bytes, durationMs: performance.now() - started,
        ...(waitMs !== undefined ? { waitMs } : {}),
      });
    }
  }

  async function cancel(req: IncomingMessage, res: ServerResponse) {
    if (!bearer(req)) { reject(res, 401, 'unauthenticated', 'Sign in again.'); return; }
    const body = await readBody(req, res);
    if (body === undefined) return;
    const record = typeof body === 'object' && body !== null ? body as Record<string, unknown> : {};
    const { executionId, workspaceId } = record;
    if (typeof executionId !== 'string' || typeof workspaceId !== 'string'
      || !/^[A-Za-z0-9_-]{1,64}$/.test(executionId) || !/^[0-9a-f-]{36}$/i.test(workspaceId)) {
      reject(res, 400, 'invalid_request', 'The request is not valid.');
      return;
    }
    const ids = { executionId, workspaceId };
    const user = await authorize(req, res, workspaceId, new AbortController().signal, ids);
    if (!user) return;
    const entry = live.get(key(workspaceId, executionId));
    if (!entry || entry.userId !== user.userId) { reject(res, 404, 'not_found', 'No such running execution.', ids); return; }
    entry.controller.abort();
    sendJson(res, 202, { cancelled: true });
  }

  async function route(req: IncomingMessage, res: ServerResponse) {
    cors(req, res);
    if (req.headers.origin !== undefined && !origins.has(req.headers.origin)) {
      reject(res, 403, 'origin_forbidden', 'This origin is not permitted.');
      return;
    }
    const path = new URL(req.url ?? '/', 'http://gateway.invalid').pathname;
    if (req.method === 'OPTIONS') {
      const origin = req.headers.origin;
      if (typeof origin !== 'string' || !origins.has(origin)) { res.writeHead(403).end(); return; }
      res.writeHead(204, {
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type',
        'Access-Control-Max-Age': '600',
      }).end();
      return;
    }
    if (path === '/health') {
      if (req.method !== 'GET') { sendJson(res, 405, { code: 'method_not_allowed' }); return; }
      sendJson(res, 200, { status: 'ok' });
      return;
    }
    if (path === '/v1/execute' || path === '/v1/cancel') {
      if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); sendJson(res, 405, { code: 'method_not_allowed' }); return; }
      await (path === '/v1/execute' ? execute(req, res) : cancel(req, res));
      return;
    }
    sendJson(res, 404, { code: 'not_found' });
  }

  return createServer((req, res) => {
    route(req, res).catch(() => {
      // Only the fact of the failure is logged: the error text can contain request data.
      logger.log({ event: 'rejected', status: 500, code: 'internal_error' });
      if (!res.headersSent) sendJson(res, 500, { code: 'internal_error', message: 'The gateway failed.' });
      else res.end();
    });
  });
}
