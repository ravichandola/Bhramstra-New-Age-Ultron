import { Card, Note } from '@bhramastra/ui';
import type { ScreenProps } from '../App';
import { sharedTestCase, when } from '../api';
import { PageHead } from '../ui';
import { useLoad } from '../useLoad';

const STATUS: Record<string, string> = { draft: 'Draft', submitted: 'Waiting for review', approved: 'Approved', rejected: 'Rejected' };

/** One shared test case, opened from the link in an exported bug report. */
export function TestCase({ workspace, id }: ScreenProps & { id: string }) {
  const tc = useLoad(async () => ({ found: await sharedTestCase(workspace.id, id) }), [workspace.id, id]);

  if (tc.error) return <Note tone="error" live="assertive">{tc.error}</Note>;
  if (!tc.data) return <p className="m-0 text-muted">Loading…</p>;
  if (!tc.data.found) {
    return (
      <Card as="section" data-testid="case-missing">
        <Note>This test case is not in {workspace.name}. It may have been deleted, or it was never shared with the team.</Note>
      </Card>
    );
  }
  const c = tc.data.found;
  return (
    <>
      <PageHead title={c.title} lead={`${STATUS[c.status] ?? c.status} · by ${c.author} · updated ${when(c.updatedAt)}`} />
      <Card as="section" data-testid="case-steps">
        {c.steps.length === 0 && <Note>This test case has no steps.</Note>}
        <ol className="m-0 flex list-decimal flex-col gap-2 pl-5">
          {c.steps.map((s, i) => (
            <li key={i}>
              <b className="font-medium">{s.action}</b>
              {s.expected && <div className="text-muted">Expected: {s.expected}</div>}
            </li>
          ))}
        </ol>
      </Card>
    </>
  );
}
