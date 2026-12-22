import { BRIDGE_LIMITS } from '@bhramastra/api-contracts';
import { encodeMultipart, type Transport, type TransportAttachment, type TransportResult } from '@bhramastra/api-core';

const maxRequestBytes = 2 * 1024 * 1024;
const maxTimerDelay = 2_147_483_647;
const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

function toOwnedBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  if (bytes.buffer instanceof ArrayBuffer && bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) {
    return bytes as Uint8Array<ArrayBuffer>;
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy;
}

function randomHex(bytes: number): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
}

function buildRequestBody(
  body: Parameters<Transport['send']>[0]['body'],
  attachments: readonly TransportAttachment[] = [],
): { ok: true; body?: BodyInit; contentType?: string; forceContentType?: boolean } | { ok: false; error: TransportResult } {
  if (!body) return { ok: true };
  if (body.kind === 'raw' || body.kind === 'urlencoded') {
    if (body.text.length > maxRequestBytes || new TextEncoder().encode(body.text).byteLength > maxRequestBytes) {
      return { ok: false, error: { outcome: 'config_error', code: 'request_body_too_large' } };
    }
    return {
      ok: true,
      body: body.text,
      contentType: body.kind === 'raw' ? body.mime : 'application/x-www-form-urlencoded;charset=UTF-8',
    };
  }
  let totalBytes = 0;
  const byIndex = new Map<number, TransportAttachment>();
  for (const att of attachments) {
    totalBytes += att.bytes.byteLength;
    byIndex.set(att.partIndex, att);
  }
  if (totalBytes > BRIDGE_LIMITS.attachmentBytes) {
    return { ok: false, error: { outcome: 'config_error', code: 'body_too_large' } };
  }
  if (body.kind === 'binary') {
    const file = byIndex.get(0);
    if (!file) return { ok: false, error: { outcome: 'config_error', code: 'missing_file', name: body.fileRef } };
    return {
      ok: true,
      body: toOwnedBytes(file.bytes),
      contentType: body.contentType || file.contentType || 'application/octet-stream',
    };
  }
  // Encoded here rather than by FormData, which turns a typed text part into a file called "blob": the companion
  // sends the same request as a field, and a server can accept one and refuse the other.
  const encoded = encodeMultipart(body, attachments, `----bhramastra${randomHex(12)}`);
  if (!encoded.ok) return { ok: false, error: { outcome: 'config_error', code: 'missing_file', name: encoded.missingPart } };
  return { ok: true, body: toOwnedBytes(encoded.bytes), contentType: encoded.contentType, forceContentType: true };
}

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
      cookieHeader: false,
      rawCapture: true,
      concurrentSends: true,
    }),
    async send(request, { signal, deadlines, onSent, attachments }) {
      if (signal.aborted) return { outcome: 'transport_error', phase: 'wait' };
      if (isApproved(request.url) !== true) return { outcome: 'config_error', code: 'destination_denied' };

      const built = buildRequestBody(request.body, attachments);
      if (!built.ok) return built.error;

      const headerTimeout = new AbortController();
      let outgoing: Request;
      try {
        const headers = new Headers(request.headers);
        if (built.forceContentType && built.contentType) {
          // Multipart carries its boundary in the Content-Type, so the caller's own value cannot be kept.
          headers.set('Content-Type', built.contentType);
        } else if (built.contentType && !headers.has('Content-Type')) {
          headers.set('Content-Type', built.contentType);
        }
        outgoing = new Request(request.url, {
          method: request.method,
          headers,
          body: built.body,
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
