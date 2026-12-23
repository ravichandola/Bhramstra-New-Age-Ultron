import { Button, Card, EmptyState, Note, Select } from '@bhramastra/ui';
import type { MockHistoryEntry, SimulatorEnvironment } from '@bhramastra/api-contracts';
import { appendMockHistory, createStarterOrderSimulator } from '@bhramastra/api-core';
import { ChevronDown, ChevronUp, Copy, Download, Network, Plus, Trash2, UploadCloud } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { ScreenProps } from '../../application/screen';
import { useServices } from '../../application/services';
import { createRuntimeBundle, simulatorGatewayUrl } from '../../domain/mockServer';
import { useFeedback } from '../../shared/feedback';
import { LoadError, Loading, PageHead, Tabs } from '../../shared/layout';
import { message, useLoad } from '../../shared/useLoad';
import { SimulatorFlowTab } from './SimulatorFlowTab';
import { SimulatorServicesTab } from './SimulatorServicesTab';
import { SimulatorStateHistoryTab } from './SimulatorStateHistoryTab';
import { SimulatorTopologyTab } from './SimulatorTopologyTab';

type Tab = 'topology' | 'flows' | 'services' | 'state';

const TABS: ReadonlyArray<{ id: Tab; label: string }> = [
  { id: 'topology', label: 'Topology & Controls' },
  { id: 'flows', label: 'Flow Runner' },
  { id: 'services', label: 'Services & Routes' },
  { id: 'state', label: 'State & History' },
];

/**
 * 1.6 Multi-Service Simulator — Simulate multiple coordinated dependent services
 * with request routing, fault injection (slow/degraded/down/timeout), shared state,
 * and orchestrated flow testing.
 */
