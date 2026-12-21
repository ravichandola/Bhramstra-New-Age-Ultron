import type {
  Capabilities, ExecutionEvent, ExecutionResult, RequestDefinition,
} from '@bhramastra/api-contracts';
import { describe, expect, it } from 'vitest';

/** The slice of a runner the contract needs. `createRunner(...)` from api-core satisfies it. */
export interface ContractRunner {
  capabilities(): Capabilities;
  execute(
    input: {
      executionId: string;
      definition: unknown;
      attachments?: readonly { partIndex: number; fileName: string; contentType: string; bytes: Uint8Array }[];
    },
    sink: { emit(event: ExecutionEvent): void },
    signal: AbortSignal,
  ): Promise<ExecutionResult>;
}

export interface RunnerFactoryOptions {
  /** The only origin the runner may send to (the fixture server). */
  origin: string;
  /** Lower the preview cap so truncation can be tested with a small body. */
  previewBytes?: number;
  /** Resolves every secret name to the given value. */
  secretValue: string;
}

export type RunnerFactory = (options: RunnerFactoryOptions) => ContractRunner | Promise<ContractRunner>;

type Echo = { method: string; target: string; rawHeaders: string[]; bodyBase64: string; contentType?: string | null };

const timeouts = { connectMs: 2000, headersMs: 3000, totalMs: 5000 };

function define(url: string, patch: Partial<RequestDefinition> = {}): RequestDefinition {
  return {
    id: 'contract', revision: 1, method: 'GET', url, query: [], headers: [], auth: { type: 'none' },
    body: { kind: 'none' },
    settings: { followRedirects: false, maxRedirects: 0, timeouts },
    ...patch,
  };
}

function headerValues(echo: Echo, name: string): string[] {
  const values: string[] = [];
  for (let i = 0; i < echo.rawHeaders.length; i += 2) {
    if (echo.rawHeaders[i]!.toLowerCase() === name.toLowerCase()) values.push(echo.rawHeaders[i + 1]!);
  }
  return values;
}

/**
 * Behaviour every runner must have, whichever transport it uses. A runner may lack a capability, but it must say so
 * in `capabilities()` and refuse the request instead of pretending. Do not skip or weaken a case to make a runner
 * pass: mark the capability instead.
 */
