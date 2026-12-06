import { useEffect } from 'react';
import { ActionsTab } from '../../features/actions/ActionsTab';
import { ExportTab } from '../../features/export/ExportTab';
import { PanelHeader } from '../../features/header/PanelHeader';
import { TabBar } from '../../features/header/TabBar';
import { MetricsTab } from '../../features/metrics/MetricsTab';
import { OverviewTab } from '../../features/overview/OverviewTab';
import { ScanTab } from '../../features/scan/ScanTab';
import { useThemeStore } from '../../features/theme/useThemeStore';
import { useSessionStore } from '../../store/useSessionStore';

export function App() {
  const activeTab = useSessionStore((state) => state.activeTab);
  const sessionStatus = useSessionStore((state) => state.session?.status);
  const error = useSessionStore((state) => state.error);
  const hydrate = useSessionStore((state) => state.hydrate);
  const tickTimer = useSessionStore((state) => state.tickTimer);
  const cleanupSubscription = useSessionStore(
    (state) => state.cleanupSubscription
  );
  const hydrateTheme = useThemeStore((state) => state.hydrateTheme);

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
      className="theme-surface flex h-screen w-full flex-col overflow-hidden bg-bg text-text"
    >
      <PanelHeader />
      <TabBar />

      <main
        role="tabpanel"
        aria-labelledby={`tab-${activeTab}`}
        className="panel-scroll flex flex-1 flex-col gap-4 overflow-y-auto p-5"
      >
        {error && (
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
  );
}
