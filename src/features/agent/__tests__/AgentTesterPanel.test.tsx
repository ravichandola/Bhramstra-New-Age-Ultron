import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { useAgentStore } from '../../../store/useAgentStore';
import { AgentTesterPanel } from '../AgentTesterPanel';

const baseState = { phase: 'idle' as const, steps: [], bugs: [], pages: [], approval: null, result: null, recordedActions: 0, error: null, keyConfig: null, level: 'experienced' as const };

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
    expect(screen.getByTestId('agent-start')).toBeEnabled();
    expect(screen.queryByTestId('agent-key-input')).toBeNull();
  });

  it('shows a risky action card and passes the decision on', async () => {
    let decision = '';
    useAgentStore.setState({ phase: 'running', approval: { elementId: 4, name: 'Delete account', reason: 'looks destructive', url: 'https://x.test' }, decideApproval: (d) => { decision = d; } });
    const user = userEvent.setup();
    render(<AgentTesterPanel />);
    expect(screen.getByTestId('agent-approval')).toHaveTextContent('Delete account');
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
});
