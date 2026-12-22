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
  return { ...render(<ResponseViewer send={send} />), send };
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
    expect(screen.getByRole('button', { name: 'Tests' })).toHaveFocus();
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
    [{ outcome: 'config_error', code: 'host_not_allowed' }, 'This host is not in the selected environment’s allowed hosts list, so nothing was sent.'],
    [{ outcome: 'config_error', code: 'missing_secret', name: 'token' }, 'The secret "token" is not set for this address, so nothing was sent. Set it under Authentication.'],
    [{ outcome: 'config_error', code: 'missing_secret' }, 'The secret is not set for this address, so nothing was sent. Set it under Authentication.'],
    [{ outcome: 'config_error', code: 'auth_conflict' }, 'Remove the Authorization header or the matching API key header or parameter, or set Authentication to None.'],
    [{ outcome: 'config_error', code: 'invalid_secret' }, 'The secret has characters this authentication type cannot send. Set it again in the extension.'],
    [{ outcome: 'config_error', code: 'invalid_auth' }, 'Check the authentication settings.'],
    [{ outcome: 'config_error', code: 'secret_lookup_failed' }, 'The extension could not read the secret. Try again.'],
    [{ outcome: 'config_error', code: 'oauth_token_required' }, 'Get a token under Authentication, then send again.'],
    [{ outcome: 'config_error', code: 'oauth_token_unreachable' }, 'The extension could not reach the token URL. Check the address and your network.'],
    [{ outcome: 'config_error', code: 'oauth_token_failed', name: 'invalid_client' }, 'The provider refused the token request (invalid_client). Check the client ID, secret, scopes and token URL.'],
    [{ outcome: 'config_error', code: 'missing_file', name: 'doc' }, 'Choose a file for "doc" before sending.'],
    [{ outcome: 'config_error', code: 'body_too_large' }, 'Selected files exceed the 25 MB limit, so nothing was sent.'],
    [{ outcome: 'config_error', code: 'invalid_body' }, 'Check the body content type and multipart field names.'],
    [{ outcome: 'config_error', code: 'invalid_definition' }, 'Enter a URL and give each enabled header and file part a name.'],
    [{ outcome: 'config_error', code: 'too_many_redirects' }, 'Too many redirects (redirect loop or max hops reached).'],
    [{ outcome: 'config_error', code: 'redirect_not_approved' }, 'A redirect destination was not approved, so following stopped.'],
    [{ outcome: 'config_error', code: 'redirect_downgrade' }, 'Redirect from HTTPS to HTTP was blocked for safety.'],
    [{ outcome: 'config_error', code: 'invalid_redirect_location' }, 'The server returned an invalid redirect Location header.'],
    [{ outcome: 'config_error', code: 'non_repeatable_body' }, 'Cannot replay this request body across a 307/308 redirect.'],
    [{ outcome: 'config_error', code: 'something_new' }, 'The request could not be prepared. Check its settings.'],
  ] as [ExecutionResult, string][])('explains %j', (result, message) => {
    expect(resultMessage(result as never)).toBe(message);
    viewer(done(result));
    expect(screen.getByText(message)).toBeInTheDocument();
  });
});

