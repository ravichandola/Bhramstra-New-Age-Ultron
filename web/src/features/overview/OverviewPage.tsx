import { Button, Card, Field, Input, KpiTile, Note } from '@bhramastra/ui';
import { useState, type FormEvent } from 'react';
import type { ScreenProps } from '../../application/screen';
import { useServices } from '../../application/services';
import { when } from '../../domain/time';
import { ROLE_LABEL } from '../../domain/workspace';
import { GRID2, H2, HEAD, LineItem, LinkButton, LoadError, PageHead, ROW } from '../../shared/layout';
import { message, useLoad } from '../../shared/useLoad';

export function OverviewPage({ workspace, reloadWorkspaces, go }: ScreenProps) {
  const { workspaces, members, testCases, reports, config } = useServices();
  const invites = useLoad(() => members.pendingInvites(workspace.id), [workspace.id]);
  const log = useLoad(() => workspaces.activity(workspace.id, 6), [workspace.id]);
  const waiting = useLoad(() => testCases.waitingForReview(workspace.id), [workspace.id]);
  const runs = useLoad(() => reports.runs(workspace.id, 50), [workspace.id]);
  const [name, setName] = useState(workspace.name);
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null);

  const rename = async (e: FormEvent) => {
    e.preventDefault();
    const next = name.trim();
    if (!next || next === workspace.name) return;
    try {
      await workspaces.rename(workspace.id, next);
      setNote({ text: 'Renamed. Members see the new name next time they open the extension.' });
      await reloadWorkspaces();
    } catch (err) {
      setNote({ text: message(err), error: true });
    }
  };

  return (
    <>
      <PageHead title={workspace.name} lead={`You are the ${ROLE_LABEL[workspace.role].toLowerCase()} of this workspace.`} />

      <div className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-4">
        <KpiTile href="#/members" value={workspace.memberCount} label={workspace.memberCount === 1 ? 'Member' : 'Members'} />
        <KpiTile href="#/members" value={invites.data?.length ?? '–'} label="Pending invites" />
        <KpiTile href="#h-waiting" valueTestId="waiting-count" value={waiting.error ? '–' : waiting.data?.length ?? '–'} label="Waiting for review" />
        <KpiTile
          href="#/runs"
          valueTestId="runs-count"
          value={runs.error ? '–' : runs.data?.length ?? '–'}
          label={runs.data && runs.data.length >= 50 ? 'Latest test runs' : 'Test runs'}
        />
      </div>

      <Card as="section" aria-labelledby="h-waiting">
        <h2 id="h-waiting" className={H2}>Waiting for review</h2>
        {waiting.error && <LoadError what="the review queue" error={waiting.error} stale={waiting.stale} onRetry={() => void waiting.reload()} />}
        {waiting.data?.length === 0 && <Note>Nothing is waiting. Test cases appear here when a tester submits them in the extension.</Note>}
        {waiting.data?.map((tc) => (
          <LineItem
            key={tc.id}
            data-testid="waiting-row"
            quiet
            title={
              <a href={`#/case/${encodeURIComponent(workspace.id)}/${encodeURIComponent(tc.id)}`} className="text-text no-underline [overflow-wrap:anywhere] hover:text-accent-text hover:underline">
                {tc.title}
              </a>
            }
            detail={<>{tc.author} · {when(tc.submittedAt)}{tc.approvalsNeeded > 1 ? ` · ${tc.approvals} of ${tc.approvalsNeeded} approvals` : ''}</>}
          />
        ))}
        {(waiting.data?.length ?? 0) > 0 && <Note>Reviewers authorize these in the extension's Review tab.</Note>}
      </Card>

      <div className={GRID2}>
        <Card as="section" aria-labelledby="h-recent">
          <div className={HEAD}>
            <h2 id="h-recent" className={H2}>Recent activity</h2>
            <LinkButton onClick={() => go('activity')}>See all</LinkButton>
          </div>
          {log.error && <LoadError what="the activity" error={log.error} stale={log.stale} onRetry={() => void log.reload()} />}
          {log.data?.length === 0 && <Note>Nothing yet.</Note>}
          {log.data?.map((entry) => (
            <LineItem key={entry.id} quiet title={entry.message} data-testid="recent-item">
              <small className="text-[12.5px] text-muted">{when(entry.createdAt)}</small>
            </LineItem>
          ))}
        </Card>

        <Card as="section" aria-labelledby="h-setup">
          <h2 id="h-setup" className={H2}>Workspace</h2>
          <form className={ROW} onSubmit={(e) => void rename(e)}>
            <Field label="Name" id="ws-name" className="flex-[1_1_220px]">
              <Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Button type="submit" disabled={!name.trim() || name.trim() === workspace.name}>Rename</Button>
          </form>
          {note && <Note tone={note.error ? 'error' : 'success'} live="polite">{note.text}</Note>}
          <LineItem title="Data region" detail={config.region ?? 'Not set in .env'}>
            <LinkButton onClick={() => go('data')}>Data and region</LinkButton>
          </LineItem>
          <LineItem title="Sign-in and review rules" detail="Who can join, and how test cases are approved">
            <LinkButton onClick={() => go('rules')}>Open</LinkButton>
          </LineItem>
        </Card>
      </div>
    </>
  );
}