export function runRunnerContract(name: string, makeRunner: RunnerFactory, fixtureOrigin: () => string): void {
  const secretValue = 'contract-secret-canary-7f3a';

  async function run(
    definition: RequestDefinition,
    options: {
      signal?: AbortSignal; previewBytes?: number; attachments?: Parameters<ContractRunner['execute']>[0]['attachments'];
      runner?: ContractRunner;
    } = {},
  ) {
    const runner = options.runner ?? await makeRunner({
      origin: fixtureOrigin(), secretValue,
      ...(options.previewBytes === undefined ? {} : { previewBytes: options.previewBytes }),
    });
    const events: ExecutionEvent[] = [];
    const result = await runner.execute(
      { executionId: 'contract-run', definition, ...(options.attachments ? { attachments: options.attachments } : {}) },
      { emit: (event) => { events.push(event); } },
      options.signal ?? new AbortController().signal,
    );
    return { result, events, runner };
  }

  const echoOf = (events: ExecutionEvent[]): Echo => {
    const text = events.filter((event) => event.type === 'preview_chunk').map((event) => event.data.text).join('');
    return JSON.parse(text) as Echo;
  };

  describe(`runner contract: ${name}`, () => {
    it('declares capabilities that are valid and honest about the runner kind', async () => {
      const caps = (await makeRunner({ origin: fixtureOrigin(), secretValue })).capabilities();
      expect(caps.protocol).toBe(1);
      expect(caps.maxBodyBytes).toBeGreaterThan(0);
      if (caps.phaseTiming) expect(caps.runner).not.toBe('browser');
    });

    it('emits ordered events that start with accepted and end with exactly one outcome', async () => {
      const { events, result } = await run(define(`${fixtureOrigin()}/echo`));
      expect(result).toMatchObject({ outcome: 'response', status: 200 });
      expect(events[0]?.type).toBe('accepted');
      expect(events.map((event) => event.seq)).toEqual(events.map((_, index) => index + 1));
      expect(events.filter((event) => event.type === 'completed' || event.type === 'error')).toHaveLength(1);
      expect(events.at(-1)?.type).toBe('completed');
    });

    it('keeps the query in the order it was written, including a repeated key', async () => {
      const { events } = await run(define(`${fixtureOrigin()}/echo`, {
        query: [
          { key: 'b', value: '2', enabled: true }, { key: 'a', value: '1', enabled: true },
          { key: 'b', value: '3', enabled: true }, { key: 'skip', value: 'x', enabled: false },
        ],
      }));
      expect(echoOf(events).target).toBe('/echo?b=2&a=1&b=3');
    });

    it('sends repeated headers so the server sees every value', async () => {
      const { events } = await run(define(`${fixtureOrigin()}/echo`, {
        headers: [
          { key: 'X-Dup', value: 'one', enabled: true }, { key: 'X-Dup', value: 'two', enabled: true },
        ],
      }));
      // Some stacks join repeated headers with a comma; the server must still see both values, in order.
      expect(headerValues(echoOf(events), 'x-dup').join(', ')).toBe('one, two');
    });

    describe('request bodies', () => {
      it('sends a raw body with its media type', async () => {
        const { events } = await run(define(`${fixtureOrigin()}/echo`, {
          method: 'POST', body: { kind: 'raw', mime: 'application/json', text: '{"a":1}' },
        }));
        const echo = echoOf(events);
        expect(Buffer.from(echo.bodyBase64, 'base64').toString()).toBe('{"a":1}');
        expect(headerValues(echo, 'content-type')[0]).toMatch(/^application\/json/);
      });

      it('sends a urlencoded body, skipping disabled fields', async () => {
        const { events } = await run(define(`${fixtureOrigin()}/echo`, {
          method: 'POST',
          body: {
            kind: 'urlencoded',
            fields: [
              { key: 'a', value: 'x y', enabled: true }, { key: 'b', value: '&', enabled: true },
              { key: 'off', value: '1', enabled: false },
            ],
          },
        }));
        const echo = echoOf(events);
        expect(Buffer.from(echo.bodyBase64, 'base64').toString()).toBe('a=x+y&b=%26');
        expect(headerValues(echo, 'content-type')[0]).toMatch(/^application\/x-www-form-urlencoded/);
      });

      it('sends multipart with text and file parts and a generated boundary', async () => {
        const { events, result } = await run(define(`${fixtureOrigin()}/upload`, {
          method: 'POST',
          body: {
            kind: 'multipart',
            parts: [
              { kind: 'text', key: 'caption', value: 'hello upload', enabled: true },
              { kind: 'file', key: 'doc', fileRef: 'note.txt', enabled: true, contentType: 'text/plain' },
            ],
          },
        }), {
          attachments: [{
            partIndex: 1, fileName: 'note.txt', contentType: 'text/plain',
            bytes: new TextEncoder().encode('file-bytes-here'),
          }],
        });
        expect(result).toMatchObject({ outcome: 'response', status: 200 });
        const echo = echoOf(events);
        expect(echo.contentType).toMatch(/^multipart\/form-data; boundary=/);
        const raw = Buffer.from(echo.bodyBase64, 'base64').toString();
        expect(raw).toContain('name="caption"');
        expect(raw).toContain('hello upload');
        expect(raw).toContain('filename="note.txt"');
        expect(raw).toContain('file-bytes-here');
      });

      it('refuses a multipart file part whose bytes were not provided, before sending', async () => {
        const { result, events } = await run(define(`${fixtureOrigin()}/upload`, {
          method: 'POST',
          body: { kind: 'multipart', parts: [{ kind: 'file', key: 'doc', fileRef: 'gone.txt', enabled: true }] },
        }));
        expect(result.outcome).toBe('config_error');
        expect(events.some((event) => event.type === 'headers')).toBe(false);
      });

      it('sends a binary body byte for byte', async () => {
        const bytes = Uint8Array.from([0, 255, 128, 65, 10, 13]);
        const { events, result } = await run(define(`${fixtureOrigin()}/upload`, {
          method: 'POST', body: { kind: 'binary', fileRef: 'blob.bin', contentType: 'application/octet-stream' },
        }), { attachments: [{ partIndex: 0, fileName: 'blob.bin', contentType: 'application/octet-stream', bytes }] });
        expect(result).toMatchObject({ outcome: 'response', status: 200 });
        const echo = echoOf(events);
        expect([...Buffer.from(echo.bodyBase64, 'base64')]).toEqual([...bytes]);
        expect(echo.contentType).toBe('application/octet-stream');
      });
    });

    describe('redirects', () => {
      it('follows hops and reports each one when the runner can, otherwise returns the redirect itself', async () => {
        const { result, events, runner } = await run(define(`${fixtureOrigin()}/r/chain/3`, {
          settings: { followRedirects: true, maxRedirects: 5, timeouts },
        }));
        const hops = events.filter((event) => event.type === 'redirect');
        if (runner.capabilities().redirectHops) {
          expect(result).toMatchObject({ outcome: 'response', status: 200 });
          expect(hops.map((event) => event.data.hop)).toEqual([1, 2, 3]);
        } else {
          expect(result).toMatchObject({ outcome: 'response', status: 302 });
          expect(hops).toHaveLength(0);
        }
      });

      it('stops a redirect loop at the limit when it follows redirects', async () => {
        const { result, runner } = await run(define(`${fixtureOrigin()}/r/loop`, {
          settings: { followRedirects: true, maxRedirects: 3, timeouts },
        }));
        if (runner.capabilities().redirectHops) expect(result).toEqual({ outcome: 'config_error', code: 'too_many_redirects' });
        else expect(result).toMatchObject({ outcome: 'response', status: 302 });
      });

      it('does not follow when following is off, even if the runner can', async () => {
        const { result, events } = await run(define(`${fixtureOrigin()}/r/chain/3`));
        expect(result).toMatchObject({ outcome: 'response', status: 302 });
        expect(events.filter((event) => event.type === 'redirect')).toHaveLength(0);
      });
    });

    describe('cancel', () => {
      it('cancelled before sending reports that nothing was sent', async () => {
        const controller = new AbortController();
        controller.abort();
        const { result, events } = await run(define(`${fixtureOrigin()}/echo`), { signal: controller.signal });
        expect(result).toEqual({ outcome: 'cancelled', sent: false });
        expect(events.some((event) => event.type === 'headers')).toBe(false);
      });

      it('cancelled while waiting for the response reports that it was sent', async () => {
        const controller = new AbortController();
        setTimeout(() => controller.abort(), 150);
        const started = Date.now();
        const { result } = await run(define(`${fixtureOrigin()}/hold`, {
          settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 2000, headersMs: 8000, totalMs: 9000 } },
        }), { signal: controller.signal });
        expect(result).toEqual({ outcome: 'cancelled', sent: true });
        expect(Date.now() - started).toBeLessThan(3000);
      });
    });

    describe('deadlines', () => {
      it('stops waiting for response headers at the headers deadline', async () => {
        const { result } = await run(define(`${fixtureOrigin()}/hold`, {
          settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 2000, headersMs: 120, totalMs: 5000 } },
        }));
        expect(result).toEqual({ outcome: 'timeout', deadline: 'headers' });
      });

      it('stops a slow body at the total deadline', async () => {
        const { result } = await run(define(`${fixtureOrigin()}/stream`, {
          settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 2000, headersMs: 3000, totalMs: 40 } },
        }));
        expect(result).toEqual({ outcome: 'timeout', deadline: 'total' });
      });
    });

    describe('limits', () => {
      it('truncates a response preview at the cap and says so', async () => {
        const { result, events } = await run(define(`${fixtureOrigin()}/big`), { previewBytes: 1024 });
        expect(result).toEqual({ outcome: 'response', status: 200, truncated: true });
        const text = events.filter((event) => event.type === 'preview_chunk').map((event) => event.data.text).join('');
        expect(text.length).toBe(1024);
      });

      it('refuses a request body larger than it declares it can send, before sending', async () => {
        const runner = await makeRunner({ origin: fixtureOrigin(), secretValue });
        const limit = runner.capabilities().maxBodyBytes;
        if (limit > 8 * 1024 * 1024) return; // too large to build here; the cap is checked in the runner's own tests
        const { result, events } = await run(define(`${fixtureOrigin()}/echo`, {
          method: 'POST', body: { kind: 'raw', mime: 'text/plain', text: 'a'.repeat(limit + 1) },
        }), { runner });
        expect(result).toEqual({ outcome: 'config_error', code: 'request_body_too_large' });
        expect(events.some((event) => event.type === 'headers')).toBe(false);
      });
    });

    describe('redaction', () => {
      it('never shows a secret, resolved from its name, in events or results', async () => {
        const { events, result } = await run(define(`${fixtureOrigin()}/echo`, {
          auth: { type: 'bearer', values: { token: { secret: 'contract-token' } } },
        }));
        expect(result).toMatchObject({ outcome: 'response', status: 200 });
        const echo = echoOf(events);
        expect(headerValues(echo, 'authorization')).toEqual(['[redacted]']);
        expect(JSON.stringify({ events, result })).not.toContain(secretValue);
      });
    });

    describe('capabilities that may be missing', () => {
      it('either sends a Host override or refuses it before sending', async () => {
        const runner = await makeRunner({ origin: fixtureOrigin(), secretValue });
        const { result, events } = await run(define(`${fixtureOrigin()}/echo`, {
          headers: [{ key: 'Host', value: 'override.example.test', enabled: true }],
        }), { runner });
        if (runner.capabilities().forbiddenHeaders) {
          expect(result).toMatchObject({ outcome: 'response', status: 200 });
          expect(headerValues(echoOf(events), 'host')).toEqual(['override.example.test']);
        } else {
          expect(result).toEqual({ outcome: 'config_error', code: 'unsupported_header' });
          expect(events.some((event) => event.type === 'headers')).toBe(false);
        }
      });

      it('either sends a Cookie header or refuses it before sending', async () => {
        const runner = await makeRunner({ origin: fixtureOrigin(), secretValue });
        const { result, events } = await run(define(`${fixtureOrigin()}/echo`, {
          headers: [{ key: 'Cookie', value: 'manual=1', enabled: true }],
        }), { runner });
        if (runner.capabilities().forbiddenHeaders) {
          // The server received it; the echo shows it masked, as every cookie value is.
          expect(headerValues(echoOf(events), 'cookie')).toEqual(['[redacted]']);
          expect(JSON.stringify(events)).not.toContain('manual=1');
        } else {
          expect(result).toEqual({ outcome: 'config_error', code: 'unsupported_header' });
        }
      });

      it('claims phase timing only if it reports DNS, TCP or TLS honestly', async () => {
        const { events, runner } = await run(define(`${fixtureOrigin()}/echo`));
        const timings = events.filter((event) => event.type === 'timing');
        if (runner.capabilities().phaseTiming) {
          expect(timings.some((event) => event.data.phase === 'tcp' || event.data.phase === 'dns')).toBe(true);
          expect(timings.some((event) => event.data.phase === 'ttfb' || event.data.phase === 'wait')).toBe(true);
        } else {
          expect(timings.filter((event) => ['dns', 'tcp', 'tls'].includes(event.data.phase)
            && event.data.state === 'measured')).toEqual([]);
        }
      });

      it('keeps cookies between requests only if it claims a cookie jar', async () => {
        const runner = await makeRunner({ origin: fixtureOrigin(), secretValue });
        if (!runner.capabilities().cookieJar) return;
        await run(define(`${fixtureOrigin()}/cookies`), { runner });
        const { events } = await run(define(`${fixtureOrigin()}/echo`), { runner });
        // Sent from the jar (the server echoes the header, masked), and the cookie value never appears in events.
        expect(headerValues(echoOf(events), 'cookie')).toEqual(['[redacted]']);
        expect(JSON.stringify(events)).not.toContain('sample=1');
      });
    });
  });
}
