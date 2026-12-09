import { startAuditsCollector } from '../scan/cdp/auditsCollector';
import { startNetworkCollector } from '../scan/cdp/networkCollector';
import { describeCdpException, type RuntimeExceptionParams } from '../scan/cdp/runtimeException';
import { trySend, type CdpTransport } from '../scan/cdp/transport';
import { evaluateAuditIssues } from '../scan/checks/auditsEvaluator';
import { evaluateNetwork } from '../scan/checks/networkEvaluator';
import type { CheckOutcome } from '../scan/contracts';
import { DEFAULT_PERF_BUDGET } from '../scan/profiles/domains';
import { sanitizeEvidenceText, sanitizeScanDisplayUrl } from '../scan/redact';

/**
 * What the browser itself saw while the AI tester worked: console errors, uncaught exceptions, failed and error
 * responses, and what Chrome flagged (mixed content, CSP, cookies, CORS, security headers). Read from the Chrome
 * DevTools Protocol, so it needs nothing from the page under test. Query strings and secret values never reach it.
 */
export interface ConsoleEntry {
  level: 'error' | 'warning';
  text: string;
  count: number;
}
export interface ExceptionEntry {
  errorClass: string;
  where?: string;
  count: number;
}
export interface RequestProblem {
  method: string;
  url: string;
  /** `HTTP 500`, `net::ERR_CONNECTION_REFUSED`, ... */
  reason: string;
  count: number;
}

export interface DiagnosticsReport {
  /** False when the debugger could not be attached, with the reason in `unavailableReason`. */
  available: boolean;
  unavailableReason?: string;
  console: ConsoleEntry[];
  exceptions: ExceptionEntry[];
  requestProblems: RequestProblem[];
  /** Chrome's own issue list and the security-header / asset findings, as scan outcomes. */
  findings: CheckOutcome[];
  totals: { requests: number; transferBytes: number; failedRequests: number };
}

export const UNAVAILABLE_DIAGNOSTICS = (reason: string): DiagnosticsReport => ({
  available: false,
  unavailableReason: reason,
  console: [],
  exceptions: [],
  requestProblems: [],
  findings: [],
  totals: { requests: 0, transferBytes: 0, failedRequests: 0 },
});

export interface DiagnosticsCollector {
  /** Problems seen since the last call, as short lines the model can read. */
  signals(): string[];
  report(): DiagnosticsReport;
  stop(): void;
}

export interface DiagnosticsOptions {
  /** Typed credentials; any occurrence in a message is replaced. */
  secrets?: readonly (string | undefined)[];
  /** Page address shown on findings. */
  pageUrl: string;
}

const MAX_ENTRIES = 100;
const MIN_SECRET_LENGTH = 3;

interface RemoteArg {
  value?: unknown;
  description?: string;
}

