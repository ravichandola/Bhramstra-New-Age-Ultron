import { Badge, Button, Card, Field, Input, Note, Select, type BadgeTone } from '@bhramastra/ui';
import { useMemo, useState } from 'react';
import type { ScreenProps } from '../../application/screen';
import { useServices } from '../../application/services';
import { matchingSteps } from '../../domain/stepSearch';
import type { TestCaseSummary } from '../../domain/testCase';
import { canReview } from '../../domain/workspace';
import { when } from '../../domain/time';
import { CARD, CARDS, LoadError, Loading, PageHead, ROW } from '../../shared/layout';
import { ListChecks } from 'lucide-react';
import { useLoad } from '../../shared/useLoad';
import { BulkApprovePanel } from './BulkApprovePanel';

const STATUS_LABEL: Record<TestCaseSummary['status'], { text: string; tone: BadgeTone }> = {
  draft: { text: 'Draft', tone: 'accent' },
  submitted: { text: 'In review', tone: 'warning' },
  approved: { text: 'Approved', tone: 'success' },
  rejected: { text: 'Rejected', tone: 'danger' },
};

/** Searchable workspace test case list for testers, reviewers, admins and owners. */
export function TestCaseListPage({ workspace, off }: ScreenProps) {
  const { testCases } = useServices();
  const list = useLoad(() => testCases.list(workspace.id), [workspace.id]);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | TestCaseSummary['status']>('all');
  const [bulk, setBulk] = useState(false);
  const waiting = list.data?.filter((item) => item.status === 'submitted').length ?? 0;

  // Only to look inside flows; without them the steps themselves are still searched.
  const flows = useLoad(() => testCases.blocks(workspace.id).catch(() => []), [workspace.id]);

  const filtered = useMemo(() => {
    const items = list.data ?? [];
    const q = query.trim().toLowerCase();
    return items
      .filter((item) => statusFilter === 'all' || item.status === statusFilter)
      .map((item) => ({ ...item, matches: matchingSteps(item, q, flows.data ?? []) }))
      .filter((item) => !q || item.matches.length > 0 || item.title.toLowerCase().includes(q));
  }, [list.data, flows.data, query, statusFilter]);

  return (
    <>
      <PageHead
        title="Test cases"
        lead={`Shared drafts, review items and approved cases in ${workspace.name}.`}
      />

      <section aria-label="Filter test cases">
        <div className={ROW}>
          <Field label="Search by title or step" id="tc-search" className="min-w-[220px] flex-1">
            <Input
              id="tc-search"
              data-testid="cases-search"
              placeholder="Title, or a step such as “Sign in”…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </Field>
          <Field label="Status" id="tc-status">
            <Select
              id="tc-status"
              data-testid="cases-status-filter"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | TestCaseSummary['status'])}
            >
              <option value="all">All statuses</option>
              <option value="draft">Draft</option>
              <option value="submitted">In review</option>
              <option value="approved">Approved</option>
              <option value="rejected">Rejected</option>
            </Select>
          </Field>
        </div>
      </section>

      {canReview(workspace.role) && !off?.includes('bulkAuthorize') && !bulk && waiting > 0 && (
        <div>
          <Button data-testid="bulk-approve-open" onClick={() => setBulk(true)}>Bulk approve ({waiting})</Button>
        </div>
      )}
      {bulk && list.data && <BulkApprovePanel workspaceId={workspace.id} testCases={list.data} onDone={list.reload} onClose={() => setBulk(false)} />}

      {list.error && <LoadError what="the test cases" error={list.error} stale={list.stale} onRetry={() => void list.reload()} />}
      {!list.error && !list.data && <div data-testid="cases-loading"><Loading>Loading test cases…</Loading></div>}

      {list.data && list.data.length === 0 && (
        <Card as="section" data-testid="cases-empty">
          <Note>
            No shared test cases in {workspace.name} yet. Record a journey in the Bhramastra extension and share a draft or submit it for review.
          </Note>
        </Card>
      )}

      {list.data && list.data.length > 0 && (
        <section data-testid="cases-list">
          {filtered.length === 0 ? (
            <Note data-testid="cases-no-match">No test cases match your search or status filter.</Note>
          ) : (
            <div className={CARDS}>
              {filtered.map((c) => {
                const badge = STATUS_LABEL[c.status];
                return (
                  <article key={c.id} data-testid={`case-row-${c.id}`} className={CARD}>
                    <span className="flex w-full items-center justify-between gap-2">
                      <span className="dialog-icon"><ListChecks size={19} aria-hidden="true" /></span>
                      <Badge tone={badge.tone}>{badge.text}</Badge>
                    </span>
                    {/* The link stretches over the card, so any part of it opens the test case. */}
                    <a
                      href={`#/case/${encodeURIComponent(workspace.id)}/${encodeURIComponent(c.id)}`}
                      className="mt-2 max-w-full text-[14.5px] font-bold text-text no-underline [overflow-wrap:anywhere] after:absolute after:inset-0 after:rounded-[var(--radius-card)]"
                    >
                      {c.title}
                    </a>
                    <span className="text-[12px] text-muted">{`${c.stepCount} ${c.stepCount === 1 ? 'step' : 'steps'} · by ${c.author} · updated ${when(c.updatedAt)}`}</span>
                    {c.matches.slice(0, 3).map((m) => (
                      <span key={m.number} className="block text-[12.5px] [overflow-wrap:anywhere]" data-testid="case-step-match">
                        Step {m.number}: {m.text}
                      </span>
                    ))}
                    {c.matches.length > 3 && <span className="text-[12px] text-muted">+ {c.matches.length - 3} more matching steps</span>}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}
    </>
  );
}
