import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { Readable } from 'node:stream';
import type { Capabilities } from '@bhramastra/api-contracts';
import type { PhaseTiming, Transport, TransportResult } from '@bhramastra/api-core';
import { Agent, request as undiciRequest } from 'undici';
import { buildBody } from './body.ts';
import { ConnectTimeoutError, createPinnedConnector, type AddressResolver, type ConnectSpan } from './connect.ts';

const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);
const maxTimerDelay = 2_147_483_647;

export interface UndiciTransportOptions {
  /** Last check before bytes leave: the companion refuses any destination the person has not approved. */
  isApproved(url: string): boolean | Promise<boolean>;
  /** Resolves a hostname to the single address the connection uses. Default: the system resolver. */
  resolve?: AddressResolver;
  /** Offer HTTP/2 over TLS. Default true. */
  http2?: boolean;
  /** Largest request body this transport accepts. */
  maxBodyBytes?: number;
}

export interface UndiciTransport extends Transport {
  /** Closes pooled connections. */
  close(): Promise<void>;
}

interface Probe {
  request?: object;
  startedAt: number;
  sentAt?: number;
  headersAt?: number;
  onSent: () => void;
}

const ms = (value: number): number => Math.max(0, Math.round(value * 100) / 100);

/** Connection phases for one request: measured if it opened a connection, reused if it used an open one. */
function connectionPhases(span: ConnectSpan | undefined, secure: boolean): PhaseTiming[] {
  if (!span) return (['dns', 'tcp', 'tls'] as const).map((phase) => ({ phase, state: 'reused' as const }));
  return [
    span.dnsMs === undefined ? { phase: 'dns', state: 'unavailable' } : { phase: 'dns', state: 'measured', ms: ms(span.dnsMs) },
    { phase: 'tcp', state: 'measured', ms: ms(span.tcpMs) },
    secure && span.tlsMs !== undefined ? { phase: 'tls', state: 'measured', ms: ms(span.tlsMs) } : { phase: 'tls', state: 'unavailable' },
  ];
}

/**
 * Sends with undici from the person's own computer: any header, a connection pinned to one resolved address,
 * HTTP/2 over TLS, and phase timing (DNS, TCP, TLS, first byte, transfer). Redirects are the runner's job: this
 * sends exactly one hop. Sends are serialised because connect events carry no request id (see spike S4).
 */
