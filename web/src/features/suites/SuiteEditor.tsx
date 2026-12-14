import { Button, Card, Field, Input, Note, Pill } from '@bhramastra/ui';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useServices } from '../../application/services';
import { addItems, cleanSuiteName, moveItem, normalizeBaseUrl, patchItem, removeItem, type SharedSuite, type SuiteCandidate } from '../../domain/suite';
import { useFeedback } from '../../shared/feedback';
import { H2, HEAD, LinkButton, ROW } from '../../shared/layout';
import { message } from '../../shared/useLoad';

/** One suite's name, address and test cases. Nothing is shared until Save. */
export function SuiteEditor({ workspaceId, suite, candidates, onChanged, onDirty }: {
  workspaceId: string;
  suite: SharedSuite;
  candidates: SuiteCandidate[];
  onChanged: () => Promise<void>;
  /** Told whenever there is, or no longer is, something unsaved. */
  onDirty: (dirty: boolean) => void;
}) {
  const { suites } = useServices();
  const { confirm, toast } = useFeedback();
  const [draft, setDraft] = useState(suite);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [search, setSearch] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const byId = new Map(candidates.map((c) => [c.id, c]));
  const items = [...draft.items].sort((a, b) => a.order - b.order);
  const inSuite = new Set(items.map((i) => i.testCaseId));
  const addable = candidates.filter((c) => c.runnable && !inSuite.has(c.id) && c.title.toLowerCase().includes(search.trim().toLowerCase()));
  const hidden = candidates.filter((c) => !c.runnable && !inSuite.has(c.id)).length;
  const dirty = JSON.stringify(draft) !== JSON.stringify(suite);
  const change = (next: typeof draft) => setDraft({ ...draft, ...next });
  useEffect(() => {
    onDirty(dirty);
    return () => onDirty(false);
  }, [dirty, onDirty]);

  const act = async (work: () => Promise<void>, done: string) => {
    setNote(null);
    setBusy(true);
    try {
      await work();
      toast(done);
      await onChanged();
    } catch (err) {
      setNote(message(err));
    } finally {
      setBusy(false);
    }
  };

  const save = () => {
    const name = cleanSuiteName(draft.name);
    const address = normalizeBaseUrl(draft.baseUrl);
    if (!name) return setNote('Give the suite a name.');
    if (!address.ok) return setNote(address.error);
    void act(() => suites.save(workspaceId, { ...draft, name, baseUrl: address.value }), 'Suite saved.');
  };

  const deleteSuite = async () => {
    const yes = await confirm({ title: `Delete "${suite.name}"?`, text: 'The suite is deleted for the whole team. Its test cases are kept.', confirm: 'Delete', kind: 'danger' });
    if (yes) await act(() => suites.remove(workspaceId, suite.id), `"${suite.name}" deleted.`);
  };

  const removeCase = async (id: string, title: string) => {
    const yes = await confirm({ title: `Remove "${title}"?`, text: 'It leaves this suite when you save. The test case itself is kept.', confirm: 'Remove', kind: 'danger' });
    if (yes) setDraft((now) => ({ ...now, ...(removeItem(now, id) as typeof draft) }));
  };

  const add = () => {
    change(addItems(draft, candidates.filter((c) => picked.has(c.id)).map((c) => c.id)) as typeof draft);
    setPicked(new Set());
  };

  const toggle = (id: string) => {
    const next = new Set(picked);
    if (!next.delete(id)) next.add(id);
    setPicked(next);
  };

  const icon = 'flex size-7 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-muted hover:bg-text/8 hover:text-text disabled:cursor-not-allowed disabled:opacity-30';
  const on = items.filter((i) => i.enabled).length;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Card as="section" aria-label="Suite details">
        <div className={ROW}>
          <Field label="Suite name" id={`name-${suite.id}`} className="flex-[1_1_220px]">
            <Input value={draft.name} maxLength={60} onChange={(e) => change({ ...draft, name: e.target.value })} />
          </Field>
          <Field label="Address to test (optional)" id={`url-${suite.id}`} className="flex-[2_1_280px]">
            <Input value={draft.baseUrl} placeholder="Empty: each test uses the address it was recorded on" onChange={(e) => change({ ...draft, baseUrl: e.target.value })} />
          </Field>
        </div>
      </Card>

      <Card as="section" aria-labelledby={`items-${suite.id}`}>
        <div className={HEAD}>
          <h2 id={`items-${suite.id}`} className={H2}>Test cases, in run order</h2>
          <span className="text-[12.5px] text-muted">{on} of {items.length} switched on</span>
        </div>
        {items.length === 0 && <Note>No test cases yet. Add some below.</Note>}
        <div className="flex flex-col">
          {items.map((item, n) => {
            const found = byId.get(item.testCaseId);
            const title = found?.title ?? 'Deleted test case';
            return (
              <div key={item.testCaseId} className="flex items-center gap-3 border-t border-line/70 py-1.5 first:border-t-0" data-testid="suite-item">
                <span className="w-5 text-right text-[12px] tabular-nums text-muted">{n + 1}</span>
                <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-[13.5px]">
                  <input
                    type="checkbox"
                    className="size-4"
                    checked={item.enabled}
                    onChange={(e) => change(patchItem(draft, item.testCaseId, { enabled: e.target.checked }) as typeof draft)}
                  />
                  <span className={item.enabled ? 'truncate' : 'truncate text-muted'}>{title}</span>
                </label>
                {!found?.runnable && <Pill tone="warning">Cannot run</Pill>}
                <button type="button" className={icon} aria-label={`Move ${title} up`} title="Move up" disabled={n === 0} onClick={() => change(moveItem(draft, item.testCaseId, -1) as typeof draft)}>
                  <ChevronUp size={15} aria-hidden="true" />
                </button>
                <button type="button" className={icon} aria-label={`Move ${title} down`} title="Move down" disabled={n === items.length - 1} onClick={() => change(moveItem(draft, item.testCaseId, 1) as typeof draft)}>
                  <ChevronDown size={15} aria-hidden="true" />
                </button>
                <button type="button" className={`${icon} hover:text-danger`} aria-label={`Remove ${title}`} title="Remove from suite" onClick={() => void removeCase(item.testCaseId, title)}>
                  <X size={15} aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>
      </Card>

      <Card as="section" aria-labelledby={`add-${suite.id}`}>
        <div className={HEAD}>
          <h2 id={`add-${suite.id}`} className={H2}>Add test cases</h2>
          <Field label="Search test cases" id={`search-${suite.id}`} hideLabel className="w-full max-w-[260px]">
            <Input size="small" placeholder="Search test cases" value={search} onChange={(e) => setSearch(e.target.value)} />
          </Field>
        </div>
        <div className="flex max-h-[260px] flex-col overflow-auto">
          {addable.map((c) => (
            <label key={c.id} className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-[13.5px] hover:bg-text/5">
              <input type="checkbox" className="size-4" checked={picked.has(c.id)} onChange={() => toggle(c.id)} />
              {c.title}
            </label>
          ))}
        </div>
        {addable.length === 0 && <Note>No more test cases to add.</Note>}
        {hidden > 0 && (
          <Note>{`${hidden} ${hidden === 1 ? 'test case is' : 'test cases are'} not listed: only authorized test cases with a recording can be in a suite.`} <a className="text-accent-text" href="#/cases">Open Test cases</a></Note>
        )}
        <Button size="small" className="self-start" disabled={picked.size === 0} onClick={add}>{`Add ${picked.size || ''} to suite`.replace('  ', ' ')}</Button>
      </Card>

      {note && <Note tone="error" live="assertive">{note}</Note>}
      {/* Stays in reach however long the suite is. */}
      <div className="sticky -bottom-4 z-10 flex flex-wrap items-center gap-3 rounded-[var(--radius-card)] border border-line bg-card px-4 py-3">
        <Button variant="primary" disabled={busy || !dirty} onClick={save}>Save suite</Button>
        <span className={dirty ? 'text-[13px] text-warning' : 'text-[13px] text-muted'}>{dirty ? 'Unsaved changes' : 'All changes saved'}</span>
        <LinkButton
          tone="danger"
          className="ml-auto"
          disabled={busy}
          onClick={() => {
            void deleteSuite();
          }}
        >
          Delete suite
        </LinkButton>
      </div>
    </div>
  );
}
