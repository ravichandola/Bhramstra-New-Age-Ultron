import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import {
  mockRuntimeBundleSchema,
  mockServerConfigSchema,
  simulatorEnvironmentSchema,
  type MockHistoryEntry,
  type MockServerConfig,
  type SimulatorEnvironment,
} from '@bhramastra/api-contracts';
import {
  appendMockHistory,
  createStarterOrderSimulator,
  createStarterPaymentMockServer,
  executeMockServerRequest,
  executeSimulatorRequest,
} from '@bhramastra/api-core';
import { controlAllowed, trustedHost, LOCAL_CONSOLE_ORIGINS, normalizeControlOrigin } from './controlAccess.ts';

const MAX_REQUEST_BODY_BYTES = 2 * 1024 * 1024;
const MAX_WAIT_MS = 60_000;

export interface LocalMockServerOptions {
  port?: number;
  host?: string;
  mockServers?: MockServerConfig[];
  simulators?: SimulatorEnvironment[];
  /** Browser origins that may use the control endpoints, on top of the local Admin Console. */
  allowedOrigins?: string[];
  /** Disable real sleep timers in fast tests while still returning simulated latency headers. */
  skipRealDelay?: boolean;
}

export interface LocalMockServerHandle {
  url: string;
  port: number;
  host: string;
  close(): Promise<void>;
  getHistory(): MockHistoryEntry[];
  getState(slug?: string): Record<string, unknown>;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_REQUEST_BODY_BYTES) {
        req.destroy();
        reject(new Error('Request body exceeds 2 MB limit'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const CONTROL_PREFIX = '/__bhramastra__/';

function setCorsHeaders(res: ServerResponse, req: IncomingMessage): void {
  const origin = req.headers.origin;
  res.setHeader('access-control-allow-origin', typeof origin === 'string' && origin ? origin : '*');
  res.setHeader('vary', 'origin');
  res.setHeader('access-control-allow-methods', 'GET,POST,PUT,PATCH,DELETE,HEAD,OPTIONS');
  res.setHeader('access-control-allow-headers', 'content-type,authorization,x-api-key,x-mock-fail,x-request-id');
  res.setHeader('access-control-max-age', '600');
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const text = JSON.stringify(payload, null, 2);
  res.statusCode = status;
  res.setHeader('content-type', 'application/json');
  res.end(text);
}

function waitAbortable(ms: number, req: IncomingMessage): Promise<boolean> {
  const bounded = Math.min(MAX_WAIT_MS, Math.max(0, ms));
  if (bounded <= 0) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve(true);
    }, bounded);
    const onClose = () => {
      cleanup();
      resolve(false);
    };
    const cleanup = () => {
      clearTimeout(timer);
      req.off('close', onClose);
    };
    req.once('close', onClose);
  });
}

function extractHeaders(req: IncomingMessage): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, val] of Object.entries(req.headers)) {
    if (Array.isArray(val)) out[key.toLowerCase()] = val.join(', ');
    else if (typeof val === 'string') out[key.toLowerCase()] = val;
  }
  return out;
}

function extractQuery(url: URL): Record<string, string> {
  const query: Record<string, string> = {};
  url.searchParams.forEach((v, k) => {
    query[k] = v;
  });
  return query;
}

/**
 * Starts a local loopback HTTP runtime serving both:
 *  - Standalone Mock Servers at `/mock/<slug>/...`
 *  - Multi-service Simulators at `/sim/<envSlug>/<serviceBasePath>/...`
 *  - Control endpoints at `/__bhramastra__/status|history|state|config|reset` (see controlAccess.ts for who may call them)
 */
