import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  myWorkspaces: vi.fn(),
  people: vi.fn(),
  pendingInvites: vi.fn(),
  invite: vi.fn(),
  emailInvites: vi.fn(),
  revokeInvite: vi.fn(),
  setRole: vi.fn(),
  removeMember: vi.fn(),
  transferOwnership: vi.fn(),
  settings: vi.fn(),
  saveSettings: vi.fn(),
  renameWorkspace: vi.fn(),
  deleteWorkspace: vi.fn(),
  activity: vi.fn(),
  waitingForReview: vi.fn(),
  regressionRuns: vi.fn(),
  runReport: vi.fn(),
  fileLink: vi.fn(),
  scanReports: vi.fn(),
  fileText: vi.fn(),
  sharedTestCase: vi.fn(),
  workspaceTestCases: vi.fn(),
  workspaceBlocks: vi.fn(),
  stepLibrary: vi.fn(),
  addBlock: vi.fn(),
  saveTestCaseDraft: vi.fn(),
  startRevisionFromApproved: vi.fn(),
  submitWebTestCase: vi.fn(),
  reviewSharedTestCase: vi.fn(),
  teamMetrics: vi.fn(),
  ciTokens: vi.fn(),
  createCiToken: vi.fn(),
  revokeCiToken: vi.fn(),
  suites: vi.fn(),
  candidates: vi.fn(),
  createSuite: vi.fn(),
  saveSuite: vi.fn(),
  removeSuite: vi.fn(),
  runQueue: vi.fn(),
  requestRun: vi.fn(),
  myFeatures: vi.fn(),
  featureAccess: vi.fn(),
  setFeature: vi.fn(),
  apiWorkbenchEnabled: vi.fn(),
  setApiWorkbenchEnabled: vi.fn(),
  checkWorkbenchConnection: vi.fn(),
  cancelRun: vi.fn(),
}));
const session = { id: 'u1', email: 'ravi@acme.in', name: 'Ravi Chandola' };
const auth = vi.hoisted(() => ({ session: null as unknown, signOut: vi.fn() }));

/** The screens see only these interfaces, so the tests hand them fakes instead of mocking modules. */
const services = {
  features: { mine: api.myFeatures, access: api.featureAccess, set: api.setFeature },
  workbenchConnection: { check: api.checkWorkbenchConnection },
  savedRequests: { tree: vi.fn(async () => ({ folders: [], requests: [] })) },
  evidence: {},
  config: {
    configured: true,
    region: 'ap-northeast-1',
    extensionUrl: 'https://chromewebstore.google.com/detail/bhramastra/abc',
    ciSuitesUrl: 'https://ref.supabase.co/functions/v1/ci-suites',
  },
  auth: { currentUser: async () => auth.session, onChange: () => () => {}, signOut: auth.signOut },
  workspaces: {
    mine: api.myWorkspaces, rename: api.renameWorkspace, remove: api.deleteWorkspace,
    settings: api.settings, saveSettings: api.saveSettings, activity: api.activity,
    apiWorkbenchEnabled: api.apiWorkbenchEnabled, setApiWorkbenchEnabled: api.setApiWorkbenchEnabled,
  },
  members: {
    list: api.people, pendingInvites: api.pendingInvites, invite: api.invite, emailInvites: api.emailInvites,
    revokeInvite: api.revokeInvite, setRole: api.setRole, remove: api.removeMember, transferOwnership: api.transferOwnership,
  },
  testCases: {
    list: api.workspaceTestCases, get: api.sharedTestCase, waitingForReview: api.waitingForReview, blocks: api.workspaceBlocks,
    library: api.stepLibrary, addBlock: api.addBlock,
    saveDraft: api.saveTestCaseDraft, startRevision: api.startRevisionFromApproved, submit: api.submitWebTestCase,
    review: api.reviewSharedTestCase,
  },
  reports: { runs: api.regressionRuns, runReport: api.runReport, scans: api.scanReports, teamMetrics: api.teamMetrics, fileLink: api.fileLink, fileText: api.fileText },
  suites: { list: api.suites, candidates: api.candidates, create: api.createSuite, save: api.saveSuite, remove: api.removeSuite },
  runRequests: { queue: api.runQueue, request: api.requestRun, cancel: api.cancelRun },
  ciTokens: { list: api.ciTokens, create: api.createCiToken, revoke: api.revokeCiToken },
  issues: { status: vi.fn().mockRejectedValue(new Error('Jira is not set up')) },
} as unknown as Services;

import type { Services } from '../application/ports';
import { App } from '../app/App';
import { caseFromHash } from '../app/routes';
import { until, when } from '../domain/time';

const acme = { id: 'w1', name: 'Acme QA', role: 'owner', memberCount: 2 };
const team = [
  { userId: 'u1', name: 'Ravi Chandola', email: 'ravi@acme.in', avatarUrl: null, role: 'owner', joinedAt: '', lastSignInAt: null, methods: ['google'] },
  { userId: 'u2', name: 'Kiran Shah', email: 'kiran@acme.in', avatarUrl: null, role: 'tester', joinedAt: '', lastSignInAt: null, methods: ['microsoft'] },
];
const rules = {
  sign_in_methods: ['google', 'microsoft', 'github', 'email'], allowed_domains: [], workspace_creators: 'admins',
  approvals_required: 1, allow_self_approval: false, attach_recording: true, keep_run_days: 90, keep_recording_days: 365, keep_log_days: 365,
};

const suiteOf = (...ids: string[]) => ({
  id: 's1', name: 'Checkout', baseUrl: '', createdAt: 1, updatedAt: 'v1',
  items: ids.map((testCaseId, order) => ({ testCaseId, order, mode: 'isolated', enabled: true })),
});

function invited(id: string, email: string, role = 'tester') {
  return { id, email, role, createdAt: '2026-12-10T00:00:00Z', expiresAt: '2099-12-17T00:00:00Z' };
}

beforeEach(() => {
  vi.clearAllMocks();
  api.emailInvites.mockImplementation(async (_ws: string, ids: string[]) => ({ status: 'sent', sent: ids.map((i) => `${i}@acme.in`), skipped: [] }));
  localStorage.clear();
  window.location.hash = '';
  auth.session = session;
  api.myWorkspaces.mockResolvedValue([acme]);
  api.people.mockResolvedValue(team);
  api.pendingInvites.mockResolvedValue([]);
  api.activity.mockResolvedValue([]);
  api.settings.mockResolvedValue(rules);
  api.waitingForReview.mockResolvedValue([]);
  api.regressionRuns.mockResolvedValue([]);
  api.scanReports.mockResolvedValue([]);
  api.teamMetrics.mockResolvedValue([]);
  api.myFeatures.mockResolvedValue([]);
  api.featureAccess.mockResolvedValue({});
  api.apiWorkbenchEnabled.mockResolvedValue(false);
  api.setApiWorkbenchEnabled.mockResolvedValue(true);
  api.checkWorkbenchConnection.mockResolvedValue('ready');
  api.ciTokens.mockResolvedValue([]);
  api.workspaceTestCases.mockResolvedValue([]);
  api.workspaceBlocks.mockResolvedValue([]);
  api.suites.mockResolvedValue([]);
  api.candidates.mockResolvedValue([]);
  api.createSuite.mockResolvedValue(undefined);
  api.saveSuite.mockResolvedValue(undefined);
  api.runQueue.mockResolvedValue({ runnerSeenSecondsAgo: null, requests: [] });
  api.requestRun.mockResolvedValue(undefined);
  api.cancelRun.mockResolvedValue(undefined);
});

