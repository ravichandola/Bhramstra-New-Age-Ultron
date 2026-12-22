import type { Transport, TransportResult } from '@bhramastra/api-core';

/** Methods that can be repeated without a second effect (RFC 9110). */
const IDEMPOTENT = new Set(['GET', 'HEAD', 'PUT', 'DELETE', 'OPTIONS', 'TRACE']);
/** Errors that prove no byte of the request reached the server. */
const BEFORE_SEND: Record<string, 'dns' | 'tcp'> = { ENOTFOUND: 'dns', EAI_AGAIN: 'dns', ECONNREFUSED: 'tcp', EHOSTUNREACH: 'tcp', ENETUNREACH: 'tcp' };

function errorCode(error: unknown): string | undefined {
  const cause = (error as { cause?: { code?: unknown } } | null)?.cause;
  return typeof cause?.code === 'string' ? cause.code : undefined;
}

/**
 * What a failed `fetch` means (WB-EXE outcome rules). A failure that proves nothing was sent is a plain transport
 * error. A failure after the request may have left is `outcome_unknown` for a method that is not idempotent: the
 * server may have acted, so the CLI never sends it again and never calls it a pass or a clean failure.
 */
export function classifySendFailure(method: string, error: unknown): TransportResult {
  const code = errorCode(error);
  const before = code ? BEFORE_SEND[code] : undefined;
  if (before) return { outcome: 'transport_error', phase: before };
  return IDEMPOTENT.has(method.toUpperCase()) ? { outcome: 'transport_error', phase: 'transfer' } : { outcome: 'outcome_unknown' };
}

/** A transport over Node's `fetch`. Text bodies only; follows no redirect itself (the runner decides, hop by hop). */
export function createNodeTransport(fetchImpl: typeof fetch = fetch): Transport {
  return {
    capabilities: () => ({
      runner: 'cli', protocol: 1, forbiddenHeaders: true, redirectHops: true, cookieJar: false, phaseTiming: false,
      http2: false, maxBodyBytes: 5 * 1024 * 1024, privateNetwork: true, cookieHeader: false, rawCapture: false, concurrentSends: false,
    }),
    async send(request, { signal, onSent }) {
      const headers = new Headers(request.headers);
      let body: string | undefined;
      const requestBody = request.body;
      if (requestBody?.kind === 'raw') {
        body = requestBody.text;
        if (!headers.has('content-type')) headers.set('content-type', requestBody.mime);
      } else if (requestBody?.kind === 'urlencoded') {
        body = requestBody.text;
        if (!headers.has('content-type')) headers.set('content-type', 'application/x-www-form-urlencoded');
      } else if (requestBody) {
        return { outcome: 'config_error', code: 'unsupported_body_in_cli' };
      }
      const started = performance.now();
      onSent();
      try {
        const response = await fetchImpl(request.url, { method: request.method, headers, body, redirect: 'manual', signal });
        const headerWaitMs = performance.now() - started;
        return {
          outcome: 'response',
          status: response.status,
          headers: [...response.headers.entries()],
          ...(response.body ? { body: response.body as ReadableStream<Uint8Array> } : {}),
          headerWaitMs,
        };
      } catch (error) {
        if (signal.aborted) return { outcome: 'transport_error', phase: 'transfer' };
        return classifySendFailure(request.method, error);
      }
    },
  };
}
