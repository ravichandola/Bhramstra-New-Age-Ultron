import { useState, type FormEvent } from 'react';
import type { ScreenProps } from '../App';
import { deleteWorkspace, saveSettings, settings, type Settings } from '../api';
import { REGION } from '../supabase';
import { message, useLoad } from '../useLoad';

const REGION_NAMES: Record<string, string> = {
  'ap-northeast-1': 'Tokyo, Japan',
  'ap-south-1': 'Mumbai, India',
  'ap-southeast-1': 'Singapore',
  'eu-central-1': 'Frankfurt, Germany',
  'eu-west-1': 'Ireland',
  'eu-west-2': 'London, UK',
  'us-east-1': 'North Virginia, USA',
  'us-west-1': 'North California, USA',
};

const KEEP: Array<{ key: 'keep_run_days' | 'keep_recording_days' | 'keep_log_days'; label: string; detail: string }> = [
  { key: 'keep_run_days', label: 'Regression run results', detail: 'Pass and fail history, screenshots and logs from each run.' },
  { key: 'keep_recording_days', label: 'Recordings attached to test cases', detail: 'Removed from the server for test cases that were not authorized. Authorized ones keep theirs, because regression runs replay it.' },
  { key: 'keep_log_days', label: 'Activity log', detail: 'Who did what. Many audits ask for at least one year.' },
];

export function Data({ workspace, me, reloadWorkspaces }: ScreenProps) {
  const isOwner = workspace.role === 'owner';
  const loaded = useLoad(() => settings(workspace.id), [workspace.id]);
  const [keepNote, setKeepNote] = useState<{ text: string; error?: boolean } | null>(null);
  const [confirm, setConfirm] = useState('');
  const [delNote, setDelNote] = useState<string | null>(null);
  const matches = confirm.trim() === workspace.name;

  const setKeep = async (key: keyof Settings, value: number) => {
    try {
      loaded.setData(await saveSettings(workspace.id, { [key]: value }));
      setKeepNote({ text: 'Saved.' });
    } catch (err) {
      setKeepNote({ text: message(err), error: true });
    }
  };

  const remove = async (e: FormEvent) => {
    e.preventDefault();
    if (!matches) return setDelNote(`Type the workspace name exactly: ${workspace.name}`);
    try {
      await deleteWorkspace(workspace.id, confirm.trim());
      await reloadWorkspaces();
    } catch (err) {
      setDelNote(message(err));
    }
  };

  return (
    <>
      <div>
        <h1>Data and region</h1>
        <p className="lead">Where {workspace.name}’s shared data lives, and how long it is kept.</p>
      </div>

      <section className="card" aria-labelledby="h-region" style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 20 }}>
        <div style={{ flex: '1 1 320px' }}>
          <h2 id="h-region">{REGION ? `Stored in ${REGION_NAMES[REGION] ?? REGION}` : 'Region not shown'}</h2>
          <p className="note" style={{ lineHeight: 1.55 }}>
            {REGION
              ? <>Shared test cases, suites, run results and attached recordings are stored in the <b style={{ color: 'var(--text)' }}>{REGION}</b> region. The region is fixed when the Supabase project is created and cannot be moved.</>
              : 'Add WXT_SUPABASE_REGION to .env (for example ap-northeast-1) to show it here.'}
          </p>
        </div>
      </section>

      <section className="card dashed" aria-labelledby="h-local">
        <h2 id="h-local" style={{ fontSize: 15 }}>What never leaves a tester’s computer</h2>
        <p className="note" style={{ lineHeight: 1.6 }}>Recordings that were not submitted, drafts, AI keys and saved logins for test sites stay in the extension. The server only gets what someone submits for review.</p>
      </section>

      <section className="card" aria-labelledby="h-keep">
        <h2 id="h-keep">How long to keep things</h2>
        {loaded.error && <p className="note error">{loaded.error}</p>}
        {loaded.data && KEEP.map((k) => (
          <div key={k.key} className="line-item">
            <span><b><label htmlFor={k.key}>{k.label}</label></b><small className="muted">{k.detail}</small></span>
            <select id={k.key} className="select" value={loaded.data![k.key]} onChange={(e) => void setKeep(k.key, Number(e.target.value))}>
              <option value={30}>30 days</option>
              <option value={90}>90 days</option>
              <option value={365}>1 year</option>
              <option value={0}>Keep forever</option>
            </select>
          </div>
        ))}
        {keepNote && <p className={`note ${keepNote.error ? 'error' : 'ok'}`} role="status">{keepNote.text}</p>}
      </section>

      <section className="card danger" aria-labelledby="h-danger">
        <h2 id="h-danger" style={{ color: 'var(--danger)' }}>Delete this workspace</h2>
        {isOwner ? (
          <>
            <p className="note" style={{ color: 'var(--soft)', lineHeight: 1.55 }}>
              Removes all {workspace.memberCount} {workspace.memberCount === 1 ? 'member' : 'members'} and everything shared in it. Recordings on people’s own computers stay. This cannot be undone.
            </p>
            <form className="row" onSubmit={(e) => void remove(e)}>
              <div className="field" style={{ flex: '1 1 260px' }}>
                <label htmlFor="confirm">Type <b>{workspace.name}</b> to confirm</label>
                <input id="confirm" className="input" autoComplete="off" value={confirm} onChange={(e) => { setConfirm(e.target.value); setDelNote(null); }} />
              </div>
              <button type="submit" className="btn danger" aria-disabled={!matches}>Delete workspace</button>
            </form>
            {delNote && <p className="note error" role="alert">{delNote}</p>}
          </>
        ) : (
          <p className="note">Only the owner can delete the workspace. You are signed in as {me.email}.</p>
        )}
      </section>
    </>
  );
}
