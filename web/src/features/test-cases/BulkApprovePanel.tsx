import { Button, Card, Note } from '@bhramastra/ui';
import { useState } from 'react';
import { useServices } from '../../application/services';
import { approvalCandidates, approveEach, type ApprovalResult } from '../../domain/bulkApproval';
import type { TestCaseSummary } from '../../domain/testCase';
import { H3 } from '../../shared/layout';

/** Approve several cases waiting for review. `onDone` reloads the list, so decided cases leave it. */
export function BulkApprovePanel({ workspaceId, testCases, onDone, onClose }: {
  workspaceId: string;
  testCases: readonly TestCaseSummary[];
  onDone(): Promise<void>;
  onClose(): void;
}) {
  const { testCases: repository } = useServices();
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  const [checked, setChecked] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [result, setResult] = useState<ApprovalResult | null>(null);

  const candidates = approvalCandidates(testCases);
  const eligible = candidates.filter((c) => !c.blocked);
  const selected = eligible.filter((c) => !excluded.has(c.testCase.id)).map((c) => c.testCase);
  const allSelected = eligible.length > 0 && selected.length === eligible.length;
  const busy = progress !== null;

  const choose = (next: ReadonlySet<string>) => {
    setExcluded(next);
    setChecked(false);
  };
  const toggle = (id: string) => {
    const next = new Set(excluded);
    if (!next.delete(id)) next.add(id);
    choose(next);
  };

  const approve = async () => {
    setResult(null);
    setProgress(1);
    // The revision in the list is what was looked at: a case saved since then is refused.
    const outcome = await approveEach(selected, (tc) => repository.review(workspaceId, tc.id, 'approve', null, tc.revision), setProgress);
    setChecked(false);
    await onDone();
    setProgress(null);
    setResult(outcome);
  };

  return (
    <Card as="section" data-testid="bulk-approve" aria-label="Bulk approve" className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className={H3}>Bulk approve</h3>
        <Button size="small" disabled={busy} onClick={onClose}>Close</Button>
      </div>

      {result && (
        <Note tone={result.refused.length ? 'error' : 'info'} live="polite">
          <span data-testid="bulk-approve-result">
            {result.approved} approved{result.refused.length ? `, ${result.refused.length} not approved` : ''}.
            {result.refused.map((r, i) => <span key={i} className="block">{r.title}: {r.reason}</span>)}
          </span>
        </Note>
      )}

      {candidates.length === 0 ? (
        <p className="m-0 text-muted">Nothing is waiting for review.</p>
      ) : (
        <>
          <label className="flex items-center gap-2 text-[13px] font-semibold">
            <input
              type="checkbox"
              checked={allSelected}
              disabled={busy || !eligible.length}
              onChange={() => choose(new Set(allSelected ? eligible.map((c) => c.testCase.id) : []))}
            />
            Select all ({selected.length} of {eligible.length})
          </label>
          <ul className="m-0 flex max-h-[420px] list-none flex-col gap-2 overflow-y-auto p-0">
            {candidates.map(({ testCase, blocked }) => (
              <li key={testCase.id} data-testid="bulk-approve-case" className="rounded-[var(--radius-btn)] border border-line p-3">
                <label className="flex gap-2.5 text-[13px]">
                  <input type="checkbox" className="mt-0.5" disabled={busy || !!blocked} checked={!blocked && !excluded.has(testCase.id)} onChange={() => toggle(testCase.id)} />
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                    <span className="font-semibold">{testCase.title}</span>
                    <span className="block text-[12px] text-muted">by {testCase.author}</span>
                    {blocked && <span className="block text-[12px] text-warning">{blocked}</span>}
                  </span>
                </label>
                <details className="mt-1 text-[12.5px]">
                  <summary className="cursor-pointer text-muted">{testCase.stepCount} {testCase.stepCount === 1 ? 'step' : 'steps'}</summary>
                  <ol className="m-0 mt-1 pl-5 [overflow-wrap:anywhere]">
                    {testCase.steps?.map((s, i) => (
                      <li key={i}>
                        <span className="whitespace-pre-wrap">{s.action}</span>
                        <span className="block whitespace-pre-wrap text-muted">Expected: {s.expected || 'not written'}</span>
                      </li>
                    ))}
                  </ol>
                </details>
              </li>
            ))}
          </ul>
          <label className="flex items-start gap-2.5 text-[13px]">
            <input type="checkbox" className="mt-0.5" data-testid="bulk-approve-checked" checked={checked} disabled={busy} onChange={(e) => setChecked(e.target.checked)} />
            I compared the expected results of the {selected.length} selected test cases with the spec.
          </label>
          <div>
            <Button variant="primary" data-testid="bulk-approve-run" disabled={busy || !checked || !selected.length} onClick={() => void approve()}>
              {busy ? `Approving ${progress} of ${selected.length}…` : `Approve ${selected.length} ${selected.length === 1 ? 'test case' : 'test cases'}`}
            </Button>
          </div>
        </>
      )}
    </Card>
  );
}
