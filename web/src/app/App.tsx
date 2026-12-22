import { Note } from '@bhramastra/ui';
import { useEffect, useState } from 'react';
import type { Services } from '../application/ports';
import type { ScreenProps } from '../application/screen';
import { ServicesProvider, useServices } from '../application/services';
import { isAdmin } from '../domain/workspace';
import { SignInPage } from '../features/auth/SignInPage';
import { TestCaseDetailPage } from '../features/test-cases/TestCaseDetailPage';
import { FeedbackProvider, useFeedback } from '../shared/feedback';
import { clearDirty, DISCARD, isDirty } from '../shared/leaveGuard';
import { Centered, Loading, PageSection } from '../shared/layout';
import { NoWorkspace } from './NoWorkspace';
import { PAGES } from './pages';
import { Sidebar } from './Sidebar';
import { useRoute } from './useRoute';
import { useSession } from './useSession';
import { useWorkspaces } from './useWorkspaces';
import { useWorkbenchSettings } from './useWorkbenchSettings';

const WS_KEY = 'bhramastra-admin:workspace';

export function App({ services }: { services: Services }) {
  return (
    <ServicesProvider services={services}>
      <FeedbackProvider>
        <Console />
      </FeedbackProvider>
    </ServicesProvider>
  );
}

/** Picks what to show from who is signed in, their workspaces and the address. */
function Console() {
  const me = useSession();
  const { workspaces, error, reload } = useWorkspaces(me?.id);
  const { page, openCase, openCases, openRun, focus, go } = useRoute();
  const [activeId, setActiveId] = useState<string | null>(() => localStorage.getItem(WS_KEY));
  const services = useServices();
  const { features } = services;
  const { confirm } = useFeedback();
  /** The switched-off features of the shown workspace, so one workspace's answer is never used for another. */
  const [access, setAccess] = useState<{ workspaceId: string; off: string[] } | null>(null);
  const [shownId, setShownId] = useState<string | undefined>(undefined);
  const workbench = useWorkbenchSettings(shownId, me?.id, page === 'workbench' || page === 'evidence' || page === 'spec-hub' || page === 'native-git' || page === 'mock-servers' || page === 'simulator');
  useEffect(() => {
    if (!shownId) return;
    let stale = false;
    // A server without the newest migration answers with an error: then everything stays on.
    features.mine(shownId).catch(() => []).then((off) => {
      if (!stale) setAccess({ workspaceId: shownId, off });
    });
    return () => {
      stale = true;
    };
  }, [features, shownId, page]);

  if (me === undefined) return <Centered className="text-muted">Loading…</Centered>;
  if (!me) return <SignInPage />;
  if (!workspaces) {
    return (
      <Centered className="text-muted">
        <main className="flex flex-col items-center gap-2">
          <h1 className="m-0 text-[16px] font-semibold text-text">Bhramastra Admin Console</h1>
          <Loading>Loading your workspaces…</Loading>
        </main>
      </Centered>
    );
  }

  // Where someone who manages nothing lands: the overview is for admins, so they get the test cases.
  // A page whose service is missing (Functional tests outside `pnpm admin:dev`) is not there.
  const present = (p: (typeof PAGES)[number]) => !p.requires || !!services[p.requires];
  const wanted = PAGES.find((p) => p.id === page && present(p))?.id ?? 'overview';
  const landing = wanted === 'overview' && !openCase && !workspaces.some((w) => isAdmin(w.role));
  const current = PAGES.find((p) => p.id === (landing ? 'cases' : wanted))!;
  const eligible = current.adminOnly && !openCase && !openCases ? workspaces.filter((w) => isAdmin(w.role)) : workspaces;
  const requestedWorkspaceId = openCase?.workspaceId ?? openCases?.workspaceId;
  const workspace =
    eligible.find((w) => w.id === (requestedWorkspaceId ?? activeId)) ??
    eligible.find((w) => w.id === activeId) ??
    eligible[0];

  // Remembered during render: the hooks above have to run before the early returns.
  if (workspace?.id !== shownId) setShownId(workspace?.id);

  if (!workspace) return <NoWorkspace workspaces={workspaces} me={me} error={error} onOpenCases={() => go('cases')} />;


  const pick = async (id: string) => {
    if (isDirty() && !(await confirm(DISCARD))) return;
    clearDirty();
    localStorage.setItem(WS_KEY, id);
    setActiveId(id);
    if (openCase || openCases) {
      window.location.hash = `/cases/${encodeURIComponent(id)}`;
    }
  };
  const off = access?.workspaceId === workspace.id ? access.off : [];
  const allowed = (feature?: string) => !feature || !off.includes(feature);
  const workbenchMatchesWorkspace = shownId === workspace.id;
  const activeWorkbench = workbenchMatchesWorkspace ? workbench : undefined;
  const workbenchEnabled = activeWorkbench?.access.state === 'ready' && activeWorkbench.access.enabled;
  const visiblePages = PAGES.filter((p) => (!p.adminOnly || isAdmin(workspace.role)) && allowed(p.feature) && present(p)
    && ((p.id !== 'workbench' && p.id !== 'evidence' && p.id !== 'spec-hub' && p.id !== 'native-git' && p.id !== 'mock-servers' && p.id !== 'simulator') || workbenchEnabled));
  const blocked = !allowed(openCase ? 'review' : current.feature);
  const isWorkbenchStandalone = current.id === 'workbench' && !openCase && focus;
  const props: ScreenProps = { workspace, me, reloadWorkspaces: reload, go, off, workbench: activeWorkbench, ...(openRun ? { runId: openRun } : {}), ...(isWorkbenchStandalone ? { standalone: true } : {}) };

  return (
    <div className="flex min-h-screen max-[860px]:flex-col">
      {!isWorkbenchStandalone && (
        <div className={current.id === 'workbench' ? 'wb-sidebar-return flex flex-none max-[860px]:w-full max-[860px]:flex-col' : 'contents'}>
          <Sidebar workspace={workspace} workspaces={eligible} onPick={(id) => void pick(id)} pages={visiblePages} current={openCase ? null : current.id} me={me} />
        </div>
      )}
      <main className="min-w-0 flex-1" key={workspace.id}>
        <PageSection.Provider value={openCase ? 'Testing' : current.group ?? 'Workspace'}>
        <div className={current.id === 'workbench' && !openCase ? 'flex min-h-screen w-full flex-col' : 'stagger mx-auto flex max-w-[1180px] flex-col gap-5 px-8 pt-8 pb-12 max-[860px]:px-4 max-[860px]:pt-5'}>
        {blocked ? (
          <Note tone="error" live="assertive">A workspace admin has switched this feature off for you.</Note>
        ) : openCase ? (
          openCase.workspaceId === workspace.id
            ? <TestCaseDetailPage key={openCase.id} {...props} id={openCase.id} flow={openCase.flow} />
            : <Note tone="error" live="assertive">This test case is in a workspace you do not manage or belong to. Ask a workspace admin for access.</Note>
        ) : openCases?.workspaceId && openCases.workspaceId !== workspace.id ? (
          <Note tone="error" live="assertive">You do not have access to this workspace.</Note>
        ) : current.adminOnly && !isAdmin(workspace.role) ? (
          <Note tone="error" live="assertive">This page is only for workspace owners and admins.</Note>
        ) : (
          <current.Screen key={current.id === 'workbench' ? me.id : undefined} {...props} />
        )}
        </div>
        </PageSection.Provider>
      </main>
    </div>
  );
}
