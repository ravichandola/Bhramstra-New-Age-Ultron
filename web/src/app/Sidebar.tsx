import { Avatar, cx, Field, Select } from '@bhramastra/ui';
import { LogOut, Menu, X, type LucideIcon } from 'lucide-react';
import { Fragment, useState } from 'react';
import type { PageId } from '../application/screen';
import { useServices } from '../application/services';
import { useFeedback } from '../shared/feedback';
import { ROLE_LABEL, type Me, type Workspace } from '../domain/workspace';
import { Brand } from '../shared/layout';
import { ThemePicker } from '../shared/ThemePicker';

export function Sidebar({ workspace, workspaces, onPick, pages, current, me }: {
  workspace: Workspace;
  /** The workspaces the open page can be used in. */
  workspaces: Workspace[];
  onPick: (workspaceId: string) => void;
  pages: ReadonlyArray<{ id: PageId; label: string; group?: string; icon: LucideIcon }>;
  /** Null when no sidebar page is open (a single test case). */
  current: PageId | null;
  me: Me;
}) {
  const { auth } = useServices();
  const { confirm } = useFeedback();
  /** Below 860 px the page list folds into a Menu button, so it never becomes a strip to scroll sideways. */
  const [menuOpen, setMenuOpen] = useState(false);
  const signOut = async () => {
    if (await confirm({ title: 'Sign out?', text: `You are signed in as ${me.email}. You will have to sign in again.`, confirm: 'Yes, sign out', kind: 'signout' })) {
      await auth.signOut();
    }
  };
  return (
    <aside
      className="sticky top-0 flex h-screen w-[248px] flex-none flex-col gap-4 overflow-y-auto border-r border-line bg-card px-3 py-4 max-[860px]:static max-[860px]:h-auto max-[860px]:w-full max-[860px]:border-r-0 max-[860px]:border-b"
      aria-label="Admin Console"
    >
      <Brand className="px-2" />
      <Field label="Workspace" id="ws-pick" hideLabel>
        <Select size="small" wrapperClassName="w-full" value={workspace.id} onChange={(e) => onPick(e.target.value)}>
          {workspaces.map((w) => (
            <option key={w.id} value={w.id}>{w.name} · {w.memberCount} {w.memberCount === 1 ? 'member' : 'members'}</option>
          ))}
        </Select>
      </Field>
      <button
        type="button"
        aria-expanded={menuOpen}
        aria-controls="console-pages"
        onClick={() => setMenuOpen((open) => !open)}
        className="hidden min-h-[40px] cursor-pointer items-center gap-2.5 rounded-lg border border-line bg-transparent px-3 text-[13.5px] font-medium text-text max-[860px]:flex"
      >
        {menuOpen ? <X size={16} aria-hidden="true" /> : <Menu size={16} aria-hidden="true" />}
        Menu
      </button>
      <nav id="console-pages" className={cx('flex flex-col gap-0.5', !menuOpen && 'max-[860px]:hidden')} aria-label="Pages">
        {pages.map((p, i) => (
          <Fragment key={p.id}>
            {p.group && p.group !== pages[i - 1]?.group && (
              <span className="px-2.5 pt-3 pb-1 text-[11px] font-semibold uppercase tracking-[0.07em] text-muted max-[860px]:pt-2" aria-hidden="true">{p.group}</span>
            )}
            <a
              href={`#/${p.id}`}
              onClick={() => setMenuOpen(false)}
              aria-current={p.id === current ? 'page' : undefined}
              className={cx(
                'flex min-h-[34px] flex-none items-center gap-2.5 whitespace-nowrap rounded-lg px-2.5 text-[13.5px] font-medium text-muted no-underline hover:bg-text/6 hover:text-text',
                'aria-[current=page]:bg-accent/12 aria-[current=page]:text-accent-text',
              )}
            >
              <p.icon size={16} aria-hidden="true" />
              {p.label}
            </a>
          </Fragment>
        ))}
      </nav>
      <div className="mt-auto flex flex-col gap-3 pt-3">
        <ThemePicker compact />
        <div className="flex items-center gap-2.5 border-t border-line pt-3">
          <Avatar name={me.name} />
          <span className="min-w-0 flex-1 leading-tight">
            <b className="block truncate text-[13px]">{me.name}</b>
            <small className="block truncate text-[11.5px] text-muted" title={me.email}>{ROLE_LABEL[workspace.role]} · {me.email}</small>
          </span>
          <button
            type="button"
            aria-label="Sign out"
            title="Sign out"
            onClick={() => void signOut()}
            className="flex size-8 flex-none items-center justify-center rounded-lg border-0 bg-transparent text-muted hover:bg-text/6 hover:text-text"
          >
            <LogOut size={16} aria-hidden="true" />
          </button>
        </div>
      </div>
    </aside>
  );
}
