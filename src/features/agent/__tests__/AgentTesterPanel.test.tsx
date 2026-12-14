import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { useAgentStore } from '../../../store/useAgentStore';
import { AgentTesterPanel } from '../AgentTesterPanel';
import { AgentApprovalPrompt } from '../AgentApprovalPrompt';

const baseState = { phase: 'idle' as const, steps: [], bugs: [], pages: [], approval: null, result: null, recordedActions: 0, error: null, keyConfig: null, level: 'experienced' as const, targetUrl: '', sso: null, testWindow: null, cleanBrowser: true, diagnostics: null };

describe('AgentTesterPanel', () => {
  beforeEach(() => {
    (globalThis as any).chrome = { storage: { local: { get: async () => ({}), set: async () => {}, remove: async () => {} } } };
    useAgentStore.setState({ ...baseState, hydrate: async () => {} });
  });

  it('needs a key for the experienced tester but not the junior one', async () => {
    const user = userEvent.setup();
    render(<AgentTesterPanel />);
    expect(screen.getByTestId('agent-start')).toBeDisabled();
    await user.click(screen.getByTestId('agent-level-junior'));
    await user.type(screen.getByTestId('agent-url'), 'https://app.test');
    expect(screen.getByTestId('agent-start')).toBeEnabled();
    expect(screen.queryByTestId('agent-key-input')).toBeNull();
  });

  it('will not start without an address to test', async () => {
    useAgentStore.setState({ level: 'junior' });
    render(<AgentTesterPanel />);
    expect(screen.getByTestId('agent-start')).toBeDisabled();
  });

  it('defaults to a fresh browser and warns when it is switched off', async () => {
    const user = userEvent.setup();
    render(<AgentTesterPanel />);
    expect(screen.getByTestId('agent-clean')).toBeChecked();
    await user.click(screen.getByTestId('agent-clean'));
    expect(useAgentStore.getState().cleanBrowser).toBe(false);
    expect(screen.getByText(/old logins and cached files/)).toBeInTheDocument();
  });

  it('lets the tester pick a single sign-in provider and explains what it needs', async () => {
    const user = userEvent.setup();
    render(<AgentTesterPanel />);
    expect(screen.queryByTestId('agent-sso-note')).toBeNull();
    await user.click(screen.getByTestId('agent-sso-github'));
    expect(useAgentStore.getState().sso).toBe('github');
    expect(screen.getByTestId('agent-sso-note')).toHaveTextContent('GitHub');
    await user.click(screen.getByTestId('agent-sso-form'));
    expect(useAgentStore.getState().sso).toBeNull();
  });

  it('shows a risky action card and passes the decision on', async () => {
    let decision = '';
    useAgentStore.setState({ phase: 'running', approval: { elementId: 4, name: 'Delete account', reason: 'looks destructive', url: 'https://x.test' }, decideApproval: (d) => { decision = d; } });
    const user = userEvent.setup();
    render(<><AgentApprovalPrompt /><AgentTesterPanel /></>);
    expect(screen.getByTestId('agent-approval')).toHaveTextContent('Delete account');
    expect(screen.getByTestId('agent-approve-skip')).toHaveFocus();
    await user.click(screen.getByTestId('agent-approve-skip'));
    expect(decision).toBe('skip');
  });

  it('lists the live log, bugs and the test-case handoff', () => {
    act(() => useAgentStore.setState({
      phase: 'finished',
      steps: [{ n: 1, url: 'https://x.test', label: 'click [3] "Sign in"', action: {} as never, result: { ok: true, status: 'done', message: 'Clicked.' }, describe: null, seen: [], targetName: null }],
      bugs: [{ id: 'b1', title: 'No error on empty submit', expected: 'A required message', severity: 'high', url: 'https://x.test', step: 1, thought: '', evidence: ['nothing shown'] }],
      recordedActions: 5,
      result: { status: 'completed', summary: 'Done.', steps: [], bugs: [], skipped: ['Pay now'], pagesVisited: ['https://x.test'], approxTokens: 1200 },
    }));
    render(<AgentTesterPanel />);
    expect(screen.getByTestId('agent-log')).toHaveTextContent('Sign in');
    expect(screen.getByTestId('agent-bugs')).toHaveTextContent('No error on empty submit');
    expect(screen.getByTestId('agent-summary')).toHaveTextContent('Risky, skipped: Pay now');
    expect(screen.getByTestId('agent-handoff')).toHaveTextContent('draft test case is waiting in Review');
  });

  it('shows what the browser reported, or why it could not', () => {
    const empty = { available: true, console: [], exceptions: [], requestProblems: [], findings: [], totals: { requests: 12, transferBytes: 2048, failedRequests: 0 } };
    act(() => useAgentStore.setState({ phase: 'finished', diagnostics: { ...empty, console: [{ level: 'error', text: 'Boom', count: 2 }], requestProblems: [{ method: 'GET', url: 'https://x.test/api', reason: 'HTTP 500', count: 1 }] } }));
    const { unmount } = render(<AgentTesterPanel />);
    expect(screen.getByTestId('agent-diag-console')).toHaveTextContent('Boom ×2');
    expect(screen.getByTestId('agent-diag-requests')).toHaveTextContent('HTTP 500');
    unmount();
    act(() => useAgentStore.setState({ diagnostics: { ...empty, available: false, unavailableReason: 'Another debugger is attached' } }));
    render(<AgentTesterPanel />);
    expect(screen.getByTestId('agent-diagnostics-unavailable')).toHaveTextContent('Another debugger is attached');
  });
});
