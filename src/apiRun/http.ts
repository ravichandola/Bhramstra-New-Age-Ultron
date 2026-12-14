/** The only part of a run that touches the network, behind an interface so tests use a fake. */
export interface HttpRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: string;
}

export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
  ms: number;
}

export interface HttpClient {
  send(request: HttpRequest, signal?: AbortSignal): Promise<HttpResponse>;
}

const TIMEOUT_MS = 30_000;
const MAX_BODY = 1_000_000;

export const fetchClient: HttpClient = {
  async send({ method, url, headers, body }, signal) {
    const stop = AbortSignal.any([AbortSignal.timeout(TIMEOUT_MS), ...(signal ? [signal] : [])]);
    const started = performance.now();
    // Cookies of the browser are never sent, and a redirect is not followed: it could take the key elsewhere.
    const response = await fetch(url, { method, headers, ...(body !== undefined ? { body } : {}), signal: stop, credentials: 'omit', redirect: 'error', cache: 'no-store' });
    const text = (await response.text()).slice(0, MAX_BODY);
    return { status: response.status, headers: Object.fromEntries(response.headers.entries()), body: text, ms: Math.round(performance.now() - started) };
  },
};
