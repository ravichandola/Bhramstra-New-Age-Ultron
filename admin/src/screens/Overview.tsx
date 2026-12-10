import { useState, type FormEvent } from 'react';
import type { ScreenProps } from '../App';
import { activity, pendingInvites, regressionRuns, renameWorkspace, ROLE_LABEL, waitingForReview, when } from '../api';
import { REGION } from '../supabase';
import { message, useLoad } from '../useLoad';

export function Overview({ workspace, reloadWorkspaces, go }: ScreenProps) {
  const invites = useLoad(() => pendingInvites(workspace.id), [workspace.id]);
  const log = useLoad(() => activity(workspace.id, 6), [workspace.id]);
  const waiting = useLoad(() => waitingForReview(workspace.id), [workspace.id]);
  const runs = useLoad(() => regressionRuns(workspace.id, 50), [workspace.id]);
  const [name, setName] = useState(workspace.name);
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null);

  const rename = async (e: FormEvent) => {
    e.preventDefault();
    const next = name.trim();
    if (!next || next === workspace.name) return;
    try {
      await renameWorkspace(workspace.id, next);
      setNote({ text: 'Renamed. Members see the new name next time they open the extension.' });
      await reloadWorkspaces();
    } catch (err) {
      setNote({ text: message(err), error: true });
    }
  };

  return (
    <>
      <div>
        <h1>{workspace.name}</h1>
        <p className="lead">You are the {ROLE_LABEL[workspace.role].toLowerCase()} of this workspace.</p>
      </div>

      <div className="kpis">
        <a className="kpi" href="#/members" style={{ textDecoration: 'none', color: 'inherit' }}>
          <b>{workspace.memberCount}</b><span>{workspace.memberCount === 1 ? 'Member' : 'Members'}</span>
        </a>
        <a className="kpi" href="#/members" style={{ textDecoration: 'none', color: 'inherit' }}>
          <b>{invites.data?.length ?? '–'}</b><span>Pending invites</span>
        </a>
        <a className="kpi" href="#h-waiting" style={{ textDecoration: 'none', color: 'inherit' }}>
          <b data-testid="waiting-count">{waiting.error ? '–' : waiting.data?.length ?? '–'}</b><span>Waiting for review</span>
        </a>
        <a className="kpi" href="#/runs" style={{ textDecoration: 'none', color: 'inherit' }}>
          <b data-testid="runs-count">{runs.error ? '–' : runs.data?.length ?? '–'}</b>
          <span>{runs.data && runs.data.length >= 50 ? 'Latest regression runs' : 'Regression runs'}</span>
        </a>
      </div>

      <section className="card" aria-labelledby="h-waiting">
        <h2 id="h-waiting">Waiting for review</h2>
        {waiting.error && <p className="note error">{waiting.error}</p>}
        {waiting.data?.length === 0 && <p className="note">Nothing is waiting. Test cases appear here when a tester submits them in the extension.</p>}
        {waiting.data?.map((tc) => (
          <div key={tc.id} className="line-item" data-testid="waiting-row">
            <span>
              <b style={{ fontWeight: 500, fontSize: 14 }}>{tc.title}</b>
              <small className="muted">
                {tc.author} · {when(tc.submittedAt)}{tc.approvalsNeeded > 1 ? ` · ${tc.approvals} of ${tc.approvalsNeeded} approvals` : ''}
              </small>
            </span>
          </div>
        ))}
        {(waiting.data?.length ?? 0) > 0 && <p className="note">Reviewers authorize these in the extension's Review tab.</p>}
      </section>

      <div className="grid2">
        <section className="card" aria-labelledby="h-recent">
          <div className="head">
            <h2 id="h-recent">Recent activity</h2>
            <button type="button" className="link" onClick={() => go('activity')}>See all</button>
          </div>
          {log.error && <p className="note error">{log.error}</p>}
          {log.data?.length === 0 && <p className="note">Nothing yet.</p>}
          {log.data?.map((entry) => (
            <div key={entry.id} className="line-item">
              <span><b style={{ fontWeight: 500, fontSize: 14 }}>{entry.message}</b></span>
              <small className="muted">{when(entry.createdAt)}</small>
            </div>
          ))}
        </section>

        <section className="card" aria-labelledby="h-setup">
          <h2 id="h-setup">Workspace</h2>
          <form className="row" onSubmit={(e) => void rename(e)}>
            <div className="field" style={{ flex: '1 1 220px' }}>
              <label htmlFor="ws-name">Name</label>
              <input id="ws-name" className="input" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
            </div>
            <button type="submit" className="btn" disabled={!name.trim() || name.trim() === workspace.name}>Rename</button>
          </form>
          {note && <p className={`note ${note.error ? 'error' : 'ok'}`} role="status">{note.text}</p>}
          <div className="line-item">
            <span><b>Data region</b><small className="muted">{REGION ?? 'Not set in .env'}</small></span>
            <button type="button" className="link" onClick={() => go('data')}>Data and region</button>
          </div>
          <div className="line-item">
            <span><b>Sign-in and review rules</b><small className="muted">Who can join, and how test cases are approved</small></span>
            <button type="button" className="link" onClick={() => go('rules')}>Open</button>
          </div>
        </section>
      </div>
    </>
  );
}
