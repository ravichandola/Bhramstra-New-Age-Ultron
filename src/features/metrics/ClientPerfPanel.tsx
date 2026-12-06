import type { ClientPerfTelemetry, PageVitalsRecord, StepVitalsRecord } from './webVitalsTypes';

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

interface ClientPerfPanelProps {
  records: readonly (StepVitalsRecord | PageVitalsRecord)[];
  selectedPerf?: ClientPerfTelemetry;
}

export function ClientPerfPanel({ records, selectedPerf }: ClientPerfPanelProps) {
  const perf =
    selectedPerf ??
    records.find((rec) => Boolean(rec.clientPerf))?.clientPerf;

  if (!perf) return null;

  const { navigation, network, dom, cpuRendering, memory, coverage } = perf;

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
      </div>
    </section>
  );
}
