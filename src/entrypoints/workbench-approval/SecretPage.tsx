import { Button, Card, Field, PasswordInput } from '@bhramastra/ui';
import { useEffect, useState, type FormEvent } from 'react';
import { SECRET_PENDING_KEY, readPendingSecret, type PendingSecret } from '../../apiWorkbench/secretPrompt';
import { SECRET_SAVE_TYPE } from '../../apiWorkbench/secretBridge';
import { MAX_SECRET_CHARS } from '../../apiWorkbench/secretStore';

type View = { state: 'loading' } | { state: 'gone' } | { state: 'ready'; pending: PendingSecret };

/** The window where a person types a secret once. The value goes to the extension's worker, never to the Console. */
export function SecretPage({ id }: { id: string }) {
  const [view, setView] = useState<View>({ state: 'loading' });
  const [value, setValue] = useState('');
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    void chrome.storage.session.get(SECRET_PENDING_KEY).then((items) => {
      const pending = readPendingSecret(items[SECRET_PENDING_KEY], Date.now(), id);
      setView(pending ? { state: 'ready', pending } : { state: 'gone' });
    });
  }, [id]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!value || saving) return;
    setSaving(true);
    setFailed(false);
    let ok = false;
    try {
      const reply = (await chrome.runtime.sendMessage({ type: SECRET_SAVE_TYPE, id, value })) as { ok?: boolean } | undefined;
      ok = reply?.ok === true;
    } catch {
      ok = false;
    }
    setSaving(false);
    // The typed value is dropped from the page either way; a failed save asks for it again.
    setValue('');
    if (ok) window.close();
    else setFailed(true);
  }

  if (view.state === 'loading') return null;
  if (view.state === 'gone') {
    return (
      <main className="p-4">
        <p className="text-[13px] text-muted">This request has ended. Press Set secret in the Console again.</p>
        <Button className="mt-3" onClick={() => window.close()}>Close</Button>
      </main>
    );
  }
  const { pending } = view;
  return (
    <main className="flex flex-col gap-3 p-4">
      <h1 className="text-[16px] font-semibold text-text">Set the secret “{pending.name}”</h1>
      <Card as="section" aria-label="Where it is used">
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[13px]">
          <dt className="text-muted">Workspace</dt><dd className="break-all">{pending.workspaceName}</dd>
          <dt className="text-muted">Sent only to</dt><dd className="break-all text-[15px] font-semibold">{pending.origin}</dd>
        </dl>
      </Card>
      <form onSubmit={save} className="flex flex-col gap-3">
        <Field label="Secret value">
          <PasswordInput
            value={value}
            maxLength={MAX_SECRET_CHARS}
            autoComplete="off"
            spellCheck={false}
            autoFocus
            onChange={(event) => setValue(event.target.value)}
          />
        </Field>
        <p className="m-0 text-[12.5px] text-muted">
          Bhramastra keeps it in this extension on this computer and sends it only to {pending.origin}, with requests you send
          from API Workbench. Saving also allows this address. You can remove it later in the extension.
        </p>
        {failed && <p role="alert" className="m-0 text-[13px] text-danger">Could not save it. Press Set secret in the Console again.</p>}
        <div className="flex gap-2">
          <Button type="submit" variant="primary" disabled={!value || saving}>{saving ? 'Saving…' : 'Save secret'}</Button>
          <Button onClick={() => window.close()}>Cancel</Button>
        </div>
      </form>
    </main>
  );
}
