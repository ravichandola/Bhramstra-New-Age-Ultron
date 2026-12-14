import { Button, cx, Field, Select } from '@bhramastra/ui';
import type { PageId } from '../application/screen';
import { useServices } from '../application/services';
import { ROLE_LABEL, type Me, type Workspace } from '../domain/workspace';
import { Brand } from '../shared/layout';
import { ThemePicker } from '../shared/ThemePicker';

export function Sidebar({ workspace, workspaces, onPick, pages, current, me }: {
  workspace: Workspace;
  /** The workspaces the open page can be used in. */
  workspaces: Workspace[];
  onPick: (workspaceId: string) => void;
  pages: ReadonlyArray<{ id: PageId; label: string }>;
  /** Null when no sidebar page is open (a single test case). */
  current: PageId | null;
  me: Me;
}) {
  const { auth } = useServices();
  return (
    <aside
      className="flex max-w-[280px] flex-[1_1_248px] flex-col gap-5 border-r border-line bg-card/50 px-4 py-6 max-[760px]:max-w-none max-[760px]:border-r-0 max-[760px]:border-b"
      aria-label="Admin Console"
    >
      <Brand />
      <Field label="Workspace" id="ws-pick">
        <Select value={workspace.id} onChange={(e) => onPick(e.target.value)}>
          {workspaces.map((w) => (
            <option key={w.id} value={w.id}>{w.name} · {w.memberCount} {w.memberCount === 1 ? 'member' : 'members'}</option>
          ))}
        </Select>
      </Field>
      <nav className="flex flex-col gap-0.5" aria-label="Pages">
        {pages.map((p) => (
          <a
            key={p.id}
            href={`#/${p.id}`}
            aria-current={p.id === current ? 'page' : undefined}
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
          <Button size="small" onClick={() => void auth.signOut()}>Sign out</Button>
        </div>
      </div>
    </aside>
  );
}
