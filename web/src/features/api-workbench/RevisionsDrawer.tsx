import { Badge, Button, Note } from '@bhramastra/ui';
import { useCallback, useEffect, useState } from 'react';
import { useServices } from '../../application/services';
import type { RevisionSummary } from '../../domain/savedRequests';
import { Drawer } from '../../shared/drawer';
import { message } from '../../shared/useLoad';
import { requestActivityHref } from '../../shared/workbenchActivityLink';

const PAGE = 50;
const kib = (bytes: number) => `${Math.max(1, Math.round(bytes / 1024))} KiB`;
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** Every saved revision of one request, newest first, each one restorable into the editor. */
export function RevisionsDrawer({ workspaceId, requestId, headRevision, dirty, canViewActivity, onRestore, onClose }: {
  workspaceId: string;
  requestId: string;
  headRevision: number;
  /** The editor holds unsaved changes that restoring would replace. */
  dirty: boolean;
  canViewActivity: boolean;
  onRestore: (revision: number) => Promise<boolean>;
  onClose: () => void;
}) {
  const { savedRequests } = useServices();
  const [items, setItems] = useState<RevisionSummary[]>([]);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [restoring, setRestoring] = useState<number | null>(null);

  const load = useCallback(async (before?: number) => {
    setLoading(true);
    setError(null);
    try {
      const page = await savedRequests.revisions(workspaceId, requestId, before);
      setItems((current) => (before === undefined ? page : [...current, ...page]));
      setMore(page.length === PAGE);
    } catch (e) {
      setError(message(e));
    } finally {
      setLoading(false);
    }
  }, [savedRequests, workspaceId, requestId]);

  useEffect(() => { void load(); }, [load]);

  async function restore(revision: number) {
    setRestoring(revision);
    const loaded = await onRestore(revision);
    setRestoring(null);
    if (loaded) onClose();
  }

  const oldest = items.at(-1)?.revision;

  return (
    <Drawer title="Revision history" onClose={onClose} footer={<div className="flex justify-end"><Button onClick={onClose}>Close</Button></div>}>
      <div className="flex flex-col gap-3">
        {dirty && <Note>Restoring replaces the changes you have not saved.</Note>}
        {error && <Note tone="error" live="assertive">{error}</Note>}
        {!error && !loading && items.length === 0 && <p className="m-0 text-[13px] text-muted">No revisions yet.</p>}
        <ol className="m-0 flex list-none flex-col gap-2 p-0" aria-label="Revisions">
          {items.map((item) => (
            <li key={item.revision} className="flex items-center gap-3 rounded-xl border border-line px-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-[13.5px] font-semibold text-text">
                  Revision {item.revision}
                  {item.revision === headRevision && <Badge size="small" tone="success">Current</Badge>}
                </div>
                <div className="text-[12.5px] text-muted">
                  {item.createdByName ?? 'Someone who left'} · {when(item.createdAt)} · {kib(item.bytes)}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-3">
                {canViewActivity && (
                  <a href={requestActivityHref({ workspaceId, requestId, revision: item.revision })}
                    aria-label={`Activity for revision ${item.revision}`}
                    className="text-[12px] text-accent-text underline hover:text-text">Activity</a>
                )}
                {item.revision !== headRevision && (
                  <Button size="small" disabled={restoring !== null} onClick={() => void restore(item.revision)} aria-label={`Restore revision ${item.revision}`}>
                    {restoring === item.revision ? 'Loading…' : 'Restore'}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ol>
        {loading && <p className="m-0 text-[13px] text-muted">Loading…</p>}
        {more && !loading && oldest !== undefined && <Button onClick={() => void load(oldest)}>Show older revisions</Button>}
        {canViewActivity && (
          <p className="m-0 pt-2 text-[12px] text-muted">
            <a href={requestActivityHref({ workspaceId, requestId })} className="text-accent-text underline hover:text-text">View request activity</a>
          </p>
        )}
      </div>
    </Drawer>
  );
}
