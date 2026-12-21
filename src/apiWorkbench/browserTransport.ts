import type { Transport, TransportResult } from '@bhramastra/api-core';

const maxRequestBytes = 2 * 1024 * 1024;
const maxTimerDelay = 2_147_483_647;
const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

interface Options {
  isApproved(url: string): boolean;
  fetchRequest?: typeof fetch;
}

function failureAfterHandoff(method: string): TransportResult {
  return safeMethods.has(method.toUpperCase())
    ? { outcome: 'transport_error', phase: 'wait' }
    : { outcome: 'outcome_unknown' };
}

export function createBrowserTransport({ isApproved, fetchRequest }: Options): Transport {
  const sendFetch: typeof fetch = fetchRequest ?? ((request) => globalThis.fetch(request));

  return {
    capabilities: () => ({
      runner: 'browser',
      protocol: 1,
      forbiddenHeaders: false,
      redirectHops: false,
      cookieJar: false,
      phaseTiming: false,
      http2: false,
      maxBodyBytes: maxRequestBytes,
      privateNetwork: true,
    }),
    async send(request, { signal, deadlines, onSent }) {
      if (signal.aborted) return { outcome: 'transport_error', phase: 'wait' };
      if (isApproved(request.url) !== true) return { outcome: 'config_error', code: 'destination_denied' };

      const body = request.body;
      if (body?.kind === 'binary' || body?.kind === 'multipart') {
        return { outcome: 'config_error', code: 'unsupported_body' };
      }
      if (body && (body.text.length > maxRequestBytes || new TextEncoder().encode(body.text).byteLength > maxRequestBytes)) {
        return { outcome: 'config_error', code: 'request_body_too_large' };
      }

      const headerTimeout = new AbortController();
      let outgoing: Request;
      try {
        const headers = new Headers(request.headers);
        if (body && !headers.has('Content-Type')) {
          headers.set('Content-Type', body.kind === 'raw' ? body.mime : 'application/x-www-form-urlencoded;charset=UTF-8');
        }
        outgoing = new Request(request.url, {
          method: request.method,
          headers,
          body: body?.text,
          signal: AbortSignal.any([signal, headerTimeout.signal]),
          credentials: 'omit',
          redirect: 'manual',
          cache: 'no-store',
          referrerPolicy: 'no-referrer',
        });
      } catch {
        return { outcome: 'config_error', code: 'unsupported_request' };
      }

      if (signal.aborted) return { outcome: 'transport_error', phase: 'wait' };
      const headerBudget = Math.min(deadlines.headersMs, maxTimerDelay);
      const expiresAt = performance.now() + headerBudget;
      const alarm = setTimeout(() => headerTimeout.abort(), headerBudget);
      let response: Response;
      let headerWaitMs: number;
      try {
        // Fetch cannot tell us exactly when the first byte leaves this process.
        onSent();
        const fetchStartedAt = performance.now();
        response = await sendFetch(outgoing);
        headerWaitMs = performance.now() - fetchStartedAt;
      } catch {
        if (!signal.aborted && (headerTimeout.signal.aborted || performance.now() >= expiresAt)) {
          return { outcome: 'timeout', deadline: 'headers' };
        }
        return failureAfterHandoff(outgoing.method);
      } finally {
        clearTimeout(alarm);
      }

      if (signal.aborted || headerTimeout.signal.aborted || performance.now() >= expiresAt) {
        headerTimeout.abort();
        void response.body?.cancel().catch(() => undefined);
        return signal.aborted ? failureAfterHandoff(outgoing.method) : { outcome: 'timeout', deadline: 'headers' };
      }
      if (response.type === 'opaqueredirect' || response.type === 'opaque') {
        return {
          outcome: 'response_unavailable',
          reason: response.type === 'opaqueredirect' ? 'opaque_redirect' : 'opaque_response',
        };
      }
      if (response.status === 0) return failureAfterHandoff(outgoing.method);

      return {
        outcome: 'response',
        status: response.status,
        headers: Array.from(response.headers.entries()),
        body: response.body ?? undefined,
        headerWaitMs,
      };
    },
  };
}
