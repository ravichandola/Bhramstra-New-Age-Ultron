import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { ReviewTab } from '../../review/ReviewTab';
import { clearAllDatabases, db } from '../../../storage/db';
import { useFeedbackStore } from '../../../shared/confirm';
import { useManualStore } from '../../../store/useManualStore';
import { useRegressionStore } from '../../../store/useRegressionStore';
import { useSessionStore } from '../../../store/useSessionStore';
import { useSuiteStore } from '../../../store/useSuiteStore';
import { useTestCaseStore } from '../../../store/useTestCaseStore';
import { generateTestCase } from '../../../testcase/generate';
import { snapshotRecording } from '../../../testcase/recording';
import type { TestCase } from '../../../testcase/types';
import type { ActionItem, RecordingSession } from '../../../types/session';
import { TestRepositoryTab } from '../TestRepositoryTab';

const session = { id: 's', targetId: 't', targetLabel: 'Shop', origin: 'x', baseUrl: 'http://127.0.0.1:9', entryRoute: '/', status: 'stopped', collector: 'Stopped', startedAt: 0, stoppedAt: 1, segments: [], gaps: [] } as RecordingSession;
const action = { id: 'a', sessionId: 's', step: 1, kind: 'click', label: 'button "Go"', timestamp: 1, selector: 'b', durationMs: 0, result: 'ok' } as ActionItem;
const tc = (id: string, title: string, over: Partial<TestCase> = {}): TestCase => ({
  ...generateTestCase({ ...session, id }, [{ ...action, sessionId: id }], []), title,
  status: 'approved', reviewer: 'Rita', decidedAt: 1, recording: snapshotRecording({ ...session, id }, [action], []), ...over,
});

async function setup(cases: TestCase[]) {
  await db.open();
  await clearAllDatabases();
  localStorage.clear();
  useRegressionStore.getState().reset();
  useSuiteStore.getState().reset();
  useManualStore.getState().reset();
  useTestCaseStore.setState({ testCases: cases });
  await Promise.all([useSuiteStore.getState().load(), useManualStore.getState().load()]);
}

const confirmYes = async () => {
  await waitFor(() => expect(useFeedbackStore.getState().request).not.toBeNull());
  useFeedbackStore.getState().request!.resolve(true);
};

