import { Badge, Button, Card, Field, Input, Note, Select } from '@bhramastra/ui';
import type { MockHistoryEntry, MockServerConfig } from '@bhramastra/api-contracts';
import { appendMockHistory, createStarterPaymentMockServer } from '@bhramastra/api-core';
import {
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FileCode2,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ScreenProps } from '../../application/screen';
import { useServices } from '../../application/services';
import { buildBlankMockServer, createRuntimeBundle, mockServerUrl } from '../../domain/mockServer';
import type { SpecSummary } from '../../domain/specHub';
import { useFeedback } from '../../shared/feedback';
import { LoadError, Loading, PageHead, Tabs } from '../../shared/layout';
import { message, useLoad } from '../../shared/useLoad';
import { MockFromSpecModal } from './MockFromSpecModal';
import { MockHistoryTab } from './MockHistoryTab';
import { MockRoutesTab } from './MockRoutesTab';
import { MockTesterTab } from './MockTesterTab';

type Tab = 'routes' | 'tester' | 'history' | 'settings';

const TABS: ReadonlyArray<{ id: Tab; label: string }> = [
  { id: 'routes', label: 'Endpoints' },
  { id: 'tester', label: 'Test Request' },
  { id: 'history', label: 'History' },
  { id: 'settings', label: 'Settings' },
];

/** Shortens raw OpenAPI URLs used as server names so dropdowns stay readable. */
function displayServerName(name: string): string {
  const trimmed = name.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const u = new URL(trimmed);
      const last = u.pathname.split('/').filter(Boolean).pop() ?? '';
      return last ? `${u.hostname} (${last})` : u.hostname;
    } catch {
      return trimmed.slice(0, 42);
    }
  }
  return trimmed;
}

/**
 * 1.5 Mock Servers — Clean, calm fake-API studio:
 *  - Single-row server switcher dropdown (no wrapping pill walls!)
 *  - One clear primary action per view
 *  - Progressive disclosure for local HTTP URL setup & advanced rules
 */
