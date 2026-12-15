import { FunctionalRunnerError, type FunctionalRunner, type FunctionalRunnerErrorKind } from '../../application/ports';
import type { FunctionalRun, FunctionalSpec, StartFunctionalRun, TestEvent } from '../../domain/functionalTests';

/** The meta tag `pnpm admin:dev` puts in the page (web/dev-runner/plugin.ts). */
const TOKEN_META = 'bhramastra-functional-token';
const BASE = '/__functional';
export const OFFLINE = 'The dev server is not answering. Is `pnpm admin:dev` still running?';

/** The runner's token, or null when the page was not served by `pnpm admin:dev`. */
export function readDevToken(doc: Document = document): string | null {
  return doc.querySelector<HTMLMetaElement>(`meta[name="${TOKEN_META}"]`)?.content || null;
}

const KIND: Record<number, FunctionalRunnerErrorKind> = { 400: 'invalid', 403: 'forbidden', 409: 'busy', 413: 'invalid', 415: 'invalid' };

/** Talks to the dev server's runner. Every call carries the token; the dev server refuses calls without it. */
export class HttpFunctionalRunner implements FunctionalRunner {
  constructor(private readonly token: string, private readonly fetcher: typeof fetch = (...args) => fetch(...args)) {}

  private async call<T>(path: string, init: RequestInit = {}): Promise<{ status: number; body: T }> {
    let res: Response;
    try {
      res = await this.fetcher(`${BASE}/api/${path}`, {
        ...init,
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'X-Bhramastra-Functional': this.token, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
      });
    } catch {
      throw new FunctionalRunnerError('offline', OFFLINE);
    }
    const body = (await res.json().catch(() => ({}))) as T & { error?: string; active?: string };
    if (res.ok || res.status === 404) return { status: res.status, body };
    throw new FunctionalRunnerError(KIND[res.status] ?? 'failed', body.error ?? `The test runner answered ${res.status}.`, body.active);
  }

  async specs(): Promise<FunctionalSpec[]> {
    return (await this.call<{ specs: FunctionalSpec[] }>('specs')).body.specs;
  }

  async runs(limit = 30): Promise<{ active: string | null; runs: FunctionalRun[] }> {
    return (await this.call<{ active: string | null; runs: FunctionalRun[] }>(`runs?limit=${limit}`)).body;
  }

  async progress(id: string, after: number): Promise<{ run: FunctionalRun; events: TestEvent[]; next: number } | null> {
    const { status, body } = await this.call<{ run: FunctionalRun; events: TestEvent[]; next: number }>(`runs/${encodeURIComponent(id)}?after=${after}`);
    return status === 404 ? null : body;
  }

  async start(request: StartFunctionalRun): Promise<FunctionalRun> {
    const { status, body } = await this.call<{ run: FunctionalRun; error?: string }>('runs', { method: 'POST', body: JSON.stringify(request) });
    if (status === 404) throw new FunctionalRunnerError('failed', body.error ?? 'The test runner is not there. Restart `pnpm admin:dev`.');
    return body.run;
  }

  async cancel(id: string): Promise<void> {
    await this.call(`runs/${encodeURIComponent(id)}/cancel`, { method: 'POST', body: '{}' });
  }

  reportUrl(id: string): string {
    return `${BASE}/reports/${encodeURIComponent(id)}/`;
  }
}
