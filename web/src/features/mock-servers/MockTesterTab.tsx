import { Badge, Button, Card, Field, Input, Note, Select, Textarea } from '@bhramastra/ui';
import type { MockHistoryEntry, MockServerConfig, SpecMethod } from '@bhramastra/api-contracts';
import { executeMockServerRequest, type MockExecutionResult } from '@bhramastra/api-core';
import { Play } from 'lucide-react';
import { useState } from 'react';
import { formatLatency, mockServerUrl } from '../../domain/mockServer';
import { faultTone, statusTone } from './mockBadges';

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
        setError('Request headers must be valid JSON object.');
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
          ? `${err.message} (Make sure local mock server is running with \`pnpm mock:server\`.)`
          : 'Request failed.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-4 max-[960px]:grid-cols-1">
      <Card className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="m-0 text-[15px] font-semibold text-text">Send test request</h3>
          <div className="flex gap-1.5">
            <Button
              variant={target === 'engine' ? 'primary' : 'ghost'}
              size="small"
              onClick={() => setTarget('engine')}
            >
              In-browser engine
            </Button>
            <Button
              variant={target === 'http' ? 'primary' : 'ghost'}
              size="small"
              onClick={() => setTarget('http')}
            >
              Live HTTP URL
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-[120px_minmax(0,1fr)] gap-2">
          <Field label="Method">
            <Select value={method} onChange={(e) => setMethod(e.target.value as SpecMethod)}>
              {METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
            </Select>
          </Field>
          <Field label="Path">
            <Input
              value={path}
              onChange={(e) => setPath(e.target.value)}
              placeholder="/payments"
              className="font-mono"
            />
          </Field>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {server.routes.slice(0, 6).map((rt) => (
            <Button
              key={rt.id}
              variant="ghost"
              size="small"
              onClick={() => {
                setMethod(rt.method);
                setPath(rt.path.replace(/:([a-zA-Z0-9_]+)/g, 'PAY123'));
              }}
            >
              {rt.method} {rt.path}
            </Button>
          ))}
        </div>

        <Field label="Headers (JSON)">
          <Textarea
            rows={4}
            value={headersRaw}
            onChange={(e) => setHeadersRaw(e.target.value)}
            className="font-mono text-[12px]"
            spellCheck={false}
          />
        </Field>

        <Field label="Request body (JSON)">
          <Textarea
            rows={5}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            className="font-mono text-[12px]"
            spellCheck={false}
          />
        </Field>

        {error && <Note tone="error" live="assertive">{error}</Note>}

        <Button variant="primary" disabled={busy} onClick={() => void runRequest()}>
          <Play size={15} /> {busy ? 'Sending…' : `Send ${method} request`}
        </Button>
      </Card>

      <Card className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2.5">
          <h3 className="m-0 text-[15px] font-semibold text-text">Response</h3>
          {result && (
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone={statusTone(result.status)}>{result.status}</Badge>
              {result.fault !== 'none' && <Badge tone={faultTone(result.fault)}>{result.fault}</Badge>}
              <span className="font-mono text-[12px] text-muted">{formatLatency(result.historyEntry.latencyMs)}</span>
            </div>
          )}
        </div>

        {!result ? (
          <p className="m-0 text-[13px] text-muted">
            Click Send to test conditional rules, dynamic tokens, artificial delays, and timeout simulation.
          </p>
        ) : (
          <>
            <div className="flex flex-wrap gap-3 text-[12px] text-muted">
              <span>Route: <strong className="text-text">{result.matchedRouteName ?? 'Unmatched'}</strong></span>
              {result.matchedRuleName && <span>Rule: <strong className="text-accent-text">{result.matchedRuleName}</strong></span>}
              {result.matchedPresetName && <span>Preset: <strong className="text-text">{result.matchedPresetName}</strong></span>}
            </div>
            {result.timedOut && (
              <Note tone="error">
                Timeout simulated ({formatLatency(result.timeoutMs)}). In live HTTP mode, the server waits {formatLatency(result.timeoutMs)} before returning 504.
              </Note>
            )}
            <div>
              <div className="mb-1 text-[11.5px] font-semibold uppercase tracking-wide text-muted">Body</div>
              <pre className="m-0 max-h-[280px] overflow-auto rounded-[var(--radius-sm)] border border-line bg-bg p-3 font-mono text-[12px] text-text">
                {result.body || '(empty)'}
              </pre>
            </div>
            <div>
              <div className="mb-1 text-[11.5px] font-semibold uppercase tracking-wide text-muted">Response headers</div>
              <pre className="m-0 max-h-[120px] overflow-auto rounded-[var(--radius-sm)] border border-line bg-bg p-2 font-mono text-[11.5px] text-text">
                {JSON.stringify(result.headers, null, 2)}
              </pre>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
