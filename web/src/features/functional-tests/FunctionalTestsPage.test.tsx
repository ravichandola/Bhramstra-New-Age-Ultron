import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FunctionalRunnerError, type FunctionalRunner, type Services } from '../../application/ports';
import { ServicesProvider } from '../../application/services';
import type { FunctionalRun, FunctionalSpec, TestEvent } from '../../domain/functionalTests';
import { FeedbackProvider } from '../../shared/feedback';
import { FunctionalTestsPage } from './FunctionalTestsPage';

const SPECS: FunctionalSpec[] = [
  { path: 'admin/members.spec.ts', area: 'admin', label: 'Members', tests: 5 },
  { path: 'admin/auth.spec.ts', area: 'admin', label: 'Auth', tests: 6 },
  { path: 'extension/record.spec.ts', area: 'extension', label: 'Record', tests: 5 },
  { path: 'cross/team.spec.ts', area: 'cross', label: 'Team', tests: 4 },
];

const run = (over: Partial<FunctionalRun> = {}): FunctionalRun => ({
  version: 1, id: '20261216T101530Z-abc123', status: 'running', phase: 'tests', phaseText: null, startedAt: new Date().toISOString(),
  finishedAt: null, durationMs: null, specs: [], grep: null, headed: false, built: false,
  counts: { total: 2, done: 0, passed: 0, failed: 0, skipped: 0 }, failures: [], message: null, hasReport: false, ...over,
});
const testEnd = (seq: number, title: string, status: 'passed' | 'failed'): TestEvent => ({
  seq, type: 'testEnd', id: `t${seq}`, title, file: 'admin/members.spec.ts', line: seq, project: 'admin', status, durationMs: 1200,
});

let fake: { [K in keyof FunctionalRunner]: ReturnType<typeof vi.fn> };

/** `null` renders the page with no runner, as outside `pnpm admin:dev`. */
function renderPage(functional: Partial<FunctionalRunner> | null = fake) {
  const services = (functional ? { functional } : {}) as unknown as Services;
  return render(
    <ServicesProvider services={services}>
      <FeedbackProvider>
        <FunctionalTestsPage />
      </FeedbackProvider>
    </ServicesProvider>,
  );
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  fake = {
    specs: vi.fn().mockResolvedValue(SPECS),
    runs: vi.fn().mockResolvedValue({ active: null, runs: [] }),
    progress: vi.fn(),
    start: vi.fn(),
    cancel: vi.fn().mockResolvedValue(undefined),
    reportUrl: vi.fn((id: string) => `/__functional/reports/${id}/`),
  };
});
afterEach(() => {
  vi.useRealTimers();
});

const user = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

