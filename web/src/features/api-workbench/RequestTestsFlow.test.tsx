import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { applyExtraction, NO_RUN_VARIABLES, type RunVariables } from '../../domain/runVariables';
import { EMPTY_DRAFT, type Draft } from './draftRequest';
import { RequestEditor } from './RequestEditor';
import { RequestTestsEditor } from './RequestTestsEditor';
import { IDLE, type SendState } from './sendState';
import type { WorkbenchSend } from './useWorkbenchSend';

const TOKEN = 'tok-SECRET-abcdef123456';

const loginDraft: Draft = {
  ...EMPTY_DRAFT,
  method: 'POST',
  url: 'https://api.test/login',
  tests: [{ id: 1, type: 'status', op: 'eq', target: '', expected: '200' }, { id: 2, type: 'jsonPath', op: 'exists', target: '$.user.id', expected: '' }],
  extractions: [{ id: 1, name: 'token', from: 'jsonPath', expr: '$.access_token' }, { id: 2, name: 'userId', from: 'jsonPath', expr: '$.user.id' }],
};
const meDraft: Draft = {
  ...EMPTY_DRAFT,
  url: 'https://api.test/users/{{userId}}',
  headers: [{ id: 1, key: 'Authorization', value: 'Bearer {{token}}', enabled: true }],
};

const done = (over: Partial<SendState> = {}): SendState => ({
  ...IDLE,
  phase: 'done',
  status: 200,
  headers: [['content-type', 'application/json']],
  body: JSON.stringify({ access_token: TOKEN, user: { id: 42 } }),
  result: { outcome: 'response', status: 200, truncated: false },
  ...over,
});

function fakeSend(state: SendState = IDLE): WorkbenchSend {
  return { available: true, state, elapsedMs: 80, busy: false, send: vi.fn(() => true), cancel: vi.fn(), reset: vi.fn() };
}

function Page({ send }: { send: WorkbenchSend }) {
  const [draft, setDraft] = useState(loginDraft);
  const [run, setRun] = useState<RunVariables>(NO_RUN_VARIABLES);
  return (
    <>
      <button type="button" onClick={() => setDraft(meDraft)}>Open second request</button>
      <RequestEditor
        draft={draft}
        onChange={setDraft}
        send={send}
        runVariables={run}
        onChecked={({ variables, secretNames, from }) => setRun((current) => applyExtraction(current, variables, secretNames, from))}
        onClearRunVariables={() => setRun(NO_RUN_VARIABLES)}
      />
    </>
  );
}

describe('saved checks in Send', () => {
  it('a login extracts a token and the next request uses it, and the page never shows it', async () => {
    const user = userEvent.setup();
    const first = fakeSend();
    const { rerender } = render(<Page send={first} />);
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(first.send).toHaveBeenCalledOnce());

    // The response arrives.
    const arrived = fakeSend(done());
    (arrived.send as ReturnType<typeof vi.fn>) = first.send as ReturnType<typeof vi.fn>;
    await act(async () => { rerender(<Page send={arrived} />); });

    await user.click(screen.getByRole('button', { name: 'Tests' }));
    const panel = within(screen.getByRole('region', { name: 'Saved checks' }));
    expect(panel.getByRole('status')).toHaveTextContent('All checks passed');
    expect(panel.getByText('{{token}}')).toBeInTheDocument();
    expect(panel.getByText('Set (hidden)')).toBeInTheDocument();
    expect(panel.getByText('Set to 42')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(TOKEN);

    // The kept values are listed masked in the Variables tab.
    fireEvent.click(screen.getAllByRole('tab', { name: /Variables/ })[0]!);
    expect(screen.getByText(/From earlier responses/)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(TOKEN);

    // Another request uses {{token}} and {{userId}} without typing them.
    await user.click(screen.getByRole('button', { name: 'Open second request' }));
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(first.send).toHaveBeenCalledTimes(2));
    expect(first.send).toHaveBeenLastCalledWith(expect.objectContaining({
      variables: expect.objectContaining({ token: TOKEN, userId: '42' }),
    }));
    expect(document.body.textContent).not.toContain(TOKEN);
  });

  it('a check that cannot run says Not checked and the summary needs attention', async () => {
    const user = userEvent.setup();
    const first = fakeSend();
    const { rerender } = render(<Page send={first} />);
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await act(async () => { rerender(<Page send={fakeSend(done({ result: { outcome: 'response', status: 200, truncated: true } }))} />); });
    await user.click(screen.getByRole('button', { name: 'Tests' }));
    const panel = within(screen.getByRole('region', { name: 'Saved checks' }));
    expect(panel.getByRole('status')).toHaveTextContent('Some checks could not run');
    expect(panel.getAllByText('Not checked').length).toBeGreaterThan(0);
  });

  it('does not send while a check is not valid and opens the Tests tab', async () => {
    const user = userEvent.setup();
    const send = fakeSend();
    render(<RequestEditor draft={{ ...loginDraft, tests: [{ id: 1, type: 'status', op: 'eq', target: '', expected: 'abc' }] }} onChange={() => undefined} send={send} />);
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(send.send).not.toHaveBeenCalled();
    expect(await screen.findByText(/Fix the checks before sending/)).toBeInTheDocument();
  });
});

describe('Tests editor', () => {
  it('adds, edits and removes a check and a kept value, and explains a bad row', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    function Editor() {
      const [state, setState] = useState<{ tests: Draft['tests']; extractions: Draft['extractions'] }>({ tests: [], extractions: [] });
      return <RequestTestsEditor {...state} onChange={(next) => { onChange(next); setState((c) => ({ ...c, ...next })); }} />;
    }
    render(<Editor />);
    await user.click(screen.getByRole('button', { name: '+ Add check' }));
    expect(screen.getByLabelText('Check 1 type')).toHaveValue('status');
    await user.clear(screen.getByLabelText(/Check 1 Code, codes/));
    await user.type(screen.getByLabelText(/Check 1 Code, codes/), 'abc');
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a status code, such as 200.');

    await user.selectOptions(screen.getByLabelText('Check 1 type'), 'jsonPath');
    expect(screen.getByLabelText('Check 1 condition')).toHaveValue('exists');
    expect(screen.queryByLabelText(/Check 1 Value/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove Check 1' }));
    expect(screen.queryByLabelText('Check 1 type')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '+ Add value' }));
    await user.type(screen.getByLabelText('Value 1 variable name'), '1bad');
    expect(screen.getByRole('alert')).toHaveTextContent(/cannot start with a digit/);
    await user.click(screen.getByRole('button', { name: 'Remove Value 1' }));
    expect(screen.queryByLabelText('Value 1 variable name')).not.toBeInTheDocument();
  });

  it('is read-only when asked', () => {
    render(<RequestTestsEditor tests={loginDraft.tests} extractions={loginDraft.extractions} onChange={() => undefined} readOnly />);
    expect(screen.getByRole('button', { name: '+ Add check' })).toBeDisabled();
    expect(screen.getByLabelText('Check 1 type')).toBeDisabled();
  });
});
