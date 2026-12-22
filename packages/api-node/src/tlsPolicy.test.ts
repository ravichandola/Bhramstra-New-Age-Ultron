// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createUndiciTransport } from './transport.ts';

it('T09 rejects an untrusted TLS fixture before application input is delivered', async () => {
  // Disposable test-only key material; no provider, customer key or system trust store is changed.
  const dir = mkdtempSync(join(tmpdir(), 'bhramastra-tls-policy-'));
  let received = 0;
  try {
    const key = join(dir, 'fixture.key');
    const cert = join(dir, 'fixture.crt');
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
      '-subj', '/CN=untrusted.fixture.test', '-keyout', key, '-out', cert], { stdio: 'ignore' });
    const server = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (_req, res) => { received++; res.end('fixture'); });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    const transport = createUndiciTransport({ isApproved: () => true, resolve: async () => '127.0.0.1' });
    try {
      const deadlines = { connectMs: 2_000, headersMs: 3_000, totalMs: 4_000 };
      const result = await transport.send({
        url: `https://untrusted.fixture.test:${port}/`, method: 'POST', headers: [],
        body: { kind: 'raw', mime: 'text/plain', text: 'synthetic-tls-input' },
        settings: { followRedirects: false, maxRedirects: 0, timeouts: deadlines },
      }, { signal: new AbortController().signal, deadlines, onSent: () => undefined });
      expect(result.outcome).toBe('transport_error');
      expect(received).toBe(0);
    } finally {
      await transport.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
