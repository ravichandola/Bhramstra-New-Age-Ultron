import type { CheckReport } from '@bhramastra/api-core';
import { Check, CircleHelp, X } from 'lucide-react';

const VERDICT = {
  passed: { label: 'Passed', icon: Check, tone: 'text-wb-method-get' },
  failed: { label: 'Failed', icon: X, tone: 'text-wb-method-delete' },
  not_checked: { label: 'Not checked', icon: CircleHelp, tone: 'text-wb-method-post' },
} as const;

const SUMMARY = {
  passed: 'All checks passed',
  failed: 'Some checks failed',
  needs_attention: 'Some checks could not run',
} as const;

function describe(spec: Record<string, unknown>): string {
  switch (spec.type) {
    case 'status': return spec.op === 'eq' ? `Status is ${String(spec.value)}` : spec.op === 'in' ? `Status is one of ${(spec.values as number[]).join(', ')}` : `Status is ${String(spec.min)} to ${String(spec.max)}`;
    case 'header': return spec.op === 'exists' ? `Header ${String(spec.name)} exists` : `Header ${String(spec.name)} ${String(spec.op)} ${JSON.stringify(spec.value)}`;
    case 'jsonPath': return spec.op === 'exists' ? `${String(spec.path)} exists` : `${String(spec.path)} ${String(spec.op)} ${JSON.stringify(spec.value)}`;
    case 'jsonSchema': return 'Body matches the JSON Schema';
    case 'responseTime': return `Response time is at most ${String(spec.maxMs)} ms`;
    case 'bodyContains': return `Body contains ${JSON.stringify(spec.text)}`;
    default: return 'Check';
  }
}

/** The saved checks of this request and what they found in the response. Every verdict has an icon and a word. */
export function TestResultsPanel({ report }: { report: CheckReport | null }) {
  if (!report || (report.summary.total === 0 && report.extractions.length === 0)) return null;
  const { summary } = report;
  return (
    <section aria-label="Saved checks" className="mb-3 rounded-xl border border-wb-line bg-wb-panel/70 p-3">
      {summary.total > 0 && (
        <>
          <p role="status" className="m-0 mb-2 text-[12.5px] font-semibold text-wb-text">
            {SUMMARY[summary.verdict]} <span className="font-normal text-wb-dim">({summary.passed} passed, {summary.failed} failed, {summary.notChecked} not checked)</span>
          </p>
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {report.results.map((result) => {
              const v = VERDICT[result.verdict];
              const Icon = v.icon;
              return (
                <li key={result.index} className="flex flex-wrap items-baseline gap-x-2 text-[12px]">
                  <span className={`inline-flex items-center gap-1 font-semibold ${v.tone}`}><Icon size={13} aria-hidden="true" />{v.label}</span>
                  <span className="text-wb-text">{describe(result.spec as Record<string, unknown>)}</span>
                  {(result.reason || result.actual !== undefined) && (
                    <span className="text-wb-dim">{result.reason ?? `Got ${result.actual}`}</span>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
      {report.extractions.length > 0 && (
        <div className={summary.total > 0 ? 'mt-3 border-t border-wb-line pt-2' : ''}>
          <p className="m-0 mb-1 text-[11px] font-semibold uppercase tracking-wider text-wb-dim">Kept for later requests</p>
          <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[12px]">
            {report.extractions.map((item) => (
              <li key={item.name} className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-mono text-syntax-key">{`{{${item.name}}}`}</span>
                {item.status === 'extracted'
                  ? <span className="text-wb-muted">{item.secret ? 'Set (hidden)' : `Set to ${item.value ?? ''}`}</span>
                  : <span className="text-wb-method-post">Not set. {item.reason}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
