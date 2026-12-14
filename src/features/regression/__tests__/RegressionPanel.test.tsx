import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RunSnapshot } from '../../../regression/protocol';
import type { RegressionResult } from '../../../regression/types';
import { formatInputStep } from '../../../content/stepFormatter';
import { buildSuiteRequest } from '../../../regression/runModel';
import { RegressionError, type RegressionClient } from '../../../services/regressionService';
import { clearAllDatabases, db } from '../../../storage/db';
import { configureRegression, useRegressionStore } from '../../../store/useRegressionStore';
import { useSuiteStore } from '../../../store/useSuiteStore';
import { useTestCaseStore } from '../../../store/useTestCaseStore';
import { generateTestCase } from '../../../testcase/generate';
import { snapshotRecording } from '../../../testcase/recording';
import type { TestCase } from '../../../testcase/types';
import type { ActionItem, RecordingSession } from '../../../types/session';
import { RegressionPanel } from '../RegressionPanel';

const session = { id: 's', targetId: 't', targetLabel: 'Shop', origin: 'x', baseUrl: 'http://127.0.0.1:9', entryRoute: '/', status: 'stopped', collector: 'Stopped', startedAt: 0, stoppedAt: 1, segments: [], gaps: [] } as RecordingSession;
const action = { id: 'a', sessionId: 's', step: 1, kind: 'click', label: 'button "Go"', timestamp: 1, selector: 'b', durationMs: 0, result: 'ok' } as ActionItem;
const authorized = (id: string, title: string, over: Partial<TestCase> = {}): TestCase => ({
  ...generateTestCase({ ...session, id }, [action], []), title, status: 'approved', reviewer: 'Rita', decidedAt: 1,
  recording: snapshotRecording(session, [action], []), ...over,
});
const res = (id: string, status: RegressionResult['status'], extra: Partial<RegressionResult> = {}): RegressionResult => ({ testCaseId: id, title: id, status, attempts: 1, durationMs: 120, artifacts: [], ...extra });

function snapshot(partial: Partial<RunSnapshot>): RunSnapshot {
  return { runId: 'run-12345678', phase: 'running', startedAt: 1, baseUrl: '', tests: [{ index: 0, testCaseId: 'a', title: 'A' }, { index: 1, testCaseId: 'b', title: 'B' }], results: [], statuses: { 0: 'queued', 1: 'queued' }, ...partial };
}

let client: RegressionClient & { startMock: ReturnType<typeof vi.fn>; getMock: ReturnType<typeof vi.fn>; stopMock: ReturnType<typeof vi.fn> };
function makeClient(frames: RunSnapshot[]) {
  const startMock = vi.fn(async () => ({ runId: 'run-12345678', tests: snapshot({}).tests }));
  let i = 0;
  const getMock = vi.fn(async () => frames[Math.min(i++, frames.length - 1)]!);
  const stopMock = vi.fn(async () => snapshot({ phase: 'stopped', statuses: { 0: 'skipped', 1: 'skipped' }, results: [res('a', 'skipped'), res('b', 'skipped')], finished: { outcome: 'stopped', durationMs: 5, summary: { total: 2, passed: 0, failed: 0, flaky: 0, skipped: 2 } } }));
  client = {
    start: startMock, get: getMock, stop: stopMock, startMock, getMock, stopMock,
    authStatus: vi.fn(async () => ({ exists: false })),
    loginStart: vi.fn(async () => ({ loginId: 'login-12345678', profile: '127.0.0.1_9' })),
    loginFinish: vi.fn(async () => {}),
    forget: vi.fn(async () => {}),
    allowedOrigins: vi.fn(async () => []),
    allowOrigin: vi.fn(async (origin: string) => [{ origin, source: 'saved' as const }]),
    removeOrigin: vi.fn(async () => []),
    runFile: vi.fn(async (_id: string, file: string) => ({ base64: btoa(`FILE:${file}`), contentType: file === 'artifact' ? 'image/jpeg' : 'text/plain' })),
  };
  configureRegression({ client, pollIntervalMs: 10 });
}

