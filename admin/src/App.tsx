import type { Session } from '@supabase/supabase-js';
import { useCallback, useEffect, useState } from 'react';
import { myWorkspaces, ROLE_LABEL, type AdminWorkspace } from './api';
import { configured, sb } from './supabase';
import { SignIn } from './screens/SignIn';
import { Overview } from './screens/Overview';
import { Members } from './screens/Members';
import { Rules } from './screens/Rules';
import { Data } from './screens/Data';
import { Activity } from './screens/Activity';
import { Runs } from './screens/Runs';
import { Scans } from './screens/Scans';
import { Metrics } from './screens/Metrics';
import { CiTokens } from './screens/CiTokens';
import { TestCase } from './screens/TestCase';

export const PAGES = [
  { id: 'overview', label: 'Overview' },
  { id: 'members', label: 'Members and invites' },
  { id: 'runs', label: 'Regression runs' },
  { id: 'scans', label: 'Scans' },
  { id: 'metrics', label: 'Team metrics' },
  { id: 'ci', label: 'CI tokens' },
  { id: 'rules', label: 'Sign-in and review rules' },
  { id: 'data', label: 'Data and region' },
  { id: 'activity', label: 'Activity log' },
] as const;
export type PageId = (typeof PAGES)[number]['id'];

export interface Me {
  id: string;
  name: string;
  email: string;
}

/** What every screen gets: the open workspace, your role in it, and a way to reload the workspace list. */
export interface ScreenProps {
  workspace: AdminWorkspace;
  me: Me;
  reloadWorkspaces: () => Promise<void>;
  go: (page: PageId) => void;
}

const WS_KEY = 'bhramastra-admin:workspace';

function pageFromHash(): PageId {
  const id = window.location.hash.replace(/^#\/?/, '');
  return (PAGES.find((p) => p.id === id)?.id ?? 'overview') as PageId;
}

/** A shared test case opened from a link in an exported bug report: #/case/<workspace id>/<test case id>. */
export function caseFromHash(hash = window.location.hash): { workspaceId: string; id: string } | null {
  const match = hash.replace(/^#\/?/, '').match(/^case\/([^/]+)\/(.+)$/);
  if (!match) return null;
  try {
    return { workspaceId: decodeURIComponent(match[1]!), id: decodeURIComponent(match[2]!) };
  } catch {
    return null;
  }
}

function meFrom(session: Session): Me {
  const u = session.user;
  const meta = u.user_metadata as Record<string, string | undefined>;
  return { id: u.id, email: u.email ?? '', name: meta.full_name || meta.name || u.email || 'You' };
}

export function App() {
  const [session, setSession] = useState<Session | null | undefined>(configured() ? undefined : null);
  const [workspaces, setWorkspaces] = useState<AdminWorkspace[] | null>(null);
  const [activeId, setActiveId] = useState<string | null>(() => localStorage.getItem(WS_KEY));
  const [page, setPage] = useState<PageId>(pageFromHash);
  const [openCase, setOpenCase] = useState(() => caseFromHash());
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!configured()) return;
    void sb().auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = sb().auth.onAuthStateChange((_event, next) => setSession(next));
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    const onHash = () => {
      setPage(pageFromHash());
      setOpenCase(caseFromHash());
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const reloadWorkspaces = useCallback(async () => {
    try {
      setError(null);
      setWorkspaces(await myWorkspaces());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setWorkspaces([]);
    }
  }, []);

  const userId = session?.user.id;
  useEffect(() => {
    if (userId) void reloadWorkspaces();
    else setWorkspaces(null);
  }, [userId, reloadWorkspaces]);

  const go = useCallback((next: PageId) => {
    window.location.hash = `/${next}`;
    setPage(next);
    setOpenCase(null);
  }, []);

  if (session === undefined) return <div className="center muted">Loading…</div>;
  if (!session) return <SignIn />;
  if (!workspaces) return <div className="center muted">Loading your workspaces…</div>;

  const me = meFrom(session);
  const managed = workspaces.filter((w) => w.role === 'owner' || w.role === 'admin');
  const workspace = managed.find((w) => w.id === (openCase?.workspaceId ?? activeId)) ?? managed.find((w) => w.id === activeId) ?? managed[0];

  if (!workspace) {
    return (
      <div className="center">
        <div className="signin card">
          <h1 style={{ fontSize: 24 }}>No workspace to manage</h1>
          <p className="muted" style={{ margin: 0 }}>
            {error ?? (workspaces.length
              ? `You are a ${workspaces.map((w) => `${ROLE_LABEL[w.role].toLowerCase()} in ${w.name}`).join(', ')}. The Admin Console is for owners and admins; ask yours to change your role.`
              : 'You are not in a workspace yet. Open the Bhramastra extension and choose Create a team workspace from the account menu, or ask an admin to invite you.')}
          </p>
          <button type="button" className="btn" onClick={() => void sb().auth.signOut()}>Sign out ({me.email})</button>
        </div>
      </div>
    );
  }

  const pick = (id: string) => {
    localStorage.setItem(WS_KEY, id);
    setActiveId(id);
    if (openCase) go('overview');
  };
  const props: ScreenProps = { workspace, me, reloadWorkspaces, go };

  return (
    <div className="shell">
      <aside className="side" aria-label="Admin Console">
        <div className="brand">
          <img src="/icon.png" alt="" />
          <span><b>BHRAMASTRA</b><small>Admin console</small></span>
        </div>
        <div className="field">
          <label htmlFor="ws-pick">Workspace</label>
          <select id="ws-pick" className="select" value={workspace.id} onChange={(e) => pick(e.target.value)}>
            {managed.map((w) => (
              <option key={w.id} value={w.id}>{w.name} · {w.memberCount} {w.memberCount === 1 ? 'member' : 'members'}</option>
            ))}
          </select>
        </div>
        <nav className="nav" aria-label="Pages">
          {PAGES.map((p) => (
            <a key={p.id} href={`#/${p.id}`} aria-current={!openCase && p.id === page ? 'page' : undefined}>{p.label}</a>
          ))}
        </nav>
        <div className="me">
          <span><b>{me.name}</b><small>{ROLE_LABEL[workspace.role]} · {me.email}</small></span>
          <button type="button" className="btn sm" onClick={() => void sb().auth.signOut()}>Sign out</button>
        </div>
      </aside>
      <main className="main" key={workspace.id}>
        {openCase ? (
          openCase.workspaceId === workspace.id
            ? <TestCase {...props} id={openCase.id} />
            : <p className="note error" role="alert">This test case is in a workspace you do not manage. Ask an owner or admin of that workspace to open it.</p>
        ) : (
          <>
            {page === 'overview' && <Overview {...props} />}
            {page === 'members' && <Members {...props} />}
            {page === 'runs' && <Runs {...props} />}
            {page === 'scans' && <Scans {...props} />}
            {page === 'metrics' && <Metrics {...props} />}
            {page === 'ci' && <CiTokens {...props} />}
            {page === 'rules' && <Rules {...props} />}
            {page === 'data' && <Data {...props} />}
            {page === 'activity' && <Activity {...props} />}
          </>
        )}
      </main>
    </div>
  );
}
