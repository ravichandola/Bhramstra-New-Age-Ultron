import { Button, Card, Field, Input, Note, Select, Textarea } from '@bhramastra/ui';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { GRID2, H2 } from '../../shared/layout';
import { nextRowId } from './draftContent';
import { draftOrigin, draftRequest, METHODS, previewDraft, secretNameOf, type Draft, type Preview, type RowGroup } from './draftRequest';
import { AuthSection } from './AuthSection';
import { RequestRows } from './RequestRows';
import { SecretStatus, SECRET_MESSAGE } from './SecretStatus';
import { CONNECTION_MESSAGE } from './connectionMessages';
import { useSecretCheck } from './useSecretCheck';
import type { WorkbenchSecrets } from './useWorkbenchSecrets';
import { ResponseViewer } from './ResponseViewer';
import { isBusy } from './sendState';
import { SendProgress } from './SendProgress';
import type { WorkbenchSend } from './useWorkbenchSend';

/** The form for one request. The draft belongs to the caller, so a saved request can be opened into it. */
export function RequestEditor({ draft, onChange, send, secrets, toolbar }: {
  draft: Draft;
  onChange: (draft: Draft) => void;
  send?: WorkbenchSend;
  /** Asks the extension which secrets are set. Without it, authentication can be edited but not sent. */
  secrets?: WorkbenchSecrets;
  /** Shown above the form: the request's name, its state and Save. */
  toolbar?: ReactNode;
}) {
  const [preview, setPreview] = useState<Preview | null>(null);
  // Any change to the draft, including opening another request, makes the last preview stale.
  useEffect(() => setPreview(null), [draft]);

  /** Why the last Send did not go out, when it was a missing secret or an extension that cannot send with one. */
  const [blocked, setBlocked] = useState<string | null>(null);
  useEffect(() => setBlocked(null), [draft]);

  const secretName = secretNameOf(draft.auth);
  const origin = draftOrigin(draft);
  const secretCheck = useSecretCheck(secrets, origin, secretName);

  const change = (patch: Partial<Draft>) => onChange({ ...draft, ...patch });

  const add = (group: RowGroup) => {
    const row = { id: nextRowId(draft), key: '', value: '', enabled: true };
    change({ [group]: [...draft[group], row] });
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setPreview(previewDraft(draft));
  };

  // Which draft Send started with: if the person edits or opens another request while it waits, the answer is dropped.
  const draftRef = useRef(draft);
  draftRef.current = draft;

  const sendDraft = async () => {
    setBlocked(null);
    const started = draft;
    const checked = previewDraft(draft);
    setPreview(checked);
    if ('error' in checked) return;
    // A secret that is not set stops the send here, naming it, before anything is opened or sent.
    if (secretName) {
      const found = secrets ? await secrets.status(checked.origin, [secretName]) : null;
      if (draftRef.current !== started) return;
      if (!found) return setBlocked('Connect the Bhramastra extension to send requests with authentication.');
      if (found.status === 'incompatible') return setBlocked(SECRET_MESSAGE.incompatible);
      if (found.status !== 'ready') return setBlocked(CONNECTION_MESSAGE[found.status]);
      if (!found.set.includes(secretName)) return setBlocked(`Set the secret "${secretName}" for ${checked.origin} before sending.`);
    }
    const built = draftRequest(draft);
    if (!('error' in built)) send?.send(built);
  };

  return (
    <div className="flex flex-col gap-4">
      {toolbar}
      <div className={GRID2}>
        <Card as="form" onSubmit={submit} aria-labelledby="workbench-request-title" className="!gap-5">
          <h2 id="workbench-request-title" className={H2}>Request</h2>
          <div className="flex flex-wrap items-start gap-3">
            <Field label="Method" className="w-[7rem]">
              <Select value={draft.method} onChange={(event) => change({ method: event.target.value })}>
                {METHODS.map((method) => <option key={method}>{method}</option>)}
              </Select>
            </Field>
            <Field label="Request URL" className="min-w-[12rem] flex-1" error={preview && 'error' in preview && !draft.url.trim() ? 'Enter a request URL.' : undefined}>
              <Input value={draft.url} placeholder="https://api.example.com/items" spellCheck={false} autoComplete="off" onChange={(event) => change({ url: event.target.value })} />
            </Field>
          </div>
          <RequestRows title="Query parameters" item="Parameter" rows={draft.query} onChange={(query) => change({ query })} onAdd={() => add('query')} />
          <AuthSection auth={draft.auth} onChange={(auth) => change({ auth })} status={secretName ? <SecretStatus name={secretName} origin={origin} check={secretCheck} secrets={secrets} /> : undefined} />
          <RequestRows title="Headers" item="Header" rows={draft.headers} onChange={(headers) => change({ headers })} onAdd={() => add('headers')} />
          <Field label="Body">
            <Select value={draft.bodyKind} onChange={(event) => change({ bodyKind: event.target.value === 'raw' ? 'raw' : 'none' })}>
              <option value="none">No body</option>
              <option value="raw">Raw text</option>
            </Select>
          </Field>
          {draft.bodyKind === 'raw' && (
            <>
              <Field label="Content type"><Input value={draft.mime} onChange={(event) => change({ mime: event.target.value })} /></Field>
              <Field label="Body text"><Textarea rows={4} value={draft.text} className="font-mono" spellCheck={false} onChange={(event) => change({ text: event.target.value })} /></Field>
            </>
          )}
          <RequestRows title="Draft variables" item="Variable" rows={draft.variables} toggleRows={false} onChange={(variables) => change({ variables })} onAdd={() => add('variables')} />
          <p className="m-0 text-[12px] text-muted">Use {'{{name}}'} in request fields. Draft values are kept on this page until you leave.</p>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" variant={send?.available ? 'ghost' : 'primary'} disabled={send ? isBusy(send.state) : false}>Validate request</Button>
            {send?.available && !send.busy && <Button variant="primary" onClick={() => void sendDraft()}>Send</Button>}
            {send?.busy && <Button onClick={send.cancel}>Cancel</Button>}
          </div>
          {blocked && <Note tone="error" live="assertive">{blocked}</Note>}
          {send && <SendProgress send={send} />}
        </Card>
        <Card as="section" aria-labelledby="workbench-preview-title">
          <h2 id="workbench-preview-title" className={H2}>Request preview</h2>
          {preview === null && <Note>Validate the draft to see its resolved destination and request details.</Note>}
          {preview && ('error' in preview ? <Note tone="error" live="assertive">{preview.error}</Note> : (
            <div role="status" className="flex flex-col gap-3">
              <Note tone="success">Request valid. Preview only.</Note>
              <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-[13px]">
                <dt className="text-muted">Method</dt><dd className="m-0 font-mono">{preview.method}</dd>
                <dt className="text-muted">Destination</dt><dd className="m-0 break-all font-mono">{preview.origin}</dd>
                <dt className="text-muted">Query parameters</dt><dd className="m-0">{preview.queryCount}</dd>
                <dt className="text-muted">Headers</dt><dd className="m-0">{preview.headerCount}</dd>
                {preview.auth && <><dt className="text-muted">Authentication</dt><dd className="m-0">{preview.auth}</dd></>}
                <dt className="text-muted">Body</dt><dd className="m-0">{preview.bodyBytes === null ? 'None' : `${preview.bodyBytes} bytes`}</dd>
              </dl>
            </div>
          ))}
        </Card>
      </div>
      {send && <ResponseViewer send={send} />}
    </div>
  );
}