export function createUndiciTransport(options: UndiciTransportOptions): UndiciTransport {
  const http2 = options.http2 ?? true;
  const maxBodyBytes = options.maxBodyBytes ?? 32 * 1024 * 1024;
  let connectMs = 10_000;
  const spans: ConnectSpan[] = [];
  const agent = new Agent({
    allowH2: http2,
    headersTimeout: 0,
    bodyTimeout: 0,
    connect: createPinnedConnector({
      ...(options.resolve ? { resolve: options.resolve } : {}),
      http2,
      connectMs: () => connectMs,
      onConnected: (span) => { spans.push(span); },
    }),
  });

  let probe: Probe | undefined;
  const onCreate = (message: unknown) => {
    const request = (message as { request: object }).request;
    if (probe && probe.request === undefined) probe.request = request;
  };
  const onSendHeaders = (message: unknown) => {
    const { request } = message as { request: object };
    if (probe && probe.request === request && probe.sentAt === undefined) { probe.sentAt = performance.now(); probe.onSent(); }
  };
  const onHeaders = (message: unknown) => {
    const { request } = message as { request: object };
    if (probe && probe.request === request && probe.headersAt === undefined) probe.headersAt = performance.now();
  };
  subscribe('undici:request:create', onCreate);
  subscribe('undici:client:sendHeaders', onSendHeaders);
  subscribe('undici:request:headers', onHeaders);

  let queue: Promise<unknown> = Promise.resolve();

  async function sendOne(
    request: Parameters<Transport['send']>[0],
    { signal, deadlines, onSent, attachments }: Parameters<Transport['send']>[1],
    /** Called when this send is finished with the connection: at once on a failure, when the body closes on success. */
    release: () => void,
  ): Promise<TransportResult> {
    const result = await sendHop(request, { signal, deadlines, onSent, attachments }, release);
    if (result.outcome !== 'response') release();
    return result;
  }

  async function sendHop(
    request: Parameters<Transport['send']>[0],
    { signal, deadlines, onSent, attachments }: Parameters<Transport['send']>[1],
    release: () => void,
  ): Promise<TransportResult> {
    if (signal.aborted) return { outcome: 'transport_error', phase: 'wait' };
    if ((await options.isApproved(request.url)) !== true) return { outcome: 'config_error', code: 'destination_denied' };
    const built = buildBody(request.body, attachments);
    if (!built.ok) return built.error;
    if ((built.built.bytes?.byteLength ?? 0) > maxBodyBytes) return { outcome: 'config_error', code: 'request_body_too_large' };

    const headers: string[] = [];
    let hasContentType = false;
    for (const [name, value] of request.headers) {
      const lower = name.toLowerCase();
      if (lower === 'content-type') {
        if (built.built.forceContentType) continue;
        hasContentType = true;
      }
      headers.push(name, value);
    }
    if (built.built.contentType && !hasContentType) headers.push('Content-Type', built.built.contentType);

    const url = new URL(request.url);
    const secure = url.protocol === 'https:';
    connectMs = Math.min(deadlines.connectMs, maxTimerDelay);
    const headersTimer = new AbortController();
    const startedAt = performance.now();
    const connectionsBefore = spans.length;
    const current: Probe = { startedAt, onSent };
    probe = current;
    const alarm = setTimeout(() => headersTimer.abort(), Math.min(deadlines.headersMs, maxTimerDelay));
    let response: Awaited<ReturnType<typeof undiciRequest>>;
    try {
      response = await undiciRequest(request.url, {
        dispatcher: agent,
        method: request.method as 'GET',
        headers,
        ...(built.built.bytes ? { body: built.built.bytes } : {}),
        signal: AbortSignal.any([signal, headersTimer.signal]),
      });
    } catch (error) {
      probe = undefined;
      if (signal.aborted) return current.sentAt === undefined ? { outcome: 'transport_error', phase: 'wait' } : afterHandoff(request.method);
      if (headersTimer.signal.aborted) return { outcome: 'timeout', deadline: 'headers' };
      const code = (error as { code?: string; cause?: { code?: string } } | undefined);
      const reason = code?.code ?? code?.cause?.code;
      if (error instanceof ConnectTimeoutError || reason === 'BHRAMASTRA_CONNECT_TIMEOUT' || code?.cause instanceof ConnectTimeoutError) {
        return { outcome: 'timeout', deadline: 'connect' };
      }
      if (current.sentAt === undefined) {
        return { outcome: 'transport_error', phase: reason === 'ENOTFOUND' || reason === 'EAI_AGAIN' ? 'dns' : 'tcp' };
      }
      return afterHandoff(request.method);
    } finally {
      clearTimeout(alarm);
      probe = undefined;
    }
    onSent();
    const headersAt = current.headersAt ?? performance.now();
    const connection = spans.slice(connectionsBefore).find((span) => span.finishedAt >= startedAt);
    const firstByteMs = headersAt - (current.sentAt ?? startedAt);

    const responseHeaders: [string, string][] = [];
    for (const [name, value] of Object.entries(response.headers)) {
      if (Array.isArray(value)) for (const item of value) responseHeaders.push([name, item]);
      else if (value !== undefined) responseHeaders.push([name, value]);
    }

    let endedAt: number | undefined;
    response.body.once('end', () => { endedAt = performance.now(); });
    response.body.once('close', release);
    const stream = Readable.toWeb(response.body) as ReadableStream<Uint8Array>;
    return {
      outcome: 'response',
      status: response.statusCode,
      headers: responseHeaders,
      body: stream,
      headerWaitMs: ms(headersAt - startedAt),
      phases: [...connectionPhases(connection, secure), { phase: 'ttfb', state: 'measured', ms: ms(firstByteMs) }],
      transferTiming: () => endedAt === undefined
        ? { phase: 'transfer', state: 'unavailable' }
        : { phase: 'transfer', state: 'measured', ms: ms(endedAt - headersAt) },
    };
  }

  return {
    capabilities: (): Capabilities => ({
      runner: 'companion', protocol: 1, forbiddenHeaders: true, redirectHops: true, cookieJar: true, phaseTiming: true,
      http2, maxBodyBytes, privateNetwork: true, cookieHeader: true, rawCapture: false, concurrentSends: false,
    }),
    async send(request, sendOptions) {
      let release!: () => void;
      const done = new Promise<void>((resolve) => { release = resolve; });
      const previous = queue;
      queue = done;
      await previous;
      try {
        return await sendOne(request, sendOptions, release);
      } catch (error) {
        release();
        throw error;
      }
    },
    async close() {
      unsubscribe('undici:request:create', onCreate);
      unsubscribe('undici:client:sendHeaders', onSendHeaders);
      unsubscribe('undici:request:headers', onHeaders);
      await agent.close();
    },
  };
}

function afterHandoff(method: string): TransportResult {
  return safeMethods.has(method.toUpperCase()) ? { outcome: 'transport_error', phase: 'wait' } : { outcome: 'outcome_unknown' };
}