export async function startLocalMockServer(options: LocalMockServerOptions = {}): Promise<LocalMockServerHandle> {
  const host = options.host ?? '127.0.0.1';
  const port = options.port ?? 4010;
  const mockServers = new Map<string, MockServerConfig>();
  const simulators = new Map<string, SimulatorEnvironment>();
  const sequences = new Map<string, number>();
  let history: MockHistoryEntry[] = [];
  const controlOrigins = new Set([...LOCAL_CONSOLE_ORIGINS, ...(options.allowedOrigins ?? []).map(normalizeControlOrigin)]);

  const initialMocks = options.mockServers ?? [createStarterPaymentMockServer('local')];
  for (const m of initialMocks) mockServers.set(m.slug, m);

  const initialSims = options.simulators ?? [createStarterOrderSimulator('local')];
  for (const s of initialSims) simulators.set(s.slug, s);

  const server = http.createServer(async (req, res) => {
    try {
      const method = (req.method ?? 'GET').toUpperCase();
      const parsedUrl = new URL(req.url ?? '/', `http://${host}:${port}`);
      const pathname = parsedUrl.pathname;

      if (pathname.startsWith(CONTROL_PREFIX)) {
        res.setHeader('x-content-type-options', 'nosniff');
        if (!controlAllowed(req.headers, controlOrigins, host)) {
          // No CORS headers: the page that asked cannot read anything, and its preflight fails.
          res.setHeader('vary', 'origin');
          sendJson(res, 403, {
            error: trustedHost(req.headers.host, host)
              ? 'This origin may not control the mock server. Restart it with --allow-origin <address> to allow it.'
              : 'Control requests are answered only under localhost or an IP address. Call the mock server that way.',
          });
          return;
        }
      }
      setCorsHeaders(res, req);
      if (method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
      }

      // Control plane
      if (pathname === '/__bhramastra__/status' && method === 'GET') {
        sendJson(res, 200, {
          ok: true,
          mockServers: [...mockServers.values()].map((m) => ({
            id: m.id,
            name: m.name,
            slug: m.slug,
            url: `http://${host}:${actualPort}/mock/${m.slug}`,
            routeCount: m.routes.length,
          })),
          simulators: [...simulators.values()].map((s) => ({
            id: s.id,
            name: s.name,
            slug: s.slug,
            url: `http://${host}:${actualPort}/sim/${s.slug}`,
            serviceCount: s.services.length,
            activeScenarioId: s.activeScenarioId ?? null,
          })),
          historyCount: history.length,
        });
        return;
      }

      if (pathname === '/__bhramastra__/history' && method === 'GET') {
        sendJson(res, 200, { history });
        return;
      }

      if (pathname === '/__bhramastra__/state' && method === 'GET') {
        const slug = parsedUrl.searchParams.get('slug');
        if (slug) {
          const sim = simulators.get(slug);
          sendJson(res, sim ? 200 : 404, sim ? { slug, state: sim.state } : { error: 'Simulator not found' });
          return;
        }
        const all: Record<string, Record<string, unknown>> = {};
        for (const [k, v] of simulators.entries()) all[k] = v.state;
        sendJson(res, 200, { states: all });
        return;
      }

      if (pathname === '/__bhramastra__/reset' && method === 'POST') {
        history = [];
        sequences.clear();
        for (const [slug, sim] of simulators.entries()) {
          const active = sim.scenarios.find((sc) => sc.id === sim.activeScenarioId);
          simulators.set(slug, { ...sim, state: active ? { ...active.initialState } : {} });
        }
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname === '/__bhramastra__/config' && method === 'POST') {
        const bodyText = await readBody(req);
        const parsed = JSON.parse(bodyText);
        const bundle = mockRuntimeBundleSchema.safeParse(parsed);
        if (bundle.success) {
          if (bundle.data.kind === 'mock-server' && bundle.data.mockServer) {
            mockServers.set(bundle.data.mockServer.slug, bundle.data.mockServer);
            sendJson(res, 200, { ok: true, kind: 'mock-server', slug: bundle.data.mockServer.slug });
            return;
          }
          if (bundle.data.kind === 'simulator' && bundle.data.simulator) {
            simulators.set(bundle.data.simulator.slug, bundle.data.simulator);
            sendJson(res, 200, { ok: true, kind: 'simulator', slug: bundle.data.simulator.slug });
            return;
          }
        }
        const asMock = mockServerConfigSchema.safeParse(parsed);
        if (asMock.success) {
          mockServers.set(asMock.data.slug, asMock.data);
          sendJson(res, 200, { ok: true, kind: 'mock-server', slug: asMock.data.slug });
          return;
        }
        const asSim = simulatorEnvironmentSchema.safeParse(parsed);
        if (asSim.success) {
          simulators.set(asSim.data.slug, asSim.data);
          sendJson(res, 200, { ok: true, kind: 'simulator', slug: asSim.data.slug });
          return;
        }
        sendJson(res, 400, { error: 'Invalid mock server or simulator config payload.' });
        return;
      }

      const body = method === 'GET' || method === 'HEAD' ? '' : await readBody(req);
      const headers = extractHeaders(req);
      const query = extractQuery(parsedUrl);

      // Simulator gateway: /sim/<slug>/...
      const simMatch = pathname.match(/^\/sim\/([^/]+)(\/.*)?$/);
      if (simMatch) {
        const slug = decodeURIComponent(simMatch[1]!);
        const subPath = simMatch[2] || '/';
        const sim = simulators.get(slug);
        if (!sim) {
          sendJson(res, 404, { error: `Simulator "${slug}" not found` });
          return;
        }
        const result = executeSimulatorRequest(
          sim,
          { method, path: subPath, query, headers, body },
          { state: sim.state, sequences },
        );
        simulators.set(slug, { ...sim, state: result.nextState });
        history = appendMockHistory(history, result.historyEntry);

        const waitMs = result.timedOut ? result.timeoutMs : result.delayMs;
        if (!options.skipRealDelay && waitMs > 0) {
          const alive = await waitAbortable(waitMs, req);
          if (!alive) return;
        }
        res.statusCode = result.status;
        for (const [k, v] of Object.entries(result.headers)) res.setHeader(k, v);
        res.setHeader('x-bhramastra-simulated-delay-ms', String(result.delayMs));
        res.end(result.body);
        return;
      }

      // Mock server route: /mock/<slug>/...
      const mockMatch = pathname.match(/^\/mock\/([^/]+)(\/.*)?$/);
      if (mockMatch) {
        const slug = decodeURIComponent(mockMatch[1]!);
        const subPath = mockMatch[2] || '/';
        const mock = mockServers.get(slug);
        if (!mock) {
          sendJson(res, 404, { error: `Mock server "${slug}" not found` });
          return;
        }
        const result = executeMockServerRequest(
          mock,
          { method, path: subPath, query, headers, body },
          { sequences },
        );
        history = appendMockHistory(history, result.historyEntry);

        const waitMs = result.timedOut ? result.timeoutMs : result.delayMs;
        if (!options.skipRealDelay && waitMs > 0) {
          const alive = await waitAbortable(waitMs, req);
          if (!alive) return;
        }
        res.statusCode = result.status;
        for (const [k, v] of Object.entries(result.headers)) res.setHeader(k, v);
        res.setHeader('x-bhramastra-simulated-delay-ms', String(result.delayMs));
        res.end(result.body);
        return;
      }

      // Helpful root index
      if (pathname === '/' && method === 'GET') {
        sendJson(res, 200, {
          name: 'Bhramastra Local Mock & Simulator Server',
          mockServers: [...mockServers.values()].map((m) => `http://${host}:${actualPort}/mock/${m.slug}`),
          simulators: [...simulators.values()].map((s) => `http://${host}:${actualPort}/sim/${s.slug}`),
          control: {
            status: `http://${host}:${actualPort}/__bhramastra__/status`,
            history: `http://${host}:${actualPort}/__bhramastra__/history`,
            state: `http://${host}:${actualPort}/__bhramastra__/state`,
            config: `POST http://${host}:${actualPort}/__bhramastra__/config`,
            reset: `POST http://${host}:${actualPort}/__bhramastra__/reset`,
          },
        });
        return;
      }

      sendJson(res, 404, { error: 'Use /mock/<slug>/... or /sim/<envSlug>/... or /__bhramastra__/status' });
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : 'Mock server error' });
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve());
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;

  return {
    url: `http://${host}:${actualPort}`,
    port: actualPort,
    host,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
    getHistory: () => [...history],
    getState: (slug) => {
      if (slug) return { ...(simulators.get(slug)?.state ?? {}) };
      const first = simulators.values().next().value;
      return first ? { ...first.state } : {};
    },
  };
}
