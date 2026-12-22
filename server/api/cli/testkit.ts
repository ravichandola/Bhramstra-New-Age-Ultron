import { createServer, type Server } from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { writePack, type PackInput } from '@bhramastra/api-core';

export const ids = {
  req: '11111111-1111-4111-8111-aaaaaaaaaaaa',
  suite: '22222222-2222-4222-8222-222222222222',
  env: '33333333-3333-4333-8333-333333333333',
};
export const SECRET_VALUE = 'canary-secret-value-91827';

const settings = { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 2_000, headersMs: 5_000, totalMs: 8_000 } };

export interface Fixture { origin: string; hits: string[]; close(): Promise<void> }

/** A tiny HTTP server: /ok answers 200 with JSON and echoes nothing; /fail 500; /drop closes the socket; /echo reflects the Authorization header. */
export async function startServer(): Promise<Fixture> {
  const hits: string[] = [];
  const server: Server = createServer((req, res) => {
    hits.push(`${req.method} ${req.url}`);
    if (req.url === '/ok') { res.writeHead(200, { 'content-type': 'application/json' }).end('{"id":7}'); return; }
    if (req.url === '/fail') { res.writeHead(500).end('boom'); return; }
    if (req.url === '/drop') { req.on('data', () => undefined); req.on('end', () => req.socket.destroy()); return; }
    if (req.url === '/echo') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ seen: req.headers.authorization })); return; }
    res.writeHead(404).end();
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const port = (server.address() as { port: number }).port;
  return { origin: `http://127.0.0.1:${port}`, hits, close: () => new Promise((ok) => { server.close(() => ok()); server.closeAllConnections(); }) };
}

export interface SampleOptions {
  path?: string;
  method?: 'GET' | 'POST';
  assertions?: unknown[];
  approved?: boolean;
  withSecret?: boolean;
  data?: { columns: string[]; rows: Record<string, string>[] } | null;
  onFail?: 'stop' | 'continue';
}

export function samplePackInput(origin: string, o: SampleOptions = {}): PackInput {
  const auth = o.withSecret
    ? { type: 'bearer' as const, values: { token: { secret: 'shop_token' } } }
    : { type: 'none' as const };
  return {
    name: 'Shop API',
    requests: [{
      id: ids.req, name: 'Probe', revision: 1,
      content: {
        format: 1,
        definition: {
          method: o.method ?? 'GET', url: `{{baseUrl}}${o.path ?? '/ok'}`, query: [], headers: [], auth,
          body: o.method === 'POST' ? { kind: 'raw', mime: 'application/json', text: '{}' } : { kind: 'none' }, settings, source: { kind: 'manual' },
        },
        variables: [],
        assertions: (o.assertions ?? [{ type: 'status', op: 'eq', value: 200 }]) as never,
      },
    }],
    suites: [{
      id: ids.suite, name: 'Smoke', revision: 2, approvedRevision: o.approved === false ? null : 2,
      steps: [{ id: 'probe', requestId: ids.req, requestRevision: 1, onFail: o.onFail ?? 'stop' }],
      data: o.data ?? null,
    }],
    environments: [{
      id: ids.env, name: 'Local', revision: 1, kind: 'local', allowedHosts: [],
      values: [{ key: 'baseUrl', value: origin, enabled: true }], authProfiles: {},
    }],
  };
}

/** Writes a pack to a new temp folder and returns the folder. */
export function writePackDir(input: PackInput, mutate?: (files: Record<string, string>) => void): string {
  const dir = join(mkdtempSync(join(tmpdir(), 'bhx-pack-')), 'bhramastra-api');
  const files = writePack(input);
  mutate?.(files);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}
