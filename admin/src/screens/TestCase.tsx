import type { ScreenProps } from '../App';
import { sharedTestCase, when } from '../api';
import { useLoad } from '../useLoad';

const STATUS: Record<string, string> = { draft: 'Draft', submitted: 'Waiting for review', approved: 'Approved', rejected: 'Rejected' };

/** One shared test case, opened from the link in an exported bug report. */
export function TestCase({ workspace, id }: ScreenProps & { id: string }) {
  const tc = useLoad(async () => ({ found: await sharedTestCase(workspace.id, id) }), [workspace.id, id]);

  if (tc.error) return <p className="note error" role="alert">{tc.error}</p>;
  if (!tc.data) return <p className="muted">Loading…</p>;
  if (!tc.data.found) {
    return (
      <section className="card" data-testid="case-missing">
        <p className="note">This test case is not in {workspace.name}. It may have been deleted, or it was never shared with the team.</p>
      </section>
    );
  }
  const c = tc.data.found;
  return (
    <>
      <div>
        <h1>{c.title}</h1>
        <p className="lead">{STATUS[c.status] ?? c.status} · by {c.author} · updated {when(c.updatedAt)}</p>
      </div>
      <section className="card" data-testid="case-steps">
        {c.steps.length === 0 && <p className="note">This test case has no steps.</p>}
        <ol style={{ margin: 0, paddingLeft: 20 }}>
          {c.steps.map((s, i) => (
            <li key={i} style={{ marginBottom: 8 }}>
              <b style={{ fontWeight: 500 }}>{s.action}</b>
              {s.expected && <div className="muted">Expected: {s.expected}</div>}
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}
