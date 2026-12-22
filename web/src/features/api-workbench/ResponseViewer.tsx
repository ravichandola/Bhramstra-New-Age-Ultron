import type { ExecutionResult } from '@bhramastra/api-contracts';
import type { CheckReport } from '@bhramastra/api-core';
import { Check, Columns2, Copy, Download, Rows2, Zap } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { SentBodySummary } from './draftRequest';
import type { RedirectHop } from './sendState';
import type { WorkbenchSend } from './useWorkbenchSend';
import { ResponseChecksPanel } from './ResponseChecksPanel';
import { ResponseTimingPanel } from './ResponseTimingPanel';
import { TestResultsPanel } from './TestResultsPanel';
import { downloadKeptBody, keptBodyNotice, safeDownloadName, type KeptBody } from './keptBodyDownload';
import { downloadResponseText, isTextResponse } from './responseTextDownload';
import { formatBytesCompact, tokenizeJsonLines, type JsonTokenKind } from './workbenchFormat';

const CONFIG_ERROR: Record<string, string> = {
  destination_denied: 'This destination is not approved in the extension, so nothing was sent.',
  host_not_allowed: 'This host is not in the selected environment’s allowed hosts list, so nothing was sent.',
  unsupported_header: 'The browser runner cannot send one of these headers. Remove it, or use a runner that can.',
  unsupported_body: 'The browser runner could not build this body format.',
  unsupported_request: 'The browser runner could not build this request.',
  request_body_too_large: 'The request body is larger than the browser runner can send.',
  body_too_large: 'Selected files exceed the 25 MB limit, so nothing was sent.',
  invalid_body: 'Check the body content type and multipart field names.',
  invalid_definition: 'Enter a URL and give each enabled header and file part a name.',
  too_many_redirects: 'Too many redirects (redirect loop or max hops reached).',
  redirect_not_approved: 'A redirect destination was not approved, so following stopped.',
  redirect_downgrade: 'Redirect from HTTPS to HTTP was blocked for safety.',
  invalid_redirect_location: 'The server returned an invalid redirect Location header.',
  non_repeatable_body: 'Cannot replay this request body across a 307/308 redirect.',
  invalid_url: 'The URL is not a valid HTTP or HTTPS address.',
  invalid_header: 'A header name or value is not valid.',
  missing_variable: 'A variable used in this request has no value.',
  auth_conflict: 'Remove the Authorization header or the matching API key header or parameter, or set Authentication to None.',
  invalid_secret: 'The secret has characters this authentication type cannot send. Set it again in the extension.',
  invalid_auth: 'Check the authentication settings.',
  oauth_token_required: 'Get a token under Authentication, then send again.',
  oauth_not_approved: 'The token address is not approved in the extension. Set the client secret under Authentication to approve it.',
  oauth_token_unreachable: 'The extension could not reach the token URL. Check the address and your network.',
  secret_lookup_failed: 'The extension could not read the secret. Try again.',
};

const FAILURE: Record<Exclude<ExecutionResult['outcome'], 'response' | 'config_error'>, (result: never) => string> = {
  response_unavailable: (r: Extract<ExecutionResult, { outcome: 'response_unavailable' }>) => r.reason === 'opaque_redirect'
    ? 'The server answered with a redirect. The browser runner does not follow redirects or show them.'
    : 'The browser could not show this response.',
  transport_error: () => 'The request could not reach the server. Check the address, your network and any VPN.',
  timeout: (r: Extract<ExecutionResult, { outcome: 'timeout' }>) => `The request timed out (${r.deadline} deadline).`,
  cancelled: (r: Extract<ExecutionResult, { outcome: 'cancelled' }>) => r.sent
    ? 'Cancelled. The request may already have reached the server.'
    : 'Cancelled before anything was sent.',
  outcome_unknown: () => 'The connection broke after the request was sent. It may or may not have been processed.',
  tool_error: (r: Extract<ExecutionResult, { outcome: 'tool_error' }>) => `The extension hit an unexpected error (reference ${r.traceId}).`,
};

