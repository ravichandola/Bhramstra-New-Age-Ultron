import type { EnvironmentKind, EnvironmentRunner, EnvironmentValue } from '@bhramastra/api-contracts';
import { Badge, Button, Note } from '@bhramastra/ui';
import { Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { EnvironmentSaveInput, EnvironmentSaveOutcome, EnvironmentSummary, OpenedEnvironment } from '../../domain/environments';
import { message } from '../../shared/useLoad';

const KINDS: EnvironmentKind[] = ['local', 'development', 'test', 'staging', 'production'];
const RUNNERS: Array<{ id: EnvironmentRunner; label: string }> = [
  { id: 'browser', label: 'Browser (extension)' },
  { id: 'companion', label: 'Companion (computer)' },
  { id: 'cloud', label: 'Cloud gateway' },
];

interface EditorState {
  id: string | null;
  revision: number | null;
  name: string;
  kind: EnvironmentKind;
  disposable: boolean;
  runner: EnvironmentRunner;
  allowedHostsText: string;
  values: EnvironmentValue[];
  hasSavedAuthProfiles: boolean;
}

const fromOpened = (env: OpenedEnvironment): EditorState => ({
  id: env.id,
  revision: env.headRevision,
  name: env.name,
  kind: env.kind,
  disposable: env.disposable,
  runner: env.runner,
  allowedHostsText: env.allowedHosts.join('\n'),
  values: env.values.map((v) => ({ ...v, value: typeof v.value === 'string' ? v.value : { ...v.value } })),
  hasSavedAuthProfiles: Object.keys(env.authProfiles ?? {}).length > 0,
});

const emptyEditor = (): EditorState => ({
  id: null,
  revision: null,
  name: '',
  kind: 'development',
  disposable: false,
  runner: 'browser',
  allowedHostsText: '',
  values: [{ key: 'baseUrl', value: '', enabled: true }],
  hasSavedAuthProfiles: false,
});

/** Admin-aware editor for shared workspace environments and allowed hosts (WB-ENV-01, WB-ADM-01). */
export function SharedEnvironmentsSection({
  list,
  activeId,
  canManageHosts,
  canManageAuthProfiles = canManageHosts,
  loading,
  onSelect,
  onLoad,
  onSave,
  onDelete,
}: {
  list: EnvironmentSummary[];
  activeId: string | null;
  canManageHosts: boolean;
  canManageAuthProfiles?: boolean;
  loading: boolean;
  onSelect: (id: string | null) => void;
  onLoad: (id: string) => Promise<OpenedEnvironment>;
  onSave: (input: EnvironmentSaveInput) => Promise<EnvironmentSaveOutcome>;
  onDelete: (id: string) => Promise<void>;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(activeId ?? list[0]?.id ?? null);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [conflict, setConflict] = useState<OpenedEnvironment | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedId) return;
    let cancelled = false;
    setError(null);
    setConflict(null);
    setNotice(null);
    void onLoad(selectedId)
      .then((env) => { if (!cancelled) setEditor(fromOpened(env)); })
      .catch((err) => { if (!cancelled) setError(message(err)); });
    return () => { cancelled = true; };
  }, [selectedId, onLoad]);

  const handleSave = async (expectedRevisionOverride?: number) => {
    if (!editor) return;
    const name = editor.name.trim();
    if (!name) return setError('Enter an environment name.');
    const allowedHosts = editor.allowedHostsText
      .split(/[\n,]+/)
      .map((h) => h.trim())
      .filter(Boolean);
    const values = editor.values
      .filter((v) => v.key.trim() !== '')
      .map((v) => ({ ...v, key: v.key.trim() }));
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const outcome = await onSave({
        id: editor.id,
        name,
        kind: editor.kind,
        disposable: editor.disposable,
        runner: editor.runner,
        allowedHosts,
        values,
        expectedRevision: expectedRevisionOverride ?? editor.revision ?? undefined,
      });
      if (outcome.status === 'conflict') {
        setConflict(outcome.head);
        setNotice(null);
        return;
      }
      setConflict(null);
      setEditor(fromOpened(outcome.environment));
      setSelectedId(outcome.environment.id);
      setNotice(outcome.status === 'unchanged' ? 'No changes to save.' : `Saved revision ${outcome.environment.headRevision}.`);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  const hostRestricted = editor !== null && (editor.runner !== 'browser' || editor.allowedHostsText.trim().length > 0);
  const profilesRestricted = !canManageAuthProfiles && editor?.hasSavedAuthProfiles;
  const canDeleteCurrent = (canManageHosts || !hostRestricted) && !profilesRestricted;

  const handleDelete = async () => {
    if (!editor?.id || !canDeleteCurrent) return;
    setBusy(true);
    setError(null);
    try {
      await onDelete(editor.id);
      setEditor(null);
      setSelectedId(null);
      setConflict(null);
      setNotice('Environment deleted.');
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid min-h-[24rem] grid-cols-1 sm:grid-cols-[13.5rem_minmax(0,1fr)]">
      <div className="flex flex-col gap-2 border-b border-wb-line bg-wb-obsidian/55 p-3 sm:border-b-0 sm:border-r">
        <Button
          size="small"
          onClick={() => {
            setSelectedId(null);
            setConflict(null);
            setError(null);
            setNotice(null);
            setEditor(emptyEditor());
          }}
        >
          <Plus size={13} aria-hidden="true" />
          New shared env
        </Button>

        {loading && list.length === 0 ? (
          <p className="m-0 py-6 text-center text-[12px] text-wb-dim">Loading…</p>
        ) : list.length === 0 ? (
          <p className="m-0 py-6 text-center text-[12px] text-wb-dim">No shared environments yet.</p>
        ) : (
          <div className="flex flex-col gap-1">
            {list.map((env) => {
              const selected = editor?.id === env.id;
              return (
                <button
                  key={env.id}
                  type="button"
                  onClick={() => setSelectedId(env.id)}
                  className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left text-[12px] transition ${
                    selected
                      ? 'border-wb-line-strong bg-wb-elevated text-wb-text'
                      : 'border-transparent bg-transparent text-wb-muted hover:bg-wb-elevated/60 hover:text-wb-text'
                  }`}
                >
                  <span className="min-w-0 truncate">{env.name}</span>
                  {env.kind === 'production' && <Badge size="small">PROD</Badge>}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="flex min-w-0 flex-col gap-3 p-4">
        {!editor ? (
          <p className="m-0 py-10 text-center text-[12.5px] text-wb-dim">
            Select a shared environment or create a new one for the workspace.
          </p>
        ) : (
          <>
            {conflict && (
              <div role="alert" className="flex flex-col gap-2 rounded-xl border border-wb-method-post/30 bg-wb-method-post/10 p-3 text-[12px] text-wb-text">
                <p className="m-0">
                  {conflict.createdByName ?? 'Someone'} saved revision {conflict.headRevision} first. Review their changes before overwriting.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button size="small" variant="ghost" onClick={() => { setEditor(fromOpened(conflict)); setConflict(null); }}>
                    Load their version
                  </Button>
                  <Button size="small" disabled={busy} onClick={() => void handleSave(conflict.headRevision)}>
                    Save mine as next revision
                  </Button>
                </div>
              </div>
            )}
            {error && <p role="alert" className="m-0 rounded-lg border border-wb-method-delete/30 bg-wb-method-delete/10 px-3 py-1.5 text-[12px] text-wb-method-delete">{error}</p>}
            {notice && <p role="status" className="m-0 rounded-lg border border-wb-method-get/30 bg-wb-method-get/10 px-3 py-1.5 text-[12px] text-wb-method-get">{notice}</p>}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-[11.5px] text-wb-muted">
                <span>Environment name</span>
                <input
                  type="text"
                  value={editor.name}
                  onChange={(e) => setEditor({ ...editor, name: e.target.value })}
                  placeholder="Staging"
                  className="rounded-lg border border-wb-line bg-wb-obsidian/70 px-2.5 py-1.5 text-[12.5px] text-wb-text outline-none focus:border-wb-accent/55"
                />
              </label>
              <label className="flex flex-col gap-1 text-[11.5px] text-wb-muted">
                <span>Kind</span>
                <select
                  value={editor.kind}
                  onChange={(e) => setEditor({ ...editor, kind: e.target.value as EnvironmentKind })}
                  className="rounded-lg border border-wb-line bg-wb-obsidian/70 px-2.5 py-1.5 text-[12.5px] text-wb-text outline-none focus:border-wb-accent/55"
                >
                  {KINDS.map((k) => <option key={k} value={k} className="bg-wb-panel">{k}</option>)}
                </select>
              </label>
            </div>

            <label className="flex items-center gap-2 text-[12px] text-wb-muted">
              <input
                type="checkbox"
                checked={editor.disposable}
                onChange={(e) => setEditor({ ...editor, disposable: e.target.checked })}
              />
              <span>Disposable test environment (safe to reset or seed)</span>
            </label>

            <div className="flex flex-col gap-2 rounded-xl border border-wb-line bg-wb-obsidian/55 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-wb-dim">Allowed hosts & runner</span>
                {!canManageHosts && <Badge size="small">Admin only</Badge>}
              </div>
              <label className="flex flex-col gap-1 text-[11.5px] text-wb-muted">
                <span>Runner</span>
                <select
                  aria-label="Environment runner"
                  disabled={!canManageHosts}
                  title={!canManageHosts ? 'Only workspace owners and admins can change the runner.' : undefined}
                  value={editor.runner}
                  onChange={(e) => setEditor({ ...editor, runner: e.target.value as EnvironmentRunner })}
                  className="rounded-lg border border-wb-line bg-wb-panel px-2.5 py-1.5 text-[12px] text-wb-text outline-none disabled:opacity-60"
                >
                  {RUNNERS.map((r) => <option key={r.id} value={r.id} className="bg-wb-panel">{r.label}</option>)}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-[11.5px] text-wb-muted">
                <span>Allowed hosts (one per line; exact host or *.domain, no bare *)</span>
                <textarea
                  aria-label="Allowed hosts"
                  rows={3}
                  disabled={!canManageHosts}
                  title={!canManageHosts ? 'Only workspace owners and admins can change allowed hosts.' : undefined}
                  value={editor.allowedHostsText}
                  onChange={(e) => setEditor({ ...editor, allowedHostsText: e.target.value })}
                  placeholder={'api.staging.example.com\n*.internal.example.com'}
                  className="rounded-lg border border-wb-line bg-wb-panel px-2.5 py-1.5 font-mono text-[12px] text-wb-text outline-none disabled:opacity-60"
                />
              </label>
              {!canManageHosts && (
                <Note>Only workspace owners and admins can edit the runner and allowed hosts.</Note>
              )}
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-wb-dim">Variables (plain or secret slot)</span>
                <Button
                  size="small"
                  variant="ghost"
                  onClick={() => setEditor({ ...editor, values: [...editor.values, { key: '', value: '', enabled: true }] })}
                >
                  <Plus size={12} aria-hidden="true" />
                  Add variable
                </Button>
              </div>
              {editor.values.map((row, idx) => {
                const isSecretSlot = typeof row.value !== 'string';
                return (
                  <div key={idx} className="flex flex-wrap items-center gap-1.5">
                    <input
                      type="checkbox"
                      aria-label={`Enable shared variable ${idx + 1}`}
                      checked={row.enabled}
                      onChange={(e) => setEditor({
                        ...editor,
                        values: editor.values.map((v, i) => (i === idx ? { ...v, enabled: e.target.checked } : v)),
                      })}
                    />
                    <input
                      type="text"
                      aria-label={`Shared variable ${idx + 1} name`}
                      value={row.key}
                      placeholder="baseUrl"
                      onChange={(e) => setEditor({
                        ...editor,
                        values: editor.values.map((v, i) => (i === idx ? { ...v, key: e.target.value } : v)),
                      })}
                      className="w-36 rounded-lg border border-wb-line bg-wb-obsidian/70 px-2 py-1 font-mono text-[12px] text-wb-text outline-none"
                    />
                    <select
                      aria-label={`Shared variable ${idx + 1} kind`}
                      value={isSecretSlot ? 'secret' : 'plain'}
                      onChange={(e) => setEditor({
                        ...editor,
                        values: editor.values.map((v, i) => (
                          i === idx ? { ...v, value: e.target.value === 'secret' ? { secret: 'token' } : '' } : v
                        )),
                      })}
                      className="rounded-lg border border-wb-line bg-wb-obsidian/70 px-2 py-1 text-[11.5px] text-wb-muted outline-none"
                    >
                      <option value="plain" className="bg-wb-panel">Value</option>
                      <option value="secret" className="bg-wb-panel">Secret ref</option>
                    </select>
                    <input
                      type="text"
                      aria-label={`Shared variable ${idx + 1} value`}
                      value={typeof row.value === 'string' ? row.value : row.value.secret}
                      placeholder={isSecretSlot ? 'secret_name' : 'https://api.example.com'}
                      onChange={(e) => setEditor({
                        ...editor,
                        values: editor.values.map((v, i) => (
                          i === idx ? { ...v, value: isSecretSlot ? { secret: e.target.value } : e.target.value } : v
                        )),
                      })}
                      className="min-w-0 flex-1 rounded-lg border border-wb-line bg-wb-obsidian/70 px-2 py-1 font-mono text-[12px] text-wb-text outline-none"
                    />
                    <button
                      type="button"
                      aria-label={`Remove shared variable ${idx + 1}`}
                      onClick={() => setEditor({ ...editor, values: editor.values.filter((_, i) => i !== idx) })}
                      className="flex size-7 items-center justify-center rounded border-0 bg-transparent text-wb-dim hover:text-wb-method-delete"
                    >
                      <Trash2 size={13} aria-hidden="true" />
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="mt-1 flex flex-wrap items-center justify-between gap-2 border-t border-wb-line pt-3">
              <div className="flex items-center gap-2">
                {editor.id && (
                  <Button
                    size="small"
                    variant="ghost"
                    disabled={busy || !canDeleteCurrent}
                    title={!canDeleteCurrent ? 'Only workspace owners and admins can delete an environment with host rules, runner rules, or saved auth profiles.' : undefined}
                    onClick={() => void handleDelete()}
                  >
                    Delete
                  </Button>
                )}
                {editor.id && (
                  <Button
                    size="small"
                    variant="ghost"
                    onClick={() => onSelect(editor.id === activeId ? null : editor.id)}
                  >
                    {editor.id === activeId ? 'Active' : 'Set active'}
                  </Button>
                )}
              </div>
              <Button size="small" disabled={busy} onClick={() => void handleSave()}>
                {busy ? 'Saving…' : 'Save environment'}
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
