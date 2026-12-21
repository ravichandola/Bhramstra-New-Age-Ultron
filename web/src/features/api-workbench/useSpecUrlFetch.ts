import { useCallback, useEffect, useRef, useState } from 'react';
import { useServices } from '../../application/services';
import { IMPORT_LIMITS } from '../../domain/importers';
import { CONNECTION_MESSAGE } from './connectionMessages';

export type SpecFetchState =
  | { phase: 'idle' }
  | { phase: 'fetching'; message: string }
  | { phase: 'error'; message: string };

export interface FetchedSpec {
  text: string;
  /** The checked document URL used to resolve relative servers, without request query or fragment. */
  sourceUrl: string;
}

const BROWSER_FETCH_MS = 15_000;

/** Validates an http/https spec URL without embedded credentials. */
export function validateSpecUrl(raw: string): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, error: 'Enter a Swagger/OpenAPI JSON or YAML URL.' };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Enter a valid http:// or https:// URL.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only http:// and https:// URLs can be imported.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Remove the username and password from the URL before importing.' };
  }
  return { ok: true, url: parsed.toString() };
}

async function readBoundedText(body: ReadableStream<Uint8Array>, maxBytes: number, signal: AbortSignal): Promise<{ text: string; truncated: boolean }> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let remaining = maxBytes;
  let text = '';
  const abortRead = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener('abort', abortRead, { once: true });
  try {
    while (!signal.aborted) {
      const chunk = await reader.read();
      if (chunk.done) return { text: text + decoder.decode(), truncated: false };
      if (chunk.value.byteLength > remaining) {
        abortRead();
        return { text: '', truncated: true };
      }
      text += decoder.decode(chunk.value, { stream: true });
      remaining -= chunk.value.byteLength;
    }
    return { text: '', truncated: false };
  } finally {
    signal.removeEventListener('abort', abortRead);
    reader.releaseLock();
  }
}

/**
 * Fetches an OpenAPI/Swagger spec URL strictly from the user's computer:
 * uses the extension bridge when available (bypasses CORS with explicit origin approval),
 * otherwise tries a bounded no-cookie browser fetch.
 */
