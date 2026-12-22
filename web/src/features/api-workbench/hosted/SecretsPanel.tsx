import { Button, Card, EmptyState, Field, Input, Note, Select, Table, TableEmpty, TableWrap, TBody, Td, Th, THead, Tr } from '@bhramastra/ui';
import { KeyRound } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useServices } from '../../../application/services';
import { when } from '../../../domain/time';
import { useFeedback } from '../../../shared/feedback';
import { H2, LoadError, Loading, ROW } from '../../../shared/layout';
import { message, useLoad } from '../../../shared/useLoad';

/**
 * Secret names for one environment. The value field is write-only: it is cleared after saving, nothing here
 * can show a stored value, and the list only says "Set on <date>".
 */
export function SecretsPanel({ workspaceId }: { workspaceId: string }) {
  const { hostedAdmin, environments } = useServices();
  const { confirm } = useFeedback();
  const envs = useLoad(async () => (environments ? environments.list(workspaceId) : []), [workspaceId]);
  const [environmentId, setEnvironmentId] = useState('');
  const [key, setKey] = useState('');
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; error?: boolean }>({ text: '' });

  useEffect(() => {
    if (!environmentId && envs.data?.[0]) setEnvironmentId(envs.data[0].id);
  }, [envs.data, environmentId]);

  const secrets = useLoad(
    async () => (environmentId && hostedAdmin ? hostedAdmin.listSecrets(workspaceId, environmentId) : []),
    [workspaceId, environmentId],
  );

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!hostedAdmin) return;
    const name = key.trim();
    setBusy(true);
    setNote({ text: '' });
    try {
      await hostedAdmin.setSecret(workspaceId, environmentId, name, value);
      setValue('');
      setKey('');
      setNote({ text: `${name} is saved. Its value is not shown again.` });
      await secrets.reload();
    } catch (err) {
      setValue('');
      setNote({ text: message(err), error: true });
    } finally {
      setBusy(false);
    }
  };

  const remove = async (name: string) => {
    if (!hostedAdmin) return;
    if (!(await confirm({ title: `Delete ${name}?`, text: 'Cloud and scheduled runs that use it stop before sending.', confirm: 'Delete secret', kind: 'danger' }))) return;
    setBusy(true);
    try {
      await hostedAdmin.deleteSecret(workspaceId, environmentId, name);
      setNote({ text: `${name} deleted.` });
      await secrets.reload();
    } catch (err) {
      setNote({ text: message(err), error: true });
    } finally {
      setBusy(false);
    }
  };

  if (envs.error) return <LoadError what="the environments" error={envs.error} stale={envs.stale} onRetry={() => void envs.reload()} />;
  if (!envs.data) return <Loading>Loading environments…</Loading>;
  if (envs.data.length === 0) {
    return <EmptyState testId="hosted-no-environments" icon={KeyRound} title="No environments yet" hint="Create an environment in the API Workbench first, then add its secrets here." />;
  }

  return (
    <Card as="section" aria-labelledby="hosted-secrets-title">
      <h2 id="hosted-secrets-title" className={H2}>Secrets for cloud and scheduled runs</h2>
      <Note>
        Values are stored in Supabase Vault. You can set or replace a value, but nobody, including admins, can read one back.
        Local runs keep using the secrets on each person's computer.
      </Note>
      <Field label="Environment" id="hosted-env">
        <Select id="hosted-env" value={environmentId} onChange={(e) => setEnvironmentId(e.target.value)}>
          {envs.data.map((env) => <option key={env.id} value={env.id}>{env.name}</option>)}
        </Select>
      </Field>
      {secrets.error && <LoadError what="the secrets" error={secrets.error} stale={secrets.stale} onRetry={() => void secrets.reload()} />}
      <TableWrap label="Secrets">
        <Table>
          <THead><Tr><Th>Name</Th><Th>Status</Th><Th>Updated</Th><Th align="right"><span className="sr-only">Actions</span></Th></Tr></THead>
          <TBody>
            {secrets.data?.map((s) => (
              <Tr key={s.key} data-testid="secret-row">
                <Th scope="row">{s.key}</Th>
                <Td>{s.hasValue ? 'Value set' : 'No value'}</Td>
                <Td muted>Set on {when(s.updatedAt)}{s.updatedByName ? ` by ${s.updatedByName}` : ''}</Td>
                <Td align="right">
                  <Button size="small" disabled={busy} aria-label={`Delete ${s.key}`} onClick={() => void remove(s.key)}>Delete</Button>
                </Td>
              </Tr>
            ))}
          </TBody>
        </Table>
        {secrets.data?.length === 0 && <TableEmpty>No secrets for this environment yet.</TableEmpty>}
      </TableWrap>
      <form className="flex flex-col gap-3" onSubmit={(e) => void save(e)} aria-label="Set a secret">
        <div className={ROW}>
          <Field label="Secret name" id="hosted-key">
            <Input value={key} maxLength={200} onChange={(e) => setKey(e.target.value)} placeholder="API_TOKEN" autoComplete="off" />
          </Field>
          <Field label="Value (write-only, never shown again)" id="hosted-value">
            <Input type="password" value={value} onChange={(e) => setValue(e.target.value)} autoComplete="new-password" spellCheck={false} />
          </Field>
          <Button type="submit" variant="primary" disabled={busy || !environmentId || !key.trim() || !value}>Save secret</Button>
        </div>
        <small className="text-[12.5px] text-muted">Saving a name that already exists replaces its value.</small>
      </form>
      {note.text && <Note tone={note.error ? 'error' : 'info'} live="polite" data-testid="hosted-note">{note.text}</Note>}
    </Card>
  );
}