async function setup() {
  await db.open();
  await clearAllDatabases();
  useRegressionStore.getState().reset();
  useTestCaseStore.setState({ testCases: [authorized('a', 'Login journey'), authorized('b', 'Checkout journey'), authorized('old', 'Legacy', { recording: undefined })] });
  await useSuiteStore.getState().load();
  // A person chooses what is in a suite: these two are, the legacy one without a recording is not.
  await useSuiteStore.getState().addCases(['a', 'b']);
  await useSuiteStore.getState().sync(useTestCaseStore.getState().testCases);
}

const passwordField = () => Object.assign(document.createElement('input'), { type: 'password', placeholder: 'Password' });

describe('RegressionPanel', () => {
  beforeEach(async () => {
    await setup();
  });

  it('lists authorized test cases with a Run suite (N) button and warns about the one without a recording', async () => {
    makeClient([]);
    render(<RegressionPanel />);
    expect(await screen.findByTestId('reg-run')).toHaveTextContent('Run suite (2)');
    expect(screen.getByTestId('reg-row-a')).toHaveTextContent('Login journey');
    expect(screen.getByTestId('reg-row-b')).toHaveTextContent('Checkout journey');
    expect(screen.queryByTestId('reg-row-old')).toBeNull();
    expect(screen.getByTestId('reg-unrunnable')).toHaveTextContent('no stored recording');
  });

  it('shows live status as the run progresses, then the summary and the failure detail', async () => {
    const frames = [
      snapshot({ statuses: { 0: 'running', 1: 'queued' } }),
      snapshot({ statuses: { 0: 'passed', 1: 'running' }, results: [res('a', 'passed', { coverage: { steps: 2, asserted: 1 } })] }),
      snapshot({
        phase: 'completed', statuses: { 0: 'passed', 1: 'failed' },
        results: [res('a', 'passed', { coverage: { steps: 2, asserted: 1 } }), res('b', 'failed', { failedStep: 'Step 2: click', error: 'Locator not found', attempts: 2 })],
        finished: { outcome: 'completed', durationMs: 500, summary: { total: 2, passed: 1, failed: 1, flaky: 0, skipped: 0 } },
      }),
    ];
    makeClient(frames);
    // The panel polls every few ms. The test moves the run on itself, so no state can pass by unseen on a slow machine.
    let frame = 0;
    client.getMock.mockImplementation(async () => frames[frame]!);
    render(<RegressionPanel />);
    fireEvent.click(await screen.findByTestId('reg-run'));

    await waitFor(() => expect(client.startMock).toHaveBeenCalledTimes(1));
    const sent = (client.startMock.mock.calls[0] as unknown as [{ items: { testCase: { id: string } }[]; headed?: boolean }])[0];
    expect(sent.items.map((i) => i.testCase.id)).toEqual(['a', 'b']);
    expect(sent.headed).toBeUndefined();
    await waitFor(() => expect(screen.getByTestId('reg-status-a')).toHaveTextContent('Running'));
    frame = 1;
    await waitFor(() => expect(screen.getByTestId('reg-status-a')).toHaveTextContent('Passed'));
    await waitFor(() => expect(screen.getByTestId('reg-status-b')).toHaveTextContent('Running'));
    frame = 2;
    await waitFor(() => expect(screen.getByTestId('reg-status-b')).toHaveTextContent('Failed'));
    await waitFor(() => expect(useSuiteStore.getState().runs[0]).toBeDefined());
    expect(screen.getByTestId('reg-summary')).toHaveTextContent('1 passed, 1 failed, 0 flaky');
    expect(screen.getByTestId('reg-detail-b')).toHaveTextContent('Step 2: click');
    expect(screen.getByTestId('reg-detail-b')).toHaveTextContent('Locator not found');
    expect(screen.getByTestId('reg-coverage-a')).toHaveTextContent('1 of 2 steps have a check');
    expect(await screen.findByTestId('reg-rerun-failed')).toBeInTheDocument();
    expect(useSuiteStore.getState().runs[0]).toMatchObject({ id: 'run-12345678', summary: { failed: 1 } });
    expect((await db.regressionRuns.toArray())).toHaveLength(1);
  });

  it('Re-run failed sends only the failed test cases', async () => {
    makeClient([snapshot({
      phase: 'completed', statuses: { 0: 'passed', 1: 'failed' }, results: [res('a', 'passed'), res('b', 'failed')],
      finished: { outcome: 'completed', durationMs: 5, summary: { total: 2, passed: 1, failed: 1, flaky: 0, skipped: 0 } },
    })]);
    render(<RegressionPanel />);
    fireEvent.click(await screen.findByTestId('reg-run'));
    fireEvent.click(await screen.findByTestId('reg-rerun-failed'));
    await waitFor(() => expect(client.startMock).toHaveBeenCalledTimes(2));
    const second = (client.startMock.mock.calls[1] as unknown as [{ items: { testCase: { id: string } }[] }])[0];
    expect(second.items.map((i) => i.testCase.id)).toEqual(['b']);
  });

  it('runs each data row, groups the row results under their test case, and re-runs only the failed row', async () => {
    const rows = [{ id: 'r1', name: 'Valid', enabled: true, values: {} }, { id: 'r2', name: 'Invalid', enabled: true, values: {} }, { id: 'r3', name: 'Off', enabled: false, values: {} }];
    useTestCaseStore.setState({ testCases: [authorized('a', 'Login journey', { dataSets: rows }), authorized('b', 'Checkout journey')] });
    const tests = [{ index: 0, testCaseId: 'a::r1', title: 'Login journey · Valid' }, { index: 1, testCaseId: 'a::r2', title: 'Login journey · Invalid' }, { index: 2, testCaseId: 'b', title: 'B' }];
    makeClient([snapshot({
      tests, phase: 'completed', statuses: { 0: 'passed', 1: 'failed', 2: 'passed' },
      results: [res('a::r1', 'passed'), res('a::r2', 'failed', { failedStep: 'Step 3: check', error: 'Expected "Invalid PAN"' }), res('b', 'passed')],
      finished: { outcome: 'completed', durationMs: 5, summary: { total: 3, passed: 2, failed: 1, flaky: 0, skipped: 0 } },
    })]);
    render(<RegressionPanel />);
    expect(await screen.findByTestId('reg-datarow-count-a')).toHaveTextContent('Runs once per data row (2)');
    fireEvent.click(await screen.findByTestId('reg-run'));
    await waitFor(() => expect(client.startMock).toHaveBeenCalledTimes(1));
    const first = (client.startMock.mock.calls[0] as unknown as [{ items: { testCase: { id: string; title: string } }[] }])[0];
    expect(first.items.map((i) => [i.testCase.id, i.testCase.title])).toEqual([['a::r1', 'Login journey · Valid'], ['a::r2', 'Login journey · Invalid'], ['b', 'Checkout journey']]);

    await waitFor(() => expect(screen.getByTestId('reg-status-a')).toHaveTextContent('Failed'));
    expect(screen.getByTestId('reg-datarow-a::r1')).toHaveTextContent('Valid');
    expect(screen.getByTestId('reg-status-a::r1')).toHaveTextContent('Passed');
    expect(screen.getByTestId('reg-status-a::r2')).toHaveTextContent('Failed');
    expect(screen.getByTestId('reg-detail-a::r2')).toHaveTextContent('Expected "Invalid PAN"');
    expect(screen.getByTestId('reg-status-b')).toHaveTextContent('Passed');

    fireEvent.click(await screen.findByTestId('reg-rerun-failed'));
    await waitFor(() => expect(client.startMock).toHaveBeenCalledTimes(2));
    const second = (client.startMock.mock.calls[1] as unknown as [{ items: { testCase: { id: string } }[] }])[0];
    expect(second.items.map((i) => i.testCase.id)).toEqual(['a::r2']);
  });

  it('Stop asks the companion to stop and shows the rest as skipped', async () => {
    makeClient([snapshot({ statuses: { 0: 'running', 1: 'queued' } })]);
    render(<RegressionPanel />);
    fireEvent.click(await screen.findByTestId('reg-run'));
    fireEvent.click(await screen.findByTestId('reg-stop'));
    await waitFor(() => expect(client.stopMock).toHaveBeenCalledWith('run-12345678'));
    await waitFor(() => expect(screen.getByTestId('reg-status-a')).toHaveTextContent('Skipped'));
    expect(await screen.findByTestId('reg-run')).toBeInTheDocument();
  });

  it('sends the address and Show browser choice', async () => {
    makeClient([snapshot({ phase: 'completed', statuses: { 0: 'passed', 1: 'passed' }, results: [res('a', 'passed'), res('b', 'passed')], finished: { outcome: 'completed', durationMs: 5, summary: { total: 2, passed: 2, failed: 0, flaky: 0, skipped: 0 } } })]);
    render(<RegressionPanel />);
    const input = await screen.findByTestId('reg-base-url');
    fireEvent.change(input, { target: { value: 'https://staging.example.com/app' } });
    fireEvent.blur(input);
    await waitFor(() => expect(useSuiteStore.getState().suite?.baseUrl).toBe('https://staging.example.com'));
    fireEvent.click(screen.getByTestId('reg-headed'));
    fireEvent.click(screen.getByTestId('reg-run'));
    await waitFor(() => expect(client.startMock).toHaveBeenCalled());
    const sent = (client.startMock.mock.calls[0] as unknown as [{ baseUrl?: string; headed?: boolean }])[0];
    expect(sent).toMatchObject({ baseUrl: 'https://staging.example.com', headed: true });
  });

  it('rejects a bad address without discarding the input or running', async () => {
    makeClient([]);
    render(<RegressionPanel />);
    const input = await screen.findByTestId('reg-base-url');
    fireEvent.change(input, { target: { value: 'not a url' } });
    fireEvent.blur(input);
    expect(await screen.findByTestId('reg-base-url-error')).toBeInTheDocument();
    expect(input).toHaveValue('not a url');
    expect(screen.getByTestId('reg-run')).toBeDisabled();
    expect(useSuiteStore.getState().suite?.baseUrl).toBe('');
  });

  it('says clearly when the companion is not running', async () => {
    makeClient([]);
    client.startMock.mockRejectedValueOnce(new RegressionError('Local Playwright companion is unavailable.', 'companion_unavailable'));
    render(<RegressionPanel />);
    fireEvent.click(await screen.findByTestId('reg-run'));
    expect(await screen.findByTestId('reg-error')).toHaveTextContent('companion is not running');
    expect(screen.getByTestId('reg-run')).toBeEnabled();
  });

  it('offers to allow a public address the companion refused, and keeps the install hint when it cannot tell which', async () => {
    makeClient([]);
    client.startMock.mockRejectedValueOnce(new RegressionError('Origin https://x.com is not a local development address, so it must be allowed explicitly.', 'origin_not_allowed'));
    render(<RegressionPanel />);
    fireEvent.click(await screen.findByTestId('reg-run'));
    expect(await screen.findByTestId('reg-blocked-origin')).toHaveTextContent('https://x.com');
    expect(screen.getByTestId('reg-allow-origin')).toHaveTextContent('Allow https://x.com');

    client.startMock.mockRejectedValueOnce(new RegressionError('Something else was refused.', 'origin_not_allowed'));
    fireEvent.click(screen.getByTestId('reg-run'));
    await waitFor(() => expect(screen.getByTestId('reg-error')).toHaveTextContent('Local addresses are allowed by default'));
    expect(screen.queryByTestId('reg-blocked-origin')).not.toBeInTheDocument();
  });

  it('allows the address only after a confirmation, then clears the error and lists it', async () => {
    makeClient([]);
    client.startMock.mockRejectedValueOnce(new RegressionError('Origin https://www.saucedemo.com is not a local development address, so it must be allowed explicitly.', 'origin_not_allowed'));
    render(<RegressionPanel />);
    fireEvent.click(await screen.findByTestId('reg-run'));
    fireEvent.click(await screen.findByTestId('reg-allow-origin'));
    expect(client.allowOrigin).not.toHaveBeenCalled();
    expect(screen.getByTestId('reg-allow-confirm')).toHaveTextContent('Only allow sites you own or have permission to test');

    fireEvent.click(screen.getByTestId('reg-allow-confirm-yes'));
    await waitFor(() => expect(client.allowOrigin).toHaveBeenCalledWith('https://www.saucedemo.com'));
    await waitFor(() => expect(screen.queryByTestId('reg-error')).not.toBeInTheDocument());
    expect(screen.getByTestId('reg-allowed-https://www.saucedemo.com')).toHaveTextContent('www.saucedemo.com');
  });

  it('does nothing when the confirmation is cancelled', async () => {
    makeClient([]);
    client.startMock.mockRejectedValueOnce(new RegressionError('Origin https://x.com is not a local development address.', 'origin_not_allowed'));
    render(<RegressionPanel />);
    fireEvent.click(await screen.findByTestId('reg-run'));
    fireEvent.click(await screen.findByTestId('reg-allow-origin'));
    fireEvent.click(screen.getByTestId('reg-allow-confirm-no'));
    expect(client.allowOrigin).not.toHaveBeenCalled();
    expect(screen.queryByTestId('reg-allow-confirm')).not.toBeInTheDocument();
    expect(screen.getByTestId('reg-blocked-origin')).toBeInTheDocument();
  });

  it('shows why allowing failed and keeps the error so the person can try again', async () => {
    makeClient([]);
    client.allowOrigin = vi.fn(async () => { throw new RegressionError('Allowed addresses can only be changed from the Bhramastra panel.', 'allow_failed'); });
    client.startMock.mockRejectedValueOnce(new RegressionError('Origin https://x.com is not a local development address.', 'origin_not_allowed'));
    render(<RegressionPanel />);
    fireEvent.click(await screen.findByTestId('reg-run'));
    fireEvent.click(await screen.findByTestId('reg-allow-origin'));
    fireEvent.click(screen.getByTestId('reg-allow-confirm-yes'));
    expect(await screen.findByTestId('reg-allow-error')).toHaveTextContent('can only be changed');
    expect(screen.getByTestId('reg-blocked-origin')).toBeInTheDocument();
  });

  it('lists allowed addresses and removes a saved one, but not one set at install', async () => {
    makeClient([]);
    client.allowedOrigins = vi.fn(async () => [{ origin: 'https://installed.test', source: 'startup' as const }, { origin: 'https://saved.test', source: 'saved' as const }]);
    render(<RegressionPanel />);
    expect(await screen.findByTestId('reg-allowed-https://installed.test')).toHaveTextContent('set at install');
    expect(screen.queryByRole('button', { name: 'Stop allowing https://installed.test' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Stop allowing https://saved.test' }));
    await waitFor(() => expect(client.removeOrigin).toHaveBeenCalledWith('https://saved.test'));
  });

  it('can leave a test case out of the run', async () => {
    makeClient([]);
    render(<RegressionPanel />);
    fireEvent.click(await screen.findByTestId('reg-include-b'));
    await waitFor(() => expect(screen.getByTestId('reg-run')).toHaveTextContent('Run suite (1)'));
    await act(async () => {});
  });

  it('shows reorder and remove only while the list is being edited', async () => {
    makeClient([]);
    render(<RegressionPanel />);
    await screen.findByTestId('reg-row-a');
    expect(screen.queryByTestId('reg-remove-a')).toBeNull();
    fireEvent.click(screen.getByTestId('reg-edit-list'));
    fireEvent.click(screen.getByTestId('reg-remove-a'));
    await waitFor(() => expect(screen.queryByTestId('reg-row-a')).toBeNull());
  });

  it('runs with the saved browser login and a password for the recorded steps', () => {
    const suite = { ...useSuiteStore.getState().suite!, authProfile: 'staging' };
    const typing = authorized('a', 'Login journey', { recording: snapshotRecording(session, [{ ...formatInputStep(passwordField(), 'typed', true, 'PARAM_1'), id: 'a', sessionId: 's', step: 1, kind: 'input', selector: 'input', timestamp: 1 } as unknown as ActionItem], []) });
    const built = buildSuiteRequest(suite, [typing, authorized('b', 'Checkout journey')], { credentials: { username: '', password: 'step-secret' } });
    expect(built).toMatchObject({ ok: true, request: { stepPassword: 'step-secret' } });
  });

  describe('login', () => {
    it('requires a complete credential pair and a valid sign-in path', async () => {
      makeClient([]);
      render(<RegressionPanel />);
      fireEvent.click(await screen.findByTestId('reg-login-toggle'));
      expect(screen.getByTestId('reg-run')).toBeDisabled();
      expect(screen.getByTestId('reg-run-blocker')).toHaveTextContent('Enter the username and password');
      fireEvent.click(screen.getByTestId('reg-enter-credentials'));
      fireEvent.change(screen.getByTestId('reg-login-user'), { target: { value: 'alice' } });
      expect(screen.queryByTestId('reg-credentials-error')).toBeNull();
      fireEvent.blur(screen.getByTestId('reg-login-pass'));
      expect(screen.getByTestId('reg-credentials-error')).toHaveTextContent('Enter the password');
      expect(screen.getByTestId('reg-run')).toBeDisabled();
      fireEvent.change(screen.getByTestId('reg-login-pass'), { target: { value: 'secret' } });
      expect(screen.getByTestId('reg-run')).toBeEnabled();
      fireEvent.click(screen.getByTestId('reg-login-settings-toggle'));
      fireEvent.change(screen.getByTestId('reg-login-path'), { target: { value: 'login page' } });
      expect(screen.getByTestId('reg-login-path-error')).toHaveTextContent('Start with /');
      expect(screen.getByTestId('reg-run')).toBeDisabled();
      expect(client.startMock).not.toHaveBeenCalled();
      expect(useSuiteStore.getState().suite?.login?.loginPath).not.toBe('login page');
    });

    it('names the saved login after the suite address and shows whether one exists', async () => {
      makeClient([]);
      (client.authStatus as ReturnType<typeof vi.fn>).mockResolvedValue({ exists: true, savedAt: 1_700_000_000_000 });
      render(<RegressionPanel />);
      fireEvent.click(await screen.findByTestId('reg-login-toggle'));
      await waitFor(() => expect(useSuiteStore.getState().suite?.authProfile).toBe('127.0.0.1_9'));
      expect(await screen.findByTestId('reg-login-status')).toHaveTextContent('Saved login found');
      expect(client.authStatus).toHaveBeenCalledWith('127.0.0.1_9');
    });

    it('Log in once opens the window, then Done saves it', async () => {
      makeClient([]);
      render(<RegressionPanel />);
      fireEvent.click(await screen.findByTestId('reg-login-toggle'));
      fireEvent.click(await screen.findByTestId('reg-mode-browser'));
      fireEvent.click(await screen.findByTestId('reg-login-once'));
      await waitFor(() => expect(client.loginStart).toHaveBeenCalledWith({ baseUrl: 'http://127.0.0.1:9', loginPath: '/', profile: '127.0.0.1_9' }));
      fireEvent.click(await screen.findByTestId('reg-login-done'));
      await waitFor(() => expect(client.loginFinish).toHaveBeenCalledWith('login-12345678'));
      expect(await screen.findByTestId('reg-login-once')).toBeInTheDocument();
    });

    it('a run that ended on an expired or blocked login says so and offers Log in again, then re-run', async () => {
      makeClient([snapshot({ phase: 'error', statuses: { 0: 'skipped', 1: 'skipped' }, results: [res('a', 'skipped'), res('b', 'skipped')], finished: { outcome: 'error', durationMs: 5, errorMessage: 'Sign-in failed. SESSION_EXPIRED: the saved login no longer works and no username and password were given.', summary: { total: 2, passed: 0, failed: 0, flaky: 0, skipped: 2 } } })]);
      (client.authStatus as ReturnType<typeof vi.fn>).mockResolvedValue({ exists: true });
      render(<RegressionPanel />);
      fireEvent.click(await screen.findByTestId('reg-login-toggle'));
      await waitFor(() => expect(screen.getByTestId('reg-run')).toBeEnabled());
      fireEvent.click(screen.getByTestId('reg-run'));
      const alert = await screen.findByTestId('reg-error');
      expect(alert).toHaveTextContent('the saved login no longer works');
      expect(alert).not.toHaveTextContent('SESSION_EXPIRED');
      fireEvent.click(screen.getByTestId('reg-relogin'));
      await waitFor(() => expect(client.loginStart).toHaveBeenCalled());
      fireEvent.click(await screen.findByTestId('reg-login-done'));
      await waitFor(() => expect(client.loginFinish).toHaveBeenCalledWith('login-12345678'));
    });

    it('sends typed credentials with the run, and never stores them', async () => {
      makeClient([snapshot({ phase: 'completed', statuses: { 0: 'passed', 1: 'passed' }, results: [res('a', 'passed'), res('b', 'passed')], finished: { outcome: 'completed', durationMs: 5, summary: { total: 2, passed: 2, failed: 0, flaky: 0, skipped: 0 } } })]);
      render(<RegressionPanel />);
      fireEvent.click(await screen.findByTestId('reg-login-toggle'));
      fireEvent.click(screen.getByTestId('reg-enter-credentials'));
      fireEvent.change(await screen.findByTestId('reg-login-user'), { target: { value: 'alice' } });
      fireEvent.change(screen.getByTestId('reg-login-pass'), { target: { value: 'S3cret!pw' } });
      expect(screen.getByTestId('reg-login-pass')).toHaveAttribute('type', 'password');
      fireEvent.click(screen.getByTestId('reg-run'));
      await waitFor(() => expect(client.startMock).toHaveBeenCalled());
      const sent = (client.startMock.mock.calls[0] as unknown as [{ auth?: { profile: string; credentials?: unknown } }])[0];
      expect(sent.auth).toMatchObject({ profile: '127.0.0.1_9', credentials: { username: 'alice', password: 'S3cret!pw' } });
      await screen.findByTestId('reg-rerun-failed').catch(() => {});
      await waitFor(() => expect(useRegressionStore.getState().phase).toBe('done'));
      const stored = JSON.stringify([await db.suites.toArray(), await db.regressionRuns.toArray(), await db.testCases.toArray()]);
      expect(stored).not.toContain('S3cret!pw');
      expect(JSON.stringify(localStorage)).not.toContain('S3cret!pw');
    });
  });

  describe('evidence and downloads', () => {
    const failedRun = () => snapshot({
      phase: 'completed', statuses: { 0: 'passed', 1: 'failed' },
      results: [res('a', 'passed'), res('b', 'failed', { failedStep: 'Step 2', error: 'boom', artifacts: [{ kind: 'screenshot', path: 'artifacts/t002/screenshot.jpeg', attempt: 0 }] })],
      finished: { outcome: 'completed', durationMs: 5, summary: { total: 2, passed: 1, failed: 1, flaky: 0, skipped: 0 } },
    });

    it('shows the failure screenshot fetched through the companion', async () => {
      makeClient([failedRun()]);
      render(<RegressionPanel />);
      fireEvent.click(await screen.findByTestId('reg-run'));
      const img = await screen.findByTestId('reg-shot-b');
      expect(img).toHaveAttribute('src', `data:image/jpeg;base64,${btoa('FILE:artifact')}`);
      expect(client.runFile).toHaveBeenCalledWith('run-12345678', 'artifact', 'artifacts/t002/screenshot.jpeg');
    });

    it('offers the HTML, JSON, JUnit and bundle downloads once the run is done', async () => {
      makeClient([failedRun()]);
      render(<RegressionPanel />);
      expect(screen.queryByTestId('reg-downloads')).toBeNull();
      fireEvent.click(await screen.findByTestId('reg-run'));
      for (const f of ['report.html', 'report.json', 'report.xml', 'bundle.zip']) expect(await screen.findByTestId(`reg-download-${f}`)).toBeInTheDocument();
      expect(screen.getByTestId('reg-downloads')).toHaveTextContent('traces');
      fireEvent.click(screen.getByTestId('reg-download-report.html'));
      await waitFor(() => expect(client.runFile).toHaveBeenCalledWith('run-12345678', 'report.html', undefined));
    });
  });

  describe('healed locators', () => {
    const heal = { actionId: 'a', candidateId: 'c2', selector: 'page.getByLabel("Go")' };
    const healedRun = () => makeClient([snapshot({
      phase: 'completed', statuses: { 0: 'passed', 1: 'failed' },
      results: [res('a', 'passed', { healed: [heal] }), res('b', 'failed', { healed: [{ ...heal, actionId: 'x' }] })],
      finished: { outcome: 'completed', durationMs: 5, summary: { total: 2, passed: 1, failed: 1, flaky: 0, skipped: 0 } },
    })]);

    it('marks a passed test as healed and accepts a heal through the given acceptor', async () => {
      healedRun();
      const acceptHeal = vi.fn(async () => {});
      render(<RegressionPanel acceptHeal={acceptHeal} />);
      fireEvent.click(await screen.findByTestId('reg-run'));
      expect(await screen.findByTestId('reg-healed-a')).toHaveTextContent('Healed');
      expect(screen.queryByTestId('reg-healed-b')).toBeNull();
      expect(screen.getByTestId('reg-heal-a')).toHaveTextContent('Step 1');
      expect(screen.getByTestId('reg-heal-a')).toHaveTextContent('page.getByLabel("Go")');
      fireEvent.click(screen.getByTestId('reg-heal-accept-a'));
      await waitFor(() => expect(acceptHeal).toHaveBeenCalledWith(heal, expect.objectContaining({ id: 'a' })));
      await waitFor(() => expect(screen.queryByTestId('reg-heal-a')).toBeNull());
      expect(screen.getByTestId('reg-heals-a')).toHaveTextContent('Locator updated.');
    });

    it('dismisses a heal without changing anything, and shows why an accept failed', async () => {
      healedRun();
      const acceptHeal = vi.fn(async () => { throw new Error('Not saved'); });
      render(<RegressionPanel acceptHeal={acceptHeal} />);
      fireEvent.click(await screen.findByTestId('reg-run'));
      fireEvent.click(await screen.findByTestId('reg-heal-accept-a'));
      expect(await screen.findByRole('alert')).toHaveTextContent('Not saved');
      fireEvent.click(screen.getByTestId('reg-heal-dismiss-a'));
      expect(screen.queryByTestId('reg-heal-a')).toBeNull();
    });
  });
});
