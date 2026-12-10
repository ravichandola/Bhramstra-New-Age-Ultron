import { useEffect, useState, type FormEvent } from 'react';
import type { ScreenProps } from '../App';
import { saveSettings, settings, type Settings } from '../api';
import { message, useLoad } from '../useLoad';

const METHODS = [
  { id: 'google', label: 'Google', detail: 'Work or personal Google accounts' },
  { id: 'microsoft', label: 'Microsoft', detail: 'Work, school or personal Microsoft accounts' },
  { id: 'github', label: 'GitHub', detail: 'Any GitHub account' },
  { id: 'email', label: 'Email and password', detail: 'People confirm their address with a 6-digit code' },
];

const CREATORS = [
  { id: 'owner', label: 'Only the owner', detail: 'The owner decides every new workspace.' },
  { id: 'admins', label: 'Owner and admins', detail: 'Recommended for most teams.' },
  { id: 'anyone', label: 'Anyone in this workspace', detail: 'Each person can start their own workspace.' },
] as const;

export function Rules({ workspace }: ScreenProps) {
  const isOwner = workspace.role === 'owner';
  const loaded = useLoad(() => settings(workspace.id), [workspace.id]);
  const [draft, setDraft] = useState<Settings | null>(null);
  const [domain, setDomain] = useState('');
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => setDraft(loaded.data), [loaded.data]);

  if (loaded.error) return <p className="note error">{loaded.error}</p>;
  if (!draft || !loaded.data) return <p className="muted">Loading rules…</p>;

  const dirty = JSON.stringify(draft) !== JSON.stringify(loaded.data);
  const change = (patch: Partial<Settings>) => {
    setDraft({ ...draft, ...patch });
    setNote(null);
  };

  const toggleMethod = (id: string) => {
    const next = draft.sign_in_methods.includes(id) ? draft.sign_in_methods.filter((m) => m !== id) : [...draft.sign_in_methods, id];
    if (next.length === 0) return setNote({ text: 'Keep at least one sign-in method on, or nobody can sign in.', error: true });
    change({ sign_in_methods: next });
  };

  const addDomain = (e: FormEvent) => {
    e.preventDefault();
    const d = domain.trim().toLowerCase().replace(/^@/, '');
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d)) return setNote({ text: 'Enter a domain like company.com, without the @.', error: true });
    if (draft.allowed_domains.includes(d)) return setNote({ text: `${d} is already on the list.`, error: true });
    change({ allowed_domains: [...draft.allowed_domains, d] });
    setDomain('');
  };

  const save = async () => {
    setSaving(true);
    try {
      const { workspace_creators, ...rest } = draft;
      const saved = await saveSettings(workspace.id, isOwner ? draft : rest);
      loaded.setData(saved);
      setNote({ text: 'Saved. The extension uses the new rules the next time someone opens it.' });
    } catch (err) {
      setNote({ text: message(err), error: true });
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="head">
        <div>
          <h1>Sign-in and review rules</h1>
          <p className="lead">These rules apply to everyone in {workspace.name}.</p>
        </div>
        <div className="row" style={{ alignItems: 'center' }}>
          {dirty && !note && <span className="small" style={{ color: 'var(--amber)' }}>Unsaved changes</span>}
          <button type="button" className="btn primary" disabled={!dirty || saving} onClick={() => void save()}>{saving ? 'Saving…' : 'Save changes'}</button>
        </div>
      </div>
      {note && <p className={`note ${note.error ? 'error' : 'ok'}`} role="status" data-testid="rules-note">{note.text}</p>}

      <section className="card" aria-labelledby="h-methods">
        <h2 id="h-methods">Sign-in methods</h2>
        <p className="note">A member whose only sign-in method is switched off loses access to this workspace until it is back on. The owner always keeps access.</p>
        {METHODS.map((m) => (
          <div key={m.id} className="line-item">
            <span><b id={`m-${m.id}`}>{m.label}</b><small className="muted">{m.detail}</small></span>
            <button type="button" role="switch" className="switch" aria-labelledby={`m-${m.id}`} aria-checked={draft.sign_in_methods.includes(m.id)} onClick={() => toggleMethod(m.id)} />
          </div>
        ))}
      </section>

      <div className="grid2">
        <section className="card" aria-labelledby="h-domains">
          <h2 id="h-domains">Who can join</h2>
          <p className="note">{draft.allowed_domains.length ? 'Only email addresses from these domains can be invited and join.' : 'Anyone you invite can join. Add a domain to allow only your company’s addresses.'}</p>
          <div className="row" style={{ gap: 8 }}>
            {draft.allowed_domains.map((d) => (
              <span key={d} className="chip">{d}<button type="button" aria-label={`Remove ${d}`} onClick={() => change({ allowed_domains: draft.allowed_domains.filter((x) => x !== d) })}>×</button></span>
            ))}
          </div>
          <form className="row" onSubmit={addDomain} style={{ flexWrap: 'nowrap' }}>
            <label htmlFor="dom" className="sr-only">Add a domain</label>
            <input id="dom" className="input sm" style={{ flex: 1, minWidth: 0, height: 40 }} value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="company.com" />
            <button type="submit" className="btn sm" style={{ minHeight: 40 }}>Add</button>
          </form>
        </section>

        <section className="card" aria-labelledby="h-create">
          <h2 id="h-create">Who can create workspaces</h2>
          <p className="note">{isOwner ? 'A workspace is a separate team space with its own members and test cases.' : 'Only the owner can change this.'}</p>
          <div role="radiogroup" aria-labelledby="h-create" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {CREATORS.map((c) => (
              <button key={c.id} type="button" role="radio" className="radio" aria-checked={draft.workspace_creators === c.id} disabled={!isOwner} onClick={() => change({ workspace_creators: c.id })}>
                <i aria-hidden="true" />
                <span><b>{c.label}</b><small className="muted">{c.detail}</small></span>
              </button>
            ))}
          </div>
        </section>
      </div>

      <section className="card" aria-labelledby="h-review">
        <h2 id="h-review">Review rules</h2>
        <p className="note">What happens when a tester submits a test case from the extension. These take effect when shared review arrives in the extension.</p>
        <div className="line-item">
          <span><b><label htmlFor="approvals">Approvals needed</label></b><small className="muted">A test case joins the shared library after this many reviewers approve it.</small></span>
          <select id="approvals" className="select" value={draft.approvals_required} onChange={(e) => change({ approvals_required: Number(e.target.value) })}>
            <option value={0}>None, publish straight away</option>
            <option value={1}>1 reviewer</option>
            <option value={2}>2 reviewers</option>
          </select>
        </div>
        <div className="line-item">
          <span><b id="r-self">Let people approve their own test cases</b><small className="muted">Off means someone else must review it.</small></span>
          <button type="button" role="switch" className="switch" aria-labelledby="r-self" aria-checked={draft.allow_self_approval} onClick={() => change({ allow_self_approval: !draft.allow_self_approval })} />
        </div>
        <div className="line-item">
          <span><b id="r-rec">Attach the recording to submitted test cases</b><small className="muted">Reviewers can replay the steps. Recordings are never shared on their own.</small></span>
          <button type="button" role="switch" className="switch" aria-labelledby="r-rec" aria-checked={draft.attach_recording} onClick={() => change({ attach_recording: !draft.attach_recording })} />
        </div>
      </section>
    </>
  );
}