describe('Admin Console', () => {
  it('blocks a direct Workbench link when the workspace flag is off', async () => {
    window.location.hash = '/workbench';
    api.myWorkspaces.mockResolvedValue([{ ...acme, role: 'tester' }]);
    render(<App services={services} />);

    expect(await screen.findByText(/API Workbench is off/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'API Workbench' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Request URL')).not.toBeInTheDocument();
  });

  it('checks Workbench access again after a failed load and allows enabled testers', async () => {
    window.location.hash = '/workbench';
    api.myWorkspaces.mockResolvedValue([{ ...acme, role: 'tester' }]);
    api.apiWorkbenchEnabled.mockRejectedValueOnce(new Error('Network unavailable')).mockResolvedValue(true);
    render(<App services={services} />);

    expect(await screen.findByText('Network unavailable')).toBeInTheDocument();
    expect(screen.queryByLabelText('Request URL')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByLabelText('Request URL')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'API Workbench' })).toBeInTheDocument();
  });

  it('checks the extension for the signed-in person and selected workspace on demand', async () => {
    window.location.hash = '/workbench';
    api.apiWorkbenchEnabled.mockResolvedValue(true);
    api.checkWorkbenchConnection.mockResolvedValueOnce('account_mismatch');
    const user = userEvent.setup();
    render(<App services={services} />);

    const check = await screen.findByRole('button', { name: /Check extension/ });
    expect(api.checkWorkbenchConnection).not.toHaveBeenCalled();
    await user.click(check);
    // The header pill keeps the explanation in its title.
    await waitFor(() => expect(check).toHaveAttribute('title', 'Use the same account in the Console and the extension.'));
    expect(api.checkWorkbenchConnection).toHaveBeenCalledWith(session.id, acme.id);
    await user.click(check);
    await waitFor(() => expect(check).toHaveAttribute('title', 'The extension account matches and can access this workspace.'));
  });

  it('updates the workspace-wide Workbench switch and sidebar after an admin saves it', async () => {
    window.location.hash = '/features';
    render(<App services={services} />);

    const toggle = await screen.findByRole('switch', { name: 'API Workbench' });
    expect(toggle).not.toBeChecked();
    await userEvent.click(toggle);
    expect(api.setApiWorkbenchEnabled).toHaveBeenCalledWith(acme.id, true);
    expect(await screen.findByRole('link', { name: 'API Workbench' })).toBeInTheDocument();
    expect(toggle).toBeChecked();
  });

  it('keeps an unsaved Workbench draft in its original workspace', async () => {
    window.location.hash = '/workbench';
    api.myWorkspaces.mockResolvedValue([acme, { ...acme, id: 'w2', name: 'Another workspace' }]);
    api.apiWorkbenchEnabled.mockImplementation(async (id: string) => id === acme.id);
    const user = userEvent.setup();
    render(<App services={services} />);

    await user.type(await screen.findByLabelText('Request URL'), 'https://api.example.test/items');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Workspace' }), 'w2');
    await user.click(await screen.findByRole('button', { name: 'Discard' }));
    expect(await screen.findByText(/API Workbench is off/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Request URL')).not.toBeInTheDocument();

    await user.selectOptions(screen.getByRole('combobox', { name: 'Workspace' }), acme.id);
    expect(await screen.findByLabelText('Request URL')).toHaveValue('');
  });

  it('waits for a fresh Workbench flag when switching away and back before a check finishes', async () => {
    window.location.hash = '/workbench';
    api.myWorkspaces.mockResolvedValue([acme, { ...acme, id: 'w2', name: 'Another workspace' }]);
    let confirmReturn!: (enabled: boolean) => void;
    api.apiWorkbenchEnabled.mockResolvedValueOnce(true)
      .mockImplementationOnce(() => new Promise<boolean>(() => {}))
      .mockImplementationOnce(() => new Promise<boolean>((resolve) => { confirmReturn = resolve; }));
    const user = userEvent.setup();
    render(<App services={services} />);

    expect(await screen.findByLabelText('Request URL')).toBeInTheDocument();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Workspace' }), 'w2');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Workspace' }), acme.id);
    expect(screen.getByText('Checking workspace access…')).toBeInTheDocument();
    expect(screen.queryByLabelText('Request URL')).not.toBeInTheDocument();
    await act(async () => confirmReturn(false));
    expect(await screen.findByText(/API Workbench is off/)).toBeInTheDocument();
  });

  it('asks to sign in when there is no session', async () => {
    auth.session = null;
    render(<App services={services} />);
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Continue with Microsoft/ })).toBeInTheDocument();
  });

  it('opens a tester on the test cases, with the team pages and not the management ones', async () => {
    api.myWorkspaces.mockResolvedValue([{ ...acme, role: 'tester' }]);
    render(<App services={services} />);
    expect(await screen.findByRole('link', { name: 'Test cases' })).toHaveAttribute('aria-current', 'page');
    for (const name of ['Test suites', 'Test runs', 'Reports', 'Scans', 'Team metrics', 'Connectors']) {
      expect(screen.getByRole('link', { name })).toBeInTheDocument();
    }
    for (const name of ['Overview', 'Access and permissions', 'CI tokens', 'Activity log']) {
      expect(screen.queryByRole('link', { name })).not.toBeInTheDocument();
    }
  });

  it('keeps management pages from a tester who types their address', async () => {
    api.myWorkspaces.mockResolvedValue([{ ...acme, role: 'tester' }]);
    window.location.hash = '#/members';
    render(<App services={services} />);
    expect(await screen.findByText(/You are a tester in Acme QA/)).toBeInTheDocument();
  });

  it('has no Functional tests page without the local runner (any build, or a dev server in another mode)', async () => {
    api.myWorkspaces.mockResolvedValue([{ ...acme, role: 'tester' }]);
    window.location.hash = '#/functional';
    render(<App services={services} />);
    expect(await screen.findByRole('link', { name: 'Test cases' })).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('link', { name: 'Functional tests' })).not.toBeInTheDocument();
  });

  it('shows Functional tests to any role when the local runner is there', async () => {
    api.myWorkspaces.mockResolvedValue([{ ...acme, role: 'tester' }]);
    const functional = {
      specs: vi.fn().mockResolvedValue([]), runs: vi.fn().mockResolvedValue({ active: null, runs: [] }),
      progress: vi.fn(), start: vi.fn(), cancel: vi.fn(), reportUrl: vi.fn(),
    };
    window.location.hash = '#/functional';
    render(<App services={{ ...services, functional }} />);
    expect(await screen.findByRole('link', { name: 'Functional tests' })).toHaveAttribute('aria-current', 'page');
    expect(await screen.findByRole('heading', { name: 'Functional tests' })).toBeInTheDocument();
  });

  it('lets a tester prepare a suite: add, order, switch off and save', async () => {
    api.myWorkspaces.mockResolvedValue([{ ...acme, role: 'tester' }]);
    api.suites.mockResolvedValue([suiteOf('tc-1')]);
    api.candidates.mockResolvedValue([
      { id: 'tc-1', title: 'Pay by card', runnable: true },
      { id: 'tc-2', title: 'Refund', runnable: true },
      { id: 'tc-3', title: 'Draft flow', runnable: false },
    ]);
    window.location.hash = '#/suites';
    const user = userEvent.setup();
    render(<App services={services} />);

    expect(await screen.findByTestId('suite-card')).toHaveTextContent('1 of 1 test cases on');
    await user.click(screen.getByTestId('suite-card'));
    expect(screen.queryByRole('checkbox', { name: 'Draft flow' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Refund' }));
    await user.click(screen.getByRole('button', { name: 'Add 1 to suite' }));
    await user.click(screen.getByRole('button', { name: 'Move Refund up' }));
    await user.click(screen.getByRole('checkbox', { name: 'Pay by card' }));
    // What the server gives back after a save: the same suite, one version later.
    api.suites.mockResolvedValue([{ ...suiteOf('tc-2', 'tc-1'), updatedAt: 'v2' }]);
    await user.click(screen.getByRole('button', { name: 'Save suite' }));
    expect(await screen.findByText('Suite saved.')).toBeInTheDocument();
    expect(api.saveSuite).toHaveBeenCalledWith('w1', expect.objectContaining({
      id: 's1',
      updatedAt: 'v1',
      items: [
        { testCaseId: 'tc-2', order: 0, mode: 'isolated', enabled: true },
        { testCaseId: 'tc-1', order: 1, mode: 'isolated', enabled: false },
      ],
    }));

    await user.click(screen.getByRole('button', { name: 'Close' }));
    await user.click(screen.getByRole('button', { name: 'New suite' }));
    await user.type(screen.getByLabelText('New suite name'), 'Smoke');
    await user.click(screen.getByRole('button', { name: 'Create suite' }));
    expect(api.createSuite).toHaveBeenCalledWith('w1', expect.objectContaining({ name: 'Smoke', items: [] }));
  });

  it('lets a tester choose the tests and how many run in parallel, and stop the run', async () => {
    api.myWorkspaces.mockResolvedValue([{ ...acme, role: 'tester' }]);
    api.suites.mockResolvedValue([suiteOf('tc-1', 'tc-2', 'tc-3')]);
    api.workspaceTestCases.mockResolvedValue([{ id: 'tc-1', title: 'Pay by card', status: 'approved' }, { id: 'tc-2', title: 'Refund', status: 'approved' }, { id: 'tc-3', title: 'Cancel', status: 'approved' }]);
    window.location.hash = '#/runs';
    const user = userEvent.setup();
    render(<App services={services} />);

    expect(await screen.findByTestId('suite-row')).toHaveTextContent('3 test cases');
    expect(screen.getByText('Side panel not open')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Run Checkout' }));
    await user.click(screen.getByRole('radio', { name: /Parallel/ }));
    await user.clear(screen.getByLabelText('How many at a time'));
    await user.type(screen.getByLabelText('How many at a time'), '3');
    await user.click(screen.getByRole('button', { name: 'Start 3 tests, 3 at a time' }));
    expect(api.requestRun).toHaveBeenLastCalledWith('w1', 's1', null, 3);

    api.runQueue.mockResolvedValue({
      runnerSeenSecondsAgo: 2,
      requests: [{ id: 'q1', suiteId: 's1', suiteName: 'Checkout', workers: 1, testCaseIds: ['tc-2'], status: 'running', cancelRequested: false, done: 0, total: 1, message: null, createdAt: new Date().toISOString() }],
    });
    await user.click(screen.getByRole('button', { name: 'Run Checkout' }));
    await user.click(screen.getByRole('checkbox', { name: 'Pay by card' }));
    await user.click(screen.getByRole('checkbox', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Start 1 test' }));
    expect(api.requestRun).toHaveBeenLastCalledWith('w1', 's1', ['tc-2'], 1);

    expect(await screen.findByTestId('run-request')).toHaveTextContent('Checkout: Refund');
    expect(screen.getByText('Your side panel is connected')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Run Checkout' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Stop' }));
    await user.click(screen.getByRole('button', { name: 'Stop run' }));
    expect(api.cancelRun).toHaveBeenCalledWith('w1', 'q1');
  });

  it('says the side panel is connected while it is present on the run channel, and not once it leaves', async () => {
    api.myWorkspaces.mockResolvedValue([{ ...acme, role: 'tester' }]);
    api.suites.mockResolvedValue([suiteOf('tc-1')]);
    api.workspaceTestCases.mockResolvedValue([{ id: 'tc-1', title: 'Pay by card', status: 'approved' }]);
    let say: (live: boolean) => void = () => undefined;
    const stop = vi.fn();
    const watchRunner = vi.fn((_ws: string, onChange: (live: boolean) => void) => ((say = onChange), stop));
    window.location.hash = '#/runs';
    const { unmount } = render(<App services={{ ...services, runRequests: { ...services.runRequests, watchRunner } }} />);

    expect(await screen.findByText('Side panel not open')).toBeInTheDocument();
    expect(watchRunner).toHaveBeenCalledWith('w1', expect.any(Function));
    act(() => say(true));
    expect(screen.getByText('Your side panel is connected')).toBeInTheDocument();
    act(() => say(false));
    expect(screen.getByText('Side panel not open')).toBeInTheDocument();
    unmount();
    expect(stop).toHaveBeenCalled();
  });

  it('opens the workspace overview for the owner', async () => {
    render(<App services={services} />);
    expect(await screen.findByRole('heading', { name: 'Acme QA' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page');
  });

  it('lists the test cases waiting for review on the overview', async () => {
    api.waitingForReview.mockResolvedValue([
      { id: 'a', title: 'Checkout', author: 'Asha Rao', submittedAt: null, approvals: 1, approvalsNeeded: 2 },
      { id: 'b', title: 'Sign in', author: 'Kiran Shah', submittedAt: null, approvals: 0, approvalsNeeded: 1 },
    ]);
    render(<App services={services} />);
    expect(await screen.findAllByTestId('waiting-row')).toHaveLength(2);
    expect(screen.getByTestId('waiting-count')).toHaveTextContent('2');
    expect(screen.getAllByTestId('waiting-row')[0]).toHaveTextContent('Asha Rao · Never · 1 of 2 approvals');
    expect(api.waitingForReview).toHaveBeenCalledWith('w1');
  });

  const teamRun = { id: 'r1', suite: 'Checkout', startedAt: new Date().toISOString(), durationMs: 4200, outcome: 'completed', passed: 1, failed: 1, flaky: 0, total: 2, ranBy: 'u2', failures: [] };

  it('keeps every run in the history, with a link to its report', async () => {
    window.location.hash = '#/runs';
    api.regressionRuns.mockResolvedValue([teamRun, { ...teamRun, id: 'r2', suite: 'Login', failed: 0, passed: 2 }]);
    const user = userEvent.setup();
    render(<App services={services} />);
    await user.click(await screen.findByRole('tab', { name: 'History' }));
    const rows = await screen.findAllByTestId('run-row');
    expect(rows[0]).toHaveTextContent('1 of 2 passed, 1 failed');
    await waitFor(() => expect(rows[0]).toHaveTextContent('Kiran Shah'));
    expect(screen.getByRole('link', { name: /Report for Checkout/ })).toHaveAttribute('href', '#/reports/r1');
    await user.selectOptions(screen.getByLabelText('Result'), 'passed');
    expect(screen.getAllByTestId('run-row')).toHaveLength(1);
    expect(screen.getByTestId('run-row')).toHaveTextContent('Login');
  });

  it('shows the report of a run and opens a failure screenshot through a short-lived link', async () => {
    window.location.hash = '#/reports/r1';
    api.regressionRuns.mockResolvedValue([teamRun]);
    api.runReport.mockResolvedValue({
      suiteName: 'Checkout',
      ranBy: 'u2',
      run: {
        id: 'r1', suiteId: 's1', startedAt: Date.now(), durationMs: 4200, baseUrl: 'https://shop.test', outcome: 'completed',
        summary: { total: 2, passed: 1, failed: 1, flaky: 0, skipped: 0 },
        results: [
          { testCaseId: 'tc-1', title: 'Pay by card', status: 'passed', attempts: 1, durationMs: 900, artifacts: [] },
          {
            testCaseId: 'tc-2', title: 'Refund', status: 'failed', attempts: 2, durationMs: 3000, failedStep: 'Click Refund', error: 'Button missing',
            steps: [{ title: 'Click Refund', status: 'failed', action: 'Click the Refund button' }],
            artifacts: [{ kind: 'screenshot', path: 'shot.png', attempt: 0, remotePath: 'w1/runs/r1/0-shot.png' }],
          },
        ],
      },
    });
    api.fileLink.mockResolvedValue('https://signed.example/shot.png');
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const user = userEvent.setup();
    render(<App services={services} />);

    expect(await screen.findByRole('heading', { name: 'Checkout: 1 of 2 tests failed' })).toBeInTheDocument();
    // The report document comes first; nothing in it can run.
    const document = screen.getByTestId('run-document');
    expect(document).toHaveAttribute('sandbox', '');
    expect(document.getAttribute('srcdoc')).toContain('1 of 2 tests failed');
    await user.click(screen.getByRole('tab', { name: 'Test details' }));
    const tests = screen.getAllByTestId('report-test');
    expect(tests[0]).toHaveTextContent('Refund');
    expect(tests[0]).toHaveTextContent('Button missing');
    expect(tests[0]).toHaveTextContent('Click the Refund button');
    expect(screen.getByRole('button', { name: 'Download report' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open screenshot' }));
    await waitFor(() => expect(open).toHaveBeenCalledWith('https://signed.example/shot.png', '_blank', 'noopener'));
    expect(api.runReport).toHaveBeenCalledWith('w1', 'r1');
  });

  it('lists shared scans and opens the report in a frame where nothing can run', async () => {
    window.location.hash = '#/scans';
    api.scanReports.mockResolvedValue([
      { id: 's1', origin: 'https://shop.acme.test', target: 'https://shop.acme.test/', mode: 'quick', status: 'completed', finishedAt: new Date().toISOString(),
        issues: 2, failedChecks: 2, passedChecks: 5, htmlPath: 'w1/scans/s1.html', sharedBy: 'u2' },
    ]);
    api.fileText.mockResolvedValue('<html><body><h1>Scan report</h1><script>alert(1)</script></body></html>');
    const user = userEvent.setup();
    render(<App services={services} />);
    const row = await screen.findByTestId('scan-row');
    expect(row).toHaveTextContent('https://shop.acme.test');
    expect(row).toHaveTextContent('Finished · 2 issues');
    await waitFor(() => expect(row).toHaveTextContent('Kiran Shah'));
    await user.click(screen.getByRole('button', { name: 'Open report' }));
    const frame = await screen.findByTestId('scan-report');
    expect(frame).toHaveAttribute('sandbox', '');
    expect(frame.getAttribute('srcdoc')).toContain('Scan report');
    expect(api.fileText).toHaveBeenCalledWith('w1/scans/s1.html');
  });

  it('opens a shared test case from a bug report link', async () => {
    window.location.hash = '#/case/w1/tc-9';
    api.sharedTestCase.mockResolvedValue({ id: 'tc-9', title: 'Refund an order', status: 'approved', author: 'Asha Rao', updatedAt: null,
      steps: [{ action: 'Open the order', expected: 'The order page shows' }] });
    render(<App services={services} />);
    expect(await screen.findByRole('heading', { name: 'Refund an order' })).toBeInTheDocument();
    expect(screen.getByTestId('case-steps')).toHaveTextContent('Expected: The order page shows');
    expect(api.sharedTestCase).toHaveBeenCalledWith('w1', 'tc-9');
  });

  it('says so when a linked test case is gone, or is in a workspace you do not manage', async () => {
    window.location.hash = '#/case/w1/gone';
    api.sharedTestCase.mockResolvedValue(null);
    const { unmount } = render(<App services={services} />);
    expect(await screen.findByTestId('case-missing')).toHaveTextContent('may have been deleted');
    unmount();
    window.location.hash = '#/case/w9/tc-1';
    render(<App services={services} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('workspace you do not manage');
    expect(caseFromHash('#/case/w%201/a%2Fb')).toEqual({ workspaceId: 'w 1', id: 'a/b' });
    expect(caseFromHash('#/runs')).toBeNull();
  });

  it('shows the team Web Vitals per page, rated against the usual limits', async () => {
    window.location.hash = '#/metrics';
    api.teamMetrics.mockResolvedValue([
      { page: '/checkout', metric: 'LCP', samples: 4, p75: 3250, goodShare: 0.5, testCases: 2 },
      { page: '/checkout', metric: 'CLS', samples: 4, p75: 0.02, goodShare: 1, testCases: 2 },
      { page: '/cart', metric: 'INP', samples: 1, p75: 640, goodShare: 0, testCases: 1 },
    ]);
    const user = userEvent.setup();
    render(<App services={services} />);
    const rows = await screen.findAllByTestId('metrics-row');
    expect(rows).toHaveLength(2);
    const checkout = rows.find((r) => r.textContent!.includes('/checkout'))!;
    expect(checkout).toHaveTextContent('3.3 s');
    expect(checkout).toHaveTextContent('0.02');
    expect(screen.getByText('3.3 s')).toHaveClass('warn');
    expect(screen.getByText('640 ms')).toHaveClass('error');
    expect(api.teamMetrics).toHaveBeenCalledWith('w1', 30);
    await user.selectOptions(screen.getByLabelText('Period'), '7');
    await waitFor(() => expect(api.teamMetrics).toHaveBeenCalledWith('w1', 7));
  });

  it('creates a CI token, shows it once, and revokes it', async () => {
    window.location.hash = '#/ci';
    const token = `bhci_${'a'.repeat(64)}`;
    api.createCiToken.mockResolvedValue({ id: 't1', token });
    const listed = { id: 't1', name: 'Nightly', hint: token.slice(0, 10), createdBy: 'Ravi Chandola', createdAt: new Date().toISOString(), lastUsedAt: null, revokedAt: null };
    api.ciTokens.mockResolvedValueOnce([]).mockResolvedValueOnce([listed]).mockResolvedValue([{ ...listed, revokedAt: new Date().toISOString() }]);
    api.revokeCiToken.mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<App services={services} />);
    await user.click(await screen.findByRole('button', { name: 'New token' }));
    await user.type(screen.getByLabelText('Token name'), 'Nightly');
    await user.click(screen.getByRole('button', { name: 'Create token' }));
    expect(await screen.findByLabelText('New CI token')).toHaveValue(token);
    expect(screen.getByTestId('ci-fresh')).toHaveTextContent('curl -H "Authorization: Bearer $BHRAMASTRA_CI_TOKEN" https://ref.supabase.co/functions/v1/ci-suites');
    expect(api.createCiToken).toHaveBeenCalledWith('w1', 'Nightly');
    const row = await screen.findByTestId('ci-row');
    expect(row).toHaveTextContent('last used never');
    expect(row).not.toHaveTextContent(token);
    // Done asks like the X does, because the token is not shown again.
    await user.click(screen.getByRole('button', { name: 'Done' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByLabelText('New CI token')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Done' }));
    await user.click(screen.getByRole('button', { name: 'Close anyway' }));
    expect(screen.queryByLabelText('New CI token')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Revoke' }));
    // Nothing happens until the person says so; Cancel leaves the token alone.
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(api.revokeCiToken).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Revoke' }));
    await user.click(screen.getByRole('button', { name: 'Revoke token' }));
    expect(api.revokeCiToken).toHaveBeenCalledWith('w1', 't1');
    expect(await screen.findByText(/^Revoked/)).toBeInTheDocument();
    expect(screen.getByTestId('ci-note')).toHaveTextContent('Nightly revoked.');
  });

  it('shows the server message when a CI token cannot be created', async () => {
    window.location.hash = '#/ci';
    api.createCiToken.mockRejectedValue(new Error('This workspace has 20 CI tokens. Revoke one you no longer use first.'));
    const user = userEvent.setup();
    render(<App services={services} />);
    await user.click(await screen.findByRole('button', { name: 'New token' }));
    await user.type(screen.getByLabelText('Token name'), 'One more');
    await user.click(screen.getByRole('button', { name: 'Create token' }));
    expect(await screen.findByText('This workspace has 20 CI tokens. Revoke one you no longer use first.')).toBeInTheDocument();
  });

  it('invites people and shows the server message when one is refused', async () => {
    window.location.hash = '#/members';
    api.emailInvites.mockResolvedValueOnce({ status: 'sent', sent: ['neha@acme.in', 'arjun@acme.in'], skipped: [] });
    api.invite.mockResolvedValueOnce([invited('i1', 'neha@acme.in'), invited('i2', 'arjun@acme.in')]).mockRejectedValueOnce(new Error('These addresses are outside the allowed domains: sam@else.com.'));
    const user = userEvent.setup();
    render(<App services={services} />);
    expect(await screen.findAllByTestId('member-row')).toHaveLength(2);

    await user.click(screen.getByRole('button', { name: 'Invite people' }));
    await user.type(screen.getByLabelText('Email addresses'), 'neha@acme.in, arjun@acme.in');
    await user.click(screen.getByRole('radio', { name: /^Reviewer/ }));
    await user.click(screen.getByRole('button', { name: 'Send invite' }));
    await waitFor(() => expect(api.invite).toHaveBeenCalledWith('w1', ['neha@acme.in', 'arjun@acme.in'], 'reviewer'));
    await waitFor(() => expect(api.emailInvites).toHaveBeenCalledWith('w1', ['i1', 'i2']));
    expect(await screen.findByTestId('members-note')).toHaveTextContent('Invite emailed to neha@acme.in, arjun@acme.in.');
    expect(screen.queryByRole('button', { name: 'Copy invite message' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Invite people' }));
    await user.type(screen.getByLabelText('Email addresses'), 'sam@else.com');
    await user.click(screen.getByRole('button', { name: 'Send invite' }));
    expect(await screen.findByText(/outside the allowed domains/)).toBeInTheDocument();
  });

  it('offers a message to copy when invite emails are not set up', async () => {
    window.location.hash = '#/members';
    api.invite.mockResolvedValueOnce([invited('i1', 'neha@acme.in')]);
    api.emailInvites.mockResolvedValueOnce({ status: 'off', message: 'Invite emails are not set up yet.' });
    const user = userEvent.setup();
    render(<App services={services} />);
    await screen.findAllByTestId('member-row');

    await user.click(screen.getByRole('button', { name: 'Invite people' }));
    await user.type(screen.getByLabelText('Email addresses'), 'neha@acme.in');
    await user.click(screen.getByRole('button', { name: 'Send invite' }));
    expect(await screen.findByTestId('members-note')).toHaveTextContent('Invite saved for neha@acme.in. Invite emails are not set up, so copy the message below');
    const text = (screen.getByLabelText('Invite message') as HTMLTextAreaElement).value;
    expect(text).toContain('Ravi Chandola invited you to join Acme QA on Bhramastra as Tester.');
    expect(text).toContain('sign in with this email address (neha@acme.in)');
    expect(text).toContain('https://chromewebstore.google.com/detail/bhramastra/abc');

    await user.click(screen.getByRole('button', { name: 'Copy invite message' }));
    // user-event puts a fake clipboard in place, so this reads what the button copied.
    expect(await navigator.clipboard.readText()).toBe(text);
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
  });

  it('says the invite is saved when the email fails, and resends one email for a pending invite', async () => {
    window.location.hash = '#/members';
    api.pendingInvites.mockResolvedValue([invited('i7', 'kiran@else.in')]);
    api.emailInvites
      .mockResolvedValueOnce({ status: 'failed', message: 'The email service refused to send the invites (status 403).' })
      .mockResolvedValueOnce({ status: 'sent', sent: ['kiran@else.in'], skipped: [] });
    const user = userEvent.setup();
    render(<App services={services} />);

    await user.click(await screen.findByRole('button', { name: 'Manage invite to kiran@else.in' }));
    await user.click(screen.getByRole('button', { name: 'Resend email to kiran@else.in' }));
    expect(api.emailInvites).toHaveBeenCalledWith('w1', ['i7']);
    expect(await screen.findByTestId('members-note')).toHaveTextContent('Invite saved for kiran@else.in, but the email was not sent. The email service refused');
    expect(screen.getByLabelText('Invite message')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Manage invite to kiran@else.in' }));
    await user.click(screen.getByRole('button', { name: 'Resend email to kiran@else.in' }));
    await waitFor(() => expect(screen.getByTestId('members-note')).toHaveTextContent('Invite emailed to kiran@else.in.'));
    expect(screen.queryByLabelText('Invite message')).not.toBeInTheDocument();
  });

  it('shows Copy message instead of Resend email once emails are known to be off', async () => {
    window.location.hash = '#/members';
    api.pendingInvites.mockResolvedValue([invited('i7', 'kiran@acme.in')]);
    api.emailInvites.mockResolvedValue({ status: 'off', message: 'Invite emails are not set up yet.' });
    const user = userEvent.setup();
    render(<App services={services} />);
    await user.click(await screen.findByRole('button', { name: 'Manage invite to kiran@acme.in' }));
    await user.click(screen.getByRole('button', { name: 'Resend email to kiran@acme.in' }));
    await user.click(screen.getByRole('button', { name: 'Hide message' }));
    await user.click(screen.getByRole('button', { name: 'Manage invite to kiran@acme.in' }));
    await user.click(screen.getByRole('button', { name: 'Copy message' }));
    expect((screen.getByLabelText('Invite message') as HTMLTextAreaElement).value).toContain('(kiran@acme.in)');
    expect(api.emailInvites).toHaveBeenCalledTimes(1);
  });

  it('lets the owner change a role but not their own', async () => {
    window.location.hash = '#/members';
    api.setRole.mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<App services={services} />);
    await screen.findAllByTestId('member-row');
    await user.click(screen.getByRole('button', { name: /Ravi Chandola/ }));
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
    expect(screen.getByText(/You cannot change your own role/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Close' }));

    await user.click(screen.getByRole('button', { name: /Kiran Shah/ }));
    const save = screen.getByRole('button', { name: 'Save access' });
    expect(save).toBeDisabled();
    await user.click(screen.getByRole('radio', { name: /Reviewer/ }));
    // The list of what they can do follows the choice before anything is saved.
    expect(screen.getByRole('list', { name: 'Access of Reviewer' })).toBeInTheDocument();
    expect(api.setRole).not.toHaveBeenCalled();
    await user.click(save);
    expect(api.setRole).toHaveBeenCalledWith('w1', 'u2', 'reviewer');
  });

  it('saves rule changes and keeps at least one sign-in method', async () => {
    window.location.hash = '#/rules';
    api.saveSettings.mockImplementation(async (_id: string, patch: object) => ({ ...rules, ...patch }));
    const user = userEvent.setup();
    render(<App services={services} />);
    const save = await screen.findByRole('button', { name: 'Save changes' });
    expect(save).toBeDisabled();

    await user.click(screen.getByRole('switch', { name: 'GitHub' }));
    await user.type(screen.getByLabelText('Add a domain'), '@Acme.in{Enter}');
    await user.click(save);
    await waitFor(() => expect(api.saveSettings).toHaveBeenCalled());
    const [, sent] = api.saveSettings.mock.calls[0]!;
    expect(sent).toMatchObject({ sign_in_methods: ['google', 'microsoft', 'email'], allowed_domains: ['acme.in'] });
    expect(await screen.findByTestId('rules-note')).toHaveTextContent('Saved.');

    for (const name of ['Google', 'Microsoft', 'Email and password']) await user.click(screen.getByRole('switch', { name }));
    expect(screen.getByRole('switch', { name: 'Email and password' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('rules-note')).toHaveTextContent('Keep at least one sign-in method on');
  });

  it('offers Retry when a list fails to load, and loads it again', async () => {
    window.location.hash = '#/suites';
    api.suites.mockRejectedValueOnce(new Error('Network request failed')).mockResolvedValue([suiteOf('tc-1')]);
    const user = userEvent.setup();
    render(<App services={services} />);
    const error = await screen.findByTestId('load-error');
    expect(error).toHaveTextContent('Could not load the suites.');
    expect(error).toHaveTextContent('Network request failed');
    expect(screen.getByRole('heading', { name: 'Test suites' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByTestId('suite-card')).toBeInTheDocument();
    expect(screen.queryByTestId('load-error')).not.toBeInTheDocument();
  });

  it('keeps the page header and offers Retry when the rules fail to load', async () => {
    window.location.hash = '#/rules';
    api.settings.mockRejectedValueOnce(new Error('boom')).mockResolvedValue(rules);
    const user = userEvent.setup();
    render(<App services={services} />);
    expect(await screen.findByTestId('load-error')).toHaveTextContent('boom');
    expect(screen.getByRole('heading', { name: 'Sign-in and review rules' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('switch', { name: 'GitHub' })).toBeInTheDocument();
  });

  it.each([
    ['#/activity', 'the activity log', () => api.activity, [] as unknown[]],
    ['#/data', 'the retention settings', () => api.settings, rules],
    ['#/features', 'who can use what', () => api.featureAccess, {}],
  ])('offers Retry on %s when its data fails to load', async (hash, what, mock, ok) => {
    window.location.hash = hash;
    mock().mockRejectedValueOnce(new Error('Network request failed')).mockResolvedValue(ok);
    const user = userEvent.setup();
    render(<App services={services} />);
    const error = await screen.findByTestId('load-error');
    expect(error).toHaveTextContent(`Could not load ${what}.`);
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryByTestId('load-error')).not.toBeInTheDocument());
  });

  it('offers Retry on the Overview when the review queue fails to load', async () => {
    window.location.hash = '#/overview';
    api.waitingForReview.mockRejectedValueOnce(new Error('boom')).mockResolvedValue([]);
    const user = userEvent.setup();
    render(<App services={services} />);
    expect(await screen.findByTestId('load-error')).toHaveTextContent('Could not load the review queue.');
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText(/Nothing is waiting/)).toBeInTheDocument();
  });

  it('says it is loading, in a status region, while a page waits for its data', async () => {
    window.location.hash = '#/ci';
    let release: (v: unknown[]) => void = () => {};
    api.ciTokens.mockReturnValue(new Promise((resolve) => { release = resolve; }));
    render(<App services={services} />);
    expect(await screen.findByText('Loading CI tokens…')).toHaveAttribute('role', 'status');
    await act(async () => release([]));
    await waitFor(() => expect(screen.queryByText('Loading CI tokens…')).not.toBeInTheDocument());
  });

  it('gives the first loading screen a main landmark and a heading', async () => {
    api.myWorkspaces.mockReturnValue(new Promise(() => {}));
    render(<App services={services} />);
    const main = await screen.findByRole('main');
    expect(main).toHaveTextContent('Loading your workspaces…');
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
  });

  it('creates a suite once when Create suite is pressed twice', async () => {
    window.location.hash = '#/suites';
    let release: () => void = () => {};
    api.createSuite.mockReturnValue(new Promise<void>((resolve) => { release = resolve; }));
    const user = userEvent.setup();
    render(<App services={services} />);
    await user.click(await screen.findByRole('button', { name: 'New suite' }));
    await user.type(screen.getByLabelText('New suite name'), 'Checkout');
    const create = screen.getByRole('button', { name: 'Create suite' });
    await user.click(create);
    await user.click(create);
    fireEvent.submit(screen.getByRole('form', { name: 'New suite' }));
    expect(api.createSuite).toHaveBeenCalledTimes(1);
    expect(create).toBeDisabled();
    await act(async () => release());
  });

  it('asks before unsaved rule changes are lost, and keeps them on Cancel', async () => {
    window.location.hash = '#/rules';
    const user = userEvent.setup();
    render(<App services={services} />);
    await user.click(await screen.findByRole('switch', { name: 'GitHub' }));
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    // The label stays when a message is on screen too.
    await user.click(screen.getByRole('switch', { name: 'Google' }));
    await user.click(screen.getByRole('switch', { name: 'Microsoft' }));
    await user.click(screen.getByRole('switch', { name: 'Email and password' }));
    await user.click(screen.getByRole('switch', { name: 'GitHub' }));
    await user.click(screen.getByRole('switch', { name: 'Email and password' }));
    await user.click(screen.getByRole('switch', { name: 'GitHub' }));
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    expect(screen.getByTestId('rules-note')).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Activity log' }));
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('Discard unsaved changes?');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(window.location.hash).toBe('#/rules');
    expect(screen.getByRole('heading', { name: 'Sign-in and review rules' })).toBeInTheDocument();
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Activity log' }));
    await user.click(await screen.findByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(window.location.hash).toBe('#/activity'));
    expect(await screen.findByRole('heading', { name: 'Activity log' })).toBeInTheDocument();
  });

  it('warns on tab close only while there are unsaved rule changes', async () => {
    window.location.hash = '#/rules';
    const user = userEvent.setup();
    render(<App services={services} />);
    await user.click(await screen.findByRole('switch', { name: 'Let people approve their own test cases' }));
    const dirtyEvent = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(dirtyEvent);
    expect(dirtyEvent.defaultPrevented).toBe(true);
    await user.click(screen.getByRole('switch', { name: 'Let people approve their own test cases' }));
    const cleanEvent = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(cleanEvent);
    expect(cleanEvent.defaultPrevented).toBe(false);
  });

  it('folds the page list into a Menu button that opens and closes', async () => {
    const user = userEvent.setup();
    render(<App services={services} />);
    const menu = await screen.findByRole('button', { name: 'Menu' });
    expect(menu).toHaveAttribute('aria-expanded', 'false');
    await user.click(menu);
    expect(menu).toHaveAttribute('aria-expanded', 'true');
    await user.click(screen.getByRole('link', { name: 'Activity log' }));
    expect(menu).toHaveAttribute('aria-expanded', 'false');
  });

  it('deletes the workspace only after its name is typed', async () => {
    window.location.hash = '#/data';
    api.deleteWorkspace.mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<App services={services} />);
    expect(await screen.findByRole('heading', { name: 'Stored in Tokyo, Japan' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Delete workspace' }));
    expect(api.deleteWorkspace).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText(/to confirm/), 'Acme QA');
    await user.click(screen.getByRole('button', { name: 'Delete workspace' }));
    expect(api.deleteWorkspace).toHaveBeenCalledWith('w1', 'Acme QA');
  });

  it('lets a tester open the workspace test cases list, search and filter by status', async () => {
    api.myWorkspaces.mockResolvedValue([{ ...acme, role: 'tester' }]);
    api.workspaceTestCases.mockResolvedValue([
      { id: 'tc-1', title: 'Checkout with card', status: 'draft', author: 'Kiran Shah', updatedAt: null, stepCount: 3, revision: 1 },
      { id: 'tc-2', title: 'Login with SSO', status: 'approved', author: 'Ravi Chandola', updatedAt: null, stepCount: 2, revision: 2 },
    ]);
    window.location.hash = '#/cases/w1';
    const user = userEvent.setup();
    render(<App services={services} />);
    expect(await screen.findByTestId('case-row-tc-1')).toBeInTheDocument();
    expect(screen.getByTestId('case-row-tc-2')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Access and permissions' })).not.toBeInTheDocument();

    await user.type(screen.getByTestId('cases-search'), 'Checkout');
    expect(screen.getByTestId('case-row-tc-1')).toBeInTheDocument();
    expect(screen.queryByTestId('case-row-tc-2')).not.toBeInTheDocument();

    await user.clear(screen.getByTestId('cases-search'));
    await user.selectOptions(screen.getByTestId('cases-status-filter'), 'approved');
    expect(screen.queryByTestId('case-row-tc-1')).not.toBeInTheDocument();
    expect(screen.getByTestId('case-row-tc-2')).toBeInTheDocument();
  });

  it('approves several waiting cases, skips undecided ones and reports refusals', async () => {
    api.myWorkspaces.mockResolvedValue([{ ...acme, role: 'reviewer' }]);
    const waiting = { status: 'submitted', author: 'Kiran Shah', updatedAt: null, stepCount: 1, revision: 4, steps: [{ action: 'Open', expected: 'Shown' }] };
    api.workspaceTestCases.mockResolvedValue([
      { ...waiting, id: 'tc-1', title: 'Pay' },
      { ...waiting, id: 'tc-2', title: 'Refund' },
      { ...waiting, id: 'tc-3', title: 'Unknown', steps: [{ action: 'Call', expected: 'Needs review: not documented.' }] },
    ]);
    api.reviewSharedTestCase.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('You submitted this test case.'));
    window.location.hash = '#/cases/w1';
    const user = userEvent.setup();
    render(<App services={services} />);

    await user.click(await screen.findByTestId('bulk-approve-open'));
    expect(screen.getByTestId('bulk-approve-run')).toBeDisabled();
    await user.click(screen.getByTestId('bulk-approve-checked'));
    await user.click(screen.getByTestId('bulk-approve-run'));

    expect(await screen.findByTestId('bulk-approve-result')).toHaveTextContent('1 approved, 1 not approved.Refund: You submitted this test case.');
    expect(api.reviewSharedTestCase.mock.calls).toEqual([['w1', 'tc-1', 'approve', null, 4], ['w1', 'tc-2', 'approve', null, 4]]);
  });

  it('finds test cases by a step, also one inside a flow they run', async () => {
    api.myWorkspaces.mockResolvedValue([{ ...acme, role: 'tester' }]);
    const summary = { status: 'approved', author: 'Kiran Shah', updatedAt: null, revision: 1, stepCount: 2 };
    api.workspaceTestCases.mockResolvedValue([
      { ...summary, id: 'tc-1', title: 'Refund', steps: [{ action: 'Open orders' }, { action: 'Run block "Login"', blockId: 'b1' }] },
      { ...summary, id: 'tc-2', title: 'Search', steps: [{ action: 'Open shop' }, { action: 'Type shoes', expected: 'Results for password managers' }] },
      { ...summary, id: 'tc-3', title: 'Profile', steps: [{ action: 'Open profile' }] },
    ]);
    api.workspaceBlocks.mockResolvedValue([{ id: 'b1', name: 'Login', steps: [{ action: 'Enter password' }] }]);
    window.location.hash = '#/cases/w1';
    const user = userEvent.setup();
    render(<App services={services} />);

    await screen.findByTestId('case-row-tc-1');
    await user.type(screen.getByTestId('cases-search'), 'password');
    expect(screen.getByTestId('case-row-tc-1')).toHaveTextContent('Step 2: Run block "Login" → Enter password');
    expect(screen.getByTestId('case-row-tc-2')).toHaveTextContent('Step 2: Type shoes');
    expect(screen.queryByTestId('case-row-tc-3')).not.toBeInTheDocument();
  });

  it('edits a shared draft on the web and preserves edits on revision conflict', async () => {
    api.myWorkspaces.mockResolvedValue([{ ...acme, role: 'tester' }]);
    api.sharedTestCase.mockResolvedValue({
      id: 'tc-1',
      title: 'Initial draft',
      objective: 'Verify login',
      preconditions: '',
      status: 'draft',
      author: 'Kiran Shah',
      updatedAt: null,
      revision: 1,
      hasRecording: false,
      steps: [{ id: 's1', action: 'Click Sign in', expected: 'Login form opens' }],
    });
    api.saveTestCaseDraft.mockResolvedValueOnce({
      id: 'tc-1',
      title: 'Updated draft',
      objective: 'Verify login',
      preconditions: '',
      status: 'draft',
      author: 'Kiran Shah',
      updatedAt: null,
      revision: 2,
      hasRecording: false,
      steps: [{ id: 's1', action: 'Click Sign in', expected: 'Login form opens' }],
    });
    window.location.hash = '#/case/w1/tc-1';
    const user = userEvent.setup();
    render(<App services={services} />);

    expect(await screen.findByTestId('draft-no-recording')).toBeInTheDocument();
    const titleInput = screen.getByTestId('draft-title-input');
    await user.clear(titleInput);
    await user.type(titleInput, 'Updated draft');
    await user.click(screen.getByTestId('draft-save-btn'));

    await waitFor(() => expect(api.saveTestCaseDraft).toHaveBeenCalledWith(
      'w1',
      'tc-1',
      expect.objectContaining({ title: 'Updated draft' }),
      1,
    ));
    expect(await screen.findByTestId('draft-save-status')).toHaveTextContent('Saved');

    // Simulate a teammate saving revision 3 before our next save.
    api.saveTestCaseDraft.mockRejectedValueOnce(new Error('This draft was updated by someone else. Reload or review the latest changes before saving.'));
    await user.clear(titleInput);
    await user.type(titleInput, 'My conflicting edit');
    await user.click(screen.getByTestId('draft-save-btn'));

    expect(await screen.findByTestId('draft-conflict-banner')).toHaveTextContent('updated by someone else');
    // Unsaved edits remain in the input.
    expect(screen.getByTestId('draft-title-input')).toHaveValue('My conflicting edit');

    // Reloading fetches the latest server state.
    api.sharedTestCase.mockResolvedValueOnce({
      id: 'tc-1',
      title: 'Teammate title',
      objective: 'Verify login',
      preconditions: '',
      status: 'draft',
      author: 'Kiran Shah',
      updatedAt: null,
      revision: 3,
      hasRecording: false,
      steps: [{ id: 's1', action: 'Click Sign in', expected: 'Login form opens' }],
    });
    await user.click(screen.getByTestId('draft-reload-btn'));
    await waitFor(() => expect(screen.getByTestId('draft-title-input')).toHaveValue('Teammate title'));
  });

  it('builds an If / Else on the Flow canvas and saves both sides', async () => {
  api.myWorkspaces.mockResolvedValue([{ ...acme, role: 'tester' }]);
  api.sharedTestCase.mockResolvedValue({
    id: 'tc-if', title: 'Checkout flow', objective: '', preconditions: '', status: 'draft', author: 'Kiran Shah', updatedAt: null, revision: 1, hasRecording: true,
    steps: [{ id: 's1', step: 1, action: 'Click pay', expected: 'Receipt shows', actionId: 'a1', assertion: null, assertValue: '', target: '#pay', observed: '', validation: 'passed', included: true, edited: false }],
  });
  api.saveTestCaseDraft.mockImplementation(async (_ws, _id, patch, rev) => ({
    id: 'tc-if', ...patch, status: 'draft', author: 'Kiran Shah', updatedAt: null, revision: rev + 1, hasRecording: true,
  }));
  window.location.hash = '#/case/w1/tc-if';
  const user = userEvent.setup();
  render(<App services={services} />);

  await user.click(await screen.findByTestId('view-tab-flow'));
  await user.click(screen.getByTestId('edit-flow-btn'));
  await user.click(await screen.findByTestId('flow-add-main'));
  await user.click(screen.getByTestId('flow-add-if-main'));
  await user.type(screen.getByTestId('flow-condition-value'), 'Welcome back');
  // The recorded step moves to the No side.
  await user.click(screen.getByTestId('flow-node-0'));
  const place = screen.getByTestId('flow-place') as HTMLSelectElement;
  await user.selectOptions(place, [...place.options].find((o) => o.value.startsWith('else:'))!.value);
  await user.click(screen.getByTestId('draft-save-btn'));

  await waitFor(() => expect(api.saveTestCaseDraft).toHaveBeenCalled());
  const [, , savedPatch] = api.saveTestCaseDraft.mock.calls[0]!;
  const [decision, moved] = savedPatch.steps;
  expect(decision).toMatchObject({ decision: true, assertValue: 'Welcome back' });
  expect(moved).toMatchObject({ id: 's1', actionId: 'a1', branch: { decisionId: decision.id, path: 'else' } });
  // Saving goes back to the case page, which shows the saved flow.
  expect(await screen.findByTestId('edit-flow-btn')).toBeInTheDocument();
  expect(window.location.hash).toBe('#/case/w1/tc-if');
});

  it('reorders and copies steps across Steps and Flow views while preserving actionId', async () => {
    api.myWorkspaces.mockResolvedValue([{ ...acme, role: 'tester' }]);
    api.sharedTestCase.mockResolvedValue({
      id: 'tc-seq',
      title: 'Checkout flow',
      objective: '',
      preconditions: '',
      status: 'draft',
      author: 'Kiran Shah',
      updatedAt: null,
      revision: 1,
      hasRecording: true,
      steps: [
        { id: 's1', step: 1, action: 'Open cart', expected: 'Cart shows', actionId: 'a1', assertion: null, assertValue: '', target: '#cart', observed: '', validation: 'observed', included: true, edited: false },
        { id: 's2', step: 2, action: 'Click pay', expected: 'Receipt shows', actionId: 'a2', assertion: 'visible', assertValue: '', target: '#pay', observed: '', validation: 'passed', included: true, edited: false },
      ],
    });
    api.saveTestCaseDraft.mockImplementation(async (_ws, _id, patch, rev) => ({
      id: 'tc-seq', ...patch, status: 'draft', author: 'Kiran Shah', updatedAt: null, revision: rev + 1, hasRecording: true,
    }));
    window.location.hash = '#/case/w1/tc-seq';
    const user = userEvent.setup();
    render(<App services={services} />);

    await user.click(await screen.findByTestId('view-tab-steps'));
    expect(screen.getByTestId('step-card-0')).toBeInTheDocument();
    // Move step 1 down to position 2
    await user.click(screen.getByTestId('step-down-0'));
    expect(screen.getByTestId('draft-step-action-0')).toHaveValue('Click pay');
    expect(screen.getByTestId('draft-step-action-1')).toHaveValue('Open cart');

    // Switch to Flow view and verify same order
    await user.click(screen.getByTestId('view-tab-flow'));
    expect(screen.getByTestId('flow-node-0')).toHaveTextContent('#1 · Click pay');
    expect(screen.getByTestId('flow-node-1')).toHaveTextContent('#2 · Open cart');

    // Select node #1 and edit action text in Flow inspector: actionId is preserved
    await user.click(screen.getByTestId('edit-flow-btn'));
    await user.click(await screen.findByTestId('flow-node-0'));
    // The stopwatch above the box: a first choice is a pause, always waited out.
    await user.click(screen.getByTestId('flow-wait-0'));
    await user.click(screen.getByTestId('flow-wait-0-60'));
    expect(screen.getByTestId('flow-step-wait')).toHaveValue('60');
    expect(screen.getByTestId('flow-step-wait-kind')).toHaveValue('pause');
    expect(screen.getByTestId('flow-wait-0')).toHaveTextContent('60s');
    const flowAction = screen.getByTestId('flow-step-action-input');
    await user.clear(flowAction);
    await user.type(flowAction, 'Submit payment');
    await user.click(screen.getByTestId('draft-save-btn'));

    await waitFor(() => expect(api.saveTestCaseDraft).toHaveBeenCalled());
    const [, , savedPatch] = api.saveTestCaseDraft.mock.calls[0]!;
    expect(savedPatch.steps[0]).toMatchObject({ id: 's2', action: 'Submit payment', actionId: 'a2', timeoutSec: 60, waitFixed: true });
  });

  it('keeps a box where it was moved in Free drag mode, and leaves the order alone', async () => {
    api.myWorkspaces.mockResolvedValue([{ ...acme, role: 'tester' }]);
    const step = { expected: '', assertion: null, assertValue: '', target: '', observed: '', validation: 'observed', included: true, edited: false };
    api.sharedTestCase.mockResolvedValue({
      id: 'tc-drag', title: 'Checkout', status: 'draft', author: 'Kiran Shah', updatedAt: null, revision: 1,
      steps: [{ ...step, id: 's1', step: 1, action: 'Open cart' }, { ...step, id: 's2', step: 2, action: 'Click pay' }],
    });
    api.saveTestCaseDraft.mockImplementation(async (_ws, _id, patch, rev) => ({
      id: 'tc-drag', ...patch, status: 'draft', author: 'Kiran Shah', updatedAt: null, revision: rev + 1,
    }));
    window.location.hash = '#/case/w1/tc-drag/flow';
    const user = userEvent.setup();
    render(<App services={services} />);

    await user.click(await screen.findByTestId('flow-mode-free'));
    screen.getByTestId('flow-node-1').focus();
    await user.keyboard('{ArrowDown}{ArrowDown}');
    await user.click(screen.getByTestId('draft-save-btn'));

    await waitFor(() => expect(api.saveTestCaseDraft).toHaveBeenCalled());
    const [first, second] = api.saveTestCaseDraft.mock.calls[0]![2].steps;
    expect([first.id, second.id]).toEqual(['s1', 's2']);
    expect(second.position.y - first.position.y).toBe(40);
  });

  it('adds a recorded step from the library of approved cases, with its recording as a block', async () => {
    api.myWorkspaces.mockResolvedValue([{ ...acme, role: 'tester' }]);
    const step = { expected: 'Form opens', assertion: null, assertValue: '', target: '#in', observed: '', validation: 'passed', included: true, edited: false };
    api.sharedTestCase.mockResolvedValue({
      id: 'tc-lib', title: 'Refund', status: 'draft', author: 'Kiran Shah', updatedAt: null, revision: 1,
      steps: [{ ...step, id: 's1', step: 1, action: 'Open orders' }],
    });
    const approved = (id: string) => ({
      id, title: id, dataSets: [],
      steps: [{ ...step, id: 'x1', step: 1, action: 'Click "Sign in"', actionId: 'a1' }],
      recording: {
        session: { id: 'sess', entryRoute: '/login', startedAt: 0 }, checkpoints: [],
        actions: [{ id: 'a1', sessionId: 'sess', step: 1, kind: 'click', label: 'Sign in', selector: '#in', timestamp: 1, durationMs: 0, result: '', pageName: 'Login' }],
      },
    });
    api.stepLibrary.mockResolvedValue([approved('one'), approved('two')]);
    api.addBlock.mockImplementation(async (_ws, block) => block.id);
    api.saveTestCaseDraft.mockImplementation(async (_ws, _id, patch, rev) => ({
      id: 'tc-lib', ...patch, status: 'draft', author: 'Kiran Shah', updatedAt: null, revision: rev + 1,
    }));
    window.location.hash = '#/case/w1/tc-lib';
    const user = userEvent.setup();
    render(<App services={services} />);

    await user.click(await screen.findByTestId('view-tab-steps'));
    await user.click(screen.getByTestId('draft-library-btn'));
    const dialog = await screen.findByTestId('step-library');
    await waitFor(() => expect(dialog).toHaveTextContent('used in 2 tests'));
    expect(dialog).toHaveTextContent('Login');
    await user.click(screen.getByRole('checkbox', { name: /Click "Sign in"/ }));
    await user.click(screen.getByTestId('library-add'));
    await waitFor(() => expect(screen.queryByTestId('step-library')).not.toBeInTheDocument());

    const [, block] = api.addBlock.mock.calls[0]!;
    expect(block.recording.actions.map((a: { id: string }) => a.id)).toEqual(['a1']);
    await user.click(screen.getByTestId('draft-save-btn'));
    await waitFor(() => expect(api.saveTestCaseDraft).toHaveBeenCalled());
    const added = api.saveTestCaseDraft.mock.calls[0]![2].steps[1];
    expect(added).toMatchObject({ action: 'Click "Sign in"', blockId: block.id });
  });

  it('adds a saved flow from the library between two steps', async () => {
    api.myWorkspaces.mockResolvedValue([{ ...acme, role: 'tester' }]);
    const step = { expected: '', assertion: null, assertValue: '', target: '', observed: '', validation: 'observed', included: true, edited: false };
    api.sharedTestCase.mockResolvedValue({
      id: 'tc-flow', title: 'Refund', status: 'draft', author: 'Kiran Shah', updatedAt: null, revision: 1,
      steps: [{ ...step, id: 's1', step: 1, action: 'Open shop' }, { ...step, id: 's2', step: 2, action: 'Ask for refund' }],
    });
    api.stepLibrary.mockResolvedValue([]);
    api.workspaceBlocks.mockResolvedValue([{ id: 'b-login', name: 'Login', steps: [{ ...step, id: 'x', action: 'Enter email' }], recording: { session: {}, actions: [], checkpoints: [] }, updatedAt: 1 }]);
    api.saveTestCaseDraft.mockImplementation(async (_ws, _id, patch, rev) => ({
      id: 'tc-flow', ...patch, status: 'draft', author: 'Kiran Shah', updatedAt: null, revision: rev + 1,
    }));
    window.location.hash = '#/case/w1/tc-flow/flow';
    const user = userEvent.setup();
    render(<App services={services} />);

    await user.click(await screen.findByTestId('flow-add-before-1'));
    await user.click(screen.getByTestId('flow-add-lib-before-1'));
    await user.click(await screen.findByTestId('library-tab-flows'));
    await user.click(await screen.findByRole('checkbox', { name: /Login/ }));
    await user.click(screen.getByTestId('library-add'));
    await waitFor(() => expect(screen.queryByTestId('step-library')).not.toBeInTheDocument());
    await user.click(screen.getByTestId('draft-save-btn'));

    await waitFor(() => expect(api.saveTestCaseDraft).toHaveBeenCalled());
    const saved = api.saveTestCaseDraft.mock.calls[0]![2].steps;
    expect(saved.map((s: { blockId?: string; id: string }) => s.blockId ?? s.id)).toEqual(['s1', 'b-login', 's2']);
    expect(api.addBlock).not.toHaveBeenCalled();
  });

  it('opens an approved case in the full-screen flow, view only', async () => {
    api.myWorkspaces.mockResolvedValue([{ ...acme, role: 'tester' }]);
    api.sharedTestCase.mockResolvedValue({
      id: 'tc-ok', title: 'Pay order', status: 'approved', author: 'Kiran Shah', updatedAt: null, revision: 2,
      steps: [{ id: 's1', step: 1, action: 'Open cart', expected: 'Cart opens', included: true }],
    });
    window.location.hash = '#/case/w1/tc-ok';
    const user = userEvent.setup();
    render(<App services={services} />);

    await user.click(await screen.findByTestId('view-flow-btn'));
    const viewer = await screen.findByTestId('flow-viewer');
    await user.click(screen.getByTestId('flow-node-0'));
    expect(viewer).toHaveTextContent('Expected: Cart opens');
    expect(screen.queryByTestId('flow-add-main')).not.toBeInTheDocument();
    expect(screen.queryByTestId('draft-save-btn')).not.toBeInTheDocument();
  });

  it('starts a new revision from an approved case and shows revision diff to a reviewer', async () => {
    api.sharedTestCase.mockResolvedValue({
      id: 'tc-rev',
      title: 'Pay order',
      status: 'submitted',
      author: 'Kiran Shah',
      updatedAt: null,
      revision: 3,
      hasRecording: true,
      publishedSnapshot: {
        revision: 1,
        title: 'Pay order',
        steps: [
          { id: 's1', step: 1, action: 'Open cart', expected: 'Cart opens', assertion: null, assertValue: '', target: '#c', observed: '', validation: 'observed', included: true, edited: false },
        ],
      },
      steps: [
        { id: 's1', step: 1, action: 'Open cart', expected: 'Cart opens', assertion: 'visible', assertValue: '', target: '#c', observed: '', validation: 'passed', included: true, optional: true, edited: true },
      ],
    });
    api.reviewSharedTestCase.mockResolvedValue({
      id: 'tc-rev',
      title: 'Pay order',
      status: 'approved',
      author: 'Kiran Shah',
      updatedAt: null,
      revision: 4,
      hasRecording: true,
      steps: [
        { id: 's1', step: 1, action: 'Open cart', expected: 'Cart opens', assertion: 'visible', assertValue: '', target: '#c', observed: '', validation: 'passed', included: true, optional: true, edited: true },
      ],
    });
    window.location.hash = '#/case/w1/tc-rev';
    const user = userEvent.setup();
    render(<App services={services} />);

    const diff = await screen.findByTestId('revision-diff-card');
    expect(diff).toHaveTextContent('Assertion changed on step 1');
    expect(diff).toHaveTextContent('Optional state changed on step 1');

    await user.click(screen.getByTestId('review-approve-btn'));
    await waitFor(() => expect(api.reviewSharedTestCase).toHaveBeenCalledWith('w1', 'tc-rev', 'approve', null, 3));
  });
  it('lets an admin switch a feature off for one person', async () => {
    const user = userEvent.setup();
    api.setFeature.mockResolvedValue(undefined);
    window.location.hash = '#/features';
    render(<App services={services} />);
    await user.selectOptions(await screen.findByTestId('feature-person'), 'u2');
    await user.click(screen.getByRole('switch', { name: 'Scan' }));
    await waitFor(() => expect(api.setFeature).toHaveBeenCalledWith('w1', 'u2', 'scan', false));
  });

  it('hides and blocks the pages of a feature that is off for you', async () => {
    api.myFeatures.mockResolvedValue(['scan']);
    window.location.hash = '#/scans';
    render(<App services={services} />);
    expect(await screen.findByText('A workspace admin has switched this feature off for you.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Scans' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Features' })).toBeInTheDocument();
  });

});

describe('time words', () => {
  const now = Date.parse('2026-12-10T12:00:00Z');
  it('says how long ago and how long until', () => {
    expect(when('2026-12-10T11:48:00Z', now)).toBe('12 min ago');
    expect(when('2026-12-09T08:00:00Z', now)).toBe('Yesterday');
    expect(when(null, now)).toBe('Never');
    expect(until('2026-12-11T10:00:00Z', now)).toEqual({ text: 'Tomorrow', soon: true });
    expect(until('2026-12-16T13:00:00Z', now)).toEqual({ text: 'In 7 days', soon: false });
  });
});
