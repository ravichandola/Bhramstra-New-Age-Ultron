import { Button } from '@bhramastra/ui';
import { ExternalLink } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { FailureIdentity } from '../../bugreport/issuePayload';
import { sessionFailureFingerprint, testCaseFailureFingerprint } from '../../bugreport/fingerprint';
import type { IssueCreateResult, IssuePreviewResult, IssueReportPayload, IssueStatusResult, IssueTracker } from '../../issues/tracker';

export interface IssuePanelProps {
  tracker: IssueTracker;
  workspaceId: string;
  failure: FailureIdentity;
  source: 'bug_report' | 'regression_run';
  report: IssueReportPayload;
  screenshotPath?: string | null;
  /** Shown in the preview, so the person sees the picture before it is sent. */
  screenshotUrl?: (path: string) => Promise<string | null>;
  isAdmin: boolean;
  offline: boolean;
  /** Opens the Connectors page; absent when no Admin Console address is set. */
  onConnect?: () => void;
}

const FIELD = 'w-full rounded border border-line bg-card px-2 py-1.5 text-[12px] text-text';
const LINK = 'inline-flex items-center gap-1 text-[12px] font-semibold text-accent-text underline';
const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** The "Create Jira issue" button with its editable preview, for one failure. */
export function IssuePanel(props: IssuePanelProps) {
  const { tracker, workspaceId, failure, source, report, screenshotPath, screenshotUrl, offline } = props;
  const [fingerprint, setFingerprint] = useState<string | null>(null);
  const [status, setStatus] = useState<IssueStatusResult | null>(null);
  const [preview, setPreview] = useState<IssuePreviewResult | null>(null);
  const [shot, setShot] = useState<string | null>(null);
  const [summary, setSummary] = useState('');
  const [actual, setActual] = useState('');
  const [priority, setPriority] = useState('');
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<IssueCreateResult | null>(null);
  // One id per preview, so pressing Send again after a lost reply cannot file a second issue.
  const requestId = useRef('');

  const identity = JSON.stringify(failure);
  useEffect(() => {
    let active = true;
    const value = JSON.parse(identity) as FailureIdentity;
    void (value.kind === 'testCase' ? testCaseFailureFingerprint(value) : sessionFailureFingerprint(value)).then((fp) => {
      if (!active) return;
      setFingerprint(fp);
      setStatus(null);
      setPreview(null);
      setCreated(null);
      setError(null);
      setNote(null);
    });
    return () => { active = false; };
  }, [identity]);

  useEffect(() => {
    if (!fingerprint || offline) return;
    let active = true;
    tracker.status(workspaceId, fingerprint)
      .then((res) => { if (active) setStatus(res); })
      .catch(() => { /* The copy and download actions stay; Jira is simply not offered. */ });
    return () => { active = false; };
  }, [workspaceId, fingerprint, offline, tracker]);

  if (offline) {
    return <Button size="small" disabled title="Go online to create a Jira issue" data-testid="jira-offline-btn">Create Jira issue (offline)</Button>;
  }
  if (!status || !fingerprint) return null;

  if (created) {
    return (
      <div className="flex flex-wrap items-center gap-2 text-[12px]" data-testid="jira-created-result">
        <a href={created.url} target="_blank" rel="noreferrer" className={LINK}>
          <ExternalLink size={12} aria-hidden="true" /> {created.key} created
        </a>
        {created.attachmentWarning && <span className="text-muted">{created.attachmentWarning}</span>}
      </div>
    );
  }

  if (status.connectionStatus !== 'connected') {
    if (!props.isAdmin) return <span className="text-[12px] text-muted">Ask your admin to connect Jira</span>;
    return props.onConnect ? (
      <button type="button" className="self-start text-[12px] text-accent-text underline" onClick={props.onConnect}>Connect Jira in Admin Console</button>
    ) : null;
  }
  if (!status.canCreate) return null;

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      await work();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  const openPreview = () => run(async () => {
    const next = await tracker.preview(workspaceId, fingerprint);
    requestId.current = crypto.randomUUID();
    setSummary(report.summary);
    setActual(report.actual ?? '');
    setPriority(next.priority ?? '');
    setComment('');
    setPreview(next);
    setShot(null);
    if (next.attachScreenshot && screenshotPath && screenshotUrl) {
      void screenshotUrl(screenshotPath).then(setShot).catch(() => setShot(null));
    }
  });

  const send = () => run(async () => {
    setCreated(await tracker.create(workspaceId, {
      requestId: requestId.current,
      fingerprint,
      source,
      report: { ...report, summary, actual, ...(preview?.duplicate ? { linkedFromIssueKey: preview.duplicate.key } : {}) },
      ...(priority ? { priority } : {}),
      screenshotPath,
    }));
    setPreview(null);
  });

  const sendComment = (issueKey: string) => run(async () => {
    await tracker.comment(workspaceId, { issueKey, fingerprint, text: comment.trim() });
    setPreview(null);
    setNote(`Comment added to ${issueKey}.`);
  });

  const open = preview?.duplicate && preview.duplicate.statusCategory !== 'done' ? preview.duplicate : null;

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {status.existingLink && (
          <a href={status.existingLink.url} target="_blank" rel="noreferrer" className={LINK}>
            <ExternalLink size={12} aria-hidden="true" /> {status.existingLink.key}
          </a>
        )}
        <Button size="small" data-testid="jira-open-preview-btn" disabled={busy} onClick={() => void openPreview()}>
          {status.existingLink ? 'Add comment' : 'Create Jira issue'}
        </Button>
      </div>

      {error && <p className="m-0 text-[12px] text-danger" role="alert">{error}</p>}
      {note && <p className="m-0 text-[12px] text-muted" role="status">{note}</p>}

      {preview && (
        <div className="flex flex-col gap-2 rounded-[var(--radius-btn)] border border-line bg-card p-3 text-[12.5px] text-text" data-testid="jira-preview-panel">
          <div className="flex items-center justify-between text-muted">
            <span>{preview.projectKey} · {preview.issueTypeName ?? 'Issue'}</span>
            <button type="button" className="underline" onClick={() => setPreview(null)}>Cancel</button>
          </div>

          {open ? (
            <div className="flex flex-col gap-2" data-testid="jira-duplicate-open">
              <p className="m-0">
                Already filed as <a href={open.url} target="_blank" rel="noreferrer" className="underline">{open.key}</a> ({open.statusName}).
              </p>
              <textarea rows={2} aria-label="Jira comment" placeholder="Add a comment to this issue…" value={comment} onChange={(e) => setComment(e.target.value)} className={FIELD} />
              <Button variant="primary" size="small" disabled={busy || !comment.trim()} onClick={() => void sendComment(open.key)}>Add comment</Button>
            </div>
          ) : (
            <>
              {preview.duplicate && (
                <p className="m-0 text-muted" data-testid="jira-duplicate-done">
                  Previously filed as {preview.duplicate.key} ({preview.duplicate.statusName}). Sending creates a new issue that names it.
                </p>
              )}
              <input type="text" aria-label="Jira summary" data-testid="jira-summary-input" value={summary} onChange={(e) => setSummary(e.target.value)} className={FIELD} />
              <textarea rows={3} aria-label="Jira details" value={actual} onChange={(e) => setActual(e.target.value)} className={FIELD} />
              {preview.priorities.length > 0 && (
                <label className="flex items-center gap-2 text-muted">
                  Priority
                  <select value={priority} onChange={(e) => setPriority(e.target.value)} className={FIELD}>
                    <option value="">Jira default</option>
                    {preview.priorities.map((p) => <option key={p} value={p}>{p}</option>)}
                  </select>
                </label>
              )}
              {!!report.steps?.length && (
                <ol className="m-0 max-h-32 list-decimal overflow-y-auto pl-5 text-muted">{report.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
              )}
              {report.error && <pre className="m-0 max-h-32 overflow-auto whitespace-pre-wrap text-[11px] text-muted">{report.error}</pre>}
              {preview.attachScreenshot && screenshotPath && (
                shot
                  ? <img src={shot} alt="Screenshot that will be attached" className="max-h-40 w-full rounded border border-line object-contain" />
                  : <p className="m-0 text-muted">The failure screenshot will be attached.</p>
              )}
              <Button variant="primary" size="small" data-testid="jira-send-btn" disabled={busy || !summary.trim()} onClick={() => void send()}>
                {busy ? 'Sending…' : 'Send to Jira'}
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
