import type { ResponseTimings, ResponseTiming } from './sendState';

const PHASES = [
  ['dns', 'DNS lookup'],
  ['tcp', 'TCP connection'],
  ['tls', 'TLS handshake'],
  ['wait', 'Wait for response headers'],
  ['ttfb', 'Time to first byte'],
  ['transfer', 'Body transfer'],
] as const satisfies readonly (readonly [ResponseTiming['phase'], string])[];

const displayTiming = (timing: ResponseTiming | undefined): string => {
  if (timing?.state === 'measured') return `${timing.ms.toLocaleString(undefined, { maximumFractionDigits: 1 })} ms · Measured`;
  return timing?.state === 'reused' ? 'Reused' : 'Unavailable';
};

export function ResponseTimingPanel({ timings, elapsedMs }: { timings: ResponseTimings; elapsedMs: number | null }) {
  return (
    <div role="region" aria-label="Response timing" tabIndex={0} className="wb-scroll min-h-0 flex-1 overflow-auto rounded-xl border border-wb-line bg-wb-obsidian p-3">
      <dl className="m-0 divide-y divide-wb-line/60 text-[12px]">
        {PHASES.map(([phase, label]) => (
          <div key={phase} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2">
            <dt className="text-wb-text">{label}</dt>
            <dd className="m-0 font-mono text-wb-muted">{displayTiming(timings[phase])}</dd>
          </div>
        ))}
        {elapsedMs !== null && (
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 py-2">
            <dt className="text-wb-text">Console elapsed</dt>
            <dd className="m-0 font-mono text-wb-muted">{elapsedMs} ms</dd>
          </div>
        )}
      </dl>
      <p className="m-0 mt-2 text-[11px] text-wb-muted">
        The browser measures the wait from Fetch handoff to visible response headers. Console elapsed starts at Send
        or restarts after destination approval.
      </p>
    </div>
  );
}
