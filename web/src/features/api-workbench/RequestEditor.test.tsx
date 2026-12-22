import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { useState, type ReactElement } from 'react';
import { EMPTY_DRAFT } from './draftRequest';
import { RequestEditor } from './RequestEditor';
import type { WorkbenchSecrets } from './useWorkbenchSecrets';
import { IDLE, type SendState } from './sendState';
import type { WorkbenchSend } from './useWorkbenchSend';
import type { VariableProfile } from './variableProfiles';

/** The editor is controlled, so a test holds the draft the way the page does. */
function Harness({ send, secrets, initial = EMPTY_DRAFT, activeProfile }: { send?: WorkbenchSend; secrets?: WorkbenchSecrets; initial?: typeof EMPTY_DRAFT; activeProfile?: VariableProfile }) {
  const [draft, setDraft] = useState(initial);
  return <RequestEditor draft={draft} onChange={setDraft} send={send} secrets={secrets} activeProfile={activeProfile} />;
}

function fakeSecrets(set: string[] = [], status: 'ready' | 'incompatible' | 'account_mismatch' = 'ready'): WorkbenchSecrets & { status: ReturnType<typeof vi.fn>; setup: ReturnType<typeof vi.fn> } {
  return {
    status: vi.fn(async (_origin: string, names: string[]) => ({ status, set: names.filter((n) => set.includes(n)) })),
    setup: vi.fn(async (_origin: string, _name: string): Promise<string> => 'opened'),
  } as never;
}

const withBearer = { ...EMPTY_DRAFT, url: 'https://api.test/items', auth: { type: 'bearer', secret: 'token' } } as typeof EMPTY_DRAFT;

function fakeSend(state: Partial<SendState> = {}, over: Partial<WorkbenchSend> = {}): WorkbenchSend {
  const full = { ...IDLE, ...state };
  return {
    available: true, state: full, elapsedMs: null, busy: ['connecting', 'approval', 'sending'].includes(full.phase),
    send: vi.fn(), cancel: vi.fn(), reset: vi.fn(), ...over,
  };
}

/** Authentication lives on its own tab. */
const openAuth = () => fireEvent.click(screen.getByRole('tab', { name: /Auth/ }));
function renderAuth(ui: ReactElement) {
  const result = render(ui);
  openAuth();
  return result;
}