describe('FunctionalTestsPage', () => {
  it('says where it works when there is no runner', () => {
    const { container } = renderPage(null);
    expect(container).toHaveTextContent('Functional tests run only under pnpm admin:dev.');
  });

  it('lists the specs by area, with Run off until something is chosen', async () => {
    renderPage();
    expect(await screen.findByRole('group', { name: 'Admin Console' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Extension' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Across both' })).toBeInTheDocument();
    expect(screen.getByText('Select all (20 tests)')).toBeInTheDocument();
    expect(screen.getByTestId('ft-run')).toBeDisabled();
    await user().click(screen.getByRole('tab', { name: /History/ }));
    expect(await screen.findByText('No runs yet. Choose tests and press Run.')).toBeInTheDocument();
  });

  it('ticks an area, runs it, shows each test as it finishes, and the result with its report', async () => {
    const u = user();
    fake.start.mockResolvedValue(run({ status: 'preparing', phase: null, phaseText: 'Checking Docker' }));
    fake.progress
      .mockResolvedValueOnce({ run: run({ status: 'preparing', phase: 'docker', phaseText: 'Checking Docker', counts: { total: 0, done: 0, passed: 0, failed: 0, skipped: 0 } }), events: [], next: 0 })
      .mockResolvedValueOnce({ run: run({ counts: { total: 2, done: 1, passed: 1, failed: 0, skipped: 0 } }), events: [{ seq: 1, type: 'begin', total: 2 }, testEnd(2, 'adds a member', 'passed')], next: 2 })
      .mockResolvedValue({
        run: run({ status: 'failed', durationMs: 65_000, hasReport: true, counts: { total: 2, done: 2, passed: 1, failed: 1, skipped: 0 },
          failures: [{ title: 'removes a member', file: 'admin/members.spec.ts', line: 3, message: 'Expected 1' }] }),
        events: [testEnd(3, 'removes a member', 'failed')], next: 3,
      });
    renderPage();
    await u.click(await screen.findByTestId('ft-area-admin'));
    expect(screen.getByTestId('ft-run')).toHaveTextContent('Run 11 tests');
    await u.click(screen.getByTestId('ft-run'));

    expect(fake.start).toHaveBeenCalledWith({ specs: ['admin/auth.spec.ts', 'admin/members.spec.ts'], grep: null, headed: false, rebuild: false });
    expect(await screen.findByText('Checking Docker')).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(await screen.findByText('1 of 2 tests · 1 passed')).toBeInTheDocument();
    expect(screen.getAllByTestId('functional-test')).toHaveLength(1);

    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(await screen.findByText('1 passed, 1 failed of 2')).toBeInTheDocument();
    expect(screen.getAllByTestId('functional-test')).toHaveLength(2);
    expect(screen.getByTestId('functional-failure')).toHaveTextContent('Expected 1');
    expect(screen.getAllByRole('link', { name: /Open report/ })[0]).toHaveAttribute('href', '/__functional/reports/20261216T101530Z-abc123/');
    // The run ended: the history was read again, and polling stopped.
    await waitFor(() => expect(fake.runs.mock.calls.length).toBeGreaterThanOrEqual(3));
    const calls = fake.progress.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(fake.progress.mock.calls.length).toBe(calls);
  });

  it('sends every spec as an empty list, with the options', async () => {
    const u = user();
    fake.start.mockResolvedValue(run({ status: 'preparing' }));
    fake.progress.mockResolvedValue({ run: run({ status: 'passed' }), events: [], next: 0 });
    renderPage();
    await u.click(await screen.findByTestId('ft-all'));
    await u.selectOptions(screen.getByLabelText('Tests'), '@negative');
    await u.click(screen.getByLabelText('Watch the browsers'));
    await u.click(screen.getByLabelText('Rebuild the extension'));
    await u.click(screen.getByTestId('ft-run'));
    expect(fake.start).toHaveBeenCalledWith({ specs: [], grep: '@negative', headed: true, rebuild: true });
  });

  it('marks an area half-chosen, and unticks it', async () => {
    const u = user();
    renderPage();
    await u.click(await screen.findByTestId('ft-spec-admin/auth.spec.ts'));
    const area = screen.getByTestId('ft-area-admin') as HTMLInputElement;
    expect(area.indeterminate).toBe(true);
    expect(area.checked).toBe(false);
    await u.click(area);
    expect(area.checked).toBe(true);
    await u.click(area);
    expect(screen.getByTestId('ft-run')).toBeDisabled();
  });

  it('switches to the run that is already going when Run is refused', async () => {
    const u = user();
    fake.start.mockRejectedValue(new FunctionalRunnerError('busy', 'A run is already going. Wait for it, or cancel it.', '20261216T101530Z-abc123'));
    fake.progress.mockResolvedValue({ run: run(), events: [], next: 0 });
    renderPage();
    await u.click(await screen.findByTestId('ft-spec-cross/team.spec.ts'));
    await u.click(screen.getByTestId('ft-run'));
    expect(await screen.findByRole('alert')).toHaveTextContent('A run is already going.');
    expect(await screen.findByTestId('functional-run')).toBeInTheDocument();
    expect(fake.progress).toHaveBeenCalledWith('20261216T101530Z-abc123', 0);
  });

  it('opens the active run on load, keeps Run off, and cancels after asking', async () => {
    const u = user();
    fake.runs.mockResolvedValue({ active: '20261216T101530Z-abc123', runs: [run()] });
    fake.progress.mockResolvedValue({ run: run(), events: [], next: 0 });
    renderPage();
    // A run in progress opens the Results tab; the choices are one tab away.
    expect(await screen.findByTestId('ft-cancel')).toBeInTheDocument();
    await u.click(screen.getByRole('tab', { name: /Select tests/ }));
    await u.click(await screen.findByTestId('ft-spec-cross/team.spec.ts'));
    expect(screen.getByTestId('ft-run')).toBeDisabled();
    expect(screen.getByText('A run is going. Wait for it, or cancel it.')).toBeInTheDocument();

    await u.click(screen.getByRole('tab', { name: /Results/ }));
    await u.click(await screen.findByTestId('ft-cancel'));
    const dialog = await screen.findByRole('alertdialog');
    await u.click(within(dialog).getByRole('button', { name: /^Cancel$/ }));
    expect(fake.cancel).not.toHaveBeenCalled();
    await u.click(screen.getByTestId('ft-cancel'));
    await u.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancel run' }));
    expect(fake.cancel).toHaveBeenCalledWith('20261216T101530Z-abc123');
  });

  it('tells the person to reload after a dev server restart, and stops asking', async () => {
    fake.runs.mockResolvedValue({ active: null, runs: [run({ status: 'passed' })] });
    fake.progress.mockRejectedValue(new FunctionalRunnerError('forbidden', 'The dev server restarted. Reload this page.'));
    renderPage();
    expect(await screen.findByText('The dev server restarted. Reload this page.')).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(fake.progress).toHaveBeenCalledTimes(1);
  });

  it('keeps asking, more slowly, while the dev server does not answer', async () => {
    fake.runs.mockResolvedValue({ active: '20261216T101530Z-abc123', runs: [run()] });
    fake.progress.mockRejectedValueOnce(new FunctionalRunnerError('offline', 'The dev server is not answering.')).mockResolvedValue({ run: run({ status: 'passed' }), events: [], next: 0 });
    renderPage();
    expect(await screen.findByText('The dev server is not answering.')).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(2000));
    await waitFor(() => expect(screen.queryByText('The dev server is not answering.')).not.toBeInTheDocument());
  });

  it('lists earlier runs and opens one', async () => {
    const u = user();
    const older = run({ id: '20261215T090000Z-old000', status: 'interrupted', specs: ['admin/auth.spec.ts'], durationMs: 3000 });
    fake.runs.mockResolvedValue({ active: null, runs: [run({ status: 'passed', hasReport: true }), older] });
    fake.progress.mockImplementation(async (id: string) => ({ run: id === older.id ? older : run({ status: 'passed' }), events: [], next: 0 }));
    renderPage();
    await u.click(await screen.findByRole('tab', { name: /History/ }));
    const list = await screen.findByTestId('ft-history-list');
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(within(list).getByText('1 file')).toBeInTheDocument();
    expect(within(list).getByText('All tests')).toBeInTheDocument();
    await u.click(within(list).getAllByRole('button')[1]!);
    expect(fake.progress).toHaveBeenLastCalledWith(older.id, 0);
    await waitFor(() => expect(within(screen.getByTestId('functional-run')).getByTestId('functional-run-status')).toHaveTextContent('Interrupted'));
    expect(screen.getByTestId('functional-progress')).toHaveTextContent('0 passed of 2');
  });

  it('shows why the history could not be read', async () => {
    fake.runs.mockRejectedValue(new FunctionalRunnerError('offline', 'The dev server is not answering.'));
    renderPage();
    expect(await screen.findByText('The dev server is not answering.')).toBeInTheDocument();
  });
});
