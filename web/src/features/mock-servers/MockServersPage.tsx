import { Badge, Button, Card, EmptyState, Field, Input, Note } from '@bhramastra/ui';
import type { MockHistoryEntry, MockServerConfig } from '@bhramastra/api-contracts';
import { appendMockHistory, createStarterPaymentMockServer } from '@bhramastra/api-core';
import { Copy, Download, FileCode2, Plus, RefreshCw, Server, Trash2, UploadCloud } from 'lucide-react';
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
  { id: 'routes', label: 'Routes & Rules' },
  { id: 'tester', label: 'Try It Live' },
  { id: 'history', label: 'Request History' },
  { id: 'settings', label: 'Server Config' },
];

/**
 * 1.5 Mock Servers — Create fake APIs before the real backend is ready.
 * Supports Swagger/OpenAPI auto-generation, custom responses, dynamic test data,
 * success/failure/timeout presets, artificial delay, conditional rules, request history,
 * and live accessible local HTTP URLs via `pnpm mock:server`.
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
      toast('Payment API starter mock created.', 'success');
    } catch (err) {
      toast(message(err), 'error');
    }
  };

  const createBlank = async () => {
    const n = servers.length + 1;
    try {
      await persistServer(buildBlankMockServer(workspace.id, `Mock API ${n}`, `mock-api-${n}`));
      toast('Blank mock server created.', 'success');
    } catch (err) {
      toast(message(err), 'error');
    }
  };

  const removeActive = async () => {
    if (!active || !mockServers) return;
    if (!(await confirm({ title: `Delete "${active.name}"?`, text: 'Its routes and request history will be removed from this browser.', confirm: 'Delete', kind: 'danger' }))) return;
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
      toast(`Could not reach ${active.baseUrl}. Start it with \`pnpm mock:server\`. (${message(err)})`, 'error');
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
      toast(`Could not fetch history from ${active.baseUrl}. (${message(err)})`, 'error');
    }
  };

  const copyText = (text: string, label: string) => {
    void navigator.clipboard?.writeText(text).then(() => toast(`${label} copied.`, 'success')).catch(() => toast('Copy failed.', 'error'));
  };

  return (
    <div className="flex flex-col gap-5">
      <PageHead
        title="Mock Servers"
        lead="Create fake APIs before the real backend is ready — auto-generate from Swagger/OpenAPI, add dynamic test data, delays, timeouts, and conditional rules."
      >
        <div className="flex flex-wrap gap-2">
          <Button variant="ghost" onClick={() => void createBlank()}>
            <Plus size={15} /> Blank mock
          </Button>
          <Button variant="primary" onClick={() => setShowSpecModal(true)}>
            <FileCode2 size={15} /> From Swagger / OpenAPI
          </Button>
        </div>
      </PageHead>

      {servers.length === 0 ? (
        <EmptyState
          testId="mock-servers-empty"
          icon={Server}
          title="No mock servers yet"
          hint="Start with the Payment API mock example or auto-generate routes from any Swagger/OpenAPI specification."
          action={{ label: 'Load Payment API mock', onClick: () => void createStarter() }}
        />
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            {servers.map((s) => (
              <Button
                key={s.id}
                variant={active?.id === s.id ? 'primary' : 'ghost'}
                size="small"
                onClick={() => setActiveId(s.id)}
              >
                <Server size={14} /> {s.name}
                <Badge tone="neutral" size="small">{s.routes.length}</Badge>
              </Button>
            ))}
          </div>

          {active && (
            <>
              <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[12px] font-semibold uppercase tracking-wide text-muted">Accessible URL</span>
                    <code className="rounded border border-line bg-bg px-2 py-0.5 font-mono text-[12.5px] text-accent-text">
                      {mockServerUrl(active)}
                    </code>
                    <Button variant="ghost" size="small" onClick={() => copyText(mockServerUrl(active), 'Mock URL')}>
                      <Copy size={13} /> Copy
                    </Button>
                  </div>
                  <div className="text-[12px] text-muted">
                    Run locally with <code>pnpm mock:server --config {active.slug}.mock.json</code>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant="ghost" size="small" onClick={() => void pushToLocalServer()}>
                    <UploadCloud size={14} /> Sync to local server
                  </Button>
                  <Button variant="ghost" size="small" onClick={() => void pullHistoryFromLocalServer()}>
                    <RefreshCw size={14} /> Pull history
                  </Button>
                  <Button variant="ghost" size="small" onClick={exportJson}>
                    <Download size={14} /> Export JSON
                  </Button>
                  <Button variant="danger" size="small" onClick={() => void removeActive()}>
                    <Trash2 size={14} /> Delete
                  </Button>
                </div>
              </Card>

              <Tabs
                name="mock-servers"
                label="Mock server views"
                tabs={TABS.map((t) =>
                  t.id === 'history' ? { ...t, label: `Request History (${history.length})` } : t,
                )}
                current={tab}
                onPick={(next) => setTab(next)}
              />

              {tab === 'routes' && (
                <MockRoutesTab
                  key={active.id}
                  routes={active.routes}
                  onChange={(routes) => void persistServer({ ...active, routes })}
                />
              )}

              {tab === 'tester' && (
                <MockTesterTab
                  key={active.id}
                  server={active}
                  sequences={sequencesRef.current}
                  onRecordHistory={recordHistory}
                />
              )}

              {tab === 'history' && (
                <MockHistoryTab history={history} onClear={clearHistory} />
              )}

              {tab === 'settings' && (
                <Card className="grid max-w-[680px] grid-cols-1 gap-4 p-5">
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
