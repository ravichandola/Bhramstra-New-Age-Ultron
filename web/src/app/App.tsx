import { Note } from '@bhramastra/ui';
import { useState } from 'react';
import type { Services } from '../application/ports';
import type { ScreenProps } from '../application/screen';
import { ServicesProvider } from '../application/services';
import { isAdmin } from '../domain/workspace';
import { SignInPage } from '../features/auth/SignInPage';
import { TestCaseDetailPage } from '../features/test-cases/TestCaseDetailPage';
import { Centered } from '../shared/layout';
import { NoWorkspace } from './NoWorkspace';
import { PAGES } from './pages';
import { Sidebar } from './Sidebar';
import { useRoute } from './useRoute';
import { useSession } from './useSession';
import { useWorkspaces } from './useWorkspaces';

const WS_KEY = 'bhramastra-admin:workspace';

export function App({ services }: { services: Services }) {
  return (
    <ServicesProvider services={services}>
      <Console />
    </ServicesProvider>
  );
}

/** Picks what to show from who is signed in, their workspaces and the address. */
function Console() {
  const me = useSession();
  const { workspaces, error, reload } = useWorkspaces(me?.id);
  const { page, openCase, openCases, go } = useRoute();
  const [activeId, setActiveId] = useState<string | null>(() => localStorage.getItem(WS_KEY));

  if (me === undefined) return <Centered className="text-muted">Loading…</Centered>;
  if (!me) return <SignInPage />;
  if (!workspaces) return <Centered className="text-muted">Loading your workspaces…</Centered>;

  const wantsCasesArea = Boolean(openCase || openCases || page === 'cases' || page === 'connectors');
  const eligible = wantsCasesArea ? workspaces : workspaces.filter((w) => isAdmin(w.role));
  const requestedWorkspaceId = openCase?.workspaceId ?? openCases?.workspaceId;
  const workspace =
    eligible.find((w) => w.id === (requestedWorkspaceId ?? activeId)) ??
    eligible.find((w) => w.id === activeId) ??
    eligible[0];

  if (!workspace) return <NoWorkspace workspaces={workspaces} me={me} error={error} onOpenCases={() => go('cases')} />;

  const pick = (id: string) => {
    localStorage.setItem(WS_KEY, id);
    setActiveId(id);
    if (openCase || openCases) {
      window.location.hash = `/cases/${encodeURIComponent(id)}`;
    }
  };
  const visiblePages = PAGES.filter((p) => !p.adminOnly || isAdmin(workspace.role));
  const props: ScreenProps = { workspace, me, reloadWorkspaces: reload, go };
  const current = PAGES.find((p) => p.id === page)!;

  return (
    <div className="flex min-h-screen flex-wrap">
      <Sidebar workspace={workspace} workspaces={eligible} onPick={pick} pages={visiblePages} current={openCase ? null : page} me={me} />
      <main
        className="flex min-w-0 max-w-[1200px] flex-[999_1_560px] flex-col gap-6 px-10 pt-8 pb-12 max-[760px]:px-4 max-[760px]:pt-6 max-[760px]:pb-10"
        key={workspace.id}
      >
        {openCase ? (
          openCase.workspaceId === workspace.id
            ? <TestCaseDetailPage key={openCase.id} {...props} id={openCase.id} flow={openCase.flow} />
            : <Note tone="error" live="assertive">This test case is in a workspace you do not manage or belong to. Ask a workspace admin for access.</Note>
        ) : openCases?.workspaceId && openCases.workspaceId !== workspace.id ? (
          <Note tone="error" live="assertive">You do not have access to this workspace.</Note>
        ) : current.adminOnly && !isAdmin(workspace.role) ? (
          <Note tone="error" live="assertive">This page is only for workspace owners and admins.</Note>
        ) : (
          <current.Screen {...props} />
        )}
      </main>
    </div>
  );
}