export function SimulatorPage({ workspace, workbench }: ScreenProps) {
  const { simulator } = useServices();
  const { toast, confirm } = useFeedback();
  const enabled = workbench?.access.state === 'ready' && workbench.access.enabled;

  const listState = useLoad<SimulatorEnvironment[]>(
    () => (simulator && enabled ? simulator.list(workspace.id) : Promise.resolve([])),
    [workspace.id, enabled, simulator],
  );

  const [activeId, setActiveId] = useState<string | null>(null);
  const [history, setHistory] = useState<MockHistoryEntry[]>([]);
  const [tab, setTab] = useState<Tab>('topology');
  const [showGatewaySetup, setShowGatewaySetup] = useState(false);

  const envs = listState.data ?? [];

  useEffect(() => {
    if (!activeId && envs.length > 0) setActiveId(envs[0]!.id);
  }, [envs, activeId]);

  const active = useMemo(
    () => envs.find((e) => e.id === activeId) ?? envs[0] ?? null,
    [envs, activeId],
  );

  useEffect(() => {
    if (!simulator || !active) {
      setHistory([]);
      return;
    }
    let stale = false;
    simulator.history(workspace.id, active.id).then((entries) => {
      if (!stale) setHistory(entries);
    }).catch(() => {
      if (!stale) setHistory([]);
    });
    return () => {
      stale = true;
    };
  }, [simulator, workspace.id, active?.id]);

  const requestCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const h of history) {
      if (h.serviceId) counts[h.serviceId] = (counts[h.serviceId] ?? 0) + 1;
    }
    return counts;
  }, [history]);

  if (!enabled) {
    return (
      <Note tone="info">
        Enable API Workbench for this workspace to use Simulator.
      </Note>
    );
  }
  if (listState.data === null && !listState.error) return <Loading>Loading simulator environments…</Loading>;
  if (listState.error) return <LoadError error={listState.error} onRetry={listState.reload} />;

  const persistEnv = async (next: SimulatorEnvironment) => {
    if (!simulator) return;
    const saved = await simulator.save(workspace.id, next);
    listState.setData((prev) => {
      const base = prev ?? [];
      const idx = base.findIndex((e) => e.id === saved.id);
      if (idx >= 0) return base.map((e) => (e.id === saved.id ? saved : e));
      return [saved, ...base];
    });
    setActiveId(saved.id);
  };

  const createStarter = async () => {
    try {
      await persistEnv(createStarterOrderSimulator(workspace.id));
      toast('Order Service Ecosystem simulator created.', 'success');
    } catch (err) {
      toast(message(err), 'error');
    }
  };

  const removeActive = async () => {
    if (!active || !simulator) return;
    if (!(await confirm({ title: `Delete "${active.name}"?`, text: 'All services, scenarios, and history for this simulator will be removed.', confirm: 'Delete', kind: 'danger' }))) return;
    await simulator.remove(workspace.id, active.id);
    const remaining = envs.filter((e) => e.id !== active.id);
    listState.setData(remaining);
    setActiveId(remaining[0]?.id ?? null);
    toast('Simulator deleted.', 'success');
  };

  const resetState = () => {
    if (!active) return;
    const scn = active.scenarios.find((s) => s.id === active.activeScenarioId);
    void persistEnv({ ...active, state: scn ? { ...scn.initialState } : {} });
    toast('Scenario state reset.', 'success');
  };

  const exportJson = () => {
    if (!active) return;
    const bundle = createRuntimeBundle({ kind: 'simulator', simulator: active });
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${active.slug}.sim.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast(`Exported ${active.slug}.sim.json`, 'success');
  };

  const pushToLocalServer = async () => {
    if (!active) return;
    try {
      const bundle = createRuntimeBundle({ kind: 'simulator', simulator: active });
      const res = await fetch(`${active.baseUrl.replace(/\/+$/, '')}/__bhramastra__/config`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(bundle),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      toast(`Synced simulator to ${simulatorGatewayUrl(active)}`, 'success');
    } catch (err) {
      toast(`Could not reach ${active.baseUrl}. Start it with \`pnpm mock:server --allow-origin ${window.location.origin}\`. (${message(err)})`, 'error');
    }
  };

  const copyText = (text: string, label: string) => {
    void navigator.clipboard?.writeText(text).then(() => toast(`${label} copied.`, 'success')).catch(() => toast('Copy failed.', 'error'));
  };

  return (
    <div className="flex flex-col gap-5">
      <PageHead
        title="Simulator"
        lead="Simulate multiple dependent microservices with coordinated routing, fault injection, and shared state across requests."
      >
        <Button variant="primary" onClick={() => void createStarter()}>
          <Plus size={15} /> Load Order Ecosystem
        </Button>
      </PageHead>

      {envs.length === 0 ? (
        <EmptyState
          testId="simulator-empty"
          icon={Network}
          title="No simulator environments yet"
          hint="Load the starter Order Service Ecosystem (Payment, Inventory, Delivery, Notification) to test failures, delays, and stateful scenarios."
          action={{ label: 'Load Order Service Ecosystem', onClick: () => void createStarter() }}
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-card px-4 py-2.5 shadow-sm">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <label htmlFor="active-sim-select" className="sr-only">Active simulator environment</label>
              <Select
                id="active-sim-select"
                size="small"
                value={active?.id ?? ''}
                onChange={(e) => setActiveId(e.target.value)}
                wrapperClassName="min-w-[260px] max-w-[420px] flex-1"
              >
                {envs.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name} — {e.services.length} services
                  </option>
                ))}
              </Select>
            </div>
            {active && (
              <div className="flex flex-none items-center gap-2">
                <Button
                  variant="ghost"
                  size="small"
                  aria-expanded={showGatewaySetup}
                  onClick={() => setShowGatewaySetup((v) => !v)}
                >
                  {showGatewaySetup ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                  {showGatewaySetup ? 'Hide URL setup' : 'Use in your app (URL)'}
                </Button>
                <Button
                  variant="ghost"
                  size="small"
                  onClick={() => void removeActive()}
                  aria-label="Delete simulator environment"
                  title="Delete simulator environment"
                >
                  <Trash2 size={14} />
                </Button>
              </div>
            )}
          </div>

          {active && (
            <>
              {showGatewaySetup && (
                <Card className="flex flex-col gap-3 border-accent/40 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex min-w-0 flex-col gap-1">
                      <span className="text-[12px] font-semibold uppercase tracking-wide text-muted">Gateway URL</span>
                      <div className="flex flex-wrap items-center gap-2">
                        <code className="rounded border border-line bg-bg px-2.5 py-1 font-mono text-[12.5px] text-accent-text">
                          {simulatorGatewayUrl(active)}
                        </code>
                        <Button variant="ghost" size="small" onClick={() => copyText(simulatorGatewayUrl(active), 'Gateway URL')}>
                          <Copy size={13} /> Copy URL
                        </Button>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button variant="ghost" size="small" onClick={() => void pushToLocalServer()}>
                        <UploadCloud size={14} /> Sync to server
                      </Button>
                      <Button variant="ghost" size="small" onClick={exportJson}>
                        <Download size={14} /> Export JSON
                      </Button>
                      <Button variant="danger" size="small" onClick={() => void removeActive()}>
                        <Trash2 size={14} /> Delete
                      </Button>
                    </div>
                  </div>
                  <div className="rounded-xl border border-line bg-bg px-3.5 py-2.5 text-[12px] text-muted">
                    <strong className="text-text">How to run locally:</strong> run{' '}
                    <code className="text-text">pnpm mock:server --config {active.slug}.sim.json</code> and click{' '}
                    <strong className="text-text">Sync to server</strong>.
                  </div>
                </Card>
              )}

              <Tabs
                name="simulator"
                label="Simulator views"
                tabs={TABS.map((t) =>
                  t.id === 'state' ? { ...t, label: `State & History (${history.length})` } : t,
                )}
                current={tab}
                onPick={(next) => setTab(next)}
              />

              {tab === 'topology' && (
                <SimulatorTopologyTab
                  env={active}
                  requestCounts={requestCounts}
                  onChange={(next) => void persistEnv(next)}
                  onRunFlow={() => setTab('flows')}
                />
              )}

              {tab === 'flows' && (
                <SimulatorFlowTab
                  env={active}
                  onResetState={resetState}
                  onFlowFinished={(summary, entries) => {
                    void persistEnv({ ...active, state: summary.finalState });
                    if (simulator) {
                      let nextHist = history;
                      for (const entry of entries) nextHist = appendMockHistory(nextHist, entry);
                      setHistory(nextHist);
                      void simulator.saveHistory(workspace.id, active.id, nextHist);
                    }
                  }}
                />
              )}

              {tab === 'services' && (
                <SimulatorServicesTab
                  env={active}
                  onChange={(next) => void persistEnv(next)}
                />
              )}

              {tab === 'state' && (
                <SimulatorStateHistoryTab
                  env={active}
                  history={history}
                  onSaveState={(nextState) => {
                    void persistEnv({ ...active, state: nextState });
                    toast('Scenario state updated.', 'success');
                  }}
                  onResetState={resetState}
                  onClearHistory={() => {
                    setHistory([]);
                    if (simulator) void simulator.saveHistory(workspace.id, active.id, []);
                    toast('Simulator history cleared.', 'success');
                  }}
                />
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
