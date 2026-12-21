import userEvent from '@testing-library/user-event';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ExecutionResult } from '@bhramastra/api-contracts';
import { formatBody, resultMessage, ResponseViewer } from './ResponseViewer';
import { IDLE, type SendState } from './sendState';
import type { WorkbenchSend } from './useWorkbenchSend';

function viewer(state: Partial<SendState>, elapsedMs: number | null = 120) {
  const send: WorkbenchSend = {
    available: true, state: { ...IDLE, ...state }, elapsedMs, busy: false, send: vi.fn(), cancel: vi.fn(), reset: vi.fn(),
  };
  return render(<ResponseViewer send={send} />);
}
const done = (result: ExecutionResult, rest: Partial<SendState> = {}): Partial<SendState> => ({ phase: 'done', result, ...rest });

describe('response viewer', () => {
  it('shows nothing until a send has finished', () => {
    const { container } = viewer({ phase: 'sending' });
    expect(container).toBeEmptyDOMElement();
  });

  it('shows status, time, ordered headers with repeats, warnings and the body', async () => {
    const user = userEvent.setup();
    viewer(done({ outcome: 'response', status: 404, truncated: false }, {
      status: 404, headers: [['set-cookie', 'a=1'], ['set-cookie', 'b=2']], body: '{"a":1}', warnings: ['token'],
    }));
    expect(screen.getByText('Status 404')).toBeInTheDocument();
    expect(screen.getByText('120 ms')).toBeInTheDocument();
    expect(screen.getByText('7 B')).toBeInTheDocument();
    expect(screen.getByText(/Variables without a value.*token/)).toBeInTheDocument();
    expect(screen.getByLabelText('Response body').textContent).toBe('{\n  "a": 1\n}');

    await user.click(screen.getByRole('button', { name: 'Headers' }));
    const rows = within(screen.getByRole('region', { name: 'Response headers' })).getAllByRole('row');
    expect(rows.map((r) => r.textContent)).toEqual(['set-cookie' + 'a=1', 'set-cookie' + 'b=2']);
  });

  it('shows an HTML body as text, never as markup', () => {
    viewer(done({ outcome: 'response', status: 200, truncated: false }, { body: '<img src=x onerror=alert(1)><b>hi</b>' }));
    const body = screen.getByLabelText('Response body');
    expect(body.textContent).toBe('<img src=x onerror=alert(1)><b>hi</b>');
    expect(body.querySelector('img, b')).toBeNull();
  });

  it('shows runner timing separately from Console elapsed and labels missing phases', async () => {
    const user = userEvent.setup();
    viewer(done({ outcome: 'response', status: 200, truncated: false }, {
      timings: { wait: { phase: 'wait', state: 'measured', ms: 35 }, tcp: { phase: 'tcp', state: 'reused' } },
    }));
    await user.click(screen.getByRole('button', { name: 'Timing' }));
    const region = screen.getByRole('region', { name: 'Response timing' });
    await user.tab();
    expect(region).toHaveFocus();
    const timing = within(region);
    expect(timing.getByText('Wait for response headers').parentElement).toHaveTextContent('35 ms · Measured');
    expect(timing.getByText('TCP connection').parentElement).toHaveTextContent('Reused');
    expect(timing.getByText('DNS lookup').parentElement).toHaveTextContent('Unavailable');
    expect(timing.getByText('Time to first byte').parentElement).toHaveTextContent('Unavailable');
    expect(timing.getByText('Console elapsed').parentElement).toHaveTextContent('120 ms');
    expect(screen.queryByRole('button', { name: 'Copy response' })).not.toBeInTheDocument();
  });

  it('does not substitute Console elapsed for unreported phases on older extensions', async () => {
    const user = userEvent.setup();
    viewer(done({ outcome: 'response', status: 200, truncated: false }));
    await user.click(screen.getByRole('button', { name: 'Timing' }));
    expect(within(screen.getByRole('region', { name: 'Response timing' })).getAllByText('Unavailable')).toHaveLength(6);
  });

  it('says when the body is cut off or empty', () => {
    const { unmount } = viewer(done({ outcome: 'response', status: 200, truncated: true }, { body: '{"a":' }));
    expect(screen.getByText(/The body is cut off/)).toBeInTheDocument();
    expect(screen.getByLabelText('Response body').textContent).toBe('{"a":');
    unmount();
    viewer(done({ outcome: 'response', status: 204, truncated: false }));
    expect(screen.getByText('The response has no body.')).toBeInTheDocument();
  });

  it.each([
    [{ outcome: 'timeout', deadline: 'headers' }, 'The request timed out (headers deadline).'],
    [{ outcome: 'cancelled', sent: true }, 'Cancelled. The request may already have reached the server.'],
    [{ outcome: 'cancelled', sent: false }, 'Cancelled before anything was sent.'],
    [{ outcome: 'outcome_unknown' }, 'The connection broke after the request was sent. It may or may not have been processed.'],
    [{ outcome: 'transport_error', phase: 'tcp' }, 'The request could not reach the server. Check the address, your network and any VPN.'],
    [{ outcome: 'response_unavailable', reason: 'opaque_redirect' }, 'The server answered with a redirect. The browser runner does not follow redirects or show them.'],
    [{ outcome: 'response_unavailable', reason: 'opaque_response' }, 'The browser could not show this response.'],
    [{ outcome: 'tool_error', traceId: 'abc' }, 'The extension hit an unexpected error (reference abc).'],
    [{ outcome: 'config_error', code: 'destination_denied' }, 'This destination is not approved in the extension, so nothing was sent.'],
    [{ outcome: 'config_error', code: 'missing_secret', name: 'token' }, 'The secret "token" is not set for this address, so nothing was sent. Set it under Authentication.'],
    [{ outcome: 'config_error', code: 'missing_secret' }, 'The secret is not set for this address, so nothing was sent. Set it under Authentication.'],
    [{ outcome: 'config_error', code: 'auth_conflict' }, 'Remove the Authorization header or the matching API key header or parameter, or set Authentication to None.'],
    [{ outcome: 'config_error', code: 'invalid_secret' }, 'The secret has characters this authentication type cannot send. Set it again in the extension.'],
    [{ outcome: 'config_error', code: 'invalid_auth' }, 'Check the authentication settings.'],
    [{ outcome: 'config_error', code: 'secret_lookup_failed' }, 'The extension could not read the secret. Try again.'],
    [{ outcome: 'config_error', code: 'oauth_token_required' }, 'Get a token under Authentication, then send again.'],
    [{ outcome: 'config_error', code: 'oauth_token_unreachable' }, 'The extension could not reach the token URL. Check the address and your network.'],
    [{ outcome: 'config_error', code: 'oauth_token_failed', name: 'invalid_client' }, 'The provider refused the token request (invalid_client). Check the client ID, secret, scopes and token URL.'],
    [{ outcome: 'config_error', code: 'something_new' }, 'The request could not be prepared. Check its settings.'],
  ] as [ExecutionResult, string][])('explains %j', (result, message) => {
    expect(resultMessage(result as never)).toBe(message);
    viewer(done(result));
    expect(screen.getByText(message)).toBeInTheDocument();
  });
});

describe('formatBody', () => {
  it('formats complete JSON only', () => {
    expect(formatBody('{"a":[1]}', false)).toBe('{\n  "a": [\n    1\n  ]\n}');
    expect(formatBody('{"a":[1]}', true)).toBe('{"a":[1]}');
    expect(formatBody('plain', false)).toBe('plain');
  });
});
