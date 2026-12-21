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
    await user.selectOptions(screen.getByLabelText('Body'), 'raw');
    await user.type(screen.getByLabelText('Body text'), 'café');
    await user.click(screen.getByRole('button', { name: 'Validate request' }));
    expect(screen.getByText('Choose No body for GET and HEAD requests.')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Method'), 'POST');
    await user.click(screen.getByRole('tab', { name: /Body/ }));
    await user.clear(screen.getByLabelText('Content type'));
    await user.click(screen.getByRole('button', { name: 'Validate request' }));
    expect(screen.getByText('Enter a valid content type for the request body.')).toBeInTheDocument();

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

  it('switches section tabs, prettifies JSON body, toggles response layout, and shows the cURL preview', async () => {
    const user = userEvent.setup();
    render(<Harness send={fakeSend()} />);
    await user.click(screen.getByLabelText('Request URL'));
    await user.paste('https://api.example.test/orders');

    await user.click(screen.getByRole('tab', { name: /Body/ }));
    expect(screen.queryByRole('group', { name: 'Query parameters' })).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Body'), 'raw');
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
});
