import { useEffect } from 'react';
import { BarChart3, CircleDot, ClipboardCheck, Download, Library, ListChecks, ScanLine } from 'lucide-react';
import { ActionsTab } from '../../features/actions/ActionsTab';
import { PanelHeader } from '../../features/header/PanelHeader';
import { ConfirmHost } from '../../features/feedback/ConfirmHost';
import { BottomNav } from '../../features/header/BottomNav';
import { ExportTab } from '../../features/export/ExportTab';
import { MetricsTab } from '../../features/metrics/MetricsTab';
import { OverviewTab } from '../../features/overview/OverviewTab';
import { ReviewTab } from '../../features/review/ReviewTab';
import { TestRepositoryTab } from '../../features/repository/TestRepositoryTab';
import { ScanTab } from '../../features/scan/ScanTab';
import { useThemeStore } from '../../features/theme/useThemeStore';
import { useSessionStore } from '../../store/useSessionStore';

const NAV_BASE = [
  { id: 'overview', label: 'Record', icon: CircleDot },
  { id: 'actions', label: 'Steps', icon: ListChecks },
  { id: 'review', label: 'Review', icon: ClipboardCheck },
  { id: 'repository', label: 'Repository', icon: Library },
  { id: 'scan', label: 'Scan', icon: ScanLine },
  { id: 'metrics', label: 'Metrics', icon: BarChart3 },
  { id: 'export', label: 'Export', icon: Download },
] as const;

export function App() {
  const activeTab = useSessionStore((state) => state.activeTab);
  const setActiveTab = useSessionStore((state) => state.setActiveTab);
  const actionCount = useSessionStore((state) => state.actions.length);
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

  const navItems = NAV_BASE.map((item) => ({
    ...item,
    live: item.id === 'overview' && sessionStatus === 'recording',
    badge: item.id === 'actions' ? actionCount : undefined,
  }));

  return (
    <div
      data-testid="bhramastra-panel"
      className="theme-surface flex h-full w-full flex-col overflow-clip bg-bg text-text"
    >
      <PanelHeader />

      <main
        key={activeTab}
        id={`panel-${activeTab}`}
        role="tabpanel"
        aria-labelledby={`tab-${activeTab}`}
        className="panel-scroll page-enter relative flex min-h-0 flex-1 flex-col gap-4 overflow-x-hidden overflow-y-auto overscroll-y-none p-5 [&>*]:shrink-0"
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
        {activeTab === 'review' && <ReviewTab />}
        {activeTab === 'repository' && <TestRepositoryTab />}
        {activeTab === 'metrics' && <MetricsTab />}
        {activeTab === 'export' && <ExportTab />}
        {activeTab === 'scan' && <ScanTab />}
      </main>

      <ConfirmHost />
      <BottomNav items={navItems} selected={activeTab} onSelect={setActiveTab} />
    </div>
  );
}
