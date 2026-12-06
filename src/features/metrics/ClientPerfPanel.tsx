import { ChevronDown, Code2, Cpu, Gauge, Globe, Layers, MemoryStick, type LucideIcon } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import type {
  ClientPerfTelemetry,
  CpuHotFunctionEntry,
  CpuProfileSummary,
  PageVitalsRecord,
  StepVitalsRecord,
} from './webVitalsTypes';

function PerformanceCard({ title, value, label, icon: Icon, children, testId, ratio, ratioLabel }: {
  title: string; value: string; label: string; icon: LucideIcon; children: ReactNode;
  testId: string; ratio?: number; ratioLabel?: string;
}) {
  return (
    <details data-testid={testId} className="group min-w-0 self-start overflow-hidden rounded-[var(--radius-card)] border border-line bg-bg transition-colors hover:border-accent/50">
      <summary className="cursor-pointer list-none p-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent [&::-webkit-details-marker]:hidden">
        <div className="mb-3 flex items-center justify-between gap-2">
          <span className="rounded-lg bg-accent/10 p-2 text-accent-text"><Icon size={17} aria-hidden="true" /></span>
          <ChevronDown size={14} aria-hidden="true" className="text-muted transition-transform group-open:rotate-180 motion-reduce:transition-none" />
        </div>
        <span className="block text-[11px] font-semibold text-text">{title}</span>
        <span className="mt-1 block break-words font-mono text-[21px] font-bold leading-tight tracking-tight text-text">{value}</span>
        <span className="mt-1 block text-[10px] text-muted">{label}</span>
        {ratio !== undefined && Number.isFinite(ratio) && (
          <span className="mt-3 block">
            <span className="block h-1.5 overflow-hidden rounded-full bg-line" aria-hidden="true"><span className="block h-full rounded-full bg-accent" style={{ width: `${Math.max(0, Math.min(100, ratio))}%` }} /></span>
            <span className="mt-1 block text-[10px] text-muted">{ratioLabel}</span>
          </span>
        )}
        <span className="mt-3 block text-[10px] font-medium text-accent-text"><span className="group-open:hidden">View details</span><span className="hidden group-open:inline">Hide details</span></span>
      </summary>
      <div className="border-t border-line p-3 text-[11px] [overflow-wrap:anywhere]">{children}</div>
    </details>
  );
}

