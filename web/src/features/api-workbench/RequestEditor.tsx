import { compileRequest, type CompileDiagnostic } from '@bhramastra/api-core';
import { Button, Card, Field, Input, Note, Select, Textarea } from '@bhramastra/ui';
import { useRef, useState, type FormEvent } from 'react';
import { GRID2, H2 } from '../../shared/layout';
import { useLeaveGuard } from '../../shared/leaveGuard';
import { RequestRows, type RequestRow } from './RequestRows';

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
const DIAGNOSTICS: Record<CompileDiagnostic['code'], string> = {
  invalid_definition: 'Enter a URL and give each enabled header a name.',
  invalid_url: 'Enter an HTTP or HTTPS URL without a username or password.',
  invalid_header: 'Check header names and values for invalid characters.',
  invalid_body: 'Enter a valid content type for the request body.',
  invalid_auth: 'Check authentication settings.',
  missing_variable: 'Add values for the variables used in this request.',
  unknown_dynamic_variable: 'Use a named variable with a value in this draft.',
  dynamic_variable_failed: 'The request variable could not be resolved.',
};

type RowGroup = 'query' | 'headers' | 'variables';
interface Draft {
  method: string;
  url: string;
  query: RequestRow[];
  headers: RequestRow[];
  variables: RequestRow[];
  bodyKind: 'none' | 'raw';
  mime: string;
  text: string;
}

const EMPTY_DRAFT: Draft = {
  method: 'GET', url: '', query: [], headers: [], variables: [], bodyKind: 'none', mime: 'application/json', text: '',
};

type Preview = { error: string } | {
  method: string;
  origin: string;
  queryCount: number;
  headerCount: number;
  bodyBytes: number | null;
};

// Disabled rows can stay incomplete while the person is editing their draft.
const enabledPairs = (rows: RequestRow[]) => rows.filter((row) => row.enabled).map(({ key, value, enabled }) => ({ key, value, enabled }));

function previewDraft(draft: Draft): Preview {
  const variables = draft.variables.map(({ key, value }) => [key.trim(), value] as const);
  const names = variables.map(([key]) => key);
  if (names.some((key) => !key || key.startsWith('$')) || new Set(names).size !== names.length) {
    return { error: 'Use a unique name for each variable. Variable names cannot start with $.' };
  }
  if (draft.bodyKind === 'raw' && (draft.method === 'GET' || draft.method === 'HEAD')) {
    return { error: 'Choose No body for GET and HEAD requests.' };
  }
  if (draft.bodyKind === 'raw' && !draft.mime.trim()) return { error: DIAGNOSTICS.invalid_body };
  const result = compileRequest({
    id: 'local-draft', revision: 1, source: { kind: 'manual' },
    method: draft.method, url: draft.url,
    query: enabledPairs(draft.query), headers: enabledPairs(draft.headers),
    auth: { type: 'none' },
    body: draft.bodyKind === 'raw' ? { kind: 'raw', mime: draft.mime, text: draft.text } : { kind: 'none' },
    settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 5_000, headersMs: 15_000, totalMs: 30_000 } },
  }, { profile: 'native', scopes: { local: Object.fromEntries(variables) } });
  if (!result.ok) return { error: DIAGNOSTICS[result.error.code] };

  const target = new URL(result.request.url);
  return {
    method: result.request.method,
    origin: target.origin,
    queryCount: target.searchParams.size,
    headerCount: result.request.headers.length,
    bodyBytes: result.request.body?.kind === 'raw' ? new TextEncoder().encode(result.request.body.text).byteLength : null,
  };
}

export function RequestEditor() {
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [preview, setPreview] = useState<Preview | null>(null);
  const nextRowId = useRef(0);
  useLeaveGuard(draft !== EMPTY_DRAFT);

  const change = (patch: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setPreview(null);
  };

  const add = (group: RowGroup) => {
    const row = { id: nextRowId.current++, key: '', value: '', enabled: true };
    change({ [group]: [...draft[group], row] });
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setPreview(previewDraft(draft));
  };

  return (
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
        <Button type="submit" variant="primary" className="self-start">Validate request</Button>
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
              <dt className="text-muted">Body</dt><dd className="m-0">{preview.bodyBytes === null ? 'None' : `${preview.bodyBytes} bytes`}</dd>
            </dl>
          </div>
        ))}
      </Card>
    </div>
  );
}