export function useSpecUrlFetch(userId: string | undefined, workspaceId: string) {
  const { workbenchConnection } = useServices();
  const [state, setState] = useState<SpecFetchState>({ phase: 'idle' });
  const cancelRef = useRef<(() => void) | null>(null);
  const runIdRef = useRef(0);

  const cancel = useCallback(() => {
    runIdRef.current++;
    cancelRef.current?.();
    cancelRef.current = null;
    setState({ phase: 'idle' });
  }, []);

  useEffect(() => cancel, [cancel]);

  const clearError = useCallback(() => setState({ phase: 'idle' }), []);

  const fetchUrl = useCallback(async (rawUrl: string): Promise<FetchedSpec | null> => {
    runIdRef.current++;
    cancelRef.current?.();
    cancelRef.current = null;
    const mine = runIdRef.current;

    const checked = validateSpecUrl(rawUrl);
    if (!checked.ok) {
      setState({ phase: 'error', message: checked.error });
      return null;
    }
    // Both transports reject redirects, so the validated request supplies the document's location.
    const { origin, pathname } = new URL(checked.url);
    const sourceUrl = origin + pathname;

    if (workbenchConnection && userId) {
      setState({ phase: 'fetching', message: 'Fetching spec through the extension…' });
      return new Promise<FetchedSpec | null>((resolve) => {
        let settled = false;
        let status: number | undefined;
        let body = '';
        let bodyBytes = 0;

        const finish = (text: string | null, error?: string) => {
          if (settled) return;
          settled = true;
          if (runIdRef.current === mine) {
            cancelRef.current = null;
            setState(error ? { phase: 'error', message: error } : { phase: 'idle' });
          }
          resolve(text === null ? null : { text, sourceUrl });
        };

        const handle = workbenchConnection.send(
          {
            userId,
            workspaceId,
            definition: {
              id: 'spec-import',
              revision: 1,
              source: { kind: 'manual' },
              method: 'GET',
              url: checked.url,
              query: [],
              headers: [{ key: 'Accept', value: 'application/json, application/yaml, text/yaml, text/plain, */*', enabled: true }],
              auth: { type: 'none' },
              body: { kind: 'none' },
              settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 5_000, headersMs: 15_000, totalMs: 30_000 } },
            },
            variables: {},
          },
          (update) => {
            if (runIdRef.current !== mine) return;
            if (update.kind === 'approval_required') {
              setState({ phase: 'fetching', message: `Approve ${update.origin} in the extension window to fetch this spec.` });
              return;
            }
            if (update.kind === 'approved') {
              setState({ phase: 'fetching', message: 'Downloading spec…' });
              return;
            }
            if (update.kind === 'refused') {
              if (update.reason === 'approval_denied') finish(null, 'The destination was not approved, so the spec was not fetched.');
              else if (update.reason === 'approval_timeout') finish(null, 'Approval timed out before the spec was fetched.');
              else if (update.reason === 'approval_busy') finish(null, 'Finish the open extension window first.');
              else if (update.reason === 'busy') finish(null, 'Another request is running in the extension. Try again in a moment.');
              else if (update.reason === 'invalid_request') finish(null, 'That URL could not be requested.');
              else finish(null, CONNECTION_MESSAGE[update.reason]);
              return;
            }
            if (update.kind === 'interrupted') return finish(null, 'The connection to the extension ended before the spec arrived.');
            if (update.kind === 'unavailable') return finish(null, 'Could not reach the Bhramastra extension. Upload or paste the file instead.');
            if (update.kind === 'incompatible') return finish(null, CONNECTION_MESSAGE.incompatible);
            if (update.kind === 'invalid_request') return finish(null, 'That URL could not be requested.');

            const { event } = update;
            if (event.type === 'headers') {
              status = event.data.status;
            } else if (event.type === 'preview_chunk') {
              bodyBytes += new TextEncoder().encode(event.data.text).byteLength;
              if (bodyBytes > IMPORT_LIMITS.maxBytes) {
                handle.cancel();
                return finish(null, `File is too large. The maximum supported size is ${Math.round(IMPORT_LIMITS.maxBytes / (1024 * 1024))} MB.`);
              }
              body += event.data.text;
            } else if (event.type === 'completed') {
              if (event.data.outcome !== 'response') return finish(null, 'Could not fetch this spec URL.');
              if (event.data.truncated) return finish(null, `File is too large. The maximum supported size is ${Math.round(IMPORT_LIMITS.maxBytes / (1024 * 1024))} MB.`);
              const code = status ?? event.data.status;
              if (code < 200 || code >= 300) return finish(null, `Server returned HTTP ${code}.`);
              finish(body);
            } else if (event.type === 'error') {
              if (event.data.outcome === 'response_unavailable' && event.data.reason === 'opaque_redirect') {
                return finish(null, 'The URL redirected. Paste the final spec URL directly.');
              }
              if (event.data.outcome === 'cancelled') return finish(null);
              if (event.data.outcome === 'timeout') return finish(null, 'Fetching the spec timed out.');
              return finish(null, 'Could not fetch this spec URL. Check the address or download and upload the file.');
            }
          },
        );

        cancelRef.current = () => {
          handle.cancel();
          finish(null);
        };
      });
    }

    // Fallback when no extension is connected: bounded no-cookie browser fetch.
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), BROWSER_FETCH_MS);
    cancelRef.current = () => {
      window.clearTimeout(timer);
      controller.abort();
    };
    setState({ phase: 'fetching', message: 'Fetching spec…' });

    try {
      const response = await fetch(checked.url, {
        method: 'GET',
        credentials: 'omit',
        redirect: 'error',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
        signal: controller.signal,
      });
      if (runIdRef.current !== mine) return null;
      if (!response.ok) {
        setState({ phase: 'error', message: `Server returned HTTP ${response.status}.` });
        return null;
      }
      const contentLength = Number(response.headers.get('content-length'));
      if (Number.isFinite(contentLength) && contentLength > IMPORT_LIMITS.maxBytes) {
        setState({ phase: 'error', message: `File is too large. The maximum supported size is ${Math.round(IMPORT_LIMITS.maxBytes / (1024 * 1024))} MB.` });
        return null;
      }
      if (!response.body) {
        const text = await response.text();
        if (runIdRef.current !== mine) return null;
        if (new TextEncoder().encode(text).byteLength > IMPORT_LIMITS.maxBytes) {
          setState({ phase: 'error', message: `File is too large. The maximum supported size is ${Math.round(IMPORT_LIMITS.maxBytes / (1024 * 1024))} MB.` });
          return null;
        }
        setState({ phase: 'idle' });
        return { text, sourceUrl };
      }
      const read = await readBoundedText(response.body, IMPORT_LIMITS.maxBytes, controller.signal);
      if (runIdRef.current !== mine) return null;
      if (read.truncated) {
        setState({ phase: 'error', message: `File is too large. The maximum supported size is ${Math.round(IMPORT_LIMITS.maxBytes / (1024 * 1024))} MB.` });
        return null;
      }
      setState({ phase: 'idle' });
      return { text: read.text, sourceUrl };
    } catch {
      if (runIdRef.current !== mine) return null;
      setState({
        phase: 'error',
        message: 'Could not fetch this URL from the browser (CORS, redirect, or network error). Connect the Bhramastra extension, or download and upload/paste the file.',
      });
      return null;
    } finally {
      window.clearTimeout(timer);
      if (runIdRef.current === mine) cancelRef.current = null;
    }
  }, [workbenchConnection, userId, workspaceId]);

  return { state, fetchUrl, cancel, clearError };
}