const TOKEN_CLASS: Record<JsonTokenKind, string> = {
  key: 'text-syntax-key',
  string: 'text-syntax-string',
  number: 'text-syntax-number',
  boolean: 'text-syntax-bool',
  null: 'text-syntax-bool italic',
  plain: 'text-wb-text',
};

export function resultMessage(result: Exclude<ExecutionResult, { outcome: 'response' }>): string {
  if (result.outcome === 'config_error') {
    if (result.code === 'missing_secret') {
      return `The secret${result.name ? ` "${result.name}"` : ''} is not set for this address, so nothing was sent. Set it under Authentication.`;
    }
    if (result.code === 'auth_profile_not_found') {
      return `The auth profile${result.name ? ` "${result.name}"` : ''} was not found in the active environment, so nothing was sent.`;
    }
    if (result.code === 'missing_file') {
      return `Choose a file for ${result.name ? `"${result.name}"` : 'this request'} before sending.`;
    }
    if (result.code === 'oauth_token_failed') {
      return `The provider refused the token request${result.name ? ` (${result.name})` : ''}. Check the client ID, secret, scopes and token URL.`;
    }
    return CONFIG_ERROR[result.code] ?? 'The request could not be prepared. Check its settings.';
  }
  return FAILURE[result.outcome](result as never);
}

/** Pretty JSON when the whole body parses. Always text: a response is never rendered as HTML. */
export function formatBody(body: string, truncated: boolean): string {
  if (truncated) return body;
  try {
    return JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    return body;
  }
}

function isCompleteJson(body: string, truncated: boolean): boolean {
  if (truncated || !body) return false;
  try {
    JSON.parse(body);
    return true;
  } catch {
    return false;
  }
}

const byteLength = (text: string) => new TextEncoder().encode(text).byteLength;

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to legacy selection copy.
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

