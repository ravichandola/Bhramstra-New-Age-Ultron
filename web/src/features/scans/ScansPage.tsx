import { Button, Card, Note, Pill } from '@bhramastra/ui';
import { ScanLine } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { ScreenProps } from '../../application/screen';
import { useServices } from '../../application/services';
import { when } from '../../domain/time';
import { Drawer } from '../../shared/drawer';
import { CARD, CARDS, LoadError, Loading, PageHead } from '../../shared/layout';
import { message, useLoad } from '../../shared/useLoad';

const STATUS: Record<string, string> = { completed: 'Finished', partial: 'Partly finished' };

/** Scans the team shared from the extension. The HTML report opens in a sandboxed frame, so nothing in it can run. */
export function ScansPage({ workspace }: ScreenProps) {
  const { reports, members } = useServices();
  const scans = useLoad(() => reports.scans(workspace.id, 100), [workspace.id]);
  const team = useLoad(() => members.list(workspace.id), [workspace.id]);
  const names = useMemo(() => new Map((team.data ?? []).map((p) => [p.userId, p.name])), [team.data]);
  const [open, setOpen] = useState<{ id: string; html: string | null } | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const show = async (id: string, path: string) => {
    setNote(null);
    // The drawer opens at once; the report fills it when it arrives.
    setOpen({ id, html: null });
    try {
      const html = await reports.fileText(path);
      setOpen((now) => (now?.id === id ? { id, html } : now));
    } catch (err) {
      setOpen(null);
      setNote(message(err));
    }
  };
  const shown = scans.data?.find((s) => s.id === open?.id);

  return (
    <>
      <PageHead
        title="Scans"
        lead="Site scans the team ran in the extension. Each one is shared when it finishes, with its full report."
      />
      {note && <Note tone="error" live="assertive">{note}</Note>}
      {scans.error && <LoadError what="the scans" error={scans.error} stale={scans.stale} onRetry={() => void scans.reload()} />}
      {!scans.data && !scans.error && <Loading>Loading scans…</Loading>}
      {scans.data?.length === 0 && (
        <Card as="section"><Note>No scans yet. A scan run while this workspace is open in the extension appears here when it finishes.</Note></Card>
      )}
      <div className={CARDS}>
        {scans.data?.map((scan) => (
          <section key={scan.id} data-testid="scan-row" className={CARD}>
            <span className="flex w-full items-center justify-between gap-2">
              <span className="dialog-icon"><ScanLine size={19} aria-hidden="true" /></span>
              <Pill tone={scan.failedChecks || scan.issues ? 'danger' : 'success'}>
                {STATUS[scan.status] ?? scan.status} · {scan.issues} {scan.issues === 1 ? 'issue' : 'issues'}
              </Pill>
            </span>
            <b className="mt-2 max-w-full truncate text-[14px]">{scan.origin || scan.target}</b>
            <span className="text-[12px] text-muted">{scan.mode === 'deep' ? 'Deep scan' : 'Quick scan'} · {when(scan.finishedAt)} · {scan.sharedBy ? names.get(scan.sharedBy) ?? 'Former member' : 'Unknown'}</span>
            {scan.htmlPath && (
              <Button size="small" className="mt-3 w-full" onPointerEnter={() => void reports.fileText(scan.htmlPath!)?.catch(() => {})} onClick={() => void show(scan.id, scan.htmlPath!)}>Open report</Button>
            )}
          </section>
        ))}
      </div>

      {open && shown && (
        <Drawer wide title={shown.origin || shown.target} lead={`${shown.mode === 'deep' ? 'Deep scan' : 'Quick scan'} · ${when(shown.finishedAt)}`} onClose={() => setOpen(null)}>
          {open.html === null ? <Loading>Opening the report…</Loading> : (
            <iframe
              title={`Scan report for ${shown.origin}`}
              data-testid="scan-report"
              sandbox=""
              srcDoc={open.html}
              className="min-h-0 w-full flex-1 rounded-lg border border-line"
            />
          )}
        </Drawer>
      )}
    </>
  );
}
