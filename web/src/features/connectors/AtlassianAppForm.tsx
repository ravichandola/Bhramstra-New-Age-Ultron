import { Button, Field, Input, Note, PasswordInput } from '@bhramastra/ui';
import { useState } from 'react';
import type { JiraAppInfo } from '../../domain/connectors';
import { ROW } from '../../shared/layout';

/** The one-time Atlassian app setup, done entirely from this page. */
export function AtlassianAppForm({ app, busy, onSave }: { app: JiraAppInfo; busy: boolean; onSave: (clientId: string, clientSecret: string) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [clientId, setClientId] = useState('');
  const [secret, setSecret] = useState('');

  if (app.source && !editing) {
    return (
      <p className="m-0 text-[12.5px] text-muted">
        Atlassian app: {app.clientId ? <code>{app.clientId}</code> : 'set on the server'}{' '}
        <button type="button" className="text-accent-text underline" onClick={() => setEditing(true)}>Change</button>
      </p>
    );
  }

  return (
    <form
      className="flex flex-col gap-3 rounded-[var(--radius-btn)] border border-line/70 p-3 text-[13px]"
      data-testid="atlassian-app-form"
      onSubmit={(e) => {
        e.preventDefault();
        void onSave(clientId, secret).then(() => {
          setEditing(false);
          setSecret('');
        });
      }}
    >
      <b>One-time setup: your Atlassian app</b>
      <ol className="m-0 flex list-decimal flex-col gap-1 pl-5 text-muted">
        <li>
          Open the <a href="https://developer.atlassian.com/console/myapps/" target="_blank" rel="noreferrer" className="text-accent-text underline">Atlassian developer console</a> and create an <b>OAuth 2.0 integration</b>.
        </li>
        <li>Under Permissions, add the Jira API scopes <code>read:jira-work</code>, <code>write:jira-work</code> and <code>read:jira-user</code>.</li>
        <li>Under Authorization, paste this callback URL: <code className="[overflow-wrap:anywhere]">{app.callbackUrl}</code></li>
        <li>Copy the Client ID and Secret from Settings into the boxes below.</li>
      </ol>
      <div className={ROW}>
        <Field label="Client ID" id="atlassian-client-id" className="min-w-[220px] flex-1">
          <Input id="atlassian-client-id" autoComplete="off" value={clientId} onChange={(e) => setClientId(e.target.value)} />
        </Field>
        <Field label="Client Secret" id="atlassian-client-secret" className="min-w-[220px] flex-1">
          <PasswordInput id="atlassian-client-secret" autoComplete="new-password" value={secret} onChange={(e) => setSecret(e.target.value)} />
        </Field>
        <Button variant="primary" type="submit" disabled={busy || !clientId.trim() || !secret.trim()}>Save app</Button>
      </div>
      <Note>The secret is stored encrypted and never shown again. Changing to another app disconnects Jira.</Note>
    </form>
  );
}
