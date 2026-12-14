import { Button, PAGE_TITLE } from '@bhramastra/ui';
import { CheckCircle2, ListChecks, ShieldCheck, X } from 'lucide-react';
import { useState } from 'react';
import { useSyncStore } from '../../store/useSyncStore';
import { bulkCandidates, type BulkAction } from '../../testcase/bulkReview';
import type { TestCase } from '../../testcase/types';
import { actionBar, field, listCard } from '../repository/ui';
import { useBulkReview } from './useBulkReview';

const COPY: Record<BulkAction, { tab: string; verb: string; done: string; name: string; empty: string }> = {
  submit: { tab: 'Submit drafts', verb: 'Submit', done: 'submitted', name: 'Your name', empty: 'No drafts to submit.' },
  authorize: { tab: 'Authorize', verb: 'Authorize', done: 'authorized', name: 'Authorized tester name', empty: 'Nothing is waiting for authorization.' },
};

/** Submit or authorize many test cases at once, with the same rules as one at a time. */
export function BulkReviewPanel({ testCases, onClose }: { testCases: readonly TestCase[]; onClose(): void }) {
  const target = useSyncStore((s) => s.target);
  const [action, setAction] = useState<BulkAction>(() => (testCases.some((t) => t.status === 'submitted') ? 'authorize' : 'submit'));
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  const [name, setName] = useState('');
  const [checked, setChecked] = useState(false);
  const { progress, result, run, clear } = useBulkReview();

  const candidates = bulkCandidates(testCases, action);
  const eligible = candidates.filter((c) => !c.blocked);
  // Kept as the unticked ones, so that everything eligible starts ticked.
  const selected = eligible.filter((c) => !excluded.has(c.testCase.id)).map((c) => c.testCase);
  const allSelected = eligible.length > 0 && selected.length === eligible.length;
  const copy = COPY[action];
  const busy = progress !== null;
  const ready = selected.length > 0 && checked && (!!target || !!name.trim()) && !busy;

  const change = (next: BulkAction) => {
    setAction(next);
    setExcluded(new Set());
    setChecked(false);
    clear();
  };
  const toggle = (id: string) => {
    const next = new Set(excluded);
    if (!next.delete(id)) next.add(id);
    setExcluded(next);
    setChecked(false);
  };

  return (
    <section aria-label="Bulk authorization" data-testid="bulk-review" className="flex flex-col gap-3">
      <header className="flex items-center justify-between gap-2 px-1">
        <h1 className={`${PAGE_TITLE} flex items-center gap-2`}>
          <ListChecks size={17} className="text-accent-text" aria-hidden="true" /> Bulk authorize
        </h1>
        <Button size="small" disabled={busy} onClick={onClose}>
          <X size={14} aria-hidden="true" /> Close
        </Button>
      </header>

      <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Step">
        {(['submit', 'authorize'] as const).map((id) => (
          <Button key={id} size="small" disabled={busy} variant={action === id ? 'primary' : 'ghost'} aria-pressed={action === id} data-testid={`bulk-tab-${id}`} onClick={() => change(id)}>
            {COPY[id].tab} ({bulkCandidates(testCases, id).length})
          </Button>
        ))}
      </div>

      {result && (
        <div role="status" data-testid="bulk-result" className={`${listCard} flex flex-col gap-1.5 p-3 text-[12.5px]`}>
          <p className="m-0 flex items-center gap-2 font-semibold text-text">
            <CheckCircle2 size={15} className="text-success" aria-hidden="true" />
            {result.done} {COPY[result.action].done}
            {result.failed.length > 0 ? `, ${result.failed.length} not ${COPY[result.action].done}` : ''}
          </p>
          {result.failed.length > 0 && (
            <ul className="m-0 pl-4 text-muted [overflow-wrap:anywhere]">
              {result.failed.map((f, i) => <li key={i}><span className="text-text">{f.title}</span>: {f.reason}</li>)}
            </ul>
          )}
        </div>
      )}

      {candidates.length === 0 ? (
        <p className="m-0 px-1 text-[12.5px] text-muted">{copy.empty}</p>
      ) : (
        <>
          <label className="flex min-h-[44px] items-center gap-2 px-1 text-[12.5px] font-semibold text-text">
            <input
              type="checkbox"
              checked={allSelected}
              disabled={busy || !eligible.length}
              onChange={() => {
                setExcluded(new Set(allSelected ? eligible.map((c) => c.testCase.id) : []));
                setChecked(false);
              }}
            />
            Select all ({selected.length} of {eligible.length})
            {candidates.length > eligible.length && <span className="font-normal text-muted">· {candidates.length - eligible.length} to open one by one</span>}
          </label>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {candidates.map(({ testCase, blocked }) => (
              <li key={testCase.id} className={listCard} data-testid="bulk-case">
                <label className={`flex min-w-0 gap-2.5 p-3 ${blocked ? 'opacity-60' : 'cursor-pointer'}`}>
                  <input type="checkbox" className="mt-0.5" disabled={busy || !!blocked} checked={!blocked && !excluded.has(testCase.id)} onChange={() => toggle(testCase.id)} />
                  <span className="min-w-0 flex-1 text-[13px] text-text [overflow-wrap:anywhere]">
                    {testCase.title || 'Untitled test case'}
                    {blocked && <span className="mt-0.5 block text-[11.5px] text-warning">{blocked}</span>}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <div className={actionBar}>
            {target ? (
              <p className="m-0 text-[12px] text-muted">{copy.verb} in {target.workspaceName} as {target.userName}.</p>
            ) : (
              <input className={field} placeholder={copy.name} aria-label={copy.name} value={name} data-testid="bulk-name" disabled={busy} onChange={(e) => setName(e.target.value)} />
            )}
            <label className="flex cursor-pointer items-start gap-2.5 text-[12.5px] leading-snug text-text">
              <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]" data-testid="bulk-checked" checked={checked} disabled={busy} onChange={(e) => setChecked(e.target.checked)} />
              I compared the expected results of the {selected.length} selected test cases with the spec.
            </label>
            <Button
              variant="primary"
              block
              data-testid="bulk-run"
              disabled={!ready}
              onClick={() => void run(selected, action, name).then(() => setChecked(false))}
            >
              <ShieldCheck size={15} aria-hidden="true" />
              {busy ? `Working… ${progress.at} of ${progress.of}` : `${copy.verb} ${selected.length} ${selected.length === 1 ? 'test case' : 'test cases'}`}
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
