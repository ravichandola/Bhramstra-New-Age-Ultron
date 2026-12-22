import { Button, Card, Field, Input, Note, Pill } from '@bhramastra/ui';
import { useState, type FormEvent } from 'react';
import { useServices } from '../../../application/services';
import { isValidProofHost, type DomainProof } from '../../../domain/hostedAdmin';
import { when } from '../../../domain/time';
import { useFeedback } from '../../../shared/feedback';
import { H2, H3, LoadError, Loading, ROW } from '../../../shared/layout';
import { message, useLoad } from '../../../shared/useLoad';

const TONE = { verified: 'success', pending: 'neutral', failed: 'danger', expired: 'danger' } as const;

function Instructions({ proof }: { proof: DomainProof }) {
  return (
    <div className="flex flex-col gap-2 text-[13px]">
      <p className="m-0">Add one of these. The gateway checks it and marks the host verified for 30 days.</p>
      <p className="m-0"><b>DNS TXT record</b> on <code className="font-mono">{proof.txtName}</code>:</p>
      <code className="font-mono text-[12.5px] [overflow-wrap:anywhere]" data-testid="proof-txt">{proof.txtValue}</code>
      <p className="m-0"><b>Or a file</b> at <code className="font-mono [overflow-wrap:anywhere]">{proof.wellKnownUrl}</code> containing:</p>
      <code className="font-mono text-[12.5px] [overflow-wrap:anywhere]">{proof.wellKnownBody}</code>
    </div>
  );
}

export function DomainsPanel({ workspaceId }: { workspaceId: string }) {
  const { hostedAdmin } = useServices();
  const { confirm } = useFeedback();
  const domains = useLoad(async () => (hostedAdmin ? hostedAdmin.listDomains(workspaceId) : []), [workspaceId]);
  const [host, setHost] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; error?: boolean }>({ text: '' });

  const start = async (e: FormEvent) => {
    e.preventDefault();
    if (!hostedAdmin) return;
    setBusy(true);
    setNote({ text: '' });
    try {
      await hostedAdmin.startDomainProof(workspaceId, host.trim());
      setHost('');
      await domains.reload();
    } catch (err) {
      setNote({ text: message(err), error: true });
    } finally {
      setBusy(false);
    }
  };

  const remove = async (h: string) => {
    if (!hostedAdmin) return;
    if (!(await confirm({ title: `Remove ${h}?`, text: 'Requests to it go back to the standard rate limit.', confirm: 'Remove host', kind: 'danger' }))) return;
    setBusy(true);
    try {
      await hostedAdmin.removeDomain(workspaceId, h);
      await domains.reload();
    } catch (err) {
      setNote({ text: message(err), error: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card as="section" aria-labelledby="hosted-domains-title">
      <h2 id="hosted-domains-title" className={H2}>Proof of domain control</h2>
      <Note>Cloud runs are limited to 5 requests per second to one host. Prove you control a host to raise that limit. Proof lasts 30 days and is then checked again.</Note>
      <form className={ROW} onSubmit={(e) => void start(e)} aria-label="Add a host">
        <Field label="Host" id="hosted-host">
          <Input value={host} onChange={(e) => setHost(e.target.value)} placeholder="api.example.com" autoComplete="off" />
        </Field>
        <Button type="submit" variant="primary" disabled={busy || !isValidProofHost(host)}>Get instructions</Button>
      </form>
      {note.text && <Note tone={note.error ? 'error' : 'info'} live="polite" data-testid="domain-note">{note.text}</Note>}
      {domains.error && <LoadError what="the hosts" error={domains.error} stale={domains.stale} onRetry={() => void domains.reload()} />}
      {!domains.data && !domains.error && <Loading>Loading hosts…</Loading>}
      {domains.data?.length === 0 && <Note>No hosts yet.</Note>}
      {domains.data?.map((d) => (
        <section key={d.id} data-testid="domain-row" aria-label={d.host} className="flex flex-col gap-2 border-t border-line pt-3">
          <span className="flex flex-wrap items-center justify-between gap-2">
            <h3 className={H3}>{d.host}</h3>
            <Pill tone={TONE[d.status]}>{d.status === 'verified' ? `Verified, until ${when(d.expiresAt)}` : d.status[0]!.toUpperCase() + d.status.slice(1)}</Pill>
          </span>
          {d.status !== 'verified' && <Instructions proof={d} />}
          <span><Button size="small" disabled={busy} aria-label={`Remove ${d.host}`} onClick={() => void remove(d.host)}>Remove</Button></span>
        </section>
      ))}
    </Card>
  );
}
