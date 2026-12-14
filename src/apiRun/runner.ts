/** Runs a suite, one case at a time. The network, sign-in window and clock are given to it. */
import { redactValue } from '../apiImport/secrets';
import { AUTH_STRATEGIES } from './auth/strategies';
import type { AuthRegistry, Signer } from './auth/types';
import { capturedIds } from './capture';
import { evaluate, parseJson } from './checks';
import type { HttpClient, HttpRequest } from './http';
import { fill, fillPath, type Values } from './template';
import type { ApiItemResult, ApiSuite, ApiSuiteItem, Verdict } from './types';

export interface RunOptions {
  /** Passwords, keys and tokens, from memory only. */
  secrets: Values;
  /** Also run the methods that create, change or delete data. */
  allowWrites: boolean;
  http: HttpClient;
  openSignIn(url: string): Promise<string>;
  redirectUrl: string;
  signal?: AbortSignal;
  onResult?(result: ApiItemResult, done: number, total: number): void;
  strategies?: AuthRegistry;
}

export const isWrite = (method: string): boolean => !['GET', 'HEAD', 'OPTIONS'].includes(method);

/** Creating first so its ids exist, reading and changing next, deleting last. */
const RANK: Record<string, number> = { POST: 0, GET: 1, HEAD: 1, OPTIONS: 1, PUT: 2, PATCH: 2, DELETE: 3 };

export const inRunOrder = (items: readonly ApiSuiteItem[]): ApiSuiteItem[] =>
  [...items].sort((a, b) => (RANK[a.method] ?? 1) - (RANK[b.method] ?? 1) || Number(a.kind !== 'happy') - Number(b.kind !== 'happy'));

export function baseUrlProblem(baseUrl: string): string | null {
  try {
    return ['http:', 'https:'].includes(new URL(baseUrl).protocol) ? null : 'The base URL must start with http or https.';
  } catch {
    return 'Enter the full base URL, such as https://api.example.com/v1.';
  }
}

interface Built {
  request: HttpRequest;
  missing: string[];
}

function build(item: ApiSuiteItem, baseUrl: string, values: Values, signed: boolean): Built {
  const missing = new Set<string>();
  const url = new URL(`${baseUrl.replace(/\/$/, '')}${fillPath(item, values, missing)}`);
  for (const [name, value] of Object.entries(fill(item.query, values, missing) as Record<string, unknown>)) url.searchParams.append(name, String(value));
  // The sign-in adds its own Authorization; the file's placeholder for it is not a value to ask for.
  const own = Object.entries(item.headers).filter(([name]) => !(signed && /^(authorization|cookie)$/i.test(name)));
  const headers: Record<string, string> = Object.fromEntries(Object.entries(fill(Object.fromEntries(own), values, missing) as Record<string, unknown>).map(([n, v]) => [n, String(v)]));
  const out: HttpRequest = { method: item.method, url: url.toString(), headers };
  if (item.body !== undefined && !['GET', 'HEAD'].includes(item.method)) {
    const body = fill(item.body, values, missing);
    const type = item.contentType ?? 'application/json';
    if (/x-www-form-urlencoded/.test(type)) out.body = new URLSearchParams(body as Record<string, string>).toString();
    else if (/multipart/.test(type)) {
      // fetch writes its own boundary, which a fixed header would break; send the fields as a form instead.
      out.body = new URLSearchParams(body as Record<string, string>).toString();
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
    } else out.body = typeof body === 'string' ? body : JSON.stringify(body);
    headers['Content-Type'] ??= type;
  }
  return { request: out, missing: [...missing] };
}

const excerpt = (body: string): string => {
  const json = parseJson(body);
  return String(json === undefined ? redactValue('response', body) : JSON.stringify(redactValue('response', json), null, 1)).slice(0, 2000);
};

const verdictOf = (checks: ApiItemResult['checks']): Verdict =>
  checks.some((c) => c.verdict === 'failed') ? 'failed' : checks.some((c) => c.verdict === 'review') ? 'review' : 'passed';

/** Throws `AuthError` when signing in fails: nothing is run then. */
export async function runSuite(suite: ApiSuite, options: RunOptions): Promise<ApiItemResult[]> {
  const problem = baseUrlProblem(suite.baseUrl);
  if (problem) throw new Error(problem);
  const values: Record<string, string> = { ...suite.variables, ...Object.fromEntries(Object.entries(options.secrets).filter(([, v]) => v !== '')) };
  const strategy = (options.strategies ?? AUTH_STRATEGIES)[suite.auth.type];
  const sign: Signer = await strategy.signIn({
    values: { ...suite.auth.values, ...options.secrets },
    baseUrl: suite.baseUrl,
    http: options.http,
    openSignIn: options.openSignIn,
    redirectUrl: options.redirectUrl,
  });

  const results: ApiItemResult[] = [];
  const items = inRunOrder(suite.items);
  for (const item of items) {
    if (options.signal?.aborted) break;
    const skipped = (note: string): ApiItemResult => ({ itemId: item.id, title: item.title, verdict: 'skipped', request: `${item.method} ${item.path}`, checks: [], note });
    let outcome: ApiItemResult;
    const { request, missing } = build(item, suite.baseUrl, values, suite.auth.type !== 'none');
    if (isWrite(item.method) && !options.allowWrites) outcome = skipped('It changes data, and running such cases is switched off.');
    else if (missing.length) outcome = skipped(`No value for ${missing.join(', ')}.`);
    else {
      // Shown without the sign-in, which is added to the copy that is sent.
      const shown = `${request.method} ${request.url}`;
      try {
        const response = await options.http.send(sign(request), options.signal);
        const checks = evaluate(item.expect, response);
        Object.assign(values, capturedIds(item, response.status, response.body));
        outcome = { itemId: item.id, title: item.title, verdict: verdictOf(checks), request: shown, status: response.status, ms: response.ms, response: excerpt(response.body), checks };
      } catch {
        outcome = { itemId: item.id, title: item.title, verdict: 'failed', request: shown, checks: [], note: 'No answer: the server was unreachable, too slow, or redirected the request.' };
      }
    }
    results.push(outcome);
    options.onResult?.(outcome, results.length, items.length);
  }
  return results;
}