export function MockServersPage({ workspace, workbench }: ScreenProps) {
  const { mockServers, specHub } = useServices();
  const { toast, confirm } = useFeedback();
  const enabled = workbench?.access.state === 'ready' && workbench.access.enabled;

  const listState = useLoad<MockServerConfig[]>(
    () => (mockServers && enabled ? mockServers.list(workspace.id) : Promise.resolve([])),
    [workspace.id, enabled, mockServers],
  );
  const specsState = useLoad<SpecSummary[]>(
    () => (specHub && enabled ? specHub.list(workspace.id) : Promise.resolve([])),
    [workspace.id, enabled, specHub],
  );

  const [activeId, setActiveId] = useState<string | null>(null);
  const [history, setHistory] = useState<MockHistoryEntry[]>([]);
  const [tab, setTab] = useState<Tab>('routes');
  const [showSpecModal, setShowSpecModal] = useState(false);
  const [showLocalServer, setShowLocalServer] = useState(false);
  const [testPrefill, setTestPrefill] = useState<{ method: MockServerConfig['routes'][number]['method']; path: string } | null>(null);
  const sequencesRef = useRef(new Map<string, number>());

  const servers = listState.data ?? [];

  useEffect(() => {
    if (!activeId && servers.length > 0) setActiveId(servers[0]!.id);
  }, [servers, activeId]);

  const active = useMemo(
    () => servers.find((s) => s.id === activeId) ?? servers[0] ?? null,
    [servers, activeId],
  );

  useEffect(() => {
    if (!mockServers || !active) {
      setHistory([]);
      return;
    }
    let stale = false;
    mockServers.history(workspace.id, active.id).then((entries) => {
      if (!stale) setHistory(entries);
    }).catch(() => {
      if (!stale) setHistory([]);
    });
    return () => {
      stale = true;
    };
  }, [mockServers, workspace.id, active?.id]);

  if (!enabled) {
    return (
      <Note tone="info">
        Enable API Workbench for this workspace to use Mock Servers.
      </Note>
    );
  }
  if (listState.data === null && !listState.error) return <Loading>Loading mock servers…</Loading>;
  if (listState.error) return <LoadError error={listState.error} onRetry={listState.reload} />;

  const persistServer = async (next: MockServerConfig) => {
    if (!mockServers) return;
    const saved = await mockServers.save(workspace.id, next);
    listState.setData((prev) => {
      const base = prev ?? [];
      const idx = base.findIndex((s) => s.id === saved.id);
      if (idx >= 0) return base.map((s) => (s.id === saved.id ? saved : s));
      return [saved, ...base];
    });
    setActiveId(saved.id);
  };

  const createStarter = async () => {
    try {
      await persistServer(createStarterPaymentMockServer(workspace.id));
      setTab('routes');
      toast('Payment API starter mock created.', 'success');
    } catch (err) {
      toast(message(err), 'error');
    }
  };

  const createBlank = async () => {
    const n = servers.length + 1;
    try {
      await persistServer(buildBlankMockServer(workspace.id, `Mock API ${n}`, `mock-api-${n}`));
      setTab('routes');
      toast('Blank mock server created.', 'success');
    } catch (err) {
      toast(message(err), 'error');
    }
  };

  const removeActive = async () => {
    if (!active || !mockServers) return;
    if (!(await confirm({ title: `Delete "${displayServerName(active.name)}"?`, text: 'Its endpoints and request history will be removed from this browser.', confirm: 'Delete', kind: 'danger' }))) return;
    await mockServers.remove(workspace.id, active.id);
    const remaining = servers.filter((s) => s.id !== active.id);
    listState.setData(remaining);
    setActiveId(remaining[0]?.id ?? null);
    toast('Mock server deleted.', 'success');
  };

  const recordHistory = (entry: MockHistoryEntry) => {
    if (!active || !mockServers) return;
    const next = appendMockHistory(history, entry);
    setHistory(next);
    void mockServers.saveHistory(workspace.id, active.id, next);
  };

  const clearHistory = () => {
    if (!active || !mockServers) return;
    setHistory([]);
    void mockServers.saveHistory(workspace.id, active.id, []);
    toast('Request history cleared.', 'success');
  };

  const exportJson = () => {
    if (!active) return;
    const bundle = createRuntimeBundle({ kind: 'mock-server', mockServer: active });
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${active.slug}.mock.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast(`Exported ${active.slug}.mock.json`, 'success');
  };

  const pushToLocalServer = async () => {
    if (!active) return;
    try {
      const bundle = createRuntimeBundle({ kind: 'mock-server', mockServer: active });
      const res = await fetch(`${active.baseUrl.replace(/\/+$/, '')}/__bhramastra__/config`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(bundle),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      toast(`Synced to local mock server at ${mockServerUrl(active)}`, 'success');
    } catch (err) {
      toast(`Could not reach ${active.baseUrl}. Start it with \`pnpm mock:server --allow-origin ${window.location.origin}\`. (${message(err)})`, 'error');
    }
  };

  const pullHistoryFromLocalServer = async () => {
    if (!active || !mockServers) return;
    try {
      const res = await fetch(`${active.baseUrl.replace(/\/+$/, '')}/__bhramastra__/history`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { history?: MockHistoryEntry[] };
      const entries = (data.history ?? []).filter((e) => !e.serviceId);
      setHistory(entries);
      await mockServers.saveHistory(workspace.id, active.id, entries);
      toast(`Synced ${entries.length} history entries from local server.`, 'success');
    } catch (err) {
      toast(`Could not fetch history from ${active.baseUrl}. Start it with \`pnpm mock:server --allow-origin ${window.location.origin}\`. (${message(err)})`, 'error');
    }
  };

  const copyText = (text: string, label: string) => {
    void navigator.clipboard?.writeText(text).then(() => toast(`${label} copied.`, 'success')).catch(() => toast('Copy failed.', 'error'));
  };

  const jumpToTest = (method: MockServerConfig['routes'][number]['method'], path: string) => {
    setTestPrefill({ method, path: path.replace(/:([a-zA-Z0-9_]+)/g, 'PAY123') });
    setTab('tester');
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHead
        title="Mock Servers"
        lead="Create fake API responses so frontend and QA can test before the real backend is ready."
      >
        {servers.length > 0 && (
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" size="small" onClick={() => void createBlank()}>
              <Plus size={14} /> Blank mock
            </Button>
            <Button variant="ghost" size="small" onClick={() => setShowSpecModal(true)}>
              <FileCode2 size={14} /> From Swagger / OpenAPI
            </Button>
          </div>
        )}
      </PageHead>

      {servers.length === 0 ? (
        <div className="grid grid-cols-3 gap-4 pt-1 max-[900px]:grid-cols-1">
          <Card className="surface surface-interactive flex flex-col justify-between gap-5 border-accent/45 p-6">
            <div className="flex flex-col gap-2.5">
              <div className="flex size-11 items-center justify-center rounded-xl bg-accent/15 text-accent-text">
                <Play size={20} />
              </div>
              <div className="flex items-center gap-2">
                <h2 className="m-0 text-[16px] font-bold text-text">Try Payment API example</h2>
                <Badge tone="accent" size="small">Fastest</Badge>
              </div>
              <p className="m-0 text-[13px] leading-relaxed text-muted">
                Ready-made fake Payment API with success, declined, slow, and timeout responses you can test in one click.
              </p>
            </div>
            <Button variant="primary" onClick={() => void createStarter()}>
              Load Payment API mock
            </Button>
          </Card>

          <Card className="surface surface-interactive flex flex-col justify-between gap-5 p-6">
            <div className="flex flex-col gap-2.5">
              <div className="flex size-11 items-center justify-center rounded-xl bg-method-put/15 text-method-put">
                <FileCode2 size={20} />
              </div>
              <h2 className="m-0 text-[16px] font-bold text-text">Generate from Swagger</h2>
              <p className="m-0 text-[13px] leading-relaxed text-muted">
                Pick a Spec Hub blueprint or paste OpenAPI YAML/JSON to auto-build all endpoints and sample responses.
              </p>
            </div>
            <Button variant="ghost" onClick={() => setShowSpecModal(true)}>
              From Swagger / OpenAPI
            </Button>
          </Card>

          <Card className="surface surface-interactive flex flex-col justify-between gap-5 p-6">
            <div className="flex flex-col gap-2.5">
              <div className="flex size-11 items-center justify-center rounded-xl bg-success/15 text-success">
                <Plus size={20} />
              </div>
              <h2 className="m-0 text-[16px] font-bold text-text">Start from scratch</h2>
              <p className="m-0 text-[13px] leading-relaxed text-muted">
                Create a blank mock server with one endpoint and customize its status, JSON body, delay, and rules.
              </p>
            </div>
            <Button variant="ghost" onClick={() => void createBlank()}>
              Create blank mock
            </Button>
          </Card>
        </div>
      ) : (
        <>
          {/* Single clean workspace toolbar (never wraps into pill walls!) */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-card px-4 py-2.5 shadow-sm">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3">
              <label htmlFor="active-mock-select" className="sr-only">Active mock server</label>
              <Select
                id="active-mock-select"
                size="small"
                value={active?.id ?? ''}
                onChange={(e) => {
                  setActiveId(e.target.value);
                  setTestPrefill(null);
                }}
                wrapperClassName="min-w-[260px] max-w-[420px] flex-1"
              >
                {servers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {displayServerName(s.name)} — {s.routes.length} endpoint{s.routes.length === 1 ? '' : 's'}
                  </option>
                ))}
              </Select>
              <span className="text-[12px] text-muted max-[640px]:hidden">
                {servers.length} saved
              </span>
            </div>

            {active && (
              <div className="flex flex-none items-center gap-2">
                <Button
                  variant="ghost"
                  size="small"
                  aria-expanded={showLocalServer}
                  onClick={() => setShowLocalServer((v) => !v)}
                >
                  {showLocalServer ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                  {showLocalServer ? 'Hide URL setup' : 'Use in your app (URL)'}
                </Button>
                <Button
                  variant="ghost"
                  size="small"
                  onClick={() => void removeActive()}
                  aria-label="Delete active mock server"
                  title="Delete this mock server"
                >
                  <Trash2 size={14} />
                </Button>
              </div>
            )}
          </div>

          {/* Expandable local HTTP server setup */}
          {active && showLocalServer && (
            <Card className="flex flex-col gap-3 rounded-2xl border border-line bg-card p-4 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-col gap-1">
                  <span className="text-[11px] font-bold uppercase tracking-[0.06em] text-muted">
                    Local Mock URL (for your frontend / backend app)
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <code className="rounded-lg border border-line bg-bg px-2.5 py-1 font-mono text-[12.5px] text-accent-text">
                      {mockServerUrl(active)}
                    </code>
                    <Button variant="ghost" size="small" onClick={() => copyText(mockServerUrl(active), 'Mock URL')}>
                      <Copy size={13} /> Copy URL
                    </Button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant="ghost" size="small" onClick={() => void pushToLocalServer()}>
                    <UploadCloud size={14} /> Sync to server
                  </Button>
                  <Button variant="ghost" size="small" onClick={() => void pullHistoryFromLocalServer()}>
                    <RefreshCw size={14} /> Pull history
                  </Button>
                  <Button variant="ghost" size="small" onClick={exportJson}>
                    <Download size={14} /> Export JSON
                  </Button>
                </div>
              </div>
              <div className="rounded-xl border border-line bg-bg px-3.5 py-2.5 text-[12px] text-muted">
                <strong className="text-text">Run locally:</strong> execute{' '}
                <code className="text-text">pnpm mock:server --config {active.slug}.mock.json</code> in your terminal, then click{' '}
                <strong className="text-text">Sync to server</strong>. You can also test directly here without running anything.
              </div>
            </Card>
          )}

          {active && (
            <>
              <Tabs
                name="mock-servers"
                label="Mock server views"
                tabs={TABS.map((t) =>
                  t.id === 'history' ? { ...t, label: `History (${history.length})` } : t,
                )}
                current={tab}
                onPick={(next) => setTab(next)}
              />

              {tab === 'routes' && (
                <MockRoutesTab
                  key={active.id}
                  routes={active.routes}
                  onChange={(routes) => void persistServer({ ...active, routes })}
                  onTestRoute={jumpToTest}
                />
              )}

              {tab === 'tester' && (
                <MockTesterTab
                  key={`${active.id}:${testPrefill?.method ?? ''}:${testPrefill?.path ?? ''}`}
                  server={active}
                  sequences={sequencesRef.current}
                  onRecordHistory={recordHistory}
                  {...(testPrefill ? { initialMethod: testPrefill.method, initialPath: testPrefill.path } : {})}
                />
              )}

              {tab === 'history' && (
                <MockHistoryTab history={history} onClear={clearHistory} />
              )}

              {tab === 'settings' && (
                <Card className="grid max-w-[680px] grid-cols-1 gap-4 rounded-2xl border border-line bg-card p-6 shadow-sm">
                  <Field label="Mock server name">
                    <Input
                      value={active.name}
                      onChange={(e) => void persistServer({ ...active, name: e.target.value })}
                    />
                  </Field>
                  <Field label="URL slug">
                    <Input
                      value={active.slug}
                      className="font-mono"
                      onChange={(e) => void persistServer({ ...active, slug: e.target.value.replace(/[^a-zA-Z0-9_-]/g, '-') || 'mock-api' })}
                    />
                  </Field>
                  <Field label="Local mock server base URL">
                    <Input
                      value={active.baseUrl}
                      className="font-mono"
                      onChange={(e) => void persistServer({ ...active, baseUrl: e.target.value })}
                    />
                  </Field>
                  <Field label="Global artificial delay (ms)">
                    <Input
                      type="number"
                      min={0}
                      max={60000}
                      value={active.globalDelayMs}
                      onChange={(e) => void persistServer({ ...active, globalDelayMs: Math.max(0, Number(e.target.value) || 0) })}
                    />
                  </Field>
                  <div className="border-t border-line pt-4">
                    <Button variant="danger" size="small" onClick={() => void removeActive()}>
                      <Trash2 size={14} /> Delete this mock server
                    </Button>
                  </div>
                </Card>
              )}
            </>
          )}
        </>
      )}

      {showSpecModal && (
        <MockFromSpecModal
          workspaceId={workspace.id}
          specs={specsState.data ?? []}
          onClose={() => setShowSpecModal(false)}
          onGenerated={(generated) => {
            setShowSpecModal(false);
            setTab('routes');
            void persistServer(generated)
              .then(() => {
                toast(`Generated ${generated.routes.length} mock routes from OpenAPI spec.`, 'success');
              })
              .catch((err) => {
                toast(message(err), 'error');
              });
          }}
        />
      )}
    </div>
  );
}
