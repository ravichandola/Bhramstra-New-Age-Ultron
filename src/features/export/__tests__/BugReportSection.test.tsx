import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { setAiProvider, useAiStore } from '../../../store/useAiStore';
import { useReplayStore } from '../../../store/useReplayStore';
import { detectTestData } from '../../../testdata/plan';
import { BugReportSection } from '../BugReportSection';

const session: any = { id: 'sess-1234', targetLabel: 'Shop', origin: 'shop.test', baseUrl: 'https://shop.test', entryRoute: '/', gaps: [] };
const actions: any[] = [
  { id: 'a1', sessionId: 's', step: 1, kind: 'input', elementType: 'text box', label: 'Enter "4111 1111 1111 1111" in "Card" text box', result: 'Entered "4111 1111 1111 1111"', inputValue: '4111 1111 1111 1111', timestamp: 1, selector: '#c', durationMs: 0 },
  { id: 'a2', sessionId: 's', step: 2, kind: 'click', label: 'Click on "Pay" button', result: '', timestamp: 2, selector: '#p', durationMs: 0 },
];
const failing = (over = {}): any => ({ id: 'c1', sessionId: 's', kind: 'visible', selector: '#done', expectedValue: '', actualValue: 'not visible', status: 'fail', createdAt: 5, ...over });

beforeEach(() => {
  useReplayStore.setState({ sessionId: null, result: null });
  useAiStore.setState({ availability: 'checking', status: 'idle', task: null, progress: 0, error: null, bugDrafts: {} });
  setAiProvider({ availability: async () => 'unsupported', prepare: async () => {}, generateJson: async () => ({}) });
});

describe('BugReportSection', () => {
  it('says so when nothing failed', () => {
    render(<BugReportSection session={session} actions={actions} checkpoints={[failing({ status: 'pass' })]} variables={[]} />);
    expect(screen.getByTestId('bug-report-empty')).toBeInTheDocument();
  });

  it('shows a report for a failed checkpoint with typed secrets replaced, even when export parameterization is off', () => {
    render(<BugReportSection session={session} actions={actions} checkpoints={[failing()]} variables={detectTestData(actions)} />);
    const preview = screen.getByTestId('bug-export-preview');
    expect(preview).toHaveTextContent('Steps to reproduce');
    expect(preview).toHaveTextContent('TEST_DATA.card');
    expect(preview.textContent).not.toContain('4111');
    expect(screen.queryByTestId('ai-bug-btn')).not.toBeInTheDocument();
  });

  it('lets the user pick between a failed checkpoint and a failed replay', async () => {
    useReplayStore.setState({ sessionId: session.id, result: { passed: false, durationMs: 1, error: 'Timeout 5000ms', steps: [{ title: 'Step 2: Click on "Pay" button', status: 'failed' }] } });
    render(<BugReportSection session={session} actions={actions} checkpoints={[failing()]} variables={[]} />);
    await userEvent.click(screen.getByTestId('bug-failure-select'));
    await userEvent.click(screen.getByRole('option', { name: /Replay failed at/ }));
    expect(screen.getByTestId('bug-export-preview')).toHaveTextContent('Timeout 5000ms');
  });

  it('rewords the report with AI and can go back to plain wording', async () => {
    setAiProvider({
      availability: async () => 'available', prepare: async () => {},
      generateJson: async () => ({ title: 'Order confirmation never appears', expected: 'The confirmation is shown', actual: 'The confirmation stays hidden' }),
    });
    render(<BugReportSection session={session} actions={actions} checkpoints={[failing()]} variables={[]} />);
    await userEvent.click(await screen.findByTestId('ai-bug-btn'));
    await waitFor(() => expect(screen.getByTestId('bug-export-preview')).toHaveTextContent('# Order confirmation never appears'));
    await userEvent.click(screen.getByText('Use plain wording'));
    expect(screen.getByTestId('bug-export-preview')).not.toHaveTextContent('Order confirmation never appears');
  });
});
