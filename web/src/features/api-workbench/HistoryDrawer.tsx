import { Badge, Button, Note } from '@bhramastra/ui';
import { useCallback, useEffect, useState } from 'react';
import { useServices } from '../../application/services';
import { bodyOptionState, type SharedHistoryEntry } from '../../domain/apiHistory';
import { Drawer } from '../../shared/drawer';
import { useFeedback } from '../../shared/feedback';
import { message } from '../../shared/useLoad';
import { contentToDraft, draftToContent } from './draftContent';
import { cloneDraft, type Draft } from './draftRequest';
import type { RecentRunItem } from './SavedRequestsPanel';

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/**
 * Send history. Mine: what this computer sent (stays here). Shared: entries people chose to share with the workspace.
 * Only text is shown: a response body is never rendered here, and HTML is never interpreted.
 */
export function HistoryDrawer({ workspaceId, local, canDeleteAny, onOpenDraft, onClose }: {
  workspaceId: string;
  local: RecentRunItem[];
  /** Owner or admin: may delete other people's shared entries. */
  canDeleteAny: boolean;
  onOpenDraft: (draft: Draft) => void;
  onClose: () => void;
}) {
  const { history } = useServices();
  const feedback = useFeedback();
  const [tab, setTab] = useState<'mine' | 'shared'>('mine');
  const [sharing, setSharing] = useState<RecentRunItem | null>(null);
  const [entries, setEntries] = useState<SharedHistoryEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async (before?: string) => {
    if (!history) return;
    setLoading(true);
    setError(null);
    try {
      const page = await history.list(workspaceId, before);
      setEntries((current) => (before ? [...current, ...page] : page));
      setMore(page.length >= 50);
    } catch (e) {
      setError(message(e));
    } finally {
      setLoading(false);
    }
  }, [history, workspaceId]);

  useEffect(() => { if (tab === 'shared') void load(); }, [tab, load]);

  async function open(entry: SharedHistoryEntry) {
    if (!history) return;
    setBusy(entry.id);
    try {
      const opened = await history.get(workspaceId, entry.id);
      onOpenDraft(cloneDraft(contentToDraft(opened.content)));
      onClose();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(null);
    }
  }

  async function remove(entry: SharedHistoryEntry) {
    if (!history) return;
    setBusy(entry.id);
    try {
      await history.remove(workspaceId, entry.id);
      setEntries((current) => current.filter((item) => item.id !== entry.id));
      feedback.success('Removed from shared history.');
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(null);
    }
  }

  if (sharing) {
    return <ShareView workspaceId={workspaceId} item={sharing} onBack={() => setSharing(null)} onShared={() => { setSharing(null); setTab('shared'); void load(); }} onClose={onClose} />;
  }

  return (
    <Drawer title="History" onClose={onClose} footer={<div className="flex justify-end"><Button onClick={onClose}>Close</Button></div>}>
      <div className="flex flex-col gap-3">
        <div role="tablist" aria-label="History" className="grid grid-cols-2 rounded-lg border border-line p-0.5 text-[13px] font-medium">
          {(['mine', 'shared'] as const).map((id) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
              className="rounded-md border-0 bg-transparent py-1.5 text-muted aria-selected:bg-surface-2 aria-selected:text-text">
              {id === 'mine' ? 'Mine' : 'Shared'}
            </button>
          ))}
        </div>

        {tab === 'mine' && (
          <>
            <p className="m-0 text-[12.5px] text-muted">These stay on this computer until you share one.</p>
            {local.length === 0 && <p className="m-0 text-[13px] text-muted">Nothing sent yet.</p>}
            <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label="My history">
              {local.map((item) => (
                <li key={item.id} className="flex items-center gap-3 rounded-xl border border-line px-3 py-2">
                  <div className="min-w-0 flex-1 text-[13px]">
                    <div className="font-semibold text-text">{item.method} {item.status ?? ''}</div>
                    <div className="truncate font-mono text-[12px] text-muted">{item.url}</div>
                    <div className="text-[12px] text-muted">{item.time}</div>
                  </div>
                  <Button size="small" aria-label={`Open as draft ${item.method} ${item.url}`} onClick={() => { onOpenDraft(cloneDraft(item.draft)); onClose(); }}>Open</Button>
                  {history && <Button size="small" aria-label={`Share ${item.method} ${item.url}`} onClick={() => setSharing(item)}>Share…</Button>}
                </li>
              ))}
            </ul>
            {!history && <Note>Sharing history needs the team backend. Your sends stay on this computer.</Note>}
          </>
        )}

        {tab === 'shared' && (
          <>
            {!history && <Note>Shared history needs the team backend.</Note>}
            {error && <Note tone="error" live="assertive">{error}</Note>}
            {history && !error && !loading && entries.length === 0 && <p className="m-0 text-[13px] text-muted">Nobody has shared a send yet.</p>}
            <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label="Shared history">
              {entries.map((item) => (
                <li key={item.id} className="flex items-center gap-3 rounded-xl border border-line px-3 py-2">
                  <div className="min-w-0 flex-1 text-[13px]">
                    <div className="flex items-center gap-2 font-semibold text-text">
                      {item.method} {item.status ?? ''}
                      {item.bodyState === 'kept' && <Badge size="small" tone="success">Body kept</Badge>}
                      {item.bodyState === 'expired' && <Badge size="small">Body expired</Badge>}
                    </div>
                    <div className="truncate font-mono text-[12px] text-muted">{item.url}</div>
                    <div className="text-[12px] text-muted">{item.createdByName ?? 'Someone who left'} · {when(item.createdAt)}</div>
                  </div>
                  <Button size="small" disabled={busy !== null} aria-label={`Open as draft ${item.method} ${item.url}`} onClick={() => void open(item)}>Open</Button>
                  {(item.mine || canDeleteAny) && (
                    <Button size="small" disabled={busy !== null} aria-label={`Delete ${item.method} ${item.url}`} onClick={() => void remove(item)}>Delete</Button>
                  )}
                </li>
              ))}
            </ul>
            {loading && <p className="m-0 text-[13px] text-muted">Loading…</p>}
            {more && !loading && entries.length > 0 && <Button onClick={() => void load(entries.at(-1)!.createdAt)}>Show older</Button>}
          </>
        )}
      </div>
    </Drawer>
  );
}

