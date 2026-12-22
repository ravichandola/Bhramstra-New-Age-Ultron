import { Badge, Button, Card, Field, Input, Note, Select, Textarea } from '@bhramastra/ui';
import type { MockHistoryEntry, MockServerConfig, SpecMethod } from '@bhramastra/api-contracts';
import { executeMockServerRequest, type MockExecutionResult } from '@bhramastra/api-core';
import { Copy, Play } from 'lucide-react';
import { useState } from 'react';
import { formatLatency, mockServerUrl } from '../../domain/mockServer';
import { useFeedback } from '../../shared/feedback';
import { faultTone, methodToneClass, statusTone } from './mockBadges';

const METHODS: SpecMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

interface MockTesterTabProps {
  server: MockServerConfig;
  sequences: Map<string, number>;
  onRecordHistory: (entry: MockHistoryEntry) => void;
  initialMethod?: SpecMethod;
  initialPath?: string;
}

export function MockTesterTab({
  server,
  sequences,
  onRecordHistory,
  initialMethod,
  initialPath,
}: MockTesterTabProps) {
  const { toast } = useFeedback();
  const firstRoute = server.routes[0];
  const [target, setTarget] = useState<'engine' | 'http'>('engine');
  const [method, setMethod] = useState<SpecMethod>(initialMethod ?? firstRoute?.method ?? 'POST');
  const [path, setPath] = useState<string>(initialPath ?? firstRoute?.path.replace(':paymentId', 'PAY123') ?? '/payments');
  const [headersRaw, setHeadersRaw] = useState('{\n  "content-type": "application/json"\n}');
  const [body, setBody] = useState('{\n  "amount": 500,\n  "currency": "INR"\n}');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<MockExecutionResult | null>(null);

  const runRequest = async () => {
    setError(null);
    let parsedHeaders: Record<string, string> = {};
    if (headersRaw.trim()) {
      try {
        const obj = JSON.parse(headersRaw);
        if (obj && typeof obj === 'object') {
          for (const [k, v] of Object.entries(obj)) parsedHeaders[k] = String(v);
        }
      } catch {
        setError('Request headers must be a valid JSON object.');
        return;
      }
    }

    setBusy(true);
    try {
      if (target === 'engine') {
        const res = executeMockServerRequest(
          server,
          { method, path, headers: parsedHeaders, body },
          { sequences },
        );
        setResult(res);
        onRecordHistory(res.historyEntry);
      } else {
        const liveUrl = `${mockServerUrl(server)}${path.startsWith('/') ? path : `/${path}`}`;
        const started = performance.now();
        const res = await fetch(liveUrl, {
          method,
          headers: parsedHeaders,
          ...(method !== 'GET' && method !== 'HEAD' ? { body } : {}),
        });
        const text = await res.text();
        const elapsed = Math.round(performance.now() - started);
        const resHeaders: Record<string, string> = {};
        res.headers.forEach((v, k) => {
          resHeaders[k] = v;
        });
        const simulatedDelay = Number(res.headers.get('x-bhramastra-simulated-delay-ms') ?? 0);
        const entry: MockHistoryEntry = {
          id: `http-${Date.now()}`,
          timestamp: new Date().toISOString(),
          method,
          path,
          query: {},
          requestHeaders: parsedHeaders,
          requestBodyPreview: body.slice(0, 4096),
          status: res.status,
          responseHeaders: resHeaders,
          responseBodyPreview: text.slice(0, 4096),
          latencyMs: elapsed,
          simulatedDelayMs: Number.isFinite(simulatedDelay) ? simulatedDelay : 0,
          fault: res.status === 504 ? 'timeout' : simulatedDelay > 0 ? 'delay' : 'none',
          timedOut: res.status === 504,
          stateChanges: [],
        };
        setResult({
          matched: res.status !== 404,
          status: res.status,
          headers: resHeaders,
          body: text,
          delayMs: Number.isFinite(simulatedDelay) ? simulatedDelay : 0,
          timedOut: res.status === 504,
          timeoutMs: 0,
          fault: entry.fault,
          stateChanges: [],
          nextState: {},
          historyEntry: entry,
        });
        onRecordHistory(entry);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? `${err.message} (Start the local server with \`pnpm mock:server\` or switch back to In-browser.)`
          : 'Request failed.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Unified Postman-style Request Bar */}
      <Card className="surface gap-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 rounded-xl border border-line bg-bg p-1">
            <button
              type="button"
              onClick={() => setTarget('engine')}
              className={`cursor-pointer rounded-lg border-0 px-3 py-1 text-[12px] font-semibold transition-colors ${
                target === 'engine' ? 'bg-card text-text shadow-sm' : 'bg-transparent text-muted hover:text-text'
              }`}
            >
              In-browser
            </button>
            <button
              type="button"
              onClick={() => setTarget('http')}
              className={`cursor-pointer rounded-lg border-0 px-3 py-1 text-[12px] font-semibold transition-colors ${
                target === 'http' ? 'bg-card text-text shadow-sm' : 'bg-transparent text-muted hover:text-text'
              }`}
            >
              Live HTTP URL
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {server.routes.slice(0, 5).map((rt) => (
              <button
                key={rt.id}
                type="button"
                onClick={() => {
                  setMethod(rt.method);
                  setPath(rt.path.replace(/:([a-zA-Z0-9_]+)/g, 'PAY123'));
                }}
                className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-line bg-bg/70 px-2.5 py-1 text-[11.5px] text-text transition-colors hover:border-accent/60 hover:bg-bg"
              >
                <span className={`font-mono text-[10px] font-bold ${methodToneClass(rt.method).split(' ').pop()}`}>
                  {rt.method}
                </span>
                <span className="font-mono">{rt.path}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-[120px_minmax(0,1fr)_auto] items-center gap-2 max-[640px]:grid-cols-1">
          <Select value={method} onChange={(e) => setMethod(e.target.value as SpecMethod)} aria-label="HTTP method">
            {METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
          </Select>
          <Input
            value={path}
            onChange={(e) => setPath(e.target.value)}
            placeholder="/payments"
            aria-label="Request path"
            className="font-mono"
          />
          <Button variant="primary" disabled={busy} onClick={() => void runRequest()}>
            <Play size={14} /> {busy ? 'Sending…' : `Send ${method} request`}
          </Button>
        </div>

        {error && <Note tone="error" live="assertive">{error}</Note>}
      </Card>

      {/* Split Request / Response panels */}
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-4 max-[960px]:grid-cols-1">
        <Card className="surface gap-4 p-5">
          <Field label="Request body (JSON)">
            <Textarea
              rows={6}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              className="rounded-xl bg-bg font-mono text-[12.5px]"
              spellCheck={false}
            />
          </Field>
          <Field label="Headers (JSON)">
            <Textarea
              rows={4}
              value={headersRaw}
              onChange={(e) => setHeadersRaw(e.target.value)}
              className="rounded-xl bg-bg font-mono text-[12px]"
              spellCheck={false}
            />
          </Field>
        </Card>

        <Card className="surface gap-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
            <h3 className="m-0 text-[14.5px] font-bold text-text">Response</h3>
            {result && (
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={statusTone(result.status)} mono>HTTP {result.status}</Badge>
                {result.fault !== 'none' && <Badge tone={faultTone(result.fault)} size="small">{result.fault}</Badge>}
                <Badge tone="neutral" size="small" mono>{formatLatency(result.historyEntry.latencyMs)}</Badge>
                <Button
                  variant="ghost"
                  size="small"
                  onClick={() => {
                    void navigator.clipboard?.writeText(result.body).then(() => toast('Response copied.', 'success'));
                  }}
                  aria-label="Copy response body"
                >
                  <Copy size={13} />
                </Button>
              </div>
            )}
          </div>

          {!result ? (
            <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-line bg-bg/40 p-10 text-center">
              <Play size={22} className="mb-2 text-muted" aria-hidden="true" />
              <p className="m-0 text-[13px] font-medium text-text">Ready to send</p>
              <p className="m-0 mt-1 max-w-[34ch] text-[12px] text-muted">
                Hit Send to test dynamic tokens, conditional rules, artificial delays, and timeout simulation.
              </p>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-bg/60 px-3 py-2 text-[12px] text-muted">
                <span>Route: <strong className="text-text">{result.matchedRouteName ?? 'Unmatched'}</strong></span>
                {result.matchedRuleName && <span>· Rule: <strong className="text-accent-text">{result.matchedRuleName}</strong></span>}
                {result.matchedPresetName && <span>· Preset: <strong className="text-text">{result.matchedPresetName}</strong></span>}
              </div>
              {result.timedOut && (
                <Note tone="error">
                  Timeout simulated ({formatLatency(result.timeoutMs)}). In live HTTP mode, the server waits {formatLatency(result.timeoutMs)} before returning 504.
                </Note>
              )}
              <div>
                <div className="mb-1.5 text-[11px] font-bold uppercase tracking-[0.06em] text-muted">Body</div>
                <pre className="m-0 max-h-[260px] overflow-auto rounded-xl border border-line bg-bg p-3.5 font-mono text-[12.5px] leading-relaxed text-text">
                  {result.body || '(empty)'}
                </pre>
              </div>
              <div>
                <div className="mb-1.5 text-[11px] font-bold uppercase tracking-[0.06em] text-muted">Response headers</div>
                <pre className="m-0 max-h-[110px] overflow-auto rounded-xl border border-line bg-bg p-3 font-mono text-[11.5px] text-muted">
                  {JSON.stringify(result.headers, null, 2)}
                </pre>
              </div>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
