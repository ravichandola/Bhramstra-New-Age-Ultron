import { useState, type FormEvent } from 'react';
import type { ScreenProps } from '../App';
import { ciTokens, createCiToken, revokeCiToken, when } from '../api';
import { CI_SUITES_URL } from '../supabase';
import { message, useLoad } from '../useLoad';

/** Tokens that let a CI job pull the workspace's suites with their approved test cases. */
export function CiTokens({ workspace }: ScreenProps) {
  const tokens = useLoad(() => ciTokens(workspace.id), [workspace.id]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; error?: boolean }>({ text: '' });
  const [fresh, setFresh] = useState<{ name: string; token: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setNote({ text: '' });
    try {
      const made = await createCiToken(workspace.id, name.trim());
      setFresh({ name: name.trim(), token: made.token });
      setCopied(false);
      setName('');
      await tokens.reload();
    } catch (err) {
      setNote({ text: message(err), error: true });
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (id: string, label: string) => {
    if (!window.confirm(`Revoke ${label}? CI jobs that use it stop working at once.`)) return;
    setBusy(true);
    try {
      await revokeCiToken(workspace.id, id);
      setNote({ text: `${label} revoked.` });
      await tokens.reload();
    } catch (err) {
      setNote({ text: message(err), error: true });
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (!fresh) return;
    try {
      await navigator.clipboard.writeText(fresh.token);
      setCopied(true);
    } catch {
      setNote({ text: 'Could not copy. Select the token and copy it yourself.', error: true });
    }
  };

  const endpoint = CI_SUITES_URL ?? 'https://<project-ref>.supabase.co/functions/v1/ci-suites';

  return (
    <>
      <div>
        <h1>CI tokens</h1>
        <p className="lead">
          A CI token lets a build pull this workspace's suites with their approved test cases. Store it as a secret in your CI
          and revoke it when the job no longer needs it.
        </p>
      </div>

      <form className="card" onSubmit={(e) => void create(e)} aria-label="Create a CI token">
        <div className="row">
          <div className="field" style={{ flex: '3 1 260px' }}>
            <label htmlFor="ci-name">Token name</label>
            <input id="ci-name" className="input" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="GitHub Actions nightly" />
          </div>
          <button type="submit" className="btn primary" disabled={busy || !name.trim()}>Create token</button>
        </div>
        <p className={`note ${note.error ? 'error' : ''}`} role="status" data-testid="ci-note">{note.text}</p>
        {fresh && (
          <div className="copybox" data-testid="ci-fresh">
            <p className="note">Copy the token for {fresh.name} now. It is not shown again; only a fingerprint of it is kept.</p>
            <input className="input" readOnly aria-label="New CI token" value={fresh.token} onFocus={(e) => e.currentTarget.select()} />
            <pre className="muted" style={{ whiteSpace: 'pre-wrap', fontSize: 12.5 }}>{`curl -H "Authorization: Bearer $BHRAMASTRA_CI_TOKEN" ${endpoint}`}</pre>
            <div className="row">
              <button type="button" className="btn sm" onClick={() => void copy()}>{copied ? 'Copied' : 'Copy token'}</button>
              <button type="button" className="link" onClick={() => setFresh(null)}>Done</button>
            </div>
          </div>
        )}
      </form>

      {tokens.error && <p className="note error">{tokens.error}</p>}
      {tokens.data?.length === 0 && (
        <section className="card"><p className="note">No CI tokens yet.</p></section>
      )}
      {tokens.data?.map((t) => (
        <section key={t.id} className="card" data-testid="ci-row">
          <div className="head">
            <span>
              <b>{t.name}</b>
              <small className="muted"> · {t.hint}… · created {when(t.createdAt)}{t.createdBy ? ` by ${t.createdBy}` : ''} · last used {t.lastUsedAt ? when(t.lastUsedAt) : 'never'}</small>
            </span>
            {t.revokedAt
              ? <span className="pill error">Revoked {when(t.revokedAt)}</span>
              : <button type="button" className="btn sm" disabled={busy} onClick={() => void revoke(t.id, t.name)}>Revoke</button>}
          </div>
        </section>
      ))}
    </>
  );
}