describe('manual response tests', () => {
  it('checks an HTTP error status without sending another request', async () => {
    const user = userEvent.setup();
    const { send } = viewer(done({ outcome: 'response', status: 404, truncated: false }));
    await user.click(screen.getByRole('button', { name: 'Tests' }));
    const panel = within(screen.getByRole('region', { name: 'Response tests' }));

    await user.click(panel.getByRole('button', { name: 'Check response' }));
    expect(panel.getByRole('status')).toHaveTextContent('Failed');

    const expected = panel.getByRole('textbox', { name: 'Expected status' });
    await user.clear(expected);
    await user.type(expected, '404');
    expect(panel.getByRole('status')).toBeEmptyDOMElement();
    await user.keyboard('{Enter}');

    expect(panel.getByRole('status')).toHaveTextContent('Passed');
    expect(screen.queryByRole('button', { name: 'Copy response' })).not.toBeInTheDocument();
    expect(send.send).not.toHaveBeenCalled();
  });

  it('reports invalid status input as not checked', async () => {
    const user = userEvent.setup();
    viewer(done({ outcome: 'response', status: 200, truncated: false }));
    await user.click(screen.getByRole('button', { name: 'Tests' }));
    const panel = within(screen.getByRole('region', { name: 'Response tests' }));

    const expected = panel.getByRole('textbox', { name: 'Expected status' });
    await user.clear(expected);
    await user.type(expected, '099');
    await user.click(panel.getByRole('button', { name: 'Check response' }));

    expect(panel.getByRole('status')).toHaveTextContent('Not checked. Enter a status between 100 and 599.');
  });

  it.each([
    ['literal .* text remaining', false, 'Passed'],
    ['literal .* Text remaining', false, 'Failed'],
    ['literal .* text prefix', true, 'Not checked. The response body was truncated.'],
    ['', false, 'Not checked. The response has no body.'],
  ] as const)('reports the literal preview check for body %j and truncated=%s', async (body, truncated, verdict) => {
    const user = userEvent.setup();
    viewer(done({ outcome: 'response', status: 200, truncated }, { body }));
    await user.click(screen.getByRole('button', { name: 'Tests' }));
    const panel = within(screen.getByRole('region', { name: 'Response tests' }));

    await user.selectOptions(panel.getByRole('combobox', { name: 'Response check' }), 'body');
    await user.type(panel.getByRole('textbox', { name: 'Text to find (case-sensitive)' }), '.* text');
    await user.click(panel.getByRole('button', { name: 'Check response' }));

    expect(panel.getByRole('status')).toHaveTextContent(verdict);
    expect(panel.getByRole('status')).not.toHaveTextContent('.* text');
  });

  it.each([
    ['CONTENT-TYPE', 'Passed'],
    ['X-Missing', 'Failed'],
    ['invalid name', 'Not checked. Enter a valid header name.'],
  ])('checks header name %j without disclosing its value', async (name, verdict) => {
    const user = userEvent.setup();
    viewer(done({ outcome: 'response', status: 200, truncated: false }, { headers: [['content-type', 'text/plain']] }));
    await user.click(screen.getByRole('button', { name: 'Tests' }));
    const panel = within(screen.getByRole('region', { name: 'Response tests' }));

    await user.selectOptions(panel.getByRole('combobox', { name: 'Response check' }), 'header');
    await user.type(panel.getByRole('textbox', { name: 'Header name' }), name);
    await user.click(panel.getByRole('button', { name: 'Check response' }));

    expect(panel.getByRole('status')).toHaveTextContent(verdict);
    expect(panel.queryByText('text/plain')).not.toBeInTheDocument();
  });

  it.each([
    [120, '120', 'Passed'],
    [120, '119', 'Failed'],
    [null, '120', 'Not checked. Console elapsed time is unavailable.'],
    [120, '-1', 'Not checked. Enter a whole number of milliseconds.'],
  ] as const)('reports the elapsed check for measured %s and maximum %s', async (elapsedMs, limit, verdict) => {
    const user = userEvent.setup();
    viewer(done({ outcome: 'response', status: 200, truncated: false }), elapsedMs);
    await user.click(screen.getByRole('button', { name: 'Tests' }));
    const panel = within(screen.getByRole('region', { name: 'Response tests' }));

    await user.selectOptions(panel.getByRole('combobox', { name: 'Response check' }), 'elapsed');
    await user.type(panel.getByRole('textbox', { name: 'Maximum milliseconds' }), limit);
    await user.click(panel.getByRole('button', { name: 'Check response' }));

    expect(panel.getByRole('status')).toHaveTextContent(verdict);
  });

  it('clears the previous verdict on a replacement response and hides checks on transport failure', async () => {
    const user = userEvent.setup();
    const { rerender, send } = viewer(done({ outcome: 'response', status: 200, truncated: false }));
    await user.click(screen.getByRole('button', { name: 'Tests' }));
    await user.click(screen.getByRole('button', { name: 'Check response' }));
    expect(screen.getByRole('status')).toHaveTextContent('Passed');

    rerender(<ResponseViewer send={{ ...send, state: { ...IDLE, ...done({ outcome: 'response', status: 204, truncated: false }) } }} />);
    expect(screen.getByRole('status')).toBeEmptyDOMElement();

    rerender(<ResponseViewer send={{ ...send, state: { ...IDLE, ...done({ outcome: 'transport_error', phase: 'tcp' }) } }} />);
    expect(screen.queryByRole('button', { name: 'Tests' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Response tests' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pretty' })).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('formatBody', () => {
  it('formats complete JSON only', () => {
    expect(formatBody('{"a":[1]}', false)).toBe('{\n  "a": [\n    1\n  ]\n}');
    expect(formatBody('{"a":[1]}', true)).toBe('{"a":[1]}');
    expect(formatBody('plain', false)).toBe('plain');
  });

  it('hides the Request tab on failed sends and falls back to Pretty when sentBody clears', async () => {
    const user = userEvent.setup();
    const sentBody = { kind: 'binary' as const, fileName: 'a.bin', contentType: 'application/octet-stream', size: 3 };
    const makeSend = (result: ExecutionResult): WorkbenchSend => ({
      available: true, state: { ...IDLE, phase: 'done', result, body: 'ok' }, elapsedMs: 10, busy: false, send: vi.fn(), cancel: vi.fn(), reset: vi.fn(),
    });
    const { rerender } = render(<ResponseViewer send={makeSend({ outcome: 'config_error', code: 'missing_secret', name: 'token' })} sentBody={sentBody} />);
    expect(screen.queryByRole('button', { name: 'Request' })).not.toBeInTheDocument();

    rerender(<ResponseViewer send={makeSend({ outcome: 'response', status: 200, truncated: false })} sentBody={sentBody} />);
    await user.click(screen.getByRole('button', { name: 'Request' }));
    expect(screen.getByRole('region', { name: 'Request as sent' })).toBeInTheDocument();

    rerender(<ResponseViewer send={makeSend({ outcome: 'response', status: 200, truncated: false })} sentBody={null} />);
    expect(screen.queryByRole('button', { name: 'Request' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pretty' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows redirect hops, method after, and dropped headers in the Redirects tab', async () => {
    const user = userEvent.setup();
    viewer(done({ outcome: 'response', status: 200, truncated: false }, {
      redirects: [{ hop: 1, status: 301, url: 'https://other.test/final', methodAfter: 'GET', droppedHeaders: ['Authorization', 'Cookie'] }],
      body: 'ok',
    }));
    await user.click(screen.getByRole('button', { name: 'Redirects (1)' }));
    const region = screen.getByRole('region', { name: 'Redirect hops' });
    expect(within(region).getByText('301')).toBeInTheDocument();
    expect(within(region).getByText('https://other.test/final')).toBeInTheDocument();
    expect(within(region).getByText('GET')).toBeInTheDocument();
    expect(within(region).getByText('Authorization, Cookie')).toBeInTheDocument();
  });

  it('shows the redirect table alongside the error alert on too_many_redirects', async () => {
    const user = userEvent.setup();
    viewer(done({ outcome: 'config_error', code: 'too_many_redirects' }, {
      redirects: [{ hop: 1, status: 302, url: 'https://api.test/loop', methodAfter: 'GET', droppedHeaders: [] }],
    }));
    await user.click(screen.getByRole('button', { name: 'Redirects (1)' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Too many redirects');
    expect(within(screen.getByRole('region', { name: 'Redirect hops' })).getByText('https://api.test/loop')).toBeInTheDocument();
  });

  it('shows redirect hops while a request is still sending', async () => {
    const user = userEvent.setup();
    const state: SendState = {
      ...IDLE,
      phase: 'sending',
      redirects: [{ hop: 1, status: 302, url: 'https://api.test/step-2', methodAfter: 'GET', droppedHeaders: [] }],
    };
    render(<ResponseViewer embedded send={{ available: true, state, elapsedMs: null, busy: true, send: vi.fn(), cancel: vi.fn(), reset: vi.fn() }} />);
    await user.click(screen.getByRole('button', { name: 'Redirects (1)' }));
    expect(within(screen.getByRole('region', { name: 'Redirect hops' })).getByText('https://api.test/step-2')).toBeInTheDocument();
    expect(screen.queryByText('No response yet')).not.toBeInTheDocument();
  });

  it('uses a two-row header in right-split mode so metrics and view tabs never crowd each other', async () => {
    const user = userEvent.setup();
    const state: SendState = {
      ...IDLE,
      phase: 'done',
      result: { outcome: 'response', status: 200, truncated: false },
      body: '{"ok":true}',
    };
    render(
      <ResponseViewer
        embedded
        layout="right"
        onToggleLayout={vi.fn()}
        curl="curl https://api.test"
        send={{ available: true, state, elapsedMs: 2607, busy: false, send: vi.fn(), cancel: vi.fn(), reset: vi.fn() }}
      />,
    );
    expect(screen.getByText('Status 200')).toBeInTheDocument();
    expect(screen.getByText('2607 ms')).not.toHaveClass('hidden');
    expect(screen.getByRole('button', { name: 'Move response below request' })).toBeInTheDocument();
    for (const label of ['Pretty', 'Raw', 'Headers', 'Timing', 'Tests', 'cURL']) {
      expect(screen.getByRole('button', { name: label })).toBeInTheDocument();
    }
    await user.click(screen.getByRole('button', { name: 'Timing' }));
    await user.tab();
    expect(screen.getByRole('button', { name: 'Tests' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'cURL' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('region', { name: 'Response timing' })).toHaveFocus();
  });
});