export async function startDiagnostics(transport: CdpTransport, opts: DiagnosticsOptions): Promise<DiagnosticsCollector> {
  const secrets = (opts.secrets ?? []).filter((s): s is string => !!s && s.length >= MIN_SECRET_LENGTH);
  const scrub = (text: string) => {
    let out = text;
    for (const secret of secrets) out = out.split(secret).join('[secret]');
    return sanitizeEvidenceText(out, 200);
  };

  const consoleLog = new Map<string, ConsoleEntry>();
  const exceptions = new Map<string, ExceptionEntry>();
  const problems = new Map<string, RequestProblem>();
  const requests = new Map<string, { method: string; url: string }>();
  let requestCount = 0;
  let failedRequests = 0;
  const fresh: string[] = [];

  const note = (line: string, isNew: boolean) => {
    if (isNew && fresh.length < MAX_ENTRIES) fresh.push(line);
  };

  const addConsole = (level: ConsoleEntry['level'], raw: string) => {
    const text = scrub(raw);
    if (!text) return;
    const key = `${level}|${text}`;
    const hit = consoleLog.get(key);
    if (hit) hit.count += 1;
    else if (consoleLog.size < MAX_ENTRIES) consoleLog.set(key, { level, text, count: 1 });
    note(`console ${level}: ${JSON.stringify(text)}`, !hit);
  };
  const addProblem = (method: string, rawUrl: string, reason: string) => {
    const url = sanitizeScanDisplayUrl(rawUrl);
    const key = `${method}|${url}|${reason}`;
    const hit = problems.get(key);
    if (hit) hit.count += 1;
    else if (problems.size < MAX_ENTRIES) problems.set(key, { method, url, reason, count: 1 });
    note(`request problem: ${method} ${url} -> ${reason}`, !hit);
  };

  const pageOrigin = (() => {
    try {
      return new URL(opts.pageUrl).origin;
    } catch {
      return undefined;
    }
  })();

  const handlers: Array<[string, (params: unknown) => void]> = [
    [
      'Runtime.consoleAPICalled',
      (params) => {
        const p = params as { type?: string; args?: RemoteArg[] } | null;
        if (p?.type !== 'error' && p?.type !== 'warning') return;
        const text = (p.args ?? []).map((a) => (typeof a.value === 'string' ? a.value : a.description ?? '')).filter(Boolean).join(' ');
        addConsole(p.type, text);
      },
    ],
    [
      'Log.entryAdded',
      (params) => {
        const e = (params as { entry?: { level?: string; text?: string } } | null)?.entry;
        if (e?.level === 'error' || e?.level === 'warning') addConsole(e.level, e.text ?? '');
      },
    ],
    [
      'Runtime.exceptionThrown',
      (params) => {
        const { errorClass, where, key } = describeCdpException(params as RuntimeExceptionParams, pageOrigin);
        const hit = exceptions.get(key);
        if (hit) hit.count += 1;
        else if (exceptions.size < MAX_ENTRIES) exceptions.set(key, { errorClass, where, count: 1 });
        note(`uncaught exception: ${errorClass || 'Error'}${where ? ` at ${where}` : ''}`, !hit);
      },
    ],
    [
      'Network.requestWillBeSent',
      (params) => {
        const p = params as { requestId?: string; request?: { url?: string; method?: string } } | null;
        if (!p?.requestId || !p.request?.url) return;
        requestCount += 1;
        if (requests.size > 2000) requests.clear();
        requests.set(p.requestId, { method: p.request.method ?? 'GET', url: p.request.url });
      },
    ],
    [
      'Network.responseReceived',
      (params) => {
        const p = params as { requestId?: string; response?: { url?: string; status?: number } } | null;
        const status = p?.response?.status ?? 0;
        if (!p?.requestId || status < 400) return;
        failedRequests += 1;
        const req = requests.get(p.requestId);
        addProblem(req?.method ?? 'GET', p.response?.url ?? req?.url ?? '', `HTTP ${status}`);
      },
    ],
    [
      'Network.loadingFailed',
      (params) => {
        const p = params as { requestId?: string; errorText?: string; canceled?: boolean } | null;
        // A navigation cancels what the old page was still loading; that is not a failure.
        if (!p?.requestId || p.canceled) return;
        const req = requests.get(p.requestId);
        if (!req) return;
        failedRequests += 1;
        addProblem(req.method, req.url, p.errorText || 'request failed');
      },
    ],
  ];
  for (const [event, handler] of handlers) transport.on(event, handler);

  const audits = await startAuditsCollector(transport).catch(() => null);
  const network = await startNetworkCollector(transport).catch(() => null);
  await trySend(transport, 'Runtime.enable');
  await trySend(transport, 'Log.enable');

  return {
    signals: () => fresh.splice(0, fresh.length),
    stop: () => {
      for (const [event, handler] of handlers) transport.off(event, handler);
      audits?.stop();
      network?.stop();
    },
    report: () => {
      const observed = network?.supported ? network.collect() : { responses: [], truncated: false };
      const findings: CheckOutcome[] = [];
      if (audits?.supported) {
        findings.push(...evaluateAuditIssues({ pageId: 'run', pageUrl: opts.pageUrl, issues: audits.collect() }).outcomes);
      }
      if (network?.supported) {
        findings.push(...evaluateNetwork({ pageId: 'run', pageUrl: opts.pageUrl, network: observed, budget: DEFAULT_PERF_BUDGET }).outcomes);
      }
      return {
        available: true,
        console: [...consoleLog.values()],
        exceptions: [...exceptions.values()],
        requestProblems: [...problems.values()],
        findings: findings.filter((f) => f.status === 'FAIL'),
        totals: {
          requests: Math.max(requestCount, observed.responses.length),
          transferBytes: observed.responses.reduce((sum, r) => sum + (r.encodedBytes ?? 0), 0),
          failedRequests,
        },
      };
    },
  };
}