function CpuEntryCard({ title, time, percent, children }: {
  title: string; time: number; percent: number; children: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const detailId = useId();
  return (
    <div className={`min-w-0 overflow-hidden rounded-[var(--radius-btn)] border bg-card transition-colors ${expanded ? 'border-accent/60' : 'border-line'}`}>
      <button type="button" aria-expanded={expanded} aria-controls={detailId} onClick={() => setExpanded(!expanded)}
        className="block w-full min-w-0 p-3 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
        <span className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 flex-1 truncate font-mono text-[12px] font-semibold text-text" title={title}>{title}</span>
          <ChevronDown size={14} aria-hidden="true" className={`shrink-0 text-muted transition-transform duration-200 motion-reduce:transition-none ${expanded ? 'rotate-180' : ''}`} />
        </span>
        <span className="mt-2 flex items-baseline justify-between gap-2 font-mono">
          <span className="text-[17px] font-bold text-text">{formatMs(time)}</span>
          <span className="text-[11px] text-accent-text">{percent}% of JS time</span>
        </span>
        <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-line" aria-hidden="true">
          <span className="block h-full rounded-full bg-accent" style={{ width: `${Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 0}%` }} />
        </span>
      </button>
      <div id={detailId} aria-hidden={!expanded} className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none ${expanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'}`}>
        <div className="min-h-0 overflow-hidden">
          <div className={`space-y-2 border-t border-line p-3 text-[11px] text-muted [overflow-wrap:anywhere] ${expanded ? 'visible' : 'invisible'}`}>{children}</div>
        </div>
      </div>
    </div>
  );
}

function CpuProfileExplorer({ profile, pageOrigin }: { profile: CpuProfileSummary; pageOrigin?: string }) {
  const [view, setView] = useState<'scripts' | 'functions'>('scripts');
  const scripts = profile.topScripts ?? [];
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div role="group" aria-label="CPU breakdown view" className="grid grid-cols-2 gap-1 rounded-[var(--radius-btn)] border border-line bg-bg p-1">
        {(['scripts', 'functions'] as const).map((item) => (
          <button key={item} type="button" aria-pressed={view === item} onClick={() => setView(item)}
            className={`rounded-[var(--radius-btn)] px-2 py-2 text-[11px] font-semibold focus-visible:outline focus-visible:outline-accent ${view === item ? 'bg-accent text-accent-ink' : 'text-muted hover:text-text'}`}>
            {item === 'scripts' ? `Scripts (${scripts.length})` : `Functions (${profile.hotFunctions.length})`}
          </button>
        ))}
      </div>
      <p className="m-0 text-[10px] text-muted">Share of page JavaScript execution time. Select a card for details.</p>
      {view === 'scripts' ? (
        scripts.length ? scripts.map((script) => {
          const info = getScriptDisplayInfo(script.url, pageOrigin);
          return <CpuEntryCard key={script.url} title={info.label} time={script.selfTimeMs} percent={script.selfPct}>
            <p className="m-0 font-medium text-text">{info.isThirdParty ? 'Third-party script' : 'Page script'}</p>
            <p className="m-0 font-mono">{script.url || 'Inline page script'}</p>
          </CpuEntryCard>;
        }) : <p className="m-0 text-[11px] text-muted">No script breakdown was recorded for this capture.</p>
      ) : (
        profile.hotFunctions.length ? profile.hotFunctions.map((fn, index) => {
          const description = describeHotFunction(fn);
          const info = getScriptDisplayInfo(fn.url, pageOrigin);
          return <CpuEntryCard key={`${fn.functionName}-${fn.url}-${fn.lineNumber ?? index}`} title={description.title} time={fn.selfTimeMs} percent={fn.selfPct}>
            <p className="m-0 font-mono text-text">{fn.functionName || 'Unnamed function'}{description.tag ? ` (${description.tag})` : ''}</p>
            {fn.parentFunctionName && <p className="m-0">via <span className="font-mono">{fn.parentFunctionName}</span></p>}
            <p className="m-0">{info.label}{fn.lineNumber !== undefined ? ` · line ${fn.lineNumber + 1}` : ''}{info.isThirdParty ? ' · 3rd-party' : ''}</p>
            <p className="m-0 font-mono">{fn.url || 'Inline page script'}</p>
            <p className="m-0">{formatMs(fn.selfTimeMs)} ({fn.selfPct}%) · {fn.hitCount} sample hits</p>
          </CpuEntryCard>;
        }) : <p className="m-0 text-[11px] text-muted">No heavy JS functions exceeded the sampling threshold during page load.</p>
      )}
    </div>
  );
}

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
  panelTestId?: string;
}

