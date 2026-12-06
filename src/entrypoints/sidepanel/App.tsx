import { useEffect, useRef } from 'react';
import { BarChart3, CircleDot, Download, ScanLine } from 'lucide-react';
import { ActionsTab } from '../../features/actions/ActionsTab';
import { ExportTab } from '../../features/export/ExportTab';
import { PanelHeader } from '../../features/header/PanelHeader';
import { TabBar } from '../../features/header/TabBar';
import { MetricsTab } from '../../features/metrics/MetricsTab';
import { OverviewTab } from '../../features/overview/OverviewTab';
import { ScanTab } from '../../features/scan/ScanTab';
import { useThemeStore } from '../../features/theme/useThemeStore';
import { useSessionStore } from '../../store/useSessionStore';
import type { TabId } from '../../types/session';

type RecordTab = Exclude<TabId, 'scan' | 'metrics' | 'export'>;

const WORKSPACES = [
  { id: 'record', label: 'Record', icon: CircleDot },
  { id: 'scan', label: 'Scan', icon: ScanLine },
  { id: 'metrics', label: 'Metrics', icon: BarChart3 },
  { id: 'export', label: 'Export', icon: Download },
] as const;

const RECORD_TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'actions', label: 'Actions' },
] as const;

export function App() {
  const activeTab = useSessionStore((state) => state.activeTab);
  const setActiveTab = useSessionStore((state) => state.setActiveTab);
  const lastRecordTab = useRef<RecordTab>('overview');
  const recordTab =
    activeTab === 'scan' || activeTab === 'metrics' || activeTab === 'export'
      ? undefined
      : activeTab;
  const workspace =
    activeTab === 'scan' || activeTab === 'metrics' || activeTab === 'export'
      ? activeTab
      : 'record';
  const sessionStatus = useSessionStore((state) => state.session?.status);
  const error = useSessionStore((state) => state.error);
  const hydrate = useSessionStore((state) => state.hydrate);
  const tickTimer = useSessionStore((state) => state.tickTimer);
  const cleanupSubscription = useSessionStore(
    (state) => state.cleanupSubscription
  );
  const hydrateTheme = useThemeStore((state) => state.hydrateTheme);

  useEffect(() => {
    if (recordTab) lastRecordTab.current = recordTab;
  }, [recordTab]);

  useEffect(() => {
    void hydrateTheme();
    void hydrate();
    return () => cleanupSubscription();
  }, [hydrate, hydrateTheme, cleanupSubscription]);

  useEffect(() => {
    if (sessionStatus !== 'recording') return;
    tickTimer();
    const interval = setInterval(() => {
      tickTimer();
    }, 500);
    return () => clearInterval(interval);
  }, [sessionStatus, tickTimer]);

  return (
    <div
      data-testid="bhramastra-panel"
      className="theme-surface flex h-full w-full flex-col overflow-clip bg-bg text-text"
    >
      <PanelHeader inRecord={Boolean(recordTab)} />
      <TabBar
        label="Tools"
        tabs={WORKSPACES}
        selected={workspace}
        onSelect={(tool) => {
          if (tool !== workspace) setActiveTab(tool === 'record' ? lastRecordTab.current : tool);
        }}
      />

      <div
        id={recordTab ? 'panel-record' : undefined}
        role={recordTab ? 'tabpanel' : undefined}
        aria-labelledby={recordTab ? 'tab-record' : undefined}
        className="flex min-h-0 flex-1 flex-col"
      >
        {recordTab && (
          <TabBar label="Recording views" tabs={RECORD_TABS} selected={recordTab} onSelect={setActiveTab} compact />
        )}
        <main
          key={activeTab}
          id={`panel-${activeTab}`}
          role="tabpanel"
          aria-labelledby={`tab-${activeTab}`}
          className="panel-scroll relative flex min-h-0 flex-1 flex-col gap-4 overflow-x-hidden overflow-y-auto overscroll-y-none p-5 [&>*]:shrink-0"
        >
          {error && recordTab && (
            <div
              role="alert"
              data-testid="panel-error"
              className="rounded-[var(--radius-btn)] border border-danger/40 bg-danger/10 px-3.5 py-2.5 text-[12.5px] text-danger"
            >
              {error}
            </div>
          )}

          {activeTab === 'overview' && <OverviewTab />}
          {activeTab === 'actions' && <ActionsTab />}
          {activeTab === 'metrics' && <MetricsTab />}
          {activeTab === 'export' && <ExportTab />}
          {activeTab === 'scan' && <ScanTab />}
        </main>
      </div>
    </div>
  );
}
