import { Button, Card, Field, Input, Note, Pill } from '@bhramastra/ui';
import { useState, type FormEvent } from 'react';
import type { ScreenProps } from '../../application/screen';
import { useServices } from '../../application/services';
import { when } from '../../domain/time';
import { HEAD, LinkButton, PageHead, ROW } from '../../shared/layout';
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

  const revoke = async (id: string, label: string) => {
    if (!window.confirm(`Revoke ${label}? CI jobs that use it stop working at once.`)) return;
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
      />

      <Card as="form" onSubmit={(e) => void create(e)} aria-label="Create a CI token">
        <div className={ROW}>
          <Field label="Token name" id="ci-name" className="flex-[3_1_260px]">
            <Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="GitHub Actions nightly" />
          </Field>
          <Button type="submit" variant="primary" disabled={busy || !name.trim()}>Create token</Button>
        </div>
        <Note tone={note.error ? 'error' : 'info'} live="polite" data-testid="ci-note">{note.text}</Note>
        {fresh && (
          <div className="flex flex-col gap-2.5" data-testid="ci-fresh">
            <Note>Copy the token for {fresh.name} now. It is not shown again; only a fingerprint of it is kept.</Note>
            <Input readOnly aria-label="New CI token" value={fresh.token} onFocus={(e) => e.currentTarget.select()} className="font-mono" />
            <pre className="m-0 whitespace-pre-wrap font-mono text-[12.5px] text-muted">{`curl -H "Authorization: Bearer $BHRAMASTRA_CI_TOKEN" ${endpoint}`}</pre>
            <div className={ROW}>
              <Button size="small" onClick={() => void copy()}>{copied ? 'Copied' : 'Copy token'}</Button>
              <LinkButton onClick={() => setFresh(null)}>Done</LinkButton>
            </div>
          </div>
        )}
      </Card>

      {tokens.error && <Note tone="error">{tokens.error}</Note>}
      {tokens.data?.length === 0 && (
        <Card as="section"><Note>No CI tokens yet.</Note></Card>
      )}
      {tokens.data?.map((t) => (
        <Card as="section" key={t.id} data-testid="ci-row">
          <div className={HEAD}>
            <span>
              <b className="font-semibold">{t.name}</b>
              <small className="text-[12.5px] text-muted"> · {t.hint}… · created {when(t.createdAt)}{t.createdBy ? ` by ${t.createdBy}` : ''} · last used {t.lastUsedAt ? when(t.lastUsedAt) : 'never'}</small>
            </span>
            {t.revokedAt
              ? <Pill tone="danger">Revoked {when(t.revokedAt)}</Pill>
              : <Button size="small" disabled={busy} onClick={() => void revoke(t.id, t.name)}>Revoke</Button>}
          </div>
        </Card>
      ))}
    </>
  );
}
