import type {
  MockHistoryEntry,
  MockResponseBehavior,
  MockRoute,
  MockRuntimeBundle,
  MockServerConfig,
  SimulatorEnvironment,
  SimulatorService,
} from '@bhramastra/api-contracts';

export function mockServerUrl(server: Pick<MockServerConfig, 'baseUrl' | 'slug'>): string {
  const base = (server.baseUrl || 'http://127.0.0.1:4010').replace(/\/+$/, '');
  return `${base}/mock/${server.slug}`;
}

export function simulatorGatewayUrl(env: Pick<SimulatorEnvironment, 'baseUrl' | 'slug'>): string {
  const base = (env.baseUrl || 'http://127.0.0.1:4010').replace(/\/+$/, '');
  return `${base}/sim/${env.slug}`;
}

export function simulatorServiceUrl(
  env: Pick<SimulatorEnvironment, 'baseUrl' | 'slug'>,
  service: Pick<SimulatorService, 'basePath'>,
): string {
  const root = simulatorGatewayUrl(env);
  const path = service.basePath.startsWith('/') ? service.basePath : `/${service.basePath}`;
  return `${root}${path === '/' ? '' : path.replace(/\/+$/, '')}`;
}

export function createRuntimeBundle(
  payload: { kind: 'mock-server'; mockServer: MockServerConfig } | { kind: 'simulator'; simulator: SimulatorEnvironment },
): MockRuntimeBundle {
  if (payload.kind === 'mock-server') {
    return { version: 1, kind: 'mock-server', mockServer: payload.mockServer };
  }
  return { version: 1, kind: 'simulator', simulator: payload.simulator };
}

export function buildEmptyRoute(method: MockRoute['method'] = 'GET', path = '/example'): MockRoute {
  const defaultResponse: MockResponseBehavior = {
    status: 200,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ok: true, id: '{{uuid}}', timestamp: '{{isoDate}}' }, null, 2),
    delayMs: 0,
    timeout: false,
    timeoutMs: 10_000,
  };
  return {
    id: makeLocalId('route'),
    name: `${method} ${path}`,
    description: '',
    enabled: true,
    method,
    path,
    presets: [
      { id: makeLocalId('preset'), name: '200 Success', kind: 'success', response: defaultResponse },
      {
        id: makeLocalId('preset'),
        name: '500 Server Error',
        kind: 'failure',
        response: {
          status: 500,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ error: 'Internal server error' }, null, 2),
          delayMs: 0,
          timeout: false,
          timeoutMs: 10_000,
        },
      },
      {
        id: makeLocalId('preset'),
        name: '504 Timeout',
        kind: 'timeout',
        response: {
          status: 504,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ error: 'Gateway timeout' }, null, 2),
          delayMs: 0,
          timeout: true,
          timeoutMs: 5_000,
        },
      },
    ],
    defaultResponse,
    rules: [],
    defaultStateMutations: [],
  };
}

export function buildBlankMockServer(workspaceId: string, name: string, slug: string): MockServerConfig {
  const now = new Date().toISOString();
  return {
    id: makeLocalId('mock'),
    workspaceId,
    name: name.trim() || 'Untitled Mock API',
    slug: slug.trim() || 'untitled-mock',
    description: '',
    baseUrl: 'http://127.0.0.1:4010',
    corsEnabled: true,
    globalDelayMs: 0,
    routes: [buildEmptyRoute('GET', '/health')],
    createdAt: now,
    updatedAt: now,
  };
}

export function formatLatency(ms: number): string {
  if (ms >= 1000) return `${(ms / 1000).toFixed(ms % 1000 === 0 ? 0 : 1)} s`;
  return `${Math.round(ms)} ms`;
}

export function filterHistory(
  history: readonly MockHistoryEntry[],
  search: string,
  statusFilter: 'all' | '2xx' | '4xx' | '5xx' | 'faults',
): MockHistoryEntry[] {
  const q = search.trim().toLowerCase();
  return history.filter((entry) => {
    if (statusFilter === '2xx' && (entry.status < 200 || entry.status >= 300)) return false;
    if (statusFilter === '4xx' && (entry.status < 400 || entry.status >= 500)) return false;
    if (statusFilter === '5xx' && entry.status < 500) return false;
    if (statusFilter === 'faults' && entry.fault === 'none' && !entry.timedOut) return false;
    if (!q) return true;
    return (
      entry.path.toLowerCase().includes(q) ||
      entry.method.toLowerCase().includes(q) ||
      (entry.serviceName ?? '').toLowerCase().includes(q) ||
      (entry.matchedRouteName ?? '').toLowerCase().includes(q) ||
      (entry.matchedRuleName ?? '').toLowerCase().includes(q) ||
      String(entry.status).includes(q)
    );
  });
}

export function parseJsonSafe(raw: string): { ok: true; value: unknown } | { ok: false; error: string } {
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Invalid JSON' };
  }
}

export function makeLocalId(prefix: string): string {
  const rand = typeof globalThis.crypto?.randomUUID === 'function'
    ? globalThis.crypto.randomUUID().slice(0, 8)
    : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${rand}`;
}

export function extractPortFromBaseUrl(baseUrl: string): number {
  try {
    const u = new URL(baseUrl);
    if (u.port) {
      const p = Number(u.port);
      if (Number.isInteger(p) && p > 0 && p <= 65535) return p;
    }
    return u.protocol === 'https:' ? 443 : 80;
  } catch {
    return 4010;
  }
}