export function ClientPerfPanel({
  records,
  selectedPerf,
  panelTestId = 'client-perf-panel',
}: ClientPerfPanelProps) {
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
      data-testid={panelTestId}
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

      <p className="m-0 text-[11px] text-muted">Browser health at a glance. Open a card to explore its measurements.</p>
      <div className="grid grid-cols-2 items-start gap-3 text-[11px]">
        {/* 1. Navigation & Paint */}
        <PerformanceCard title="Navigation &amp; Paint" icon={Gauge} value={formatMs(navigation?.loadEventMs)} label="Page load time" testId="perf-nav-card" >
          <dl className="mb-0 mt-1.5 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-2 gap-y-0.5 font-mono">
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
        </PerformanceCard>

        {/* 2. Network Resources */}
        <PerformanceCard title="Network &amp; Cache" icon={Globe} value={network ? String(network.totalRequests) : 'N/A'} label="Resource requests" testId="perf-network-card" ratio={network && network.totalRequests > 0 ? network.cachedRequests / network.totalRequests * 100 : undefined} ratioLabel={network ? `${formatPct(network.cachedRequests, network.totalRequests)} served from cache` : undefined}>
          <dl className="mb-0 mt-1.5 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-2 gap-y-0.5 font-mono">
            <dt className="text-muted">Requests</dt>
            <dd className="m-0 text-right">{network ? network.totalRequests : 'N/A'}</dd>
            <dt className="text-muted">Cached</dt>
            <dd className="m-0 text-right">{network ? network.cachedRequests : 'N/A'}</dd>
            <dt className="text-muted">Transfer</dt>
            <dd className="m-0 text-right">{formatKb(network?.transferBytes)}</dd>
            <dt className="text-muted">Decoded</dt>
            <dd className="m-0 text-right">{formatKb(network?.decodedBodyBytes)}</dd>
          </dl>
        </PerformanceCard>

        {/* 3. Interactivity & CPU */}
        <PerformanceCard title="Interactivity &amp; CPU" icon={Cpu} value={formatMs(cpuRendering?.tbtMs)} label="Total blocking time" testId="perf-cpu-card" >
          <dl className="mb-0 mt-1.5 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-2 gap-y-0.5 font-mono">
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
        </PerformanceCard>

        {/* 4. DOM & Rendering */}
        <PerformanceCard title="DOM &amp; Layout" icon={Layers} value={dom ? dom.domNodes.toLocaleString() : 'N/A'} label="DOM nodes" testId="perf-dom-card" >
          <dl className="mb-0 mt-1.5 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-2 gap-y-0.5 font-mono">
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
        </PerformanceCard>

        {/* 5. Memory */}
        <PerformanceCard title="JS Heap Memory" icon={MemoryStick} value={formatMb(memory?.jsHeapUsedBytes)} label="JavaScript heap used" testId="perf-memory-card" ratio={memory && memory.jsHeapTotalBytes > 0 ? memory.jsHeapUsedBytes / memory.jsHeapTotalBytes * 100 : undefined} ratioLabel={memory ? `${formatPct(memory.jsHeapUsedBytes, memory.jsHeapTotalBytes)} of allocated heap` : undefined}>
          <dl className="mb-0 mt-1.5 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-2 gap-y-0.5 font-mono">
            <dt className="text-muted">Used</dt>
            <dd className="m-0 text-right">{formatMb(memory?.jsHeapUsedBytes)}</dd>
            <dt className="text-muted">Total</dt>
            <dd className="m-0 text-right">{formatMb(memory?.jsHeapTotalBytes)}</dd>
          </dl>
        </PerformanceCard>

        {/* 6. Code Coverage */}
        <PerformanceCard title="Unused Code (CDP)" icon={Code2} value={coverage && coverage.totalJsBytes > 0 ? formatPct(coverage.unusedJsBytes, coverage.totalJsBytes) : 'N/A'} label="JavaScript unused during capture" testId="perf-coverage-card" >
          <dl className="mb-0 mt-1.5 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-2 gap-y-0.5 font-mono">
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
        </PerformanceCard>

        {/* 7. V8 CPU Profile (Human-Readable) */}
        {cpuProfile && (() => {
          const verdict = getCpuLoadVerdict(cpuProfile);
          const topScript = cpuProfile.topScripts?.[0];
          const topScriptInfo = topScript
            ? getScriptDisplayInfo(topScript.url, pageOrigin)
            : null;

          return (
            <div className="col-span-2 min-w-0">
              <PerformanceCard
                title="Where JavaScript Spent Time (CPU)"
                icon={Cpu}
                value={formatMs(cpuProfile.totalPageJsMs)}
                label={`Page JavaScript execution · ${cpuProfile.sampleCount.toLocaleString()} samples`}
                testId="perf-cpu-profile-card"
              >
              <div className="flex min-w-0 flex-col gap-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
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
                    .
                  </>
                )}
              </p>

              <CpuProfileExplorer profile={cpuProfile} pageOrigin={pageOrigin} />
              </div>
              </PerformanceCard>
            </div>
          );
        })()}
      </div>
    </section>
  );
}
