import type {
  ClientPerfTelemetry,
  CpuHotFunctionEntry,
  CpuProfileSummary,
  PageVitalsRecord,
  StepVitalsRecord,
} from './webVitalsTypes';

export function formatKb(bytes: number | undefined): string {
  if (bytes === undefined || !Number.isFinite(bytes)) return 'N/A';
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export function formatMb(bytes: number | undefined): string {
  if (bytes === undefined || !Number.isFinite(bytes)) return 'N/A';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatMs(val: number | undefined): string {
  if (val === undefined || !Number.isFinite(val)) return 'N/A';
  return `${Math.round(val * 10) / 10} ms`;
}

export function formatPct(part: number, total: number): string {
  if (!total || total <= 0) return 'N/A';
  return `${Math.round((part / total) * 1000) / 10}%`;
}

function getScriptDisplayInfo(
  scriptUrl: string,
  pageOrigin?: string
): { label: string; isInlineHtml: boolean; isThirdParty: boolean } {
  if (!scriptUrl) {
    return { label: 'Inline page script', isInlineHtml: true, isThirdParty: false };
  }
  try {
    const parsed = new URL(scriptUrl);
    const isThirdParty = Boolean(pageOrigin && parsed.origin !== pageOrigin);
    const segments = parsed.pathname.split('/').filter(Boolean);
    const lastSegment = decodeURIComponent(segments[segments.length - 1] ?? '');
    const isJsFile = /\.(m?js|cjs)(\?|$)/i.test(lastSegment);

    if (!isJsFile) {
      const route = parsed.pathname === '/' ? 'home page' : parsed.pathname;
      return {
        label: `Inline script on ${route.length > 26 ? `${route.slice(0, 24)}…` : route}`,
        isInlineHtml: true,
        isThirdParty,
      };
    }

    // Shorten massive CDN combo bundle filenames (e.g. Amazon ._RC|..._.js)
    let shortName = lastSegment;
    if (shortName.length > 28) {
      const basePrefix = shortName.split('._')[0] ?? shortName.slice(0, 14);
      shortName = `${basePrefix.slice(0, 16)}…bundle.js`;
    }
    return { label: shortName, isInlineHtml: false, isThirdParty };
  } catch {
    return {
      label: scriptUrl.length > 28 ? `${scriptUrl.slice(0, 25)}…` : scriptUrl,
      isInlineHtml: false,
      isThirdParty: false,
    };
  }
}

function describeHotFunction(fn: CpuHotFunctionEntry): {
  title: string;
  tag?: string;
} {
  if (!fn.functionName || fn.functionName === '(anonymous)') {
    return { title: 'Unnamed block' };
  }
  const isMinified =
    /^[a-zA-Z_$][a-zA-Z0-9_$]?$/.test(fn.functionName) ||
    /^[a-z]\.[a-z]+/i.test(fn.functionName);
  return {
    title: fn.functionName,
    tag: isMinified ? 'minified' : undefined,
  };
}

function getCpuLoadVerdict(cpuProfile: CpuProfileSummary): {
  badge: string;
  badgeClass: string;
  headline: string;
} {
  const jsMs = cpuProfile.totalPageJsMs;
  if (jsMs >= 600) {
    return {
      badge: 'Heavy JS load',
      badgeClass: 'border-danger/40 bg-danger/10 text-danger',
      headline: `Browser spent ${formatMs(jsMs)} running page JavaScript`,
    };
  }
  if (jsMs >= 200) {
    return {
      badge: 'Moderate JS load',
      badgeClass: 'border-warning/40 bg-warning/10 text-warning',
      headline: `Browser spent ${formatMs(jsMs)} running page JavaScript`,
    };
  }
  return {
    badge: 'Light JS load',
    badgeClass: 'border-success/40 bg-success/10 text-success',
    headline: `Browser spent ${formatMs(jsMs)} running page JavaScript`,
  };
}

interface ClientPerfPanelProps {
  records: readonly (StepVitalsRecord | PageVitalsRecord)[];
  selectedPerf?: ClientPerfTelemetry;
}

export function ClientPerfPanel({ records, selectedPerf }: ClientPerfPanelProps) {
  const perf =
    selectedPerf ??
    records.find((rec) => Boolean(rec.clientPerf))?.clientPerf;

  if (!perf) return null;

  const pageUrl = records.find((rec) => Boolean(rec.pageUrl))?.pageUrl;
  const pageOrigin = (() => {
    try {
      return pageUrl ? new URL(pageUrl).origin : undefined;
    } catch {
      return undefined;
    }
  })();

  const { navigation, network, dom, cpuRendering, memory, coverage, cpuProfile } = perf;

  return (
    <section
      aria-labelledby="client-perf-heading"
      data-testid="client-perf-panel"
      className="theme-surface flex flex-col gap-2.5 rounded-[var(--radius-card)] border border-line bg-card p-3.5"
    >
      <div className="flex items-center justify-between gap-2">
        <h2
          id="client-perf-heading"
          className="m-0 text-[11.5px] font-semibold uppercase tracking-wider text-muted"
        >
          Client Performance Breakdown
        </h2>
        <span
          data-testid="client-perf-source"
          className="rounded-full border border-line bg-bg px-2 py-0.5 font-mono text-[10px] text-muted"
        >
          {perf.source === 'cdp' ? 'CDP + Browser' : 'Browser API'}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2 text-[11px]">
        {/* 1. Navigation & Paint */}
        <div className="rounded-[var(--radius-btn)] border border-line bg-bg p-2.5" data-testid="perf-nav-card">
          <div className="font-semibold text-text">Navigation &amp; Paint</div>
          <dl className="mb-0 mt-1.5 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 font-mono">
            <dt className="text-muted">FP</dt>
            <dd className="m-0 text-right">{formatMs(cpuRendering?.fpMs)}</dd>
            <dt className="text-muted">Interactive</dt>
            <dd className="m-0 text-right">{formatMs(navigation?.domInteractiveMs)}</dd>
            <dt className="text-muted">DCL</dt>
            <dd className="m-0 text-right">{formatMs(navigation?.domContentLoadedMs)}</dd>
            <dt className="text-muted">Load</dt>
            <dd className="m-0 text-right">{formatMs(navigation?.loadEventMs)}</dd>
            <dt className="text-muted">Redirect</dt>
            <dd className="m-0 text-right">{formatMs(navigation?.redirectMs)}</dd>
            <dt className="text-muted">DNS / TCP</dt>
            <dd className="m-0 text-right">
              {navigation
                ? `${navigation.dnsLookupMs} / ${navigation.tcpConnectMs} ms`
                : 'N/A'}
            </dd>
            <dt className="text-muted">TLS / DL</dt>
            <dd className="m-0 text-right">
              {navigation
                ? `${navigation.tlsHandshakeMs} / ${navigation.responseDownloadMs} ms`
                : 'N/A'}
            </dd>
          </dl>
        </div>

        {/* 2. Network Resources */}
        <div className="rounded-[var(--radius-btn)] border border-line bg-bg p-2.5" data-testid="perf-network-card">
          <div className="font-semibold text-text">Network &amp; Cache</div>
          <dl className="mb-0 mt-1.5 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 font-mono">
            <dt className="text-muted">Requests</dt>
            <dd className="m-0 text-right">{network ? network.totalRequests : 'N/A'}</dd>
            <dt className="text-muted">Cached</dt>
            <dd className="m-0 text-right">{network ? network.cachedRequests : 'N/A'}</dd>
            <dt className="text-muted">Transfer</dt>
            <dd className="m-0 text-right">{formatKb(network?.transferBytes)}</dd>
            <dt className="text-muted">Decoded</dt>
            <dd className="m-0 text-right">{formatKb(network?.decodedBodyBytes)}</dd>
          </dl>
        </div>

        {/* 3. Interactivity & CPU */}
        <div className="rounded-[var(--radius-btn)] border border-line bg-bg p-2.5" data-testid="perf-cpu-card">
          <div className="font-semibold text-text">Interactivity &amp; CPU</div>
          <dl className="mb-0 mt-1.5 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 font-mono">
            <dt className="text-muted">TBT</dt>
            <dd className="m-0 text-right">{formatMs(cpuRendering?.tbtMs)}</dd>
            <dt className="text-muted">Script</dt>
            <dd className="m-0 text-right">{formatMs(cpuRendering?.scriptDurationMs)}</dd>
            <dt className="text-muted">V8 Compile</dt>
            <dd className="m-0 text-right">{formatMs(cpuRendering?.v8CompileDurationMs)}</dd>
            <dt className="text-muted">Tasks</dt>
            <dd className="m-0 text-right">{formatMs(cpuRendering?.taskDurationMs)}</dd>
            <dt className="text-muted">Shifts</dt>
            <dd className="m-0 text-right">{cpuRendering?.layoutShiftCount ?? 'N/A'}</dd>
          </dl>
        </div>

        {/* 4. DOM & Rendering */}
        <div className="rounded-[var(--radius-btn)] border border-line bg-bg p-2.5" data-testid="perf-dom-card">
          <div className="font-semibold text-text">DOM &amp; Layout</div>
          <dl className="mb-0 mt-1.5 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 font-mono">
            <dt className="text-muted">DOM Nodes</dt>
            <dd className="m-0 text-right">{dom ? dom.domNodes : 'N/A'}</dd>
            <dt className="text-muted">Docs / Frames</dt>
            <dd className="m-0 text-right">
              {dom?.documents !== undefined
                ? `${dom.documents} / ${dom.frames ?? 'N/A'}`
                : 'N/A'}
            </dd>
            <dt className="text-muted">Listeners</dt>
            <dd className="m-0 text-right">{dom?.jsEventListeners ?? 'N/A'}</dd>
            <dt className="text-muted">Layout Obj</dt>
            <dd className="m-0 text-right">{dom?.layoutObjects ?? 'N/A'}</dd>
            <dt className="text-muted">Layouts</dt>
            <dd className="m-0 text-right">
              {cpuRendering?.layoutCount !== undefined
                ? `${cpuRendering.layoutCount} (${formatMs(cpuRendering.layoutDurationMs)})`
                : 'N/A'}
            </dd>
            <dt className="text-muted">Style Recalc</dt>
            <dd className="m-0 text-right">
              {cpuRendering?.recalcStyleCount !== undefined
                ? `${cpuRendering.recalcStyleCount} (${formatMs(cpuRendering.recalcStyleDurationMs)})`
                : 'N/A'}
            </dd>
          </dl>
        </div>

        {/* 5. Memory */}
        <div className="rounded-[var(--radius-btn)] border border-line bg-bg p-2.5" data-testid="perf-memory-card">
          <div className="font-semibold text-text">JS Heap Memory</div>
          <dl className="mb-0 mt-1.5 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 font-mono">
            <dt className="text-muted">Used</dt>
            <dd className="m-0 text-right">{formatMb(memory?.jsHeapUsedBytes)}</dd>
            <dt className="text-muted">Total</dt>
            <dd className="m-0 text-right">{formatMb(memory?.jsHeapTotalBytes)}</dd>
          </dl>
        </div>

        {/* 6. Code Coverage */}
        <div className="rounded-[var(--radius-btn)] border border-line bg-bg p-2.5" data-testid="perf-coverage-card">
          <div className="font-semibold text-text">Unused Code (CDP)</div>
          <dl className="mb-0 mt-1.5 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 font-mono">
            <dt className="text-muted">Unused JS</dt>
            <dd className="m-0 text-right">
              {coverage && coverage.totalJsBytes > 0
                ? `${formatPct(coverage.unusedJsBytes, coverage.totalJsBytes)} (${formatKb(coverage.unusedJsBytes)}/${formatKb(coverage.totalJsBytes)})`
                : perf.source === 'cdp'
                  ? 'N/A (Playwright only)'
                  : 'N/A'}
            </dd>
            <dt className="text-muted">Unused CSS</dt>
            <dd className="m-0 text-right">
              {coverage && coverage.totalCssBytes > 0
                ? `${formatPct(coverage.unusedCssBytes, coverage.totalCssBytes)} (${formatKb(coverage.unusedCssBytes)}/${formatKb(coverage.totalCssBytes)})`
                : 'N/A'}
            </dd>
          </dl>
        </div>

        {/* 7. V8 CPU Profile (Human-Readable) */}
        {cpuProfile && (() => {
          const verdict = getCpuLoadVerdict(cpuProfile);
          const topScript = cpuProfile.topScripts?.[0];
          const topScriptInfo = topScript
            ? getScriptDisplayInfo(topScript.url, pageOrigin)
            : null;
          const topFn = cpuProfile.hotFunctions[0];
          const topFnDesc = topFn ? describeHotFunction(topFn) : null;

          return (
            <div
              className="col-span-2 flex flex-col gap-2.5 rounded-[var(--radius-btn)] border border-line bg-bg p-2.5"
              data-testid="perf-cpu-profile-card"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-text">
                  Where JavaScript Spent Time (CPU)
                </span>
                <span
                  className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${verdict.badgeClass}`}
                >
                  {verdict.badge} · {formatMs(cpuProfile.totalPageJsMs)}
                </span>
              </div>

              <p
                data-testid="cpu-profile-summary"
                className="m-0 rounded-[var(--radius-btn)] border border-line/70 bg-card px-2 py-1.5 text-[11px] leading-relaxed text-text"
              >
                {verdict.headline}.
                {topScriptInfo && topScript && (
                  <>
                    {' '}
                    Main culprit: <strong>{topScriptInfo.label}</strong> used{' '}
                    <strong>{topScript.selfPct}%</strong> ({formatMs(topScript.selfTimeMs)}) of JS time
                    {topFn && topFnDesc && (
                      <>
                        , led by{' '}
                        <span className="font-mono font-semibold">
                          {topFnDesc.title}
                        </span>
                        {topFnDesc.tag === 'minified' ? ' (minified)' : ''} (
                        {formatMs(topFn.selfTimeMs)})
                      </>
                    )}
                    .
                  </>
                )}
              </p>

              {cpuProfile.topScripts && cpuProfile.topScripts.length > 0 && (
                <div className="flex flex-col gap-1">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-muted">
                    Slowest Script Files
                  </div>
                  <div className="flex flex-col gap-1">
                    {cpuProfile.topScripts.slice(0, 4).map((script) => {
                      const info = getScriptDisplayInfo(script.url, pageOrigin);
                      return (
                        <div
                          key={script.url}
                          title={script.url}
                          className="flex items-center justify-between gap-2 text-[11px]"
                        >
                          <div className="min-w-0 truncate text-text">
                            <span className="font-medium">{info.label}</span>
                            {info.isThirdParty && (
                              <span className="ml-1 rounded border border-line px-1 text-[9.5px] text-muted">
                                3rd-party
                              </span>
                            )}
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5 font-mono text-[10.5px] text-muted">
                            <span>{formatMs(script.selfTimeMs)}</span>
                            <span className="font-semibold text-text">
                              ({script.selfPct}%)
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {cpuProfile.hotFunctions.length > 0 ? (
                <div className="flex flex-col gap-1 border-t border-line/70 pt-2">
                  <div className="flex items-baseline justify-between">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-muted">
                      Top Bottleneck Functions
                    </span>
                    <span className="font-mono text-[10px] text-muted">
                      {cpuProfile.sampleCount.toLocaleString()} samples
                    </span>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    {cpuProfile.hotFunctions.map((fn, idx) => {
                      const fnDesc = describeHotFunction(fn);
                      const scriptInfo = getScriptDisplayInfo(fn.url, pageOrigin);
                      const lineLabel =
                        fn.lineNumber !== undefined ? `line ${fn.lineNumber + 1}` : '';
                      return (
                        <div
                          key={`${fn.functionName}-${fn.url}-${fn.lineNumber ?? idx}`}
                          title={`${fn.functionName} — ${fn.url}${lineLabel ? ` (${lineLabel})` : ''}`}
                          className="flex items-start justify-between gap-2 text-[11px]"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-baseline gap-1">
                              <span className="font-mono font-semibold text-text">
                                {fnDesc.title}
                              </span>
                              {fnDesc.tag && (
                                <span className="rounded bg-card px-1 text-[9.5px] text-muted">
                                  {fnDesc.tag}
                                </span>
                              )}
                              {fn.parentFunctionName && (
                                <span className="text-[10px] text-muted">
                                  via <span className="font-mono">{fn.parentFunctionName}</span>
                                </span>
                              )}
                            </div>
                            <div className="truncate text-[10px] text-muted">
                              {scriptInfo.label}
                              {lineLabel ? ` · ${lineLabel}` : ''}
                              {scriptInfo.isThirdParty ? ' · 3rd-party' : ''}
                            </div>
                          </div>
                          <span className="shrink-0 whitespace-nowrap font-mono text-[10.5px] text-muted">
                            {formatMs(fn.selfTimeMs)} ({fn.selfPct}%)
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <p className="m-0 text-[10.5px] text-muted">
                  No heavy JS functions exceeded the sampling threshold during page load.
                </p>
              )}
            </div>
          );
        })()}
      </div>
    </section>
  );
}
