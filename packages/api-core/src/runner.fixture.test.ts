// @vitest-environment node
import { startWorkbenchFixtureServer } from '@bhramastra/api-testing';
import { workbenchExecuteSchema, type ExecutionEvent, type RequestDefinition } from '@bhramastra/api-contracts';
import { expect, it, vi } from 'vitest';
import { createRedactor } from './responseRedaction.ts';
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
          cookieJar: false, phaseTiming: false, http2: false, maxBodyBytes: 4096,
          privateNetwork: true, cookieHeader: false, rawCapture: false, concurrentSends: false,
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

it('swaps an auth profile via authOverride without mutating the request, captures rawExchange in process, and keeps bridge refusing rawExchange', async () => {
  const fixture = await startWorkbenchFixtureServer();
  try {
    const adminToken = 'admin-profile-canary-111';
    const userToken = 'user-profile-canary-222';
    const definition: RequestDefinition = {
      id: 'profiled',
      revision: 1,
      method: 'GET',
      url: `${fixture.origin}/echo`,
      query: [],
      headers: [],
      auth: { type: 'profile', values: { name: 'admin' } },
      body: { kind: 'none' },
      settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 1000, headersMs: 2000, totalMs: 3000 } },
    };
    const runner = createRunner({
      authProfiles: {
        admin: { type: 'bearer', values: { token: { secret: 'admin_token' } } },
        user: { type: 'bearer', values: { token: { secret: 'user_token' } } },
      },
      transport: {
        capabilities: () => ({
          runner: 'cli', protocol: 1, forbiddenHeaders: false, redirectHops: false,
          cookieJar: false, phaseTiming: false, http2: false, maxBodyBytes: 4096,
          privateNetwork: true, cookieHeader: false, rawCapture: true, concurrentSends: true,
        }),
        send: async (request, { signal, onSent }) => {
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
        },
      },
      checkDestination: async (url) => url === `${fixture.origin}/echo`,
      secrets: {
        resolve: async ({ secret }) => (secret === 'admin_token' ? adminToken : secret === 'user_token' ? userToken : undefined),
      },
    });
    const events: ExecutionEvent[] = [];
    const result = await runner.executeRaw(
      {
        executionId: 'raw-override-run',
        definition,
        overrides: {
          authOverride: { type: 'profile', values: { name: 'user' } },
          extraHeaders: [['X-Run-Override', 'once']],
        },
      },
      { emit: (event) => { events.push(event); } },
      new AbortController().signal,
    );

    expect(result.outcome).toBe('response');
    expect(definition.auth).toEqual({ type: 'profile', values: { name: 'admin' } });
    expect(result.rawExchange?.request.headers).toContainEqual(['Authorization', `Bearer ${userToken}`]);
    expect(result.rawExchange?.request.headers).toContainEqual(['X-Run-Override', 'once']);
    expect(result.rawExchange?.response?.status).toBe(200);
    expect(JSON.stringify(events)).not.toContain(userToken);
    expect(JSON.stringify(events)).not.toContain(adminToken);

    // Late-learned token is masked by createRedactor() in subsequent text/errors.
    const lateToken = 'late-learned-token-canary-999';
    const redactor = createRedactor();
    expect(redactor.text(`before ${lateToken}`)).toContain(lateToken);
    redactor.addSecret(lateToken);
    expect(redactor.text(`Provider failed with ${lateToken}`)).not.toContain(lateToken);

    // Public bridge schema has no rawExchange flag.
    expect(workbenchExecuteSchema.safeParse({
      type: 'BHRAMASTRA_WORKBENCH_EXECUTE',
      version: 1,
      executionId: '9d7f4b1e-6a2c-4c7e-8f1d-3b5a7c9e1f20',
      userId: '3edbca4d-3b8f-45f5-8920-aa8d4b3b68b2',
      workspaceId: '01ba5783-3326-4d0f-9bb7-9fb393aa0c2f',
      definition: { ...definition, auth: { type: 'none' } },
      variables: {},
      rawExchange: true,
    }).success).toBe(false);
  } finally {
    await fixture.close();
  }
});