function ShareView({ workspaceId, item, onBack, onShared, onClose }: {
  workspaceId: string;
  item: RecentRunItem;
  onBack: () => void;
  onShared: () => void;
  onClose: () => void;
}) {
  const { history } = useServices();
  const feedback = useFeedback();
  const [retentionDays, setRetentionDays] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The extension keeps bodies on this computer only, so a Console send has no body to upload yet.
  const option = bodyOptionState(retentionDays, false);

  useEffect(() => {
    void history?.settings(workspaceId).then((s) => setRetentionDays(s.retentionDays)).catch(() => undefined);
  }, [history, workspaceId]);

  async function share() {
    const built = draftToContent(item.draft);
    if ('error' in built) { setError(built.error); return; }
    setSaving(true);
    setError(null);
    try {
      await history!.share(workspaceId, { content: built.content, status: item.status ?? null, timings: {}, runner: 'browser' });
      feedback.success('Shared with the workspace.');
      onShared();
    } catch (e) {
      setError(message(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Drawer title="Share with workspace" onClose={onClose} footer={
      <div className="flex justify-end gap-2">
        <Button onClick={onBack} disabled={saving}>Back</Button>
        <Button tone="primary" onClick={() => void share()} disabled={saving}>{saving ? 'Sharing…' : 'Share with workspace'}</Button>
      </div>}>
      <div className="flex flex-col gap-3 text-[13px]">
        <div>
          <div className="font-semibold text-text">{item.method} {item.status ?? ''}</div>
          <div className="break-all font-mono text-[12px] text-muted">{item.url}</div>
        </div>
        <Note>
          Everyone in this workspace can see this request: its URL, headers, body and variable names, the status and the timings.
          Secret values are never shared, only the names of the secrets. You can delete it later.
        </Note>
        <label className="flex items-start gap-2">
          <input type="checkbox" disabled={!option.enabled} className="mt-0.5" />
          <span>Include the response body</span>
        </label>
        {option.reason && <p className="m-0 text-[12.5px] text-muted">{option.reason}</p>}
        {error && <Note tone="error" live="assertive">{error}</Note>}
      </div>
    </Drawer>
  );
}
