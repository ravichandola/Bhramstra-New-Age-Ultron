import type { Session } from '@supabase/supabase-js';
import { Button, Card, cx, Field, Note, Select } from '@bhramastra/ui';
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
import { saveTheme, storedTheme, THEMES, type Theme } from './theme';
import { Brand, Centered } from './ui';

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

  if (session === undefined) return <Centered className="text-muted">Loading…</Centered>;
  if (!session) return <SignIn />;
  if (!workspaces) return <Centered className="text-muted">Loading your workspaces…</Centered>;

  const me = meFrom(session);
  const managed = workspaces.filter((w) => w.role === 'owner' || w.role === 'admin');
  const workspace = managed.find((w) => w.id === (openCase?.workspaceId ?? activeId)) ?? managed.find((w) => w.id === activeId) ?? managed[0];

  if (!workspace) {
    return (
      <Centered>
        <Card className="w-full max-w-[400px]">
          <h1 className="m-0 text-[24px] font-bold leading-[1.1]">No workspace to manage</h1>
          <p className="m-0 text-muted">
            {error ?? (workspaces.length
              ? `You are a ${workspaces.map((w) => `${ROLE_LABEL[w.role].toLowerCase()} in ${w.name}`).join(', ')}. The Admin Console is for owners and admins; ask yours to change your role.`
              : 'You are not in a workspace yet. Open the Bhramastra extension and choose Create a team workspace from the account menu, or ask an admin to invite you.')}
          </p>
          <Button onClick={() => void sb().auth.signOut()}>Sign out ({me.email})</Button>
        </Card>
      </Centered>
    );
  }

  const pick = (id: string) => {
    localStorage.setItem(WS_KEY, id);
    setActiveId(id);
    if (openCase) go('overview');
  };
  const props: ScreenProps = { workspace, me, reloadWorkspaces, go };

  return (
    <div className="flex min-h-screen flex-wrap">
      <aside
        className="flex max-w-[280px] flex-[1_1_248px] flex-col gap-5 border-r border-line bg-card/50 px-4 py-6 max-[760px]:max-w-none max-[760px]:border-r-0 max-[760px]:border-b"
        aria-label="Admin Console"
      >
        <Brand />
        <Field label="Workspace" id="ws-pick">
          <Select value={workspace.id} onChange={(e) => pick(e.target.value)}>
            {managed.map((w) => (
              <option key={w.id} value={w.id}>{w.name} · {w.memberCount} {w.memberCount === 1 ? 'member' : 'members'}</option>
            ))}
          </Select>
        </Field>
        <nav className="flex flex-col gap-0.5" aria-label="Pages">
          {PAGES.map((p) => (
            <a
              key={p.id}
              href={`#/${p.id}`}
              aria-current={!openCase && p.id === page ? 'page' : undefined}
              className={cx(
                'flex min-h-10 items-center rounded-[10px] px-3 font-medium text-muted no-underline hover:bg-text/6 hover:text-text',
                'aria-[current=page]:bg-accent/14 aria-[current=page]:font-semibold aria-[current=page]:text-accent-text',
              )}
            >
              {p.label}
            </a>
          ))}
        </nav>
        <div className="mt-auto flex flex-col gap-4">
          <ThemePicker />
          <div className="flex items-center gap-2.5 border-t border-line pt-4">
            <span className="min-w-0 flex-1">
              <b className="block truncate">{me.name}</b>
              <small className="block truncate text-[12px] text-muted">{ROLE_LABEL[workspace.role]} · {me.email}</small>
            </span>
            <Button size="small" onClick={() => void sb().auth.signOut()}>Sign out</Button>
          </div>
        </div>
      </aside>
      <main
        className="flex min-w-0 max-w-[1200px] flex-[999_1_560px] flex-col gap-6 px-10 pt-8 pb-12 max-[760px]:px-4 max-[760px]:pt-6 max-[760px]:pb-10"
        key={workspace.id}
      >
        {openCase ? (
          openCase.workspaceId === workspace.id
            ? <TestCase {...props} id={openCase.id} />
            : <Note tone="error" live="assertive">This test case is in a workspace you do not manage. Ask an owner or admin of that workspace to open it.</Note>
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

/** Dark, light, reading or matrix, as in the extension. Remembered in this browser only. */
function ThemePicker() {
  const [theme, setTheme] = useState<Theme>(storedTheme);
  return (
    <Field label="Theme">
      <Select
        size="small"
        value={theme}
        data-testid="theme-pick"
        onChange={(e) => {
          const next = e.target.value as Theme;
          saveTheme(next);
          setTheme(next);
        }}
      >
        {THEMES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
      </Select>
    </Field>
  );
}
