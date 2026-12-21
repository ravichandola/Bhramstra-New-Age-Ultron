// @vitest-environment node
import { startWorkbenchFixtureServer } from '@bhramastra/api-testing';
import type { ExecutionEvent, RequestDefinition } from '@bhramastra/api-contracts';
import { expect, it, vi } from 'vitest';
import { createRunner, type Transport } from './runner.ts';

it('sends one approved, authenticated request and redacts the real HTTP echo', async () => {
  const fixture = await startWorkbenchFixtureServer();
  try {
    const syntheticCredential = 'runner-fixture-bearer';
    const target = '/echo?tag=runner+fixture';
    const expectedUrl = `${fixture.origin}${target}`;
    const definition: RequestDefinition = {
      id: 'echo',
      revision: 1,
      method: 'GET',
      url: '{{baseUrl}}/echo',
      query: [{ key: 'tag', value: 'runner fixture', enabled: true }],
      headers: [],
      auth: { type: 'bearer', values: { token: { secret: 'fixture-token' } } },
      body: { kind: 'none' },
      settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 1000, headersMs: 2000, totalMs: 3000 } },
    };
    const calls: string[] = [];
    const send = vi.fn<Transport['send']>(async (request, { signal, onSent }) => {
      calls.push('send');
      expect(request.url).toBe(expectedUrl);
      expect(request.headers).toContainEqual(['Authorization', `Bearer ${syntheticCredential}`]);
      const response = await fetch(request.url, {
        method: request.method, headers: request.headers, redirect: 'manual', signal,
      });
      onSent();
      return {
        outcome: 'response',
        status: response.status,
        headers: Array.from(response.headers.entries()),
        body: response.body ?? undefined,
      };
    });
    const runner = createRunner({
      transport: {
        send,
        capabilities: () => ({
          runner: 'cli', protocol: 1, forbiddenHeaders: false, redirectHops: false,
          cookieJar: false, phaseTiming: false, http2: false, maxBodyBytes: 4096, privateNetwork: true,
        }),
      },
      checkDestination: async (url) => { calls.push('approve'); return url === expectedUrl; },
      secrets: {
        async resolve(ref) {
          calls.push('resolve');
          expect(ref.secret).toBe('fixture-token');
          return syntheticCredential;
        },
      },
    });
    const events: ExecutionEvent[] = [];

    const result = await runner.execute(
      { executionId: 'fixture-run', definition, compileOptions: { scopes: { environment: { baseUrl: fixture.origin } } } },
      { emit: (event) => { events.push(event); } },
      new AbortController().signal,
    );

    expect(result).toEqual({ outcome: 'response', status: 200, truncated: false });
    expect(calls).toEqual(['approve', 'resolve', 'send']);
    expect(send).toHaveBeenCalledTimes(1);
    expect(events.map(({ type }) => type)).toEqual(['accepted', 'headers', 'preview_chunk', 'completed']);
    const preview = events.find((event) => event.type === 'preview_chunk');
    const body = JSON.parse(preview?.data.text ?? 'null') as { target: string; rawHeaders: string[] } | null;
    expect(body?.target).toBe(target);
    const headers = body?.rawHeaders ?? [];
    const authIndex = headers.findIndex((name, index) => index % 2 === 0 && name.toLowerCase() === 'authorization');
    expect(authIndex).toBeGreaterThanOrEqual(0);
    expect(headers[authIndex + 1]).toBe('[redacted]');
    expect(JSON.stringify(events)).not.toContain(syntheticCredential);
  } finally {
    await fixture.close();
  }
});
