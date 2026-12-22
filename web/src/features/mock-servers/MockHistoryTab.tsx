import { Badge, Button, Card, EmptyState, Input, Select } from '@bhramastra/ui';
import type { MockHistoryEntry } from '@bhramastra/api-contracts';
import { History, Search, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { filterHistory, formatLatency } from '../../domain/mockServer';
import { faultTone, methodToneClass, statusTone } from './mockBadges';

interface MockHistoryTabProps {
  history: MockHistoryEntry[];
  onClear: () => void;
  showServiceColumn?: boolean;
}

export function MockHistoryTab({ history, onClear, showServiceColumn = false }: MockHistoryTabProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | '2xx' | '4xx' | '5xx' | 'faults'>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const filtered = useMemo(
    () => filterHistory(history, search, statusFilter),
    [history, search, statusFilter],
  );
  const selected = filtered.find((h) => h.id === selectedId) ?? filtered[0] ?? null;

  if (history.length === 0) {
    return (
      <EmptyState
        testId="mock-history-empty"
        icon={History}
        title="No requests recorded yet"
        hint="Send a request from Test Request (or hit your local mock URL) to inspect payloads, latency, matched rules, and redacted headers."
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden="true" />
            <Input
              size="small"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter path, method, rule, status…"
              className="w-[260px] pl-8"
              aria-label="Filter request history"
            />
          </div>
          <Select
            size="small"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
            aria-label="Status filter"
            wrapperClassName="w-[160px]"
          >
            <option value="all">All ({history.length})</option>
            <option value="2xx">2xx Success</option>
            <option value="4xx">4xx Client error</option>
            <option value="5xx">5xx Server error</option>
            <option value="faults">Faults / Delays</option>
          </Select>
        </div>
        <Button variant="ghost" size="small" onClick={onClear}>
          <Trash2 size={14} /> Clear history
        </Button>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-start gap-4 max-[960px]:grid-cols-1">
        <Card className="surface flex max-h-[540px] flex-col gap-1.5 overflow-y-auto p-3">
          {filtered.length === 0 ? (
            <p className="m-0 p-6 text-center text-[13px] text-muted">No matching history entries.</p>
          ) : (
            filtered.map((entry) => {
              const active = selected?.id === entry.id;
              return (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => setSelectedId(entry.id)}
                  className={`theme-surface relative flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-all ${
                    active
                      ? 'border-accent/60 bg-accent/10 shadow-sm'
                      : 'border-transparent bg-bg/40 hover:border-line hover:bg-bg'
                  }`}
                >
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-y-2.5 left-0 w-[3px] rounded-r-full bg-accent"
                    />
                  )}
                  <div className="flex min-w-0 items-center gap-2.5 pl-0.5">
                    <span className={`rounded-md border px-1.5 py-0.5 font-mono text-[10.5px] font-bold ${methodToneClass(entry.method)}`}>
                      {entry.method}
                    </span>
                    <div className="min-w-0">
                      <div className="truncate font-mono text-[12.5px] font-semibold text-text">{entry.path}</div>
                      <div className="truncate text-[11.5px] text-muted">
                        {showServiceColumn && entry.serviceName ? `${entry.serviceName} · ` : ''}
                        {entry.matchedRuleName || entry.matchedPresetName || entry.matchedRouteName || 'Unmatched'}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-none items-center gap-1.5">
                    {entry.fault !== 'none' && (
                      <Badge tone={faultTone(entry.fault)} size="small">{entry.fault}</Badge>
                    )}
                    <Badge tone={statusTone(entry.status)} size="small" mono>{entry.status}</Badge>
                    <span className="font-mono text-[11px] text-muted">{formatLatency(entry.latencyMs)}</span>
                  </div>
                </button>
              );
            })
          )}
        </Card>

        {selected && (
          <Card className="surface gap-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
              <div className="flex items-center gap-2">
                <span className={`rounded-md border px-2 py-0.5 font-mono text-[11px] font-bold ${methodToneClass(selected.method)}`}>
                  {selected.method}
                </span>
                <span className="font-mono text-[13.5px] font-semibold text-text">{selected.path}</span>
              </div>
              <Badge tone={statusTone(selected.status)} mono>HTTP {selected.status}</Badge>
            </div>

            <div className="flex flex-wrap gap-2 text-[12px] text-muted">
              <span className="rounded-lg border border-line bg-bg/70 px-2.5 py-1">
                Time: <strong className="text-text">{new Date(selected.timestamp).toLocaleTimeString()}</strong>
              </span>
              <span className="rounded-lg border border-line bg-bg/70 px-2.5 py-1">
                Latency: <strong className="font-mono text-text">{formatLatency(selected.latencyMs)}</strong>
              </span>
              {selected.matchedRouteName && (
                <span className="rounded-lg border border-line bg-bg/70 px-2.5 py-1">
                  Route: <strong className="text-text">{selected.matchedRouteName}</strong>
                </span>
              )}
              {selected.matchedRuleName && (
                <span className="rounded-lg border border-accent/40 bg-accent/10 px-2.5 py-1 text-accent-text">
                  Rule: <strong>{selected.matchedRuleName}</strong>
                </span>
              )}
              {selected.serviceName && (
                <span className="rounded-lg border border-line bg-bg/70 px-2.5 py-1">
                  Service: <strong className="text-text">{selected.serviceName}</strong>
                </span>
              )}
            </div>

            {selected.stateChanges.length > 0 && (
              <div className="rounded-xl border border-line bg-bg/60 p-3">
                <div className="mb-1 text-[11px] font-bold uppercase tracking-[0.06em] text-muted">State changes</div>
                <ul className="m-0 list-disc pl-4 font-mono text-[12px] text-text">
                  {selected.stateChanges.map((c, idx) => <li key={idx}>{c}</li>)}
                </ul>
              </div>
            )}

            <div>
              <div className="mb-1.5 text-[11px] font-bold uppercase tracking-[0.06em] text-muted">
                Request headers (sensitive values redacted)
              </div>
              <pre className="m-0 max-h-[100px] overflow-auto rounded-xl border border-line bg-bg p-3 font-mono text-[11.5px] text-muted">
                {JSON.stringify(selected.requestHeaders, null, 2)}
              </pre>
            </div>

            {selected.requestBodyPreview && (
              <div>
                <div className="mb-1.5 text-[11px] font-bold uppercase tracking-[0.06em] text-muted">Request body</div>
                <pre className="m-0 max-h-[120px] overflow-auto rounded-xl border border-line bg-bg p-3 font-mono text-[11.5px] text-text">
                  {selected.requestBodyPreview}
                </pre>
              </div>
            )}

            <div>
              <div className="mb-1.5 text-[11px] font-bold uppercase tracking-[0.06em] text-muted">Response body</div>
              <pre className="m-0 max-h-[200px] overflow-auto rounded-xl border border-line bg-bg p-3 font-mono text-[12px] leading-relaxed text-text">
                {selected.responseBodyPreview || '(empty)'}
              </pre>
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}
