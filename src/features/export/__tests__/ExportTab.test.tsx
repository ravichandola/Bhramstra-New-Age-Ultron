import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { useSessionStore } from '../../../store/useSessionStore';
import { useTestCaseStore } from '../../../store/useTestCaseStore';
import type { TestCase, TestCaseStep } from '../../../testcase/types';
import type { ActionItem, RecordingSession } from '../../../types/session';
import { ReportsExportSection } from '../ExportTab';

const session = { id: 'sess-1', origin: 'http://app.test', entryRoute: '/', targetLabel: 'App', startedAt: 0, status: 'stopped', segments: [], gaps: [] } as unknown as RecordingSession;
const click = (id: string, label: string, timestamp: number): ActionItem => ({ id, sessionId: session.id, step: timestamp, kind: 'click', elementType: 'button', label, selector: `#${id}`, timestamp, durationMs: 0, result: `Clicked ${label}` });
const actions = [click('draft', 'Click on "Save draft" button', 1), click('submit', 'Click on "Submit order" button', 2), click('cart', 'Click on "Cart" button', 3)];
const step = (id: string, extra: Partial<TestCaseStep> = {}): TestCaseStep => ({ id: `tcs-${id}`, actionId: id, step: 1, action: id, expected: '', assertion: null, assertValue: '', target: '', observed: '', validation: 'inferred', included: true, edited: false, ...extra });

async function openPlaywrightPreview() {
  const user = userEvent.setup();
  render(<ReportsExportSection />);
  await user.click(screen.getByTestId('export-functional-toggle'));
  await user.click(screen.getByTestId('export-download-btn'));
  return screen.getByTestId('export-preview').textContent ?? '';
}

beforeEach(() => {
  useSessionStore.setState({ session, actions, checkpoints: [], activeDurationMs: 0 });
  useTestCaseStore.setState({ testCases: [] });
});

describe('Export follows the test case from Review', () => {
  it('says that replay runs the recording when there is no test case', async () => {
    const spec = await openPlaywrightPreview();
    expect(screen.getByTestId('replay-source')).toHaveTextContent('Replay runs the recording as captured.');
    expect(spec.indexOf('#draft')).toBeLessThan(spec.indexOf('#submit'));
    expect(spec).toContain('#cart');
  });

  it('runs the steps in the order Review shows, without the deleted one', async () => {
    useTestCaseStore.setState({
      testCases: [{ id: session.id, sessionId: session.id, title: 'Order', status: 'draft', steps: [step('submit'), step('draft'), step('cart', { included: false })] } as TestCase],
    });

    const spec = await openPlaywrightPreview();

    expect(screen.getByTestId('replay-source')).toHaveTextContent('run the test case from Review (2 steps)');
    expect(spec.indexOf('#submit')).toBeLessThan(spec.indexOf('#draft'));
    expect(spec).not.toContain('#cart');
  });

  it('leaves a guessed check out of a draft, and says so', async () => {
    const guessed = step('submit', { assertion: 'text_contains', assertValue: 'Order saved', target: '#outcome', validation: 'observed' });
    useTestCaseStore.setState({ testCases: [{ id: session.id, sessionId: session.id, title: 'Order', status: 'draft', steps: [guessed] } as TestCase] });

    const draftSpec = await openPlaywrightPreview();

    expect(screen.getByTestId('replay-source')).toHaveTextContent('1 check guessed from the recording is not run until reviewed.');
    expect(draftSpec).not.toContain('Order saved');
  });

  it('runs every check of an authorized case, and mentions no skipped check', async () => {
    const guessed = step('submit', { assertion: 'text_contains', assertValue: 'Order saved', target: '#outcome', validation: 'observed' });
    useTestCaseStore.setState({ testCases: [{ id: session.id, sessionId: session.id, title: 'Order', status: 'approved', steps: [guessed] } as TestCase] });

    const spec = await openPlaywrightPreview();

    expect(screen.getByTestId('replay-source')).not.toHaveTextContent('not run until reviewed');
    expect(spec).toContain('Order saved');
  });
});