describe('Test repository tab', () => {
  beforeEach(async () => {
    await setup([tc('a', 'Login journey'), tc('b', 'Checkout journey'), tc('d', 'Draft one', { status: 'draft', recording: undefined }), tc('old', 'Legacy', { recording: undefined })]);
  });

  it('has Manual suite and Automation suite at the top, counts authorized test cases, and points to Review for the rest', () => {
    render(<TestRepositoryTab />);
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Manual suite', 'Automation suite', 'Elements', 'Blocks']);
    expect(screen.getByTestId('repo-tab-manual')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('repo-count')).toHaveTextContent('3');
    expect(screen.getByTestId('repo-waiting')).toHaveTextContent('1 test case is waiting for authorization in Review.');
    fireEvent.click(screen.getByRole('button', { name: 'Open Review' }));
    expect(useSessionStore.getState().activeTab).toBe('review');
    fireEvent.click(screen.getByTestId('repo-tab-automation'));
    expect(screen.getByTestId('automation-section')).toBeInTheDocument();
    expect(screen.queryByTestId('manual-section')).not.toBeInTheDocument();
  });

  it('moves between the four views with the arrow keys, Home and End, and keeps only the selected tab in the Tab order', () => {
    render(<TestRepositoryTab />);
    const tab = (id: string) => screen.getByTestId(`repo-tab-${id}`);
    expect(screen.getAllByRole('tab').map((t) => t.getAttribute('tabindex'))).toEqual(['0', '-1', '-1', '-1']);
    fireEvent.keyDown(tab('manual'), { key: 'ArrowRight' });
    expect(tab('automation')).toHaveAttribute('aria-selected', 'true');
    expect(tab('automation')).toHaveFocus();
    fireEvent.keyDown(tab('automation'), { key: 'End' });
    expect(tab('blocks')).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(tab('blocks'), { key: 'ArrowRight' });
    expect(tab('manual')).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(tab('manual'), { key: 'ArrowLeft' });
    expect(tab('blocks')).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(tab('blocks'), { key: 'Home' });
    expect(tab('manual')).toHaveFocus();
  });

  describe('manual suite', () => {
    it('makes a suite, clubs authorized test cases only, and removes one', async () => {
      render(<TestRepositoryTab />);
      expect(screen.getByTestId('manual-empty')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('manual-suite-new'));
      fireEvent.change(screen.getByTestId('manual-suite-name'), { target: { value: 'Smoke pack' } });
      fireEvent.click(screen.getByTestId('manual-suite-save'));
      expect(await screen.findByTestId('manual-no-cases')).toBeInTheDocument();
      expect(screen.getByTestId('manual-suite-select')).toHaveTextContent('Smoke pack (0)');

      // The draft is not offered; the authorized ones, including the one without a recording, are.
      fireEvent.click(screen.getByText(/Add test cases/));
      expect(screen.queryByTestId('manual-pick-d')).not.toBeInTheDocument();
      fireEvent.click(screen.getByTestId('manual-pick-a'));
      fireEvent.click(screen.getByTestId('manual-pick-old'));
      fireEvent.click(screen.getByTestId('manual-add-selected'));
      expect(await screen.findByTestId('manual-member-a')).toHaveTextContent('Login journey');
      expect(screen.getByTestId('manual-member-old')).toBeInTheDocument();
      expect(screen.getByTestId('manual-suite-select')).toHaveTextContent('Smoke pack (2)');
      expect(screen.queryByTestId('manual-pick-a')).not.toBeInTheDocument();

      fireEvent.click(screen.getByTestId('manual-edit-list'));
      fireEvent.click(screen.getByTestId('manual-remove-old'));
      await waitFor(() => expect(screen.queryByTestId('manual-member-old')).not.toBeInTheDocument());
    });

    it('runs the suite by hand: mark each test case, add a note, finish, and see it in past runs', async () => {
      await useManualStore.getState().create('Smoke');
      await useManualStore.getState().addCases(['a', 'b']);
      render(<TestRepositoryTab />);
      fireEvent.change(screen.getByTestId('manual-tester'), { target: { value: 'Rita' } });
      fireEvent.click(screen.getByTestId('manual-start'));
      expect(await screen.findByTestId('manual-run-progress')).toHaveTextContent('0 of 2 done · Rita');
      expect(screen.getByTestId('manual-case-a')).toHaveTextContent('Steps (');
      // While a run is open the suite cannot be reshaped.
      expect(screen.queryByTestId('manual-cases')).not.toBeInTheDocument();
      expect(screen.queryByTestId('manual-add')).not.toBeInTheDocument();

      fireEvent.click(screen.getByTestId('manual-mark-a-passed'));
      fireEvent.click(screen.getByTestId('manual-mark-b-failed'));
      await waitFor(() => expect(screen.getByTestId('manual-run-progress')).toHaveTextContent('2 of 2 done'));
      const note = screen.getByTestId('manual-note-b');
      fireEvent.change(note, { target: { value: 'Pay button missing' } });
      fireEvent.blur(note);
      await waitFor(() => expect(useManualStore.getState().runs[0]!.results[1]!.note).toBe('Pay button missing'));

      fireEvent.click(screen.getByTestId('manual-finish'));
      const history = await screen.findByTestId('manual-history');
      expect(history).toHaveTextContent('Failed');
      expect(within(history).getByText(/1 passed, 1 failed/)).toBeInTheDocument();
      expect(screen.queryByTestId('manual-run')).not.toBeInTheDocument();
      expect(screen.getByTestId('manual-start')).toBeEnabled();
    });

    it('continues a run in progress after the panel is opened again', async () => {
      await useManualStore.getState().create('Smoke');
      await useManualStore.getState().addCases(['a']);
      await useManualStore.getState().start(useTestCaseStore.getState().testCases);
      const first = render(<TestRepositoryTab />);
      first.unmount();
      render(<TestRepositoryTab />);
      expect(screen.getByTestId('manual-run')).toBeInTheDocument();
      expect(screen.queryByTestId('manual-start')).not.toBeInTheDocument();
    });

    it('deletes a suite after confirmation and leaves the test cases alone', async () => {
      await useManualStore.getState().create('Smoke');
      await useManualStore.getState().addCases(['a']);
      render(<TestRepositoryTab />);
      fireEvent.click(screen.getByTestId('manual-suite-delete'));
      await confirmYes();
      await waitFor(() => expect(screen.getByTestId('manual-empty')).toBeInTheDocument());
      expect(useTestCaseStore.getState().testCases).toHaveLength(4);
    });

    it('asks before finishing a run with test cases not run, and asks why something failed', async () => {
      await useManualStore.getState().create('Smoke');
      await useManualStore.getState().addCases(['a', 'b']);
      render(<TestRepositoryTab />);
      fireEvent.click(screen.getByTestId('manual-start'));
      fireEvent.click(await screen.findByTestId('manual-mark-a-failed'));
      expect(await screen.findByTestId('manual-reason-a')).toHaveTextContent('Add a note');
      fireEvent.click(screen.getByTestId('manual-finish'));
      await waitFor(() => expect(useFeedbackStore.getState().request?.title).toContain('not run'));
      useFeedbackStore.getState().request!.resolve(false);
      expect(screen.getByTestId('manual-run')).toBeInTheDocument();
    });

    it('refuses a second suite with the same name', async () => {
      await useManualStore.getState().create('Smoke');
      render(<TestRepositoryTab />);
      fireEvent.click(screen.getByTestId('manual-suite-new'));
      fireEvent.change(screen.getByTestId('manual-suite-name'), { target: { value: '  smoke ' } });
      fireEvent.click(screen.getByTestId('manual-suite-save'));
      expect(screen.getByTestId('manual-suite-error')).toHaveTextContent('already exists');
      expect(useManualStore.getState().suites).toHaveLength(1);
    });

    it('asks for a name when the field is empty', async () => {
      render(<TestRepositoryTab />);
      fireEvent.click(screen.getByTestId('manual-suite-new'));
      fireEvent.click(screen.getByTestId('manual-suite-save'));
      expect(await screen.findByTestId('manual-suite-error')).toHaveTextContent('Give the suite a name.');
    });
  });

  describe('automation suite', () => {
    it('starts empty, offers only authorized test cases, and blocks the one with no recording', async () => {
      render(<TestRepositoryTab />);
      fireEvent.click(screen.getByTestId('repo-tab-automation'));
      expect(await screen.findByTestId('reg-empty')).toBeInTheDocument();
      expect(screen.getByTestId('reg-run')).toBeDisabled();
      fireEvent.click(screen.getByText(/Add test cases/));
      expect(screen.queryByTestId('automation-pick-d')).not.toBeInTheDocument();
      expect(screen.getByTestId('automation-pick-old')).toBeDisabled();
      expect(screen.getByText(/No stored recording/)).toBeInTheDocument();
    });

    it('clubs test cases into the suite, then Run suite counts them, and one can be taken out again', async () => {
      render(<TestRepositoryTab />);
      fireEvent.click(screen.getByTestId('repo-tab-automation'));
      fireEvent.click(await screen.findByText(/Add test cases/));
      fireEvent.click(screen.getByTestId('automation-pick-a'));
      fireEvent.click(screen.getByTestId('automation-pick-b'));
      fireEvent.click(screen.getByTestId('automation-add-selected'));
      expect(await screen.findByTestId('reg-row-a')).toBeInTheDocument();
      expect(screen.getByTestId('reg-run')).toHaveTextContent('Run suite (2)');
      fireEvent.click(screen.getByTestId('reg-edit-list'));
      fireEvent.click(screen.getByTestId('reg-remove-b'));
      await waitFor(() => expect(screen.getByTestId('reg-run')).toHaveTextContent('Run suite (1)'));
    });

    it('keeps each suite separate: a second suite is empty and switching shows the first again', async () => {
      await useSuiteStore.getState().addCases(['a']);
      render(<TestRepositoryTab />);
      fireEvent.click(screen.getByTestId('repo-tab-automation'));
      const firstName = useSuiteStore.getState().suite!.name;
      fireEvent.click(await screen.findByTestId('automation-suite-new'));
      fireEvent.change(screen.getByTestId('automation-suite-name'), { target: { value: 'Payments' } });
      fireEvent.click(screen.getByTestId('automation-suite-save'));
      expect(await screen.findByTestId('reg-empty')).toBeInTheDocument();
      expect(screen.getByTestId('automation-suite-select')).toHaveTextContent('Payments (0)');

      fireEvent.click(screen.getByTestId('automation-suite-select'));
      fireEvent.click(screen.getByTestId(`automation-suite-select-option-${useSuiteStore.getState().suites[0]!.id}`));
      expect(await screen.findByTestId('reg-row-a')).toBeInTheDocument();
      expect(screen.getByTestId('automation-suite-select')).toHaveTextContent(`${firstName} (1)`);
    });
  });
});

describe('Review tab only authorizes', () => {
  it('lists test cases that wait for authorization and points authorized ones to the Test repository', async () => {
    await setup([tc('a', 'Login journey'), tc('d', 'Draft one', { status: 'draft', recording: undefined }), tc('s', 'In review', { status: 'submitted', recording: undefined })]);
    render(<ReviewTab />);
    expect(screen.getAllByText('Draft one').length).toBeGreaterThan(0);
    expect(screen.getAllByText('In review').length).toBeGreaterThan(0);
    expect(screen.queryByText('Login journey')).not.toBeInTheDocument();
    expect(screen.queryByTestId('reg-section')).not.toBeInTheDocument();
    expect(screen.getByTestId('tc-authorized-note')).toHaveTextContent('1 authorized test case is in the Test repository.');
    fireEvent.click(screen.getByTestId('tc-open-repository'));
    expect(useSessionStore.getState().activeTab).toBe('repository');
  });

  it('says nothing is waiting when everything is authorized', async () => {
    await setup([tc('a', 'Login journey')]);
    render(<ReviewTab />);
    expect(screen.getByTestId('tc-all-authorized')).toBeInTheDocument();
    expect(screen.queryByText('Login journey')).not.toBeInTheDocument();
  });
});
