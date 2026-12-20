import { useFeedback } from '../../shared/feedback';
import { Button, Card, Field, Input, Note, Pill } from '@bhramastra/ui';
import { KeyRound, Plus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { ScreenProps } from '../../application/screen';
import { useServices } from '../../application/services';
import { when } from '../../domain/time';
import { Drawer } from '../../shared/drawer';
import { CARD, CARDS, LoadError, Loading, PageHead, ROW } from '../../shared/layout';
import { message, useLoad } from '../../shared/useLoad';

/** Tokens that let a CI job pull the workspace's suites with their approved test cases. */
export function CiTokensPage({ workspace }: ScreenProps) {
  const { ciTokens, config } = useServices();
  const tokens = useLoad(() => ciTokens.list(workspace.id), [workspace.id]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; error?: boolean }>({ text: '' });
  const [fresh, setFresh] = useState<{ name: string; token: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [adding, setAdding] = useState(false);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setNote({ text: '' });
    try {
      const made = await ciTokens.create(workspace.id, name.trim());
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

  const { confirm } = useFeedback();
  const revoke = async (id: string, label: string) => {
    if (!(await confirm({ title: `Revoke ${label}?`, text: 'CI jobs that use it stop working at once.', confirm: 'Revoke token', kind: 'danger' }))) return;
    setBusy(true);
    try {
      await ciTokens.revoke(workspace.id, id);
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

  /** The token is shown once, so closing the drawer by accident must not lose it. */
  const close = async () => {
    if (fresh && !copied && !(await confirm({ title: 'Close without copying?', text: 'The token is not shown again.', confirm: 'Close anyway' }))) return;
    setFresh(null);
    setAdding(false);
  };
  const banner = note.text && <Note tone={note.error ? 'error' : 'info'} live="polite" data-testid="ci-note">{note.text}</Note>;

  const endpoint = config.ciSuitesUrl ?? 'https://<project-ref>.supabase.co/functions/v1/ci-suites';

  return (
    <>
      <PageHead
        title="CI tokens"
        lead={
          <>
            A CI token lets a build pull this workspace's suites with their approved test cases. Store it as a secret in your CI
            and revoke it when the job no longer needs it.
          </>
        }
      >
        <Button variant="primary" onClick={() => { setNote({ text: '' }); setAdding(true); }}>
          <Plus size={15} aria-hidden="true" />
          New token
        </Button>
      </PageHead>

      {!adding && banner}
      {tokens.error && <LoadError what="the CI tokens" error={tokens.error} stale={tokens.stale} onRetry={() => void tokens.reload()} />}
      {!tokens.data && !tokens.error && <Loading>Loading CI tokens…</Loading>}
      {tokens.data?.length === 0 && (
        <Card as="section"><Note>No CI tokens yet.</Note></Card>
      )}
      <div className={CARDS}>
        {tokens.data?.map((t) => (
          <section key={t.id} data-testid="ci-row" className={CARD}>
            <span className="flex w-full items-center justify-between gap-2">
              <span className="dialog-icon"><KeyRound size={19} aria-hidden="true" /></span>
              <Pill tone={t.revokedAt ? 'danger' : 'success'}>{t.revokedAt ? `Revoked ${when(t.revokedAt)}` : 'Active'}</Pill>
            </span>
            <b className="mt-2 max-w-full truncate text-[14.5px]">{t.name}</b>
            <span className="font-mono text-[12px] text-muted">{t.hint}…</span>
            <span className="text-[12px] text-muted">Created {when(t.createdAt)}{t.createdBy ? ` by ${t.createdBy}` : ''} · last used {t.lastUsedAt ? when(t.lastUsedAt) : 'never'}</span>
            {!t.revokedAt && <Button size="small" className="mt-3 w-full" disabled={busy} onClick={() => void revoke(t.id, t.name)}>Revoke</Button>}
          </section>
        ))}
      </div>

      {adding && (
        <Drawer title="Create a token" lead={workspace.name} onClose={() => void close()}>
          {fresh ? (
            <div className="flex flex-col gap-3" data-testid="ci-fresh">
              <Note>Copy the token for {fresh.name} now. It is not shown again; only a fingerprint of it is kept.</Note>
              <Input readOnly aria-label="New CI token" value={fresh.token} onFocus={(e) => e.currentTarget.select()} className="font-mono" />
              <pre className="m-0 whitespace-pre-wrap font-mono text-[12.5px] text-muted [overflow-wrap:anywhere]">{`curl -H "Authorization: Bearer $BHRAMASTRA_CI_TOKEN" ${endpoint}`}</pre>
              <div className={ROW}>
                <Button variant="primary" onClick={() => void copy()}>{copied ? 'Copied' : 'Copy token'}</Button>
                <Button onClick={() => void close()}>Done</Button>
              </div>
            </div>
          ) : (
            <form className="flex flex-col gap-4" onSubmit={(e) => void create(e)} aria-label="Create a CI token">
              <Field label="Token name" id="ci-name">
                <Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="GitHub Actions nightly" />
              </Field>
              <Button type="submit" variant="primary" disabled={busy || !name.trim()}>Create token</Button>
            </form>
          )}
          {banner}
        </Drawer>
      )}
    </>
  );
}
