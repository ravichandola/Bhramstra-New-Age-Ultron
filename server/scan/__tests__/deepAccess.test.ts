import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseApiOrigins, parseExtraPaths } from '../../../src/scan/deepAccess.ts';
import { startScanCompanionServer, type CompanionServerHandle } from '../companion.ts';
import { AuthStore, profileForOrigin } from '../suite/auth.ts';

const EXT = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';
const listen = async (server: Server) => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
};

describe('parsing what was typed', () => {
  it('keeps origins and same-site paths only', () => {
    expect(parseApiOrigins('https://api.test/v1, https://api.test')).toEqual(['https://api.test']);
    expect(parseExtraPaths('reports\n/settings?tab=2\nhttps://app.test/a', 'https://app.test/x')).toEqual(['/reports', '/settings?tab=2', '/a']);
    expect(() => parseApiOrigins('api.test')).toThrow('https://');
    expect(() => parseExtraPaths('https://other.test/a', 'https://app.test/')).toThrow('another site');
  });
});

describe('deep scan of an app behind a login', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bh-deep-'));
  const apiCalls: string[] = [];
  let api: Server;
  let site: Server;
  let origin: string;
  let apiOrigin: string;
  let handle: CompanionServerHandle;

  beforeAll(async () => {
    api = createServer((req, res) => {
      res.setHeader('access-control-allow-origin', '*');
      res.setHeader('access-control-allow-headers', 'authorization');
      if (req.method !== 'OPTIONS') apiCalls.push(`${req.method} ${req.url} ${req.headers.authorization ?? ''}`);
      res.end('ok');
    });
    apiOrigin = await listen(api);
    // Signed out, every page sends the browser to /login, as a single-page app does.
    site = createServer((_req, res) => {
      res.setHeader('content-type', 'text/html');
      res.end(`<title>App</title><h1>Loading</h1><script>
        const token = localStorage.getItem('token');
        if (!token) location.replace('/login');
        else fetch('${apiOrigin}/data', { headers: { Authorization: token } }).then(() => { document.querySelector('h1').textContent = 'Hub'; });
      </script>`);
    });
    origin = await listen(site);
    new AuthStore(join(dir, 'auth')).save(profileForOrigin(origin)!, { cookies: [], origins: [{ origin, localStorage: [{ name: 'token', value: 't0ken' }] }] });
    handle = await startScanCompanionServer({ port: 0, pairingToken: 't', allowedExtensionOrigin: EXT, extraAllowedOrigins: [origin, apiOrigin], allowedOriginsFile: join(dir, 'a.json'), runsDir: join(dir, 'runs'), authDir: join(dir, 'auth') });
  });
  afterAll(async () => {
    await handle.close();
    api.close();
    site.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('uses the saved login, lets the API be read and inspects the listed pages', async () => {
    const headers = { Authorization: 'Bearer t', 'X-Bhramastra-Extension-Origin': EXT, 'Content-Type': 'application/json' };
    const body = { requestId: 'r1', mode: 'deep', domainProfileId: 'generic', targetUrl: `${origin}/master-hub`, maxPages: 1, maxDepth: 2, useSavedLogin: true, apiOrigins: [apiOrigin], extraPaths: ['/reports', '/settings'] };
    const { runId } = (await (await fetch(`${handle.baseUrl}/v1/scans`, { method: 'POST', headers, body: JSON.stringify(body) })).json()) as { runId: string };
    let run = { status: 'queued', pages: [] as { displayUrl: string }[], coverageEvents: [] };
    for (let i = 0; i < 80 && ['queued', 'running'].includes(run.status); i += 1) {
      await new Promise((r) => setTimeout(r, 500));
      const json = (await (await fetch(`${handle.baseUrl}/v1/scans/${runId}`, { headers })).json()) as Record<string, any>;
      run = json.snapshot ?? json.run ?? json;
    }
    expect(run.status).toBe('completed');
    expect(run.pages.map((p) => new URL(p.displayUrl).pathname)).toEqual(['/master-hub', '/reports', '/settings']);
    expect(apiCalls).toContain('GET /data t0ken');
    expect(JSON.stringify(run)).not.toContain('t0ken');
  }, 60_000);
});
