// @vitest-environment node
import type { ExecutionEvent, RequestDefinition } from '@bhramastra/api-contracts';
import { startWorkbenchFixtureServer } from '@bhramastra/api-testing';
import { describe, expect, it, vi } from 'vitest';
import { createBrowserWorkbenchRunner } from './browserRunner.ts';

const timeouts = { connectMs: 1_000, headersMs: 2_000, totalMs: 3_000 };

function definition(url: string): RequestDefinition {
  return {
    id: 'echo', revision: 1, method: 'GET', url, query: [], headers: [],
    auth: { type: 'bearer', values: { token: { secret: 'fixture-token' } } },
    body: { kind: 'none' },
    settings: { followRedirects: true, maxRedirects: 10, timeouts },
  };
}

function execute(runner: ReturnType<typeof createBrowserWorkbenchRunner>, request: RequestDefinition, events: ExecutionEvent[] = []) {
  return runner.execute(
    { executionId: 'browser-fixture', definition: request },
    { emit: (event) => { events.push(event); } },
    new AbortController().signal,
  );
}

describe('Workbench browser runner', () => {
  it.each([
    'http://example.test/echo',
    'https://example.test:444/echo',
    'https://child.example.test/echo',
  ])('requires approval of the exact scheme, host and port (%s)', async (url) => {
    const resolve = vi.fn();
    const runner = createBrowserWorkbenchRunner({ approvedOrigins: ['https://example.test'], secrets: { resolve } });
    await expect(execute(runner, definition(url))).resolves.toEqual({ outcome: 'config_error', code: 'destination_denied' });
    expect(resolve).not.toHaveBeenCalled();
  });

  it.each(['https://example.test/path', 'https://user@example.test', 'file:///sample'])('rejects a non-origin approval (%s)', (origin) => {
    expect(() => createBrowserWorkbenchRunner({ approvedOrigins: [origin], secrets: { resolve: vi.fn() } }))
      .toThrow('Expected a canonical HTTP(S) origin');
  });

  it('snapshots the caller approval list', async () => {
    const approvedOrigins = ['https://example.test'];
    const resolve = vi.fn();
    const runner = createBrowserWorkbenchRunner({ approvedOrigins, secrets: { resolve } });
    approvedOrigins.push('https://other.example.test');
    await expect(execute(runner, definition('https://other.example.test/echo')))
      .resolves.toEqual({ outcome: 'config_error', code: 'destination_denied' });
    expect(resolve).not.toHaveBeenCalled();
  });

  it('sends an approved authenticated request through native Fetch and redacts the real HTTP echo', async () => {
    const fixture = await startWorkbenchFixtureServer();
    try {
      const syntheticCredential = 'browser-fixture-token';
      const resolve = vi.fn().mockResolvedValue(syntheticCredential);
      const runner = createBrowserWorkbenchRunner({ approvedOrigins: [fixture.origin], secrets: { resolve } });
      const events: ExecutionEvent[] = [];
      const request = {
        ...definition(`${fixture.origin}/echo`),
        method: 'POST', body: { kind: 'raw', mime: 'text/plain', text: 'test payload' } as const,
      };

      await expect(execute(runner, request, events)).resolves.toEqual({ outcome: 'response', status: 200, truncated: false });
      expect(resolve).toHaveBeenCalledTimes(1);
      expect(events.find((event) => event.type === 'timing')).toMatchObject({
        data: { phase: 'wait', state: 'measured', ms: expect.any(Number) },
      });
      const preview = events.find((event) => event.type === 'preview_chunk');
      const echo = JSON.parse(preview?.data.text ?? 'null') as { rawHeaders: string[]; bodyBase64: string };
      expect(echo.bodyBase64).toBe(Buffer.from('test payload').toString('base64'));
      const auth = echo.rawHeaders.findIndex((name, index) => index % 2 === 0 && name.toLowerCase() === 'authorization');
      expect(auth).toBeGreaterThanOrEqual(0);
      expect(echo.rawHeaders[auth + 1]).toBe('[redacted]');
      expect(JSON.stringify(events)).not.toContain(syntheticCredential);
    } finally {
      await fixture.close();
    }
  });

  it('sends a multipart upload with text and file parts to the fixture /upload route', async () => {
    const fixture = await startWorkbenchFixtureServer();
    try {
      const runner = createBrowserWorkbenchRunner({ approvedOrigins: [fixture.origin], secrets: { resolve: vi.fn() } });
      const events: ExecutionEvent[] = [];
      const request: RequestDefinition = {
        ...definition(`${fixture.origin}/upload`),
        auth: { type: 'none' },
        method: 'POST',
        body: {
          kind: 'multipart',
          parts: [
            { kind: 'text', key: 'caption', value: 'hello upload', enabled: true },
            { kind: 'file', key: 'doc', fileRef: 'note.txt', enabled: true, contentType: 'text/plain' },
          ],
        },
      };
      const fileBytes = new TextEncoder().encode('fixture-file-content');
      await expect(runner.execute(
        {
          executionId: 'browser-upload',
          definition: request,
          attachments: [{ partIndex: 1, fileName: 'note.txt', contentType: 'text/plain', bytes: fileBytes }],
        },
        { emit: (event) => { events.push(event); } },
        new AbortController().signal,
      )).resolves.toEqual({ outcome: 'response', status: 200, truncated: false });

      const preview = events.find((event) => event.type === 'preview_chunk');
      const echo = JSON.parse(preview?.data.text ?? 'null') as { contentType: string; bodyBase64: string };
      expect(echo.contentType).toMatch(/^multipart\/form-data; boundary=/);
      const raw = Buffer.from(echo.bodyBase64, 'base64').toString('utf8');
      expect(raw).toContain('name="caption"');
      expect(raw).toContain('hello upload');
      expect(raw).toContain('filename="note.txt"');
      expect(raw).toContain('fixture-file-content');
    } finally {
      await fixture.close();
    }
  });
});
