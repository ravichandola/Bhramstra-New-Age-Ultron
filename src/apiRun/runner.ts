/** Runs a suite, one call at a time. The network, sign-in window and clock are given to it. */
import { redactValue } from '../apiImport/secrets';
import { AUTH_STRATEGIES } from './auth/strategies';
import type { AuthRegistry, Signer } from './auth/types';
import { compare, flatten, learn } from './baseline';
import { capturedIds, listedIds } from './capture';
import { evaluate, parseJson } from './checks';
import { holds } from './expression';
import { buildFlows, type Flow, type FlowStep } from './flows';
import type { HttpClient, HttpRequest, HttpResponse } from './http';
import { fill, fillPath, type Values } from './template';
import type { ApiItemResult, ApiSuite, ApiSuiteItem, CheckResult, FieldRule, Verdict } from './types';

export interface RunOptions {
  /** Passwords, keys and tokens, from memory only. Keys starting with `other.` belong to the second user. */
  secrets: Values;
  /** Also run the methods that create, change or delete data. */
  allowWrites: boolean;
  http: HttpClient;
  openSignIn(url: string): Promise<string>;
  redirectUrl: string;
  signal?: AbortSignal;
  onResult?(result: ApiItemResult, done: number, total: number): void;
  strategies?: AuthRegistry;
  /** The bearer token this run signed in with, so a later run can try it once it has expired. */
  onToken?(token: string): void;
  /** Differs per run, for values that must be new each time. */
  runTag?: string;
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

const LEARNABLE = new Set(['happy', 'example']);

interface Built {
  request: HttpRequest;
  missing: string[];
  body: unknown;
}

function build(item: ApiSuiteItem, baseUrl: string, values: Values, signed: boolean): Built {
  const missing = new Set<string>();
  const url = new URL(`${baseUrl.replace(/\/$/, '')}${fillPath(item, values, missing)}`);
  for (const [name, value] of Object.entries(fill(item.query, values, missing) as Record<string, unknown>)) url.searchParams.append(name, String(value));
  // The sign-in adds its own Authorization; the file's placeholder for it is not a value to ask for.
  const own = Object.entries(item.headers).filter(([name]) => !(signed && /^(authorization|cookie)$/i.test(name)));
  const headers: Record<string, string> = Object.fromEntries(Object.entries(fill(Object.fromEntries(own), values, missing) as Record<string, unknown>).map(([n, v]) => [n, String(v)]));
  const request: HttpRequest = { method: item.method, url: url.toString(), headers };
  let body: unknown;
  if (item.body !== undefined && !['GET', 'HEAD'].includes(item.method)) {
    body = fill(item.body, values, missing);
    const type = item.contentType ?? 'application/json';
    // fetch writes its own multipart boundary, which a fixed header would break, so a form is sent URL encoded.
    const form = /x-www-form-urlencoded|multipart/.test(type);
    request.body = form ? new URLSearchParams(body as Record<string, string>).toString() : typeof body === 'string' ? body : JSON.stringify(body);
    headers['Content-Type'] ??= form ? 'application/x-www-form-urlencoded' : type;
  }
  return { request, missing: [...missing], body };
}

/** The signed request with whatever signing added replaced by something wrong. */
function signedWrongly(plain: HttpRequest, signed: HttpRequest): HttpRequest {
  const headers = Object.fromEntries(
    Object.entries(signed.headers).map(([name, value]) => [name, plain.headers[name] === value ? value : /^bearer /i.test(value) ? 'Bearer invalid' : /^basic /i.test(value) ? 'Basic aW52YWxpZDppbnZhbGlk' : 'invalid']),
  );
  const url = new URL(signed.url);
  for (const [name, value] of url.searchParams) if (new URL(plain.url).searchParams.get(name) !== value) url.searchParams.set(name, 'invalid');
  return { ...signed, headers, url: url.toString() };
}

const excerpt = (body: string): string => {
  const json = parseJson(body);
  return String(json === undefined ? redactValue('response', body) : JSON.stringify(redactValue('response', json), null, 1)).slice(0, 2000);
};

const verdictOf = (checks: readonly CheckResult[]): Verdict =>
  checks.some((c) => c.verdict === 'failed') ? 'failed' : checks.some((c) => c.verdict === 'review') ? 'review' : 'passed';

function businessChecks(suite: ApiSuite, item: ApiSuiteItem, response: HttpResponse, sent: unknown): CheckResult[] {
  if (!LEARNABLE.has(item.kind) || response.status >= 300) return [];
  return (suite.rules ?? [])
    .filter((r) => r.operationKey === item.operationKey)
    .map(({ expression }): CheckResult => {
      try {
        return { label: `Rule: ${expression}`, verdict: holds(expression, parseJson(response.body), sent) ? 'passed' : 'failed' };
      } catch (cause) {
        return { label: `Rule: ${expression}`, verdict: 'review', detail: (cause as Error).message };
      }
    });
}

/** The fields sent in an earlier request that the answer shows with another value. */
function echoCheck(sent: unknown, response: HttpResponse): CheckResult[] {
  const answer = flatten(parseJson(response.body));
  const wrong = [...flatten(sent)]
    .filter(([path, values]) => answer.has(path) && !/passw|secret|token/i.test(path) && values.some((v, i) => String(answer.get(path)![i]) !== String(v)))
    .map(([path]) => path);
  return [{ label: 'What was sent is what is stored', verdict: wrong.length ? 'failed' : 'passed', ...(wrong.length ? { detail: `${wrong.slice(0, 10).join(', ')} differ` } : {}) }];
}

/** Throws `AuthError` when signing in fails: nothing is run then. */
export async function runSuite(suite: ApiSuite, options: RunOptions): Promise<ApiItemResult[]> {
  const problem = baseUrlProblem(suite.baseUrl);
  if (problem) throw new Error(problem);
  const given = Object.fromEntries(Object.entries(options.secrets).filter(([, v]) => v !== ''));
  const expiredToken = given['expired.token'];
  const mine = Object.fromEntries(Object.entries(given).filter(([k]) => !k.startsWith('other.') && !k.startsWith('expired.')));
  const theirs = Object.fromEntries(Object.entries(given).filter(([k]) => k.startsWith('other.')).map(([k, v]) => [k.slice(6), v]));
  const values: Record<string, string> = { $run: options.runTag ?? Date.now().toString(36), ...suite.variables, ...mine };
  const strategy = (options.strategies ?? AUTH_STRATEGIES)[suite.auth.type];
  const signIn = (extra: Record<string, string>): Promise<Signer> =>
    strategy.signIn({ values: { ...suite.auth.values, ...mine, ...extra }, baseUrl: suite.baseUrl, http: options.http, openSignIn: options.openSignIn, redirectUrl: options.redirectUrl });
  const sign = await signIn({});
  const token = /^Bearer (.+)$/.exec(sign({ method: 'GET', url: suite.baseUrl, headers: {} }).headers.Authorization ?? '')?.[1];
  if (token) options.onToken?.(token);
  const signOther = options.allowWrites && Object.keys(theirs).length ? await signIn(theirs) : null;

  const flows = options.allowWrites && suite.flows !== false ? buildFlows(suite.items, !!signOther) : [];
  // Reads only: were an expired token accepted by a write, the write would happen.
  const expiring = expiredToken && token && expiredToken !== token ? suite.items.filter((i) => i.kind === 'happy' && i.secured && !isWrite(i.method)) : [];
  const total = suite.items.length + expiring.length + flows.reduce((n, f) => n + f.steps.length, 0);
  const results: ApiItemResult[] = [];
  const report = (result: ApiItemResult) => {
    results.push(result);
    options.onResult?.(result, results.length, total);
  };
  const stopped = () => options.signal?.aborted === true;
  /** Ids seen in lists: for reading only. */
  const seen: Record<string, string> = {};

  interface Call {
    item: ApiSuiteItem;
    id: string;
    title: string;
    values: Record<string, string>;
    step?: FlowStep;
  }

  const send = async (request: HttpRequest) => options.http.send(request, options.signal);

  const call = async ({ item, id, title, values: known, step }: Call): Promise<{ result: ApiItemResult; response?: HttpResponse; sent?: unknown }> => {
    const skipped = (note: string): { result: ApiItemResult } => ({ result: { itemId: id, title, verdict: 'skipped', request: `${item.method} ${item.path}`, checks: [], note } });
    if (isWrite(item.method) && !options.allowWrites) return skipped('It changes data, and running such cases is switched off.');
    if (item.authMode && suite.auth.type === 'none') return skipped('No sign-in is set up, so refusing one cannot be tested.');
    const { request, missing, body } = build(item, suite.baseUrl, known, suite.auth.type !== 'none');
    if (missing.length) return skipped(`No value for ${missing.join(', ')}.`);
    // Shown without the sign-in, which is added to the copy that is sent.
    const shown = `${request.method} ${request.url}`;
    const signer = step?.actor === 'other' ? signOther! : sign;
    const outgoing = item.authMode === 'none' ? request : item.authMode === 'invalid' ? signedWrongly(request, signer(request)) : signer(request);
    try {
      const response = await send(outgoing);
      const expect = step?.expectStatus ? { status: step.expectStatus } : step?.robust ? { robust: true } : step?.echoes !== undefined ? { ...item.expect, rules: [] } : item.expect;
      const checks = [
        ...evaluate(expect, response, body),
        ...(step?.echoes !== undefined && response.status < 300 ? echoCheck(fill(step.echoes, known, new Set()), response) : []),
        ...(step?.expectStatus || step?.robust ? [] : businessChecks(suite, item, response, body)),
      ];
      let learned: FieldRule[] | undefined;
      const json = parseJson(response.body);
      if (!step && LEARNABLE.has(item.kind) && !item.expect.rules && response.status < 300 && json !== null && typeof json === 'object') {
        // Only a read is asked twice: sending a write again would make a second record.
        const again = isWrite(item.method) ? null : parseJson((await send(signer(request))).body);
        learned = learn(again === null || again === undefined ? [json] : [json, again], body, item.expect.schema);
      }
      return {
        response,
        sent: body,
        result: {
          itemId: id, title, verdict: verdictOf(checks), request: shown, status: response.status, ms: response.ms, response: excerpt(response.body), checks,
          ...(learned ? { learned, note: `${response.status} in ${response.ms} ms · baseline of ${learned.length} fields recorded` } : {}),
        },
      };
    } catch {
      return { result: { itemId: id, title, verdict: 'failed', request: shown, checks: [], note: 'No answer: the server was unreachable, too slow, or redirected the request.' } };
    }
  };

  for (const item of inRunOrder(suite.items)) {
    if (stopped()) return results;
    const known = isWrite(item.method) ? values : { ...seen, ...values };
    const { result, response } = await call({ item, id: item.id, title: item.title, values: known });
    // A refused or broken call must not hand its ids to the next one.
    if (response && !item.authMode) {
      Object.assign(values, capturedIds(item, response.status, response.body));
      Object.assign(seen, listedIds(item, response.status, response.body));
    }
    report(result);
  }

  for (const item of expiring) {
    if (stopped()) break;
    const id = `expired:${item.id}`;
    const title = `${item.method} ${item.path}: an expired token is refused`;
    const { request, missing } = build(item, suite.baseUrl, { ...seen, ...values }, true);
    if (missing.length) {
      report({ itemId: id, title, verdict: 'skipped', request: `${item.method} ${item.path}`, checks: [], note: `No value for ${missing.join(', ')}.` });
      continue;
    }
    const shown = `${request.method} ${request.url}`;
    try {
      const response = await send({ ...request, headers: { ...request.headers, Authorization: `Bearer ${expiredToken}` } });
      const checks = evaluate({ status: '401,403' }, response, undefined);
      report({ itemId: id, title, verdict: verdictOf(checks), request: shown, status: response.status, ms: response.ms, checks });
    } catch {
      report({ itemId: id, title, verdict: 'failed', request: shown, checks: [], note: 'No answer from the server.' });
    }
  }

  for (const flow of flows) {
    if (stopped()) break;
    await runFlow(flow);
  }
  return results;

  async function runFlow(flow: Flow): Promise<void> {
    const made: string[] = [];
    let current = '';
    /** What the last create or update really sent: values such as {{$run}} differ from step to step. */
    let stored: unknown;
    let broken = false;
    for (const [index, step] of flow.steps.entries()) {
      if (stopped()) break;
      const id = `${flow.id}:${index}`;
      const title = `${flow.title}: ${step.label}`;
      if (broken) {
        report({ itemId: id, title, verdict: 'skipped', request: `${step.item.method} ${step.item.path}`, checks: [], note: 'The record could not be created.' });
        continue;
      }
      // A second create must be new where uniqueness matters.
      // Creating again uses the first create's values, so that it really is the same record.
      const known = { ...values, $run: `${values.$run}${step.creates ? 'f' : index}`, ...(current ? { [flow.idName]: current } : {}) };
      const own = step.creates ? step.item : { ...step.item, pathValues: {} };
      const expected = step.echoes !== undefined && stored !== undefined ? { ...step, echoes: stored } : step;
      const { result, response, sent } = await call({ item: own, id, title, values: known, step: expected });
      // The first create and the update are what later reads must show.
      if (response && response.status < 300 && (index === 0 || (!step.creates && sent !== undefined))) stored = sent;
      if (step.creates && response && response.status < 300) {
        const ids = capturedIds(step.item, response.status, response.body);
        const created = ids[flow.idName] ?? Object.values(ids)[0];
        if (created) {
          made.push(created);
          if (index === 0) current = created;
        }
      }
      if (index === 0 && !current) broken = true;
      if (step.removes && response && response.status < 300) made.splice(made.indexOf(current), 1);
      report(result);
    }
    // Leave nothing behind, also when stopped half way.
    if (flow.remove) {
      for (const left of made) {
        const { request, missing } = build({ ...flow.remove, pathValues: {} }, suite.baseUrl, { ...values, [flow.idName]: left }, suite.auth.type !== 'none');
        if (!missing.length) await options.http.send(sign(request)).catch(() => undefined);
      }
    }
  }
}
