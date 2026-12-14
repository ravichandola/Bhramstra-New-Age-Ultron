import { Badge, Button, Input, Note, cx } from '@bhramastra/ui';
import { useMemo, useState } from 'react';
import type { ReusableBlock } from '../../shared-kernel/testCases';
import { useServices } from '../../application/services';
import { buildStepLibrary, type LibraryStep } from '../../domain/stepLibrary';
import { message, useLoad } from '../../shared/useLoad';

/** A single step of an approved case, or a whole saved flow (a reusable block). */
export type LibraryPick = { kind: 'step'; key: string; entry: LibraryStep } | { kind: 'flow'; key: string; block: ReusableBlock };

/**
 * Picks what to add to a test: single steps (pages on the left, the page's steps on the right) or saved flows.
 * Both can be ticked together; they are added in the order they were ticked.
 */
export function StepLibrary({ workspaceId, onAdd, onClose }: {
  workspaceId: string;
  /** In the order they were ticked. Throws when they could not be added. */
  onAdd: (picks: LibraryPick[]) => Promise<void>;
  onClose: () => void;
}) {
  const { testCases } = useServices();
  const load = useLoad(async () => buildStepLibrary(await testCases.library(workspaceId)), [workspaceId]);
  // One-step blocks made by this library are listed as steps, not as flows.
  const flows = useLoad(async () => (await testCases.blocks(workspaceId)).filter((b) => !b.id.startsWith('lib-')), [workspaceId]);
  const [tab, setTab] = useState<'steps' | 'flows'>('steps');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState<string | null>(null);
  const [picked, setPicked] = useState<LibraryPick[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const matches = useMemo(() => {
    const words = search.trim().toLowerCase();
    return (load.data ?? []).filter((s) => !words || `${s.page} ${s.step.action} ${s.step.expected}`.toLowerCase().includes(words));
  }, [load.data, search]);
  const pages = [...new Set(matches.map((s) => s.page))];
  const current = page && pages.includes(page) ? page : pages[0];
  const shown = matches.filter((s) => s.page === current);

  const isPicked = (key: string) => picked.some((p) => p.key === key);
  const toggle = (pick: LibraryPick) =>
    setPicked((all) => (all.some((p) => p.key === pick.key) ? all.filter((p) => p.key !== pick.key) : [...all, pick]));
  const words = search.trim().toLowerCase();
  const shownFlows = (flows.data ?? []).filter((b) => !words || `${b.name} ${b.steps.map((s) => s.action).join(' ')}`.toLowerCase().includes(words));
  const failed = error ?? load.error ?? flows.error;

  const add = async () => {
    setBusy(true);
    setError(null);
    try {
      await onAdd(picked);
      onClose();
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-bg/80 p-4"
      onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}
    >
      <div role="dialog" aria-modal="true" aria-label="Step library" data-testid="step-library" className="flex h-[min(600px,100%)] w-[min(820px,100%)] flex-col gap-3 rounded-[var(--radius-card)] border border-line bg-card p-4 shadow-lg">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="m-0 text-[16px] font-bold">Step library</h2>
            <p className="m-0 text-[12px] text-muted">
              {tab === 'steps' ? 'Single steps from your approved test cases.' : 'Flows saved as blocks in the extension.'}
            </p>
          </div>
          <Button size="small" onClick={onClose}>Close</Button>
        </div>
        <div role="tablist" aria-label="Library" className="inline-flex gap-1 self-start rounded-[var(--radius-btn)] border border-line bg-bg p-1">
          {([['steps', 'Steps'], ['flows', 'Flows']] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={tab === value}
              data-testid={`library-tab-${value}`}
              onClick={() => setTab(value)}
              className={cx('rounded-[calc(var(--radius-btn)-2px)] border-0 px-3 py-1.5 text-[13px] font-semibold', tab === value ? 'bg-accent/15 text-accent-text' : 'bg-transparent text-muted hover:text-text')}
            >
              {label}
            </button>
          ))}
        </div>
        <Input autoFocus aria-label="Search page, step or flow" placeholder="Search page, step or flow…" data-testid="library-search" value={search} onChange={(e) => setSearch(e.target.value)} />
        {failed && <Note tone="error" live="assertive">{failed}</Note>}
        {tab === 'flows' && (
          <div className="min-h-0 flex-1 overflow-y-auto">
            {!flows.data && !flows.error && <p className="m-0 text-muted">Loading…</p>}
            {flows.data && shownFlows.length === 0 && (
              <Note>{flows.data.length === 0 ? 'No flows yet. In the extension, select steps of a recorded test case and save them as a block.' : 'No flow matches this search.'}</Note>
            )}
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {shownFlows.map((block) => (
                <li key={block.id} className="rounded-[var(--radius-btn)] border border-line p-2.5">
                  <label className="flex cursor-pointer items-center gap-2.5">
                    <input type="checkbox" checked={isPicked(block.id)} onChange={() => toggle({ kind: 'flow', key: block.id, block })} />
                    <span className="min-w-0 flex-1 text-[13px] font-semibold [overflow-wrap:anywhere]">{block.name}</span>
                    <span className="shrink-0 text-[11.5px] text-muted">{block.steps.length} {block.steps.length === 1 ? 'step' : 'steps'}</span>
                  </label>
                  <details className="mt-1 pl-6">
                    <summary className="cursor-pointer text-[12px] text-muted">Show steps</summary>
                    <ol className="m-0 mt-1 pl-5 text-[12px] text-muted">
                      {block.steps.map((s) => <li key={s.id}>{s.action}</li>)}
                    </ol>
                  </details>
                </li>
              ))}
            </ul>
          </div>
        )}
        {tab === 'steps' && !load.data && !load.error && <p className="m-0 text-muted">Loading…</p>}
        {tab === 'steps' && load.data && matches.length === 0 && (
          <Note>{load.data.length === 0 ? 'No steps yet. They appear here once a test case is approved.' : 'No step matches this search.'}</Note>
        )}
        <div className={cx('min-h-0 flex-1 gap-3 max-[640px]:flex-col', tab === 'steps' ? 'flex' : 'hidden')}>
          {pages.length > 0 && (
            <ul aria-label="Pages" className="m-0 flex w-52 shrink-0 list-none flex-col gap-1 overflow-y-auto p-0 max-[640px]:max-h-32 max-[640px]:w-full">
              {pages.map((name) => (
                <li key={name}>
                  <button
                    type="button"
                    aria-pressed={name === current}
                    onClick={() => setPage(name)}
                    className={cx('flex w-full justify-between gap-2 rounded-[var(--radius-btn)] border-0 px-2.5 py-2 text-left text-[13px]', name === current ? 'bg-accent/15 font-semibold text-accent-text' : 'bg-transparent text-text hover:bg-text/5')}
                  >
                    <span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>
                    <span className="text-muted">{matches.filter((s) => s.page === name).length}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <ul className="m-0 flex min-w-0 flex-1 list-none flex-col gap-1 overflow-y-auto p-0">
            {shown.map((s) => (
              <li key={s.key}>
                <label className="flex cursor-pointer items-start gap-2.5 rounded-[var(--radius-btn)] border border-line p-2.5 hover:border-accent/60">
                  <input type="checkbox" className="mt-1" checked={isPicked(s.key)} onChange={() => toggle({ kind: 'step', key: s.key, entry: s })} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] font-semibold [overflow-wrap:anywhere]">{s.step.action}</span>
                    {s.step.expected && <span className="block text-[12px] text-muted [overflow-wrap:anywhere]">Expected: {s.step.expected}</span>}
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-1">
                    <span className="text-[11.5px] text-muted">used in {s.usedIn} {s.usedIn === 1 ? 'test' : 'tests'}</span>
                    {!s.source && <Badge size="small" tone="warning">Manual only</Badge>}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-[12.5px] text-muted">{picked.length} selected</span>
          <Button variant="primary" size="small" data-testid="library-add" disabled={picked.length === 0 || busy} onClick={() => void add()}>
            {busy ? 'Adding…' : 'Add to flow'}
          </Button>
        </div>
      </div>
    </div>
  );
}
