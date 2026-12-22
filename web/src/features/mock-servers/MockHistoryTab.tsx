import { Badge, Button, Card, EmptyState, Input, Select } from '@bhramastra/ui';
import type { MockHistoryEntry } from '@bhramastra/api-contracts';
import { History, Trash2 } from 'lucide-react';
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
        hint="Send a request from the Try It Live tab (or point your app at the local mock URL) to inspect calls, latency, matched rules, and redacted headers."
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by path, method, rule, status…"
            className="w-[260px]"
            aria-label="Filter request history"
          />
          <Select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
            aria-label="Status filter"
            className="w-[150px]"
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

      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-4 max-[960px]:grid-cols-1">
        <Card className="flex max-h-[520px] flex-col gap-1 overflow-y-auto p-3">
          {filtered.length === 0 ? (
            <p className="m-0 p-4 text-[13px] text-muted">No matching history entries.</p>
          ) : (
            filtered.map((entry) => {
              const active = selected?.id === entry.id;
              return (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => setSelectedId(entry.id)}
                  className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-[var(--radius-sm)] border px-3 py-2 text-left transition-colors ${
                    active ? 'border-accent bg-accent-soft' : 'border-transparent bg-transparent hover:border-line hover:bg-card-2'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className={`rounded border px-1.5 py-0.5 font-mono text-[11px] font-bold ${methodToneClass(entry.method)}`}>
                      {entry.method}
                    </span>
                    <div className="min-w-0">
                      <div className="truncate font-mono text-[12.5px] font-medium text-text">{entry.path}</div>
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
                    <Badge tone={statusTone(entry.status)} size="small">{entry.status}</Badge>
                    <span className="font-mono text-[11px] text-muted">{formatLatency(entry.latencyMs)}</span>
                  </div>
                </button>
              );
            })
          )}
        </Card>

        {selected && (
          <Card className="flex flex-col gap-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2.5">
              <div className="flex items-center gap-2">
                <span className={`rounded border px-1.5 py-0.5 font-mono text-[11px] font-bold ${methodToneClass(selected.method)}`}>
                  {selected.method}
                </span>
                <span className="font-mono text-[13px] font-semibold text-text">{selected.path}</span>
              </div>
              <Badge tone={statusTone(selected.status)}>{selected.status}</Badge>
            </div>

            <div className="grid grid-cols-2 gap-2 text-[12px] text-muted">
              <div>Time: <span className="text-text">{new Date(selected.timestamp).toLocaleTimeString()}</span></div>
              <div>Latency: <span className="font-mono text-text">{formatLatency(selected.latencyMs)}</span></div>
              {selected.matchedRouteName && (
                <div>Route: <span className="text-text">{selected.matchedRouteName}</span></div>
              )}
              {selected.matchedRuleName && (
                <div>Rule: <span className="text-text">{selected.matchedRuleName}</span></div>
              )}
              {selected.serviceName && (
                <div>Service: <span className="text-text">{selected.serviceName}</span></div>
              )}
              {selected.timedOut && (
                <div>Fault: <Badge tone="danger" size="small">Timed out</Badge></div>
              )}
            </div>

            {selected.stateChanges.length > 0 && (
              <div>
                <div className="mb-1 text-[11.5px] font-semibold uppercase tracking-wide text-muted">State changes</div>
                <ul className="m-0 list-disc pl-4 font-mono text-[12px] text-text">
                  {selected.stateChanges.map((c, idx) => <li key={idx}>{c}</li>)}
                </ul>
              </div>
            )}

            <div>
              <div className="mb-1 text-[11.5px] font-semibold uppercase tracking-wide text-muted">
                Request headers (sensitive values redacted)
              </div>
              <pre className="m-0 max-h-[100px] overflow-auto rounded-[var(--radius-sm)] border border-line bg-bg p-2 font-mono text-[11.5px] text-text">
                {JSON.stringify(selected.requestHeaders, null, 2)}
              </pre>
            </div>

            {selected.requestBodyPreview && (
              <div>
                <div className="mb-1 text-[11.5px] font-semibold uppercase tracking-wide text-muted">Request body</div>
                <pre className="m-0 max-h-[120px] overflow-auto rounded-[var(--radius-sm)] border border-line bg-bg p-2 font-mono text-[11.5px] text-text">
                  {selected.requestBodyPreview}
                </pre>
              </div>
            )}

            <div>
              <div className="mb-1 text-[11.5px] font-semibold uppercase tracking-wide text-muted">Response body</div>
              <pre className="m-0 max-h-[180px] overflow-auto rounded-[var(--radius-sm)] border border-line bg-bg p-2 font-mono text-[11.5px] text-text">
                {selected.responseBodyPreview || '(empty)'}
              </pre>
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}
