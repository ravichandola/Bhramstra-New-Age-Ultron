import type { ExecutionResult } from '@bhramastra/api-contracts';
import { Badge, Card, Note, Table, TableWrap, TBody, Td, Th, THead, Tr, type BadgeTone } from '@bhramastra/ui';
import { H2 } from '../../shared/layout';
import type { WorkbenchSend } from './useWorkbenchSend';

const CONFIG_ERROR: Record<string, string> = {
  destination_denied: 'This destination is not approved in the extension, so nothing was sent.',
  unsupported_header: 'The browser runner cannot send one of these headers. Remove it, or use a runner that can.',
  unsupported_body: 'The browser runner sends only text and form bodies.',
  unsupported_request: 'The browser runner could not build this request.',
  request_body_too_large: 'The request body is larger than the browser runner can send.',
  invalid_url: 'The URL is not a valid HTTP or HTTPS address.',
  invalid_header: 'A header name or value is not valid.',
  missing_variable: 'A variable used in this request has no value.',
  auth_conflict: 'Remove the Authorization header or the matching API key header or parameter, or set Authentication to None.',
  invalid_secret: 'The secret has characters this authentication type cannot send. Set it again in the extension.',
  invalid_auth: 'Check the authentication settings.',
  secret_lookup_failed: 'The extension could not read the secret. Try again.',
};

const FAILURE: Record<Exclude<ExecutionResult['outcome'], 'response' | 'config_error'>, (result: never) => string> = {
  response_unavailable: (r: Extract<ExecutionResult, { outcome: 'response_unavailable' }>) => r.reason === 'opaque_redirect'
    ? 'The server answered with a redirect. The browser runner does not follow redirects or show them.'
    : 'The browser could not show this response.',
  transport_error: () => 'The request could not reach the server. Check the address, your network and any VPN.',
  timeout: (r: Extract<ExecutionResult, { outcome: 'timeout' }>) => `The request timed out (${r.deadline} deadline).`,
  cancelled: (r: Extract<ExecutionResult, { outcome: 'cancelled' }>) => r.sent
    ? 'Cancelled. The request may already have reached the server.'
    : 'Cancelled before anything was sent.',
  outcome_unknown: () => 'The connection broke after the request was sent. It may or may not have been processed.',
  tool_error: (r: Extract<ExecutionResult, { outcome: 'tool_error' }>) => `The extension hit an unexpected error (reference ${r.traceId}).`,
};

export function resultMessage(result: Exclude<ExecutionResult, { outcome: 'response' }>): string {
  if (result.outcome === 'config_error') {
    if (result.code === 'missing_secret') {
      return `The secret${result.name ? ` "${result.name}"` : ''} is not set for this address, so nothing was sent. Set it under Authentication.`;
    }
    return CONFIG_ERROR[result.code] ?? 'The request could not be prepared. Check its settings.';
  }
  return FAILURE[result.outcome](result as never);
}

function statusTone(status: number): BadgeTone {
  if (status < 300) return 'success';
  if (status < 400) return 'accent';
  if (status < 500) return 'warning';
  return 'danger';
}

/** Pretty JSON when the whole body parses. Always text: a response is never rendered as HTML. */
export function formatBody(body: string, truncated: boolean): string {
  if (truncated) return body;
  try {
    return JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    return body;
  }
}

const byteLength = (text: string) => new TextEncoder().encode(text).byteLength;

export function ResponseViewer({ send }: { send: WorkbenchSend }) {
  const { state, elapsedMs } = send;
  const result = state.result;
  if (state.phase !== 'done' || !result) return null;

  return (
    <Card as="section" aria-labelledby="workbench-response-title" className="!gap-4">
      <h2 id="workbench-response-title" className={H2}>Response</h2>
      {result.outcome !== 'response' ? (
        <Note tone="error" live="assertive">{resultMessage(result)}</Note>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3 text-[13px]">
            <Badge tone={statusTone(result.status)} mono>Status {result.status}</Badge>
            {elapsedMs !== null && <span className="text-muted">{elapsedMs} ms</span>}
            <span className="text-muted">{byteLength(state.body)} bytes shown</span>
          </div>
          {result.truncated && <Note>The body is cut off. Only the first part is shown.</Note>}
          {state.warnings.length > 0 && (
            <Note>Variables without a value were sent as written: {state.warnings.join(', ')}.</Note>
          )}
          {state.headers.length > 0 && (
            <TableWrap label="Response headers">
              <Table>
                <THead><Tr><Th>Header</Th><Th>Value</Th></Tr></THead>
                <TBody>
                  {state.headers.map(([name, value], index) => (
                    <Tr key={`${name}-${index}`}>
                      <Td className="font-mono">{name}</Td>
                      <Td className="break-all font-mono">{value}</Td>
                    </Tr>
                  ))}
                </TBody>
              </Table>
            </TableWrap>
          )}
          {state.body ? (
            <pre aria-label="Response body" tabIndex={0} className="m-0 max-h-[24rem] overflow-auto whitespace-pre-wrap break-all rounded-[var(--radius-card)] border border-line bg-bg p-3 font-mono text-[12.5px] text-text">
              {formatBody(state.body, result.truncated)}
            </pre>
          ) : <Note>The response has no body.</Note>}
        </>
      )}
    </Card>
  );
}
