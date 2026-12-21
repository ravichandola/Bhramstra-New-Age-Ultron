import { Button, Card, Field, Input, Note } from '@bhramastra/ui';
import { useEffect, useState, type FormEvent } from 'react';
import { useServices } from '../../../application/services';
import { isValidRetention, RETENTION_MAX_DAYS, retentionSummary } from '../../../domain/hostedAdmin';
import { H2, LoadError, Loading, ROW } from '../../../shared/layout';
import { message, useLoad } from '../../../shared/useLoad';

export function RetentionPanel({ workspaceId }: { workspaceId: string }) {
  const { hostedAdmin } = useServices();
  const current = useLoad(async () => (hostedAdmin ? hostedAdmin.retentionDays(workspaceId) : 0), [workspaceId]);
  const [days, setDays] = useState('0');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; error?: boolean }>({ text: '' });
  useEffect(() => {
    if (current.data !== undefined) setDays(String(current.data));
  }, [current.data]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!hostedAdmin) return;
    setBusy(true);
    setNote({ text: '' });
    try {
      const saved = await hostedAdmin.setRetentionDays(workspaceId, Number(days));
      setNote({ text: retentionSummary(saved) });
      await current.reload();
    } catch (err) {
      setNote({ text: message(err), error: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card as="section" aria-labelledby="hosted-retention-title">
      <h2 id="hosted-retention-title" className={H2}>Kept response bodies</h2>
      <Note>By default no response body is kept. Choose 1 to {RETENTION_MAX_DAYS} days to keep bodies of cloud and scheduled runs for that long; older ones are deleted. Changing this is written to the activity log.</Note>
      {current.error && <LoadError what="the retention setting" error={current.error} stale={current.stale} onRetry={() => void current.reload()} />}
      {current.data === undefined && !current.error && <Loading>Loading…</Loading>}
      {current.data !== undefined && (
        <form className={ROW} onSubmit={(e) => void save(e)} aria-label="Retention">
          <Field label={`Days to keep bodies (0 to ${RETENTION_MAX_DAYS})`} id="hosted-retention">
            <Input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} className="w-32" />
          </Field>
          <Button type="submit" variant="primary" disabled={busy || !isValidRetention(days) || Number(days) === current.data}>Save</Button>
        </form>
      )}
      {current.data !== undefined && <small className="text-[12.5px] text-muted">{retentionSummary(current.data)}</small>}
      {note.text && <Note tone={note.error ? 'error' : 'info'} live="polite" data-testid="retention-note">{note.text}</Note>}
    </Card>
  );
}
