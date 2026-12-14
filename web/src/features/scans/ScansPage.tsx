import { Card, Note, Pill } from '@bhramastra/ui';
import { useMemo, useState } from 'react';
import type { ScreenProps } from '../../application/screen';
import { useServices } from '../../application/services';
import { when } from '../../domain/time';
import { HEAD, LinkButton, PageHead } from '../../shared/layout';
import { message, useLoad } from '../../shared/useLoad';

const STATUS: Record<string, string> = { completed: 'Finished', partial: 'Partly finished' };

/** Scans the team shared from the extension. The HTML report opens in a sandboxed frame, so nothing in it can run. */
export function ScansPage({ workspace }: ScreenProps) {
  const { reports, members } = useServices();
  const scans = useLoad(() => reports.scans(workspace.id, 100), [workspace.id]);
  const team = useLoad(() => members.list(workspace.id), [workspace.id]);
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
      setOpen({ id, html: await reports.fileText(path) });
    } catch (err) {
      setNote(message(err));
    }
  };

  return (
    <>
      <PageHead
        title="Scans"
        lead="Site scans the team ran in the extension. Each one is shared when it finishes, with its full report."
      />
      {note && <Note tone="error" live="assertive">{note}</Note>}
      {scans.error && <Note tone="error">{scans.error}</Note>}
      {scans.data?.length === 0 && (
        <Card as="section"><Note>No scans yet. A scan run while this workspace is open in the extension appears here when it finishes.</Note></Card>
      )}
      {scans.data?.map((scan) => (
        <Card as="section" key={scan.id} data-testid="scan-row">
          <div className={HEAD}>
            <span>
              <b className="font-semibold">{scan.origin || scan.target}</b>
              <small className="text-[12.5px] text-muted"> · {scan.mode === 'deep' ? 'Deep scan' : 'Quick scan'} · {when(scan.finishedAt)} · {scan.sharedBy ? names.get(scan.sharedBy) ?? 'Former member' : 'Unknown'}</small>
            </span>
            <Pill tone={scan.failedChecks || scan.issues ? 'danger' : 'success'}>
              {STATUS[scan.status] ?? scan.status} · {scan.issues} {scan.issues === 1 ? 'issue' : 'issues'}
            </Pill>
          </div>
          {scan.htmlPath && (
            <LinkButton className="self-start" aria-expanded={open?.id === scan.id} onClick={() => void show(scan.id, scan.htmlPath!)}>
              {open?.id === scan.id ? 'Hide report' : 'Open report'}
            </LinkButton>
          )}
          {open?.id === scan.id && (
            <iframe
              title={`Scan report for ${scan.origin}`}
              data-testid="scan-report"
              sandbox=""
              srcDoc={open.html}
              className="h-[600px] w-full rounded-lg border border-line"
            />
          )}
        </Card>
      ))}
    </>
  );
}