describe('Workbench request editor', () => {
  it('resolves variables, counts repeated queries and skips disabled headers', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByLabelText('Request URL'));
    await user.paste('https://{{host}}/items?tag=original');
    await user.click(screen.getByRole('button', { name: 'Validate request' }));
    expect(screen.getByText('Add values for the variables used in this request.')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /Variables/ }));
    await user.click(screen.getByRole('button', { name: /\+ Add Row \(Variable\)/ }));
    await user.type(screen.getByLabelText('Variable 1 name'), 'host');
    await user.type(screen.getByLabelText('Variable 1 value'), 'api.example.test');
    await user.click(screen.getByRole('tab', { name: /Params/ }));
    await user.click(screen.getByRole('button', { name: /\+ Add Row \(Parameter\)/ }));
    await user.type(screen.getByLabelText('Parameter 1 name'), 'tag');
    await user.type(screen.getByLabelText('Parameter 1 value'), 'another tag');
    await user.click(screen.getByRole('tab', { name: /Headers/ }));
    await user.click(screen.getByRole('button', { name: /\+ Add Row \(Header\)/ }));
    await user.click(screen.getByRole('switch', { name: 'Enable Header 1' }));
    await user.click(screen.getByRole('button', { name: 'Validate request' }));

    const preview = within(screen.getByRole('region', { name: 'Request preview' }));
    expect(preview.getByText('https://api.example.test')).toBeInTheDocument();
    expect(preview.getByText('2')).toBeInTheDocument();
    expect(preview.getByText('0')).toBeInTheDocument();
    expect(preview.queryByText('another tag')).not.toBeInTheDocument();

    await user.clear(screen.getByLabelText('Request URL'));
    expect(preview.queryByText('https://api.example.test')).not.toBeInTheDocument();
  });

  it('validates body compatibility and reports size without echoing the body', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.type(screen.getByLabelText('Request URL'), 'https://api.example.test/items');
    await user.click(screen.getByRole('tab', { name: /Body/ }));
    await user.selectOptions(screen.getByLabelText('Body format'), 'raw');
    await user.type(screen.getByLabelText('Body text'), 'café');
    await user.click(screen.getByRole('button', { name: 'Validate request' }));
    expect(screen.getByText('Choose No body for GET and HEAD requests.')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Method'), 'POST');
    await user.click(screen.getByRole('tab', { name: /Body/ }));
    await user.clear(screen.getByLabelText('Content type'));
    await user.click(screen.getByRole('button', { name: 'Validate request' }));
    expect(screen.getByText('Check the body content type and multipart field names.')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /Body/ }));
    await user.type(screen.getByLabelText('Content type'), 'text/plain');
    await user.click(screen.getByRole('button', { name: 'Validate request' }));
    const preview = within(screen.getByRole('region', { name: 'Request preview' }));
    expect(preview.getByText('5 bytes')).toBeInTheDocument();
    expect(preview.queryByText('café')).not.toBeInTheDocument();
  });

  it('sends a valid draft through the extension and not an invalid one', async () => {
    const user = userEvent.setup();
    const send = fakeSend();
    render(<Harness send={send} />);
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(send.send).not.toHaveBeenCalled();
    expect(screen.getByText('Enter a URL and give each enabled header a name.')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Request URL'), 'https://api.example.test/items');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(send.send).toHaveBeenCalledWith(expect.objectContaining({
      definition: expect.objectContaining({ method: 'GET', url: 'https://api.example.test/items', auth: { type: 'none' } }),
      variables: {},
    }));
  });

  it('offers Cancel and the approval message while a send waits', async () => {
    const user = userEvent.setup();
    const send = fakeSend({ phase: 'approval', origin: 'https://api.example.test' });
    render(<Harness send={send} />);
    expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument();
    expect(screen.getByText('Approve https://api.example.test in the Bhramastra window to send this request.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(send.cancel).toHaveBeenCalled();
  });

  it('hides Send when no extension is configured and explains refusals', () => {
    const { rerender } = render(<Harness send={fakeSend({}, { available: false })} />);
    expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument();
    rerender(<Harness send={fakeSend({ phase: 'refused', reason: 'approval_denied' })} />);
    expect(screen.getByText('The destination was not approved, so nothing was sent.')).toBeInTheDocument();
    rerender(<Harness send={fakeSend({ phase: 'interrupted' })} />);
    expect(screen.getByText(/It may have reached the API/)).toBeInTheDocument();
  });

  it('connects tabs to their tabpanel with aria-controls and aria-labelledby', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const paramsTab = screen.getByRole('tab', { name: /Params/ });
    const authTab = screen.getByRole('tab', { name: /Auth/ });
    const paramsPanel = screen.getByRole('tabpanel');
    expect(paramsTab).toHaveAttribute('aria-controls', paramsPanel.id);
    expect(paramsPanel).toHaveAttribute('aria-labelledby', paramsTab.id);
    expect(authTab).not.toHaveAttribute('aria-controls');

    await user.click(authTab);
    const authPanel = screen.getByRole('tabpanel');
    expect(authTab).toHaveAttribute('aria-controls', authPanel.id);
    expect(authPanel).toHaveAttribute('aria-labelledby', authTab.id);
    expect(paramsTab).not.toHaveAttribute('aria-controls');
  });

  it('passes an isolated snapshot of the draft to onSendStarted', async () => {
    const user = userEvent.setup();
    const send = fakeSend();
    const onSendStarted = vi.fn();
    const initial = { ...EMPTY_DRAFT, method: 'POST', url: 'https://api.example.test/items', headers: [{ id: 1, key: 'X-Test', value: '1', enabled: true }] };
    function SendHarness() {
      const [draft, setDraft] = useState(initial);
      return <RequestEditor draft={draft} onChange={setDraft} send={send} onSendStarted={onSendStarted} />;
    }
    render(<SendHarness />);
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(onSendStarted).toHaveBeenCalledOnce();
    const snapshot = onSendStarted.mock.calls[0]![0];
    expect(snapshot).toEqual(initial);
    expect(snapshot).not.toBe(initial);
    expect(snapshot.headers[0]).not.toBe(initial.headers[0]);
  });

  it('switches section tabs, prettifies JSON body, toggles response layout, and shows the cURL preview', async () => {
    const user = userEvent.setup();
    render(<Harness send={fakeSend()} />);
    await user.click(screen.getByLabelText('Request URL'));
    await user.paste('https://api.example.test/orders');

    await user.click(screen.getByRole('tab', { name: /Body/ }));
    expect(screen.queryByRole('group', { name: 'Query parameters' })).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Body format'), 'raw');
    await user.selectOptions(screen.getByLabelText('Method'), 'POST');
    await user.click(screen.getByLabelText('Body text'));
    await user.paste('{"a":1}');
    await user.click(screen.getByRole('button', { name: 'Prettify JSON' }));
    expect(screen.getByLabelText('Body text')).toHaveValue('{\n  "a": 1\n}');

    await user.click(screen.getByRole('button', { name: 'cURL' }));
    expect(screen.getByLabelText('Generated cURL')).toHaveTextContent("curl -X POST 'https://api.example.test/orders'");

    const moveRight = screen.getByRole('button', { name: 'Move response to right pane' });
    await user.click(moveRight);
    expect(screen.getByRole('button', { name: 'Move response below request' })).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /Params/ }));
    expect(screen.getByRole('group', { name: 'Query parameters' })).toBeInTheDocument();
  });

  describe('variable profiles', () => {
    const profile: VariableProfile = { id: 'dev', name: 'Development', variables: [{ id: 1, key: 'baseUrl', value: 'https://dev.api.test', enabled: true }] };
    const templated = { ...EMPTY_DRAFT, url: '{{baseUrl}}/items' };

    it('sends with the active profile values, and draft variables with a value win', async () => {
      const user = userEvent.setup();
      const send = fakeSend();
      render(<Harness send={send} activeProfile={profile} initial={templated} />);
      await user.click(screen.getByRole('button', { name: 'Send' }));
      await waitFor(() => expect(send.send).toHaveBeenCalledOnce());
      expect((send.send as ReturnType<typeof vi.fn>).mock.calls[0]![0].variables).toEqual({ baseUrl: 'https://dev.api.test' });
    });

    it('lets the profile fill a variable that the draft keeps empty', async () => {
      const user = userEvent.setup();
      const send = fakeSend();
      const empty = { ...templated, variables: [{ id: 1, key: 'baseUrl', value: '', enabled: true }] };
      render(<Harness send={send} activeProfile={profile} initial={empty} />);
      await user.click(screen.getByRole('button', { name: 'Send' }));
      await waitFor(() => expect(send.send).toHaveBeenCalledOnce());
      expect((send.send as ReturnType<typeof vi.fn>).mock.calls[0]![0].variables.baseUrl).toBe('https://dev.api.test');
    });

    it('sends only variables referenced by the request and omits unused profile or draft values', async () => {
      const user = userEvent.setup();
      const send = fakeSend();
      const richProfile: VariableProfile = {
        id: 'dev',
        name: 'Development',
        variables: [
          { id: 1, key: 'baseUrl', value: 'https://dev.api.test', enabled: true },
          { id: 2, key: 'unusedProfileVar', value: 'should-not-be-sent', enabled: true },
          { id: 3, key: 'hdrVal', value: 'ok', enabled: true },
          { id: 4, key: 'bodyVal', value: 'hello', enabled: true },
          { id: 5, key: 'basicUser', value: 'alice', enabled: true },
        ],
      };
      const draftWithUnused = {
        ...EMPTY_DRAFT,
        method: 'POST',
        url: '{{ baseUrl }}/items',
        auth: { type: 'basic' as const, username: '{{basicUser}}', secret: 'password' },
        bodyKind: 'raw' as const,
        mime: 'application/json',
        text: '{"msg":"{{bodyVal}}"}',
        headers: [
          { id: 1, key: 'X-Used', value: '{{hdrVal}}', enabled: true },
          { id: 2, key: 'X-Off', value: '{{disabledOnly}}', enabled: false },
        ],
        variables: [
          { id: 3, key: 'disabledOnly', value: 'off', enabled: true },
          { id: 4, key: 'unusedDraftVar', value: 'skip', enabled: true },
        ],
      };
      const secrets = fakeSecrets(['password']);
      render(<Harness send={send} secrets={secrets} activeProfile={richProfile} initial={draftWithUnused} />);
      await user.click(screen.getByRole('button', { name: 'Send' }));
      await waitFor(() => expect(send.send).toHaveBeenCalledOnce());
      expect((send.send as ReturnType<typeof vi.fn>).mock.calls[0]![0].variables).toEqual({
        baseUrl: 'https://dev.api.test',
        hdrVal: 'ok',
        bodyVal: 'hello',
        basicUser: 'alice',
      });
    });

    it('disables editing and sending when readOnly is true', () => {
      const send = fakeSend();
      render(<RequestEditor draft={EMPTY_DRAFT} onChange={vi.fn()} send={send} readOnly />);
      expect(screen.getByLabelText('Request URL')).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    });

    it('asks the extension about the secret for the profile address', async () => {
      const secrets = fakeSecrets();
      renderAuth(<Harness secrets={secrets} activeProfile={profile} initial={{ ...templated, auth: { type: 'bearer', secret: 'token' } }} />);
      await waitFor(() => expect(secrets.status).toHaveBeenCalledWith('https://dev.api.test', ['token']));
    });
  });

  describe('authentication', () => {
    const pickType = async (user: ReturnType<typeof userEvent.setup>, label: string) =>
      user.click(within(screen.getByRole('radiogroup', { name: 'Type' })).getByRole('radio', { name: label }));

    it('starts with none and shows no secret field', () => {
      renderAuth(<Harness />);
      expect(within(screen.getByRole('radiogroup', { name: 'Type' })).getByRole('radio', { name: 'None' })).toBeChecked();
      expect(screen.queryByLabelText(/secret name/)).not.toBeInTheDocument();
    });

    it('asks only for a secret name for Bearer, says the value is entered in the extension, and shows it in the preview', async () => {
      const user = userEvent.setup();
      renderAuth(<Harness />);
      await user.type(screen.getByLabelText('Request URL'), 'https://api.test/items');
      await pickType(user, 'Bearer token');
      expect(screen.getByLabelText('Token secret name')).toHaveValue('token');
      expect(screen.getByText(/The value is entered in the extension, never here/)).toBeInTheDocument();
      expect(screen.queryByLabelText(/Password|Value/i)).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Validate request' }));
      const preview = within(screen.getByRole('region', { name: 'Request preview' }));
      expect(preview.getByText('Bearer token (secret token)')).toBeInTheDocument();
    });

    it('says the secret name is a label, not the value, and shows no secret step without credentials', async () => {
      const user = userEvent.setup();
      renderAuth(<Harness />);
      expect(screen.getByText('This request is sent without credentials.')).toBeInTheDocument();
      expect(screen.queryByText(/The value is entered in the extension/)).not.toBeInTheDocument();
      await pickType(user, 'API key');
      expect(screen.getByLabelText('API key secret name')).toHaveAccessibleDescription(/Only a label for your API key.*Do not type the API key itself here/);
      expect(screen.getByText(/The value is entered in the extension, never here/)).toBeInTheDocument();
      expect(screen.queryByText('This request is sent without credentials.')).not.toBeInTheDocument();
    });

    it('shows the header or query choice and name for an API key, and the user name for Basic', async () => {
      const user = userEvent.setup();
      renderAuth(<Harness />);
      await pickType(user, 'API key');
      expect(screen.getByLabelText('Header name')).toHaveValue('X-Api-Key');
      await user.selectOptions(screen.getByLabelText('Send in'), 'Query');
      expect(screen.getByLabelText('Parameter name')).toBeInTheDocument();
      await pickType(user, 'Basic');
      expect(screen.getByLabelText('User name')).toBeInTheDocument();
      expect(screen.getByLabelText('Password secret name')).toHaveValue('password');
    });

    it('explains a secret name that is not a name, and an Authorization header next to Bearer', async () => {
      const user = userEvent.setup();
      renderAuth(<Harness />);
      await user.type(screen.getByLabelText('Request URL'), 'https://api.test/items');
      await pickType(user, 'Bearer token');
      const name = screen.getByLabelText('Token secret name');
      await user.clear(name);
      await user.type(name, 'Token');
      await user.click(screen.getByRole('button', { name: 'Validate request' }));
      expect(screen.getByText(/Name the secret with lower-case letters/)).toBeInTheDocument();

      // Validate shows the preview, so go back to Authentication to fix the name.
      openAuth();
      const fixed = screen.getByLabelText('Token secret name');
      await user.clear(fixed);
      await user.type(fixed, 'token');
      await user.click(screen.getByRole('tab', { name: /Headers/ }));
      await user.click(screen.getByRole('button', { name: /\+ Add Row \(Header\)/ }));
      await user.type(screen.getByLabelText('Header 1 name'), 'Authorization');
      await user.click(screen.getByRole('button', { name: 'Validate request' }));
      expect(screen.getByText('Remove the Authorization header or set Authentication to None.')).toBeInTheDocument();
    });
  });

  describe('authentication secrets', () => {
    it('shows Not set for the destination, then Set on this computer once the extension has it', async () => {
      const secrets = fakeSecrets();
      const { rerender } = renderAuth(<Harness secrets={secrets} initial={withBearer} />);
      expect(await screen.findByText('Not set')).toBeInTheDocument();
      expect(screen.getByText('https://api.test')).toBeInTheDocument();
      expect(secrets.status).toHaveBeenCalledWith('https://api.test', ['token']);
      expect(screen.getByRole('button', { name: 'Set secret…' })).toBeInTheDocument();

      const done = fakeSecrets(['token']);
      rerender(<Harness key="again" secrets={done} initial={withBearer} />);
      openAuth();
      expect(await screen.findByText('Set on this computer')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Change secret…' })).toBeInTheDocument();
    });

    it('asks again when the window gets focus, because the person may have just set it', async () => {
      const secrets = fakeSecrets();
      renderAuth(<Harness secrets={secrets} initial={withBearer} />);
      await screen.findByText('Not set');
      secrets.status.mockImplementation(async (_o: string, names: string[]) => ({ status: 'ready', set: names }));
      window.dispatchEvent(new Event('focus'));
      expect(await screen.findByText('Set on this computer')).toBeInTheDocument();
    });

    it('opens the extension window from Set secret and says what happens next', async () => {
      const user = userEvent.setup();
      const secrets = fakeSecrets();
      renderAuth(<Harness secrets={secrets} initial={withBearer} />);
      await user.click(await screen.findByRole('button', { name: 'Set secret…' }));
      expect(secrets.setup).toHaveBeenCalledWith('https://api.test', 'token');
      expect(await screen.findByText('Type the value in the extension window that opened.')).toBeInTheDocument();
      secrets.setup.mockResolvedValue('busy');
      await user.click(screen.getByRole('button', { name: 'Set secret…' }));
      expect(await screen.findByText('Finish the open extension window first.')).toBeInTheDocument();
      secrets.setup.mockResolvedValue('incompatible');
      await user.click(screen.getByRole('button', { name: 'Set secret…' }));
      expect(await screen.findByText('Update the Bhramastra extension to send requests with authentication.')).toBeInTheDocument();
      secrets.setup.mockResolvedValue('account_mismatch');
      await user.click(screen.getByRole('button', { name: 'Set secret…' }));
      expect(await screen.findByText('Use the same account in the Console and the extension.')).toBeInTheDocument();
    });

    it('explains an extension that is too old, or an account that does not match, instead of Not set', async () => {
      renderAuth(<Harness secrets={fakeSecrets([], 'incompatible')} initial={withBearer} />);
      expect(await screen.findByText('Update the Bhramastra extension to send requests with authentication.')).toBeInTheDocument();
      expect(screen.queryByText('Not set')).not.toBeInTheDocument();
    });

    it('asks for a valid address first, and says so without an extension', async () => {
      const { rerender } = renderAuth(<Harness secrets={fakeSecrets()} initial={{ ...withBearer, url: '' }} />);
      expect(await screen.findByText('Enter a valid request URL to set the secret for its address.')).toBeInTheDocument();
      rerender(<Harness key="none" initial={withBearer} />);
      openAuth();
      expect(await screen.findByText('Connect the Bhramastra extension to set this secret.')).toBeInTheDocument();
    });

    it('ignores a slow answer for an earlier address', async () => {
      const user = userEvent.setup();
      let release: (value: { status: 'ready'; set: string[] }) => void = () => {};
      const secrets = fakeSecrets();
      secrets.status.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
      secrets.status.mockImplementation(async () => ({ status: 'ready', set: [] }));
      renderAuth(<Harness secrets={secrets} initial={withBearer} />);
      await waitFor(() => expect(secrets.status).toHaveBeenCalledOnce());
      const url = screen.getByLabelText('Request URL');
      await user.clear(url);
      await user.type(url, 'https://other.test/items');
      expect(await screen.findByText('Not set')).toBeInTheDocument();
      release({ status: 'ready', set: ['token'] });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(screen.getByText('Not set')).toBeInTheDocument();
      expect(screen.queryByText('Set on this computer')).not.toBeInTheDocument();
    });

    it('still shows the address to set a secret for when another part of the request is wrong', async () => {
      renderAuth(<Harness secrets={fakeSecrets()} initial={{ ...withBearer, auth: { type: 'bearer', secret: 'my-token' } }} />);
      expect(screen.queryByText('Enter a valid request URL to set the secret for its address.')).not.toBeInTheDocument();
    });

    it('clears an old stop when Send is pressed again and goes out', async () => {
      const user = userEvent.setup();
      const send = fakeSend();
      const secrets = fakeSecrets();
      renderAuth(<Harness send={send} secrets={secrets} initial={withBearer} />);
      await user.click(screen.getByRole('button', { name: 'Send' }));
      await screen.findByText(/before sending/);
      secrets.status.mockImplementation(async (_o: string, names: string[]) => ({ status: 'ready', set: names }));
      await user.click(screen.getByRole('button', { name: 'Send' }));
      await waitFor(() => expect(send.send).toHaveBeenCalledOnce());
      expect(screen.queryByText(/before sending/)).not.toBeInTheDocument();
    });

    it('stops Send, names the secret and the address, and sends nothing when the secret is not set', async () => {
      const user = userEvent.setup();
      const send = fakeSend();
      render(<Harness send={send} secrets={fakeSecrets()} initial={withBearer} />);
      await user.click(screen.getByRole('button', { name: 'Send' }));
      expect(await screen.findByText('Set the secret "token" for https://api.test before sending.')).toBeInTheDocument();
      expect(send.send).not.toHaveBeenCalled();
    });

    it('sends the reference, not a value, when the secret is set, and clears the stop when the draft changes', async () => {
      const user = userEvent.setup();
      const send = fakeSend();
      const secrets = fakeSecrets();
      render(<Harness send={send} secrets={secrets} initial={withBearer} />);
      await user.click(screen.getByRole('button', { name: 'Send' }));
      await screen.findByText(/before sending/);
      secrets.status.mockImplementation(async (_o: string, names: string[]) => ({ status: 'ready', set: names }));
      await user.type(screen.getByLabelText('Request URL'), '/more');
      expect(screen.queryByText(/before sending/)).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Send' }));
      await waitFor(() => expect(send.send).toHaveBeenCalledOnce());
      const sent = (send.send as ReturnType<typeof vi.fn>).mock.calls[0]![0];
      expect(sent.definition.auth).toEqual({ type: 'bearer', values: { token: { secret: 'token' } } });
      expect(sent.variables).toEqual({});
    });

    it('does not send with authentication when the extension is too old, cannot be asked, or is another account', async () => {
      const user = userEvent.setup();
      const send = fakeSend();
      const { rerender } = render(<Harness send={send} secrets={fakeSecrets([], 'incompatible')} initial={withBearer} />);
      await user.click(screen.getByRole('button', { name: 'Send' }));
      expect((await screen.findAllByText('Update the Bhramastra extension to send requests with authentication.')).length).toBeGreaterThan(0);
      rerender(<Harness key="a" send={send} initial={withBearer} />);
      await user.click(screen.getByRole('button', { name: 'Send' }));
      expect(await screen.findByText('Connect the Bhramastra extension to send requests with authentication.')).toBeInTheDocument();
      rerender(<Harness key="b" send={send} secrets={fakeSecrets([], 'account_mismatch')} initial={withBearer} />);
      await user.click(screen.getByRole('button', { name: 'Send' }));
      expect((await screen.findAllByText('Use the same account in the Console and the extension.')).length).toBeGreaterThan(0);
      expect(send.send).not.toHaveBeenCalled();
    });

    it('does not ask about secrets for a request without authentication', async () => {
      const user = userEvent.setup();
      const secrets = fakeSecrets();
      const send = fakeSend();
      render(<Harness send={send} secrets={secrets} initial={{ ...EMPTY_DRAFT, url: 'https://api.test/items' }} />);
      await user.click(screen.getByRole('button', { name: 'Send' }));
      await waitFor(() => expect(send.send).toHaveBeenCalledOnce());
      expect(secrets.status).not.toHaveBeenCalled();
    });
  });

  describe('multipart and binary bodies', () => {
    it('adds text and file parts, blocks send until file is chosen, then sends base64 attachments and exposes Request summary without bytes', async () => {
      const user = userEvent.setup();
      const send = fakeSend({
        phase: 'done',
        result: { outcome: 'response', status: 200, truncated: false },
        status: 200,
        body: '{"ok":true}',
      });
      render(
        <Harness
          send={send}
          initial={{ ...EMPTY_DRAFT, method: 'POST', url: 'https://api.test/upload', bodyKind: 'multipart', multipartParts: [
            { id: 1, kind: 'file', key: 'doc', value: '', fileRef: 'paper.pdf', contentType: 'application/pdf', enabled: true },
          ] }}
        />,
      );
      await user.click(screen.getByRole('tab', { name: /Body/ }));
      expect(screen.getByText('Hint: paper.pdf')).toBeInTheDocument();

      // Missing file blocks Send and names the part.
      await user.click(screen.getByRole('button', { name: 'Send' }));
      expect(await screen.findByText('Choose a file for the "doc" part before sending.')).toBeInTheDocument();
      expect(send.send).not.toHaveBeenCalled();

      // Add a text part and pick a file.
      await user.click(screen.getByRole('button', { name: '+ Add Part' }));
      await user.type(screen.getByLabelText('Part 2 name'), 'caption');
      await user.type(screen.getByLabelText('Part 2 value'), 'hello');
      const file = new File(['file-canary-xyz'], 'paper.pdf', { type: 'application/pdf' });
      await user.upload(screen.getByLabelText('Choose file… (Part 1)'), file);
      expect(screen.getByText('paper.pdf')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Send' }));
      await waitFor(() => expect(send.send).toHaveBeenCalledOnce());
      const payload = (send.send as ReturnType<typeof vi.fn>).mock.calls[0]![0];
      expect(payload.definition.body.kind).toBe('multipart');
      expect(payload.attachments).toEqual([
        { partIndex: 0, fileName: 'paper.pdf', contentType: 'application/pdf', size: file.size, dataBase64: btoa('file-canary-xyz') },
      ]);
      expect(JSON.stringify(payload.definition)).not.toContain('file-canary-xyz');

      await user.click(screen.getByRole('button', { name: 'Request' }));
      const region = screen.getByRole('region', { name: 'Request as sent' });
      expect(within(region).getByText('paper.pdf')).toBeInTheDocument();
      expect(within(region).getByText('caption')).toBeInTheDocument();
      expect(region.textContent).not.toContain('file-canary-xyz');
    });

    it('removes a multipart part cleanly and handles binary file picker', async () => {
      const user = userEvent.setup();
      render(<Harness initial={{ ...EMPTY_DRAFT, method: 'POST', url: 'https://api.test/upload' }} />);
      await user.click(screen.getByRole('tab', { name: /Body/ }));
      await user.selectOptions(screen.getByLabelText('Body format'), 'multipart');
      await user.click(screen.getByRole('button', { name: '+ Add Part' }));
      await user.click(screen.getByRole('button', { name: 'Remove Part 1' }));
      expect(screen.getByText(/No form parts yet/)).toBeInTheDocument();

      await user.selectOptions(screen.getByLabelText('Body format'), 'binary');
      const bin = new File(['abc'], 'raw.bin', { type: 'application/octet-stream' });
      await user.upload(screen.getByLabelText('Choose file… (binary body)'), bin);
      expect(screen.getByText('raw.bin')).toBeInTheDocument();
    });
  });

  describe('Settings tab', () => {
    it('configures followRedirects, defaults maxRedirects to 10, clamps to 20, and toggles allowDowngrade', async () => {
      const user = userEvent.setup();
      const send = fakeSend();
      render(<Harness send={send} initial={{ ...EMPTY_DRAFT, url: 'https://api.test/start' }} />);
      await user.click(screen.getByRole('tab', { name: 'Settings' }));

      const follow = screen.getByRole('checkbox', { name: 'Follow redirects' });
      const maxInput = screen.getByLabelText('Max redirects (0–20)');
      const downgrade = screen.getByRole('checkbox', { name: 'Allow HTTPS → HTTP redirect downgrade' });
      expect(maxInput).toBeDisabled();
      expect(downgrade).toBeDisabled();

      await user.click(follow);
      expect(maxInput).toHaveValue(10);
      await user.clear(maxInput);
      await user.type(maxInput, '25');
      expect(maxInput).toHaveValue(20);
      await user.click(downgrade);

      await user.click(screen.getByRole('button', { name: 'Send' }));
      await waitFor(() => expect(send.send).toHaveBeenCalledOnce());
      expect((send.send as ReturnType<typeof vi.fn>).mock.calls[0]![0].definition.settings).toMatchObject({
        followRedirects: true,
        maxRedirects: 20,
        allowDowngrade: true,
      });
    });
    it('shows a production banner and blocks sends outside the environment allowedHosts list', async () => {
      const user = userEvent.setup();
      const send = fakeSend();
      render(
        <RequestEditor
          draft={{ ...EMPTY_DRAFT, url: 'https://blocked.example.com/v1' }}
          onChange={vi.fn()}
          send={send}
          environmentKind="production"
          environmentName="Prod"
          allowedHosts={['api.prod.example.com']}
        />,
      );
      expect(screen.getByText(/Sending against production environment "Prod"/)).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Send' }));
      expect(await screen.findByText(/Host not allowed by "Prod" \(api\.prod\.example\.com\)/)).toBeInTheDocument();
      expect(send.send).not.toHaveBeenCalled();
    });
  });

  describe('UX polish controls', () => {
    it('promotes the starter parameter row continuously on typing and hides zero count badges', async () => {
      const user = userEvent.setup();
      window.localStorage.removeItem('bhramastra:wb:response-layout');
      render(<Harness send={fakeSend()} />);

      expect(screen.getByRole('tab', { name: 'Params' })).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: 'Headers' })).toBeInTheDocument();

      await user.type(screen.getByRole('textbox', { name: 'New Parameter name' }), 'limit');
      expect(screen.getByRole('textbox', { name: 'Parameter 1 name' })).toHaveValue('limit');
      expect(screen.queryByRole('textbox', { name: 'Parameter 2 name' })).not.toBeInTheDocument();
      expect(screen.getByRole('tab', { name: 'Params 1' })).toBeInTheDocument();
    });

    it('renders a keyboard-resizable split handle in right-split mode and resets on double-click', async () => {
      const user = userEvent.setup();
      window.localStorage.setItem('bhramastra:wb:response-layout', 'right');
      window.localStorage.removeItem('bhramastra:wb:split-ratio');
      render(<Harness send={fakeSend()} />);

      const sep = screen.getByRole('separator', { name: 'Resize request and response panes' });
      expect(sep).toHaveAttribute('aria-valuenow', '58');
      sep.focus();
      await user.keyboard('{ArrowRight}');
      expect(sep).toHaveAttribute('aria-valuenow', '60');
      await user.keyboard('{End}');
      expect(sep).toHaveAttribute('aria-valuenow', '72');
      await user.keyboard('{Home}');
      expect(sep).toHaveAttribute('aria-valuenow', '38');
      await user.dblClick(sep);
      expect(sep).toHaveAttribute('aria-valuenow', '58');
      window.localStorage.removeItem('bhramastra:wb:response-layout');
      window.localStorage.removeItem('bhramastra:wb:split-ratio');
    });
  });
});