function RedirectHopsTable({ hops }: { hops: readonly RedirectHop[] }) {
  return (
    <div role="region" aria-label="Redirect hops" tabIndex={0} className="wb-scroll min-h-0 flex-1 overflow-auto rounded-xl border border-wb-line bg-wb-obsidian p-3">
      <table className="w-full border-collapse font-mono text-[12px]">
        <thead>
          <tr className="border-b border-wb-line text-left text-[11px] text-wb-dim">
            <th scope="col" className="py-1.5 pr-4 font-medium">Hop</th>
            <th scope="col" className="py-1.5 pr-4 font-medium">Status</th>
            <th scope="col" className="py-1.5 pr-4 font-medium">Location</th>
            <th scope="col" className="py-1.5 pr-4 font-medium">Method</th>
            <th scope="col" className="py-1.5 font-medium">Dropped headers</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-wb-line/60">
          {hops.map((hop) => (
            <tr key={hop.hop}>
              <td className="py-2 pr-4 text-wb-dim">{hop.hop}</td>
              <td className="py-2 pr-4 font-semibold text-wb-method-post">{hop.status}</td>
              <td className="py-2 pr-4 break-all text-wb-text">{hop.url}</td>
              <td className="py-2 pr-4 text-wb-muted">{hop.methodAfter ?? '—'}</td>
              <td className="py-2 text-wb-muted">{hop.droppedHeaders?.length ? hop.droppedHeaders.join(', ') : 'None'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type ViewMode = 'pretty' | 'raw' | 'headers' | 'redirects' | 'timing' | 'tests' | 'request' | 'curl';

/**
 * Right-pane Obsidian response viewer matching the mockup:
 * single 46px header with response views and status, elapsed-time, and size pills.
 * When `embedded` is false (standalone unit tests), returns null until a send completes.
 */
export function ResponseViewer({ send, curl, sentBody, embedded = false, layout = 'bottom', onToggleLayout, checks = null, keptBody = null }: {
  send: WorkbenchSend;
  /** The body as bytes when it was kept completely; never rendered, only downloaded. */
  keptBody?: KeptBody | null;
  curl?: string;
  /** Metadata-only summary of the multipart/binary body last sent (never holds bytes). */
  sentBody?: SentBodySummary | null;
  embedded?: boolean;
  onQuickSend?: () => void;
  layout?: 'bottom' | 'right';
  onToggleLayout?: () => void;
  /** What the request's saved checks found in this response. */
  checks?: CheckReport | null;
}) {
  const { state, elapsedMs } = send;
  const result = state.result;
  const [mode, setMode] = useState<ViewMode>('pretty');
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
  }, []);

  const hasResponse = state.phase === 'done' && Boolean(result);
  const showTests = hasResponse && result?.outcome === 'response';
  const showRedirectsTab = state.redirects.length > 0;
  const showRequestTab = Boolean(sentBody && hasResponse && result?.outcome === 'response');
  const effectiveMode: ViewMode = (mode === 'request' && !showRequestTab)
    || (mode === 'redirects' && !showRedirectsTab)
    || (mode === 'tests' && !showTests)
    || (mode === 'curl' && !curl)
    ? 'pretty'
    : mode;
  useEffect(() => {
    if (effectiveMode !== mode) setMode(effectiveMode);
  }, [effectiveMode, mode]);
  const truncated = result?.outcome === 'response' ? result.truncated : false;
  const formatted = useMemo(() => formatBody(state.body, truncated), [state.body, truncated]);
  const jsonHighlight = useMemo(() => isCompleteJson(state.body, truncated), [state.body, truncated]);
  const jsonLines = useMemo(() => (jsonHighlight ? tokenizeJsonLines(formatted) : []), [jsonHighlight, formatted]);
  const lineCount = jsonHighlight ? jsonLines.length : Math.max(1, state.body.split('\n').length);

  if (!embedded && !hasResponse) return null;

  const isOk = result?.outcome === 'response' && result.status >= 200 && result.status < 300;
  const copyPayload = effectiveMode === 'curl' && curl ? curl : effectiveMode === 'raw' ? state.body : formatted;
  const canDownloadText = (effectiveMode === 'pretty' || effectiveMode === 'raw') && !truncated && state.body.length > 0 && isTextResponse(state.headers);

  const onCopy = async () => {
    if (!copyPayload) return;
    if (await copyText(copyPayload)) {
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1800);
    }
  };

  const viewTabs = (['pretty', 'raw', 'headers', 'redirects', 'timing', 'tests', 'request', 'curl'] as ViewMode[]).map((tab) => {
    if (tab === 'curl' && !curl) return null;
    if (tab === 'request' && !showRequestTab) return null;
    if (tab === 'redirects' && !showRedirectsTab) return null;
    if (tab === 'tests' && !showTests) return null;
    const active = effectiveMode === tab;
    const label = tab === 'curl'
      ? 'cURL'
      : tab === 'redirects'
        ? `Redirects (${state.redirects.length})`
        : tab.charAt(0).toUpperCase() + tab.slice(1);
    return (
      <button
        key={tab}
        type="button"
        aria-pressed={active}
        onClick={() => setMode(tab)}
        className={
          layout === 'right'
            ? 'relative flex-none whitespace-nowrap border-0 bg-transparent px-2.5 py-2 text-[12px] font-medium text-wb-muted transition hover:text-wb-text aria-[pressed=true]:text-wb-text aria-[pressed=true]:after:absolute aria-[pressed=true]:after:inset-x-1 aria-[pressed=true]:after:bottom-0 aria-[pressed=true]:after:border-b-2 aria-[pressed=true]:after:border-wb-accent'
            : 'whitespace-nowrap rounded-md border-0 bg-transparent px-2.5 py-1 text-[11.5px] font-medium text-wb-muted transition hover:text-wb-text aria-[pressed=true]:bg-wb-elevated aria-[pressed=true]:text-wb-text'
        }
      >
        {label}
      </button>
    );
  });

  const statusMetrics = hasResponse && result?.outcome === 'response' ? (
    <>
      <span
        className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 font-semibold ${
          isOk
            ? 'border-wb-method-get/25 bg-wb-method-get/12 text-wb-method-get'
            : 'border-wb-method-delete/25 bg-wb-method-delete/12 text-wb-method-delete'
        }`}
      >
        <span
          className={`size-1.5 rounded-full ${isOk ? 'wb-dot-glow bg-wb-method-get' : 'bg-wb-method-delete'}`}
          aria-hidden="true"
        />
        Status {result.status}
      </span>
      {elapsedMs !== null && (
        <span
          title="Console elapsed time"
          className={
            layout === 'right'
              ? 'whitespace-nowrap rounded-full border border-wb-line bg-wb-elevated px-2 py-0.5 text-wb-muted'
              : 'hidden whitespace-nowrap rounded-full border border-wb-line bg-wb-elevated px-2 py-0.5 text-wb-muted sm:inline'
          }
        >
          {elapsedMs} ms
        </span>
      )}
      <span
        className={
          layout === 'right'
            ? 'whitespace-nowrap rounded-full border border-wb-line bg-wb-elevated px-2 py-0.5 text-wb-muted'
            : 'hidden whitespace-nowrap rounded-full border border-wb-line bg-wb-elevated px-2 py-0.5 text-wb-muted sm:inline'
        }
      >
        {formatBytesCompact(byteLength(state.body))}
      </span>
    </>
  ) : null;

  const responseActions = (
    <>
      {hasResponse && result?.outcome === 'response' && (
        <>
          {keptBody?.bytes && keptBody.complete && <button
            type="button"
            aria-label="Download response"
            title="Download response"
            onClick={() => downloadKeptBody(keptBody.bytes!, safeDownloadName(state.headers))}
            className="flex size-7 items-center justify-center rounded-md border-0 bg-transparent text-wb-muted transition hover:bg-wb-hover hover:text-wb-text"
          >
            <Download size={14} aria-hidden="true" />
          </button>}
          {keptBody && keptBodyNotice(keptBody) && <span className="whitespace-nowrap rounded-full border border-wb-line bg-wb-elevated px-2 py-0.5 text-wb-muted">{keptBodyNotice(keptBody)}</span>}
          {canDownloadText && <button
            type="button"
            aria-label="Download response text"
            title="Download response text"
            onClick={() => downloadResponseText(state.body)}
            className="flex size-7 items-center justify-center rounded-md border-0 bg-transparent text-wb-muted transition hover:bg-wb-hover hover:text-wb-text"
          >
            <Download size={14} aria-hidden="true" />
          </button>}
          {effectiveMode !== 'timing' && effectiveMode !== 'tests' && effectiveMode !== 'request' && effectiveMode !== 'redirects' && <button
            type="button"
            aria-label={copied ? 'Copied' : 'Copy response'}
            title={copied ? 'Copied' : 'Copy response'}
            onClick={() => void onCopy()}
            className="flex size-7 items-center justify-center rounded-md border-0 bg-transparent text-wb-muted transition hover:bg-wb-hover hover:text-wb-text"
          >
            {copied ? <Check size={14} className="text-wb-method-get" aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
          </button>}
        </>
      )}

      {onToggleLayout && (
        <button
          type="button"
          onClick={onToggleLayout}
          aria-label={layout === 'bottom' ? 'Move response to right pane' : 'Move response below request'}
          title={layout === 'bottom' ? 'Dock response to right' : 'Dock response below request'}
          className="hidden size-7 items-center justify-center rounded-md border border-wb-line bg-wb-elevated text-wb-muted transition hover:border-wb-line-strong hover:text-wb-text lg:inline-flex"
        >
          {layout === 'bottom' ? <Columns2 size={13} aria-hidden="true" /> : <Rows2 size={13} aria-hidden="true" />}
        </button>
      )}
    </>
  );

  return (
    <section
      aria-labelledby="workbench-response-title"
      className="flex h-full min-h-0 flex-1 flex-col bg-wb-panel/40"
    >
      <h2 id="workbench-response-title" className="sr-only">Response</h2>

      {layout === 'right' ? (
        /* Two-row compact header for side-by-side layout: metrics + actions on top, full-width view tabs below */
        <div className="flex flex-none flex-col border-b border-wb-line bg-wb-panel/75">
          <div className="flex h-[40px] items-center justify-between gap-2 border-b border-wb-line/60 px-3">
            <div className="flex min-w-0 items-center gap-1.5 font-mono text-[11px]">
              {statusMetrics ?? (
                <span className="font-sans text-[11px] font-semibold uppercase tracking-wider text-wb-dim">
                  Response
                </span>
              )}
            </div>
            <div className="flex flex-none items-center gap-1 font-mono text-[11px]">
              {responseActions}
            </div>
          </div>
          <div className="wb-scroll flex items-center gap-1 overflow-x-auto px-2.5">
            {viewTabs}
          </div>
        </div>
      ) : (
        /* Single-line 44px Segmented Response Header for bottom layout */
        <div className="flex h-[44px] flex-none flex-nowrap items-center justify-between gap-2 border-b border-wb-line bg-wb-panel/75 px-3">
          <div className="wb-scroll flex min-w-0 items-center overflow-x-auto">
            <div className="wb-segmented inline-flex flex-none items-center gap-0.5 rounded-lg p-0.5">
              {viewTabs}
            </div>
          </div>

          <div className="flex flex-none items-center gap-1.5 font-mono text-[11px]">
            {statusMetrics}
            {responseActions}
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden p-4">
        {effectiveMode === 'redirects' && showRedirectsTab ? (
          <>
            {hasResponse && result?.outcome !== 'response' && (
              <div role="alert" className="rounded-xl border border-wb-method-delete/30 bg-wb-method-delete/10 px-4 py-3 text-[12.5px] text-wb-method-delete">
                {resultMessage(result!)}
              </div>
            )}
            <RedirectHopsTable hops={state.redirects} />
          </>
        ) : effectiveMode === 'request' && showRequestTab && sentBody ? (
          <div role="region" aria-label="Request as sent" tabIndex={0} className="wb-scroll min-h-0 flex-1 overflow-auto rounded-xl border border-wb-line bg-wb-obsidian p-4">
            {sentBody.kind === 'binary' ? (
              <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-2 font-mono text-[12px]">
                <dt className="text-wb-dim">Body kind</dt>
                <dd className="m-0 text-wb-text">Binary file</dd>
                <dt className="text-wb-dim">File</dt>
                <dd className="m-0 break-all text-wb-text">{sentBody.fileName}</dd>
                <dt className="text-wb-dim">Content-Type</dt>
                <dd className="m-0 text-wb-muted">{sentBody.contentType}</dd>
                <dt className="text-wb-dim">Size</dt>
                <dd className="m-0 text-wb-muted">{sentBody.size === null ? '—' : formatBytesCompact(sentBody.size)}</dd>
              </dl>
            ) : (
              <div className="flex flex-col gap-3">
                <p className="m-0 text-[11.5px] text-wb-dim">
                  Multipart boundary: generated by browser Fetch on send. File bytes are never shown here.
                </p>
                {sentBody.parts.length === 0 ? (
                  <p className="m-0 text-[12px] text-wb-dim">No enabled parts.</p>
                ) : (
                  <table className="w-full border-collapse font-mono text-[12px]">
                    <thead>
                      <tr className="border-b border-wb-line text-left text-[11px] text-wb-dim">
                        <th scope="col" className="py-1.5 pr-4 font-medium">Name</th>
                        <th scope="col" className="py-1.5 pr-4 font-medium">Kind</th>
                        <th scope="col" className="py-1.5 pr-4 font-medium">File</th>
                        <th scope="col" className="py-1.5 pr-4 font-medium">Type</th>
                        <th scope="col" className="py-1.5 font-medium">Size</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-wb-line/60">
                      {sentBody.parts.map((part, idx) => (
                        <tr key={`${part.key}-${idx}`}>
                          <td className="py-2 pr-4 text-syntax-key">{part.key}</td>
                          <td className="py-2 pr-4 text-wb-muted">{part.partKind}</td>
                          <td className="py-2 pr-4 break-all text-wb-text">{part.fileName ?? '—'}</td>
                          <td className="py-2 pr-4 text-wb-muted">{part.contentType}</td>
                          <td className="py-2 text-wb-muted">{part.size === null ? '—' : formatBytesCompact(part.size)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}
          </div>
        ) : effectiveMode === 'curl' && curl ? (
          <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-wb-dim">Generated cURL</span>
              <button
                type="button"
                onClick={() => void onCopy()}
                className="rounded-md border border-wb-line bg-wb-elevated px-2.5 py-1 text-[11px] font-medium text-wb-text transition hover:bg-wb-hover"
              >
                {copied ? 'Copied cURL' : 'Copy cURL'}
              </button>
            </div>
            <pre
              aria-label="Generated cURL"
              tabIndex={0}
              className="wb-scroll m-0 min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-all rounded-xl border border-wb-line bg-wb-obsidian p-4 font-mono text-[12px] leading-6 text-wb-accent-soft"
            >
              {curl}
            </pre>
          </div>
        ) : !hasResponse ? (
          <div className="relative flex flex-1 flex-col items-center justify-center p-6 text-center">
            <div className="wb-empty-halo pointer-events-none absolute size-64 rounded-full" aria-hidden="true" />
            <div className="wb-glass-bar relative mb-4 flex size-12 items-center justify-center rounded-2xl border border-wb-line-strong/70 bg-wb-elevated">
              <Zap size={20} className="text-wb-accent-end" aria-hidden="true" />
            </div>
            <p className="relative m-0 text-[14px] font-semibold text-wb-text">No response yet</p>
            <p className="relative m-0 mt-1 text-[12px] text-wb-dim">
              Press{' '}
              <kbd className="rounded border border-wb-line bg-wb-elevated px-1.5 py-0.5 font-mono text-[10px] text-wb-muted">⌘↵</kbd>{' '}
              or click <strong className="text-wb-muted">Send</strong> to run this request
            </p>
            <div className="relative mt-5 flex flex-wrap items-center justify-center gap-3 text-[11px] text-wb-dim">
              <span className="inline-flex items-center gap-1.5">
                <kbd className="rounded border border-wb-line bg-wb-elevated px-1.5 py-0.5 font-mono text-[10px] text-wb-muted">⌘K</kbd>
                Search
              </span>
              <span className="inline-flex items-center gap-1.5">
                <kbd className="rounded border border-wb-line bg-wb-elevated px-1.5 py-0.5 font-mono text-[10px] text-wb-muted">⌘T</kbd>
                New tab
              </span>
              <span className="inline-flex items-center gap-1.5">
                <kbd className="rounded border border-wb-line bg-wb-elevated px-1.5 py-0.5 font-mono text-[10px] text-wb-muted">⌘S</kbd>
                Save
              </span>
            </div>
          </div>
        ) : result?.outcome !== 'response' ? (
          <>
            <div role="alert" className="rounded-xl border border-wb-method-delete/30 bg-wb-method-delete/10 px-4 py-3 text-[12.5px] text-wb-method-delete">
              {resultMessage(result!)}
            </div>
            {effectiveMode === 'timing' && <ResponseTimingPanel timings={state.timings} elapsedMs={elapsedMs} />}
          </>
        ) : (
          <>
            {result.truncated && (
              <div className="rounded-lg border border-wb-method-post/25 bg-wb-method-post/10 px-3 py-1.5 text-[11.5px] text-wb-method-post">
                The body is cut off. Only the first part is shown.
              </div>
            )}
            {state.tokenRenewed && (
              <div className="rounded-lg border border-wb-method-post/25 bg-wb-method-post/10 px-3 py-1.5 text-[11.5px] text-wb-method-post">
                The token was rejected, so a new one was requested and the request was sent again.
              </div>
            )}
            {state.warnings.length > 0 && (
              <div className="rounded-lg border border-wb-method-post/25 bg-wb-method-post/10 px-3 py-1.5 text-[11.5px] text-wb-method-post">
                Variables without a value were sent as written: {state.warnings.join(', ')}.
              </div>
            )}

            {effectiveMode === 'timing' ? (
              <ResponseTimingPanel timings={state.timings} elapsedMs={elapsedMs} />
            ) : effectiveMode === 'tests' ? (
              <>
              <TestResultsPanel report={checks} />
              <ResponseChecksPanel response={result} body={state.body} headerNames={state.headers.map(([name]) => name)} elapsedMs={elapsedMs} />
              </>
            ) : effectiveMode === 'headers' ? (
              <div role="region" aria-label="Response headers" className="wb-scroll min-h-0 flex-1 overflow-auto rounded-xl border border-wb-line bg-wb-obsidian p-3">
                {state.headers.length === 0 ? (
                  <p className="m-0 py-6 text-center text-[12px] text-wb-dim">No headers returned.</p>
                ) : (
                  <table className="w-full border-collapse font-mono text-[12px]">
                    <tbody className="divide-y divide-wb-line/60">
                      {state.headers.map(([name, value], index) => (
                        <tr key={`${name}-${index}`}>
                          <td className="py-2 pr-4 align-top whitespace-nowrap text-syntax-key">{name}</td>
                          <td className="break-all py-2 text-wb-muted">{value}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            ) : effectiveMode === 'raw' ? (
              state.body ? (
                <pre
                  aria-label="Response body"
                  tabIndex={0}
                  className="wb-scroll m-0 min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-all rounded-xl border border-wb-line bg-wb-obsidian p-4 font-mono text-[12px] leading-6 text-wb-muted"
                >
                  {state.body}
                </pre>
              ) : (
                <p className="m-0 py-8 text-center text-[12px] text-wb-dim">The response has no body.</p>
              )
            ) : state.body ? (
              jsonHighlight ? (
                <div className="wb-scroll flex min-h-0 flex-1 overflow-auto rounded-xl border border-wb-line bg-wb-obsidian py-3 font-mono text-[12px] leading-6">
                  <div
                    aria-hidden="true"
                    className="w-11 flex-none select-none pr-3 text-right text-wb-dim/55"
                  >
                    {Array.from({ length: lineCount }, (_, i) => (
                      <div key={i + 1}>{i + 1}</div>
                    ))}
                  </div>
                  <pre
                    aria-label="Response body"
                    tabIndex={0}
                    className="m-0 min-w-0 flex-1 whitespace-pre pr-4 text-wb-text outline-none"
                  >
                    {jsonLines.map((tokens, lineIdx) => (
                      <span key={lineIdx}>
                        {tokens.map((token, tokIdx) => (
                          <span key={tokIdx} className={TOKEN_CLASS[token.kind]}>
                            {token.text}
                          </span>
                        ))}
                        {lineIdx < jsonLines.length - 1 ? '\n' : ''}
                      </span>
                    ))}
                  </pre>
                </div>
              ) : (
                <pre
                  aria-label="Response body"
                  tabIndex={0}
                  className="wb-scroll m-0 min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-all rounded-xl border border-wb-line bg-wb-obsidian p-4 font-mono text-[12px] leading-6 text-wb-text"
                >
                  {formatted}
                </pre>
              )
            ) : (
              <p className="m-0 py-8 text-center text-[12px] text-wb-dim">The response has no body.</p>
            )}
          </>
        )}
      </div>
    </section>
  );
}
