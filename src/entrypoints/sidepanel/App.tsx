import { useEffect } from 'react';
import { BarChart3, CircleDot, ClipboardCheck, Download, Library, Loader2, ScanLine } from 'lucide-react';
import { PanelHeader } from '../../features/header/PanelHeader';
import { ConfirmHost } from '../../features/feedback/ConfirmHost';
import { BottomNav } from '../../features/header/BottomNav';
import { JourneyBar, stageOfTab } from '../../features/header/JourneyBar';
import { ExportTab } from '../../features/export/ExportTab';
import { MetricsTab } from '../../features/metrics/MetricsTab';
import { OverviewTab } from '../../features/overview/OverviewTab';
import { ReviewTab } from '../../features/review/ReviewTab';
import { TestRepositoryTab } from '../../features/repository/TestRepositoryTab';
import { ScanTab } from '../../features/scan/ScanTab';
import { useThemeStore } from '../../features/theme/useThemeStore';
import { useSessionStore } from '../../store/useSessionStore';
import { LoginScreen } from '../../features/auth/LoginScreen';
import { signInEnabled, useAuthStore } from '../../store/useAuthStore';
import { useWorkspaceStore } from '../../store/useWorkspaceStore';
import { useSyncStore } from '../../store/useSyncStore';
import { backendConfigured } from '../../backend/supabase';
import { useScanStore } from '../../store/useScanStore';
import { useAgentStore } from '../../store/useAgentStore';
import { AgentApprovalPrompt } from '../../features/agent/AgentApprovalPrompt';
import { useWebRuns } from '../../features/regression/useWebRuns';

const NAV_BASE = [
  { id: 'overview', label: 'Record', icon: CircleDot },
  { id: 'review', label: 'Review', icon: ClipboardCheck },
  { id: 'export', label: 'Export', icon: Download },
  { id: 'repository', label: 'Repository', icon: Library },
  { id: 'scan', label: 'Scan', icon: ScanLine },
  { id: 'metrics', label: 'Metrics', icon: BarChart3 },
] as const;

export function App() {
  const activeTab = useSessionStore((state) => state.activeTab);
  const setActiveTab = useSessionStore((state) => state.setActiveTab);
  const actionCount = useSessionStore((state) => state.actions.length);
  const sessionStatus = useSessionStore((state) => state.session?.status);
  const error = useSessionStore((state) => state.error);
  const scanError = useScanStore((state) => state.error);
  const agentError = useAgentStore((state) => state.error);
  const scanView = useAgentStore((state) => state.view);
  const hydrate = useSessionStore((state) => state.hydrate);
  const tickTimer = useSessionStore((state) => state.tickTimer);
  const cleanupSubscription = useSessionStore(
    (state) => state.cleanupSubscription
  );
  const hydrateTheme = useThemeStore((state) => state.hydrateTheme);
  const authStatus = useAuthStore((state) => state.status);
  const hydrateAuth = useAuthStore((state) => state.hydrateAuth);
  const userId = useAuthStore((state) => (state.status === 'signedIn' ? state.profile?.id : undefined));
  const userName = useAuthStore((state) => state.profile?.name ?? '');
  const activeWorkspace = useWorkspaceStore((state) => state.workspaces.find((w) => w.id === state.activeId));

  useEffect(() => {
    void hydrateTheme();
    void hydrateAuth();
    void hydrate();
    return () => cleanupSubscription();
  }, [hydrate, hydrateTheme, hydrateAuth, cleanupSubscription]);

  // Workspaces and invites follow the signed-in account.
  useEffect(() => {
    if (!backendConfigured()) return;
    if (!userId) {
      useWorkspaceStore.getState().clear();
      return;
    }
    void useWorkspaceStore.getState().load(userId);
    // An invite sent while the panel was open shows up when the person comes back to it.
    const onVisible = () => {
      if (document.visibilityState === 'visible') void useWorkspaceStore.getState().refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [userId]);

  // Shared work follows the open workspace. Without one, everything stays on this computer.
  const workspaceKey = activeWorkspace ? `${activeWorkspace.id}:${activeWorkspace.role}:${activeWorkspace.name}` : '';
  useEffect(() => {
    if (!backendConfigured() || !userId || !activeWorkspace) {
      useSyncStore.getState().stop();
      return;
    }
    void useSyncStore.getState().start({
      workspaceId: activeWorkspace.id,
      workspaceName: activeWorkspace.name,
      role: activeWorkspace.role,
      userId,
      userName,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, userName, workspaceKey]);

  // Suites asked for in the Admin Console run from here.
  useWebRuns(useSyncStore((state) => state.workspaceId));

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
    badge: item.id === 'overview' ? actionCount : undefined,
  }));
  const visibleError = error ?? (activeTab === 'scan' ? (scanView === 'ai' ? agentError : scanError) : null);
  const dismissVisibleError = () => {
    if (error) useSessionStore.setState({ error: null });
    else if (scanView === 'ai') useAgentStore.setState({ error: null });
    else useScanStore.setState({ error: null });
  };

  // Sign-in is asked for only when this build has a provider set up; otherwise the panel opens as before.
  if (signInEnabled() && (authStatus === 'loading' || authStatus === 'signedOut')) {
    return (
      <div className="theme-surface h-full w-full overflow-clip bg-bg text-text">
        {authStatus === 'signedOut' ? <LoginScreen /> : (
          <div role="status" className="flex h-full flex-col items-center justify-center gap-3 text-[13px] text-muted">
            <Loader2 size={24} className="animate-spin text-accent-text" aria-hidden="true" />
            Checking your account…
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      data-testid="bhramastra-panel"
      className="theme-surface flex h-full w-full flex-col overflow-clip bg-bg text-text"
    >
      <PanelHeader />

      {/* Outside the scrolling area: a problem is visible wherever the page is scrolled to, and it can be dismissed. */}
      {visibleError && (
        <div
          role="alert"
          data-testid="panel-error"
          className="flex shrink-0 items-start gap-2 border-b border-danger/40 bg-danger/10 px-4 py-2.5 text-[12.5px] text-danger"
        >
          <span className="min-w-0 flex-1">{visibleError}</span>
          <button
            type="button"
            aria-label="Dismiss"
            data-testid="panel-error-dismiss"
            onClick={dismissVisibleError}
            className="shrink-0 rounded px-1 text-[16px] leading-none text-danger hover:bg-danger/15"
          >
            ×
          </button>
        </div>
      )}
      <AgentApprovalPrompt />
      {stageOfTab(activeTab, sessionStatus, actionCount) && <JourneyBar stage={stageOfTab(activeTab, sessionStatus, actionCount)!} recorded={actionCount > 0} onSelect={setActiveTab} />}

      <main
        key={activeTab}
        id={`panel-${activeTab}`}
        role="tabpanel"
        aria-labelledby={`tab-${activeTab}`}
        className="panel-scroll page-enter relative flex min-h-0 flex-1 flex-col gap-3 overflow-x-hidden overflow-y-auto overscroll-y-none p-4 [&>*]:shrink-0"
      >
        {activeTab === 'overview' && <OverviewTab />}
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
