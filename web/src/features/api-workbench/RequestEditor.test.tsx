import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { EMPTY_DRAFT } from './draftRequest';
import { RequestEditor } from './RequestEditor';
import { IDLE, type SendState } from './sendState';
import type { WorkbenchSend } from './useWorkbenchSend';

/** The editor is controlled, so a test holds the draft the way the page does. */
function Harness({ send }: { send?: WorkbenchSend }) {
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  return <RequestEditor draft={draft} onChange={setDraft} send={send} />;
}

function fakeSend(state: Partial<SendState> = {}, over: Partial<WorkbenchSend> = {}): WorkbenchSend {
  const full = { ...IDLE, ...state };
  return {
    available: true, state: full, elapsedMs: null, busy: ['connecting', 'approval', 'sending'].includes(full.phase),
    send: vi.fn(), cancel: vi.fn(), reset: vi.fn(), ...over,
  };
}

describe('Workbench request editor', () => {
  it('resolves variables, counts repeated queries and skips disabled headers', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByLabelText('Request URL'));
    await user.paste('https://{{host}}/items?tag=original');
    await user.click(screen.getByRole('button', { name: 'Validate request' }));
    expect(screen.getByText('Add values for the variables used in this request.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Add variable' }));
    await user.type(screen.getByLabelText('Variable 1 name'), 'host');
    await user.type(screen.getByLabelText('Variable 1 value'), 'api.example.test');
    await user.click(screen.getByRole('button', { name: 'Add parameter' }));
    await user.type(screen.getByLabelText('Parameter 1 name'), 'tag');
    await user.type(screen.getByLabelText('Parameter 1 value'), 'another tag');
    await user.click(screen.getByRole('button', { name: 'Add header' }));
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
    await user.selectOptions(screen.getByLabelText('Body'), 'raw');
    await user.type(screen.getByLabelText('Body text'), 'café');
    await user.click(screen.getByRole('button', { name: 'Validate request' }));
    expect(screen.getByText('Choose No body for GET and HEAD requests.')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Method'), 'POST');
    await user.clear(screen.getByLabelText('Content type'));
    await user.click(screen.getByRole('button', { name: 'Validate request' }));
    expect(screen.getByText('Enter a valid content type for the request body.')).toBeInTheDocument();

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

  describe('authentication', () => {
    const pickType = async (user: ReturnType<typeof userEvent.setup>, label: string) =>
      user.selectOptions(screen.getByLabelText('Type'), label);

    it('starts with none and shows no secret field', () => {
      render(<Harness />);
      expect(screen.getByLabelText('Type')).toHaveValue('none');
      expect(screen.queryByLabelText(/secret name/)).not.toBeInTheDocument();
    });

    it('asks only for a secret name for Bearer, says the value is entered in the extension, and shows it in the preview', async () => {
      const user = userEvent.setup();
      render(<Harness />);
      await user.type(screen.getByLabelText('Request URL'), 'https://api.test/items');
      await pickType(user, 'Bearer token');
      expect(screen.getByLabelText('Token secret name')).toHaveValue('token');
      expect(screen.getByText(/The value is entered in the extension, never here/)).toBeInTheDocument();
      expect(screen.queryByLabelText(/Password|Value/i)).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Validate request' }));
      const preview = within(screen.getByRole('region', { name: 'Request preview' }));
      expect(preview.getByText('Bearer token (secret token)')).toBeInTheDocument();
    });

    it('shows the header or query choice and name for an API key, and the user name for Basic', async () => {
      const user = userEvent.setup();
      render(<Harness />);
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
      render(<Harness />);
      await user.type(screen.getByLabelText('Request URL'), 'https://api.test/items');
      await pickType(user, 'Bearer token');
      const name = screen.getByLabelText('Token secret name');
      await user.clear(name);
      await user.type(name, 'Token');
      await user.click(screen.getByRole('button', { name: 'Validate request' }));
      expect(screen.getByText(/Name the secret with lower-case letters/)).toBeInTheDocument();

      await user.clear(name);
      await user.type(name, 'token');
      await user.click(screen.getByRole('button', { name: 'Add header' }));
      await user.type(screen.getByLabelText('Header 1 name'), 'Authorization');
      await user.click(screen.getByRole('button', { name: 'Validate request' }));
      expect(screen.getByText('Remove the Authorization header or set Authentication to None.')).toBeInTheDocument();
    });
  });
});
