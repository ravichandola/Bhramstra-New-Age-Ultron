import { useMemo, useState } from 'react';
import type { ScreenProps } from '../App';
import { fileText, people, scanReports, when } from '../api';
import { message, useLoad } from '../useLoad';

const STATUS: Record<string, string> = { completed: 'Finished', partial: 'Partly finished' };

/** Scans the team shared from the extension. The HTML report opens in a sandboxed frame, so nothing in it can run. */
export function Scans({ workspace }: ScreenProps) {
  const scans = useLoad(() => scanReports(workspace.id, 100), [workspace.id]);
  const team = useLoad(() => people(workspace.id), [workspace.id]);
  const names = useMemo(() => new Map((team.data ?? []).map((p) => [p.userId, p.name])), [team.data]);
  const [open, setOpen] = useState<{ id: string; html: string } | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const show = async (id: string, path: string) => {
    setNote(null);
    if (open?.id === id) {
      setOpen(null);
      return;
    }
    try {
      setOpen({ id, html: await fileText(path) });
    } catch (err) {
      setNote(message(err));
    }
  };

  return (
    <>
      <div>
        <h1>Scans</h1>
        <p className="lead">Site scans the team ran in the extension. Each one is shared when it finishes, with its full report.</p>
      </div>
      {note && <p className="note error" role="alert">{note}</p>}
      {scans.error && <p className="note error">{scans.error}</p>}
      {scans.data?.length === 0 && (
        <section className="card"><p className="note">No scans yet. A scan run while this workspace is open in the extension appears here when it finishes.</p></section>
      )}
      {scans.data?.map((scan) => (
        <section key={scan.id} className="card" data-testid="scan-row">
          <div className="head">
            <span>
              <b>{scan.origin || scan.target}</b>
              <small className="muted"> · {scan.mode === 'deep' ? 'Deep scan' : 'Quick scan'} · {when(scan.finishedAt)} · {scan.sharedBy ? names.get(scan.sharedBy) ?? 'Former member' : 'Unknown'}</small>
            </span>
            <span className={`pill ${scan.failedChecks || scan.issues ? 'error' : 'ok'}`}>
              {STATUS[scan.status] ?? scan.status} · {scan.issues} {scan.issues === 1 ? 'issue' : 'issues'}
            </span>
          </div>
          {scan.htmlPath && (
            <button type="button" className="link" aria-expanded={open?.id === scan.id} onClick={() => void show(scan.id, scan.htmlPath!)}>
              {open?.id === scan.id ? 'Hide report' : 'Open report'}
            </button>
          )}
          {open?.id === scan.id && (
            <iframe
              title={`Scan report for ${scan.origin}`}
              data-testid="scan-report"
              sandbox=""
              srcDoc={open.html}
              style={{ width: '100%', height: 600, border: '1px solid var(--line, #ddd)', borderRadius: 8 }}
            />
          )}
        </section>
      ))}
    </>
  );
}
