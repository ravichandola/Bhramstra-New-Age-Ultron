import { act, render, screen, waitFor } from '@testing-library/react';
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
  fileLink: vi.fn(),
  scanReports: vi.fn(),
  fileText: vi.fn(),
  sharedTestCase: vi.fn(),
  teamMetrics: vi.fn(),
  ciTokens: vi.fn(),
  createCiToken: vi.fn(),
  revokeCiToken: vi.fn(),
}));
vi.mock('../api', async (importOriginal) => ({ ...(await importOriginal<typeof import('../api')>()), ...api }));

const session = { user: { id: 'u1', email: 'ravi@acme.in', user_metadata: { full_name: 'Ravi Chandola' } } };
const auth = vi.hoisted(() => ({ session: null as unknown, signOut: vi.fn() }));
vi.mock('../supabase', () => ({
  configured: () => true,
  REGION: 'ap-northeast-1',
  EXTENSION_URL: 'https://chromewebstore.google.com/detail/bhramastra/abc',
  CI_SUITES_URL: 'https://ref.supabase.co/functions/v1/ci-suites',
  sb: () => ({
    auth: {
      getSession: async () => ({ data: { session: auth.session } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      signOut: auth.signOut,
    },
  }),
}));

import { App, caseFromHash } from '../App';
import { until, when } from '../api';

const acme = { id: 'w1', name: 'Acme QA', role: 'owner', memberCount: 2 };
const team = [
  { userId: 'u1', name: 'Ravi Chandola', email: 'ravi@acme.in', avatarUrl: null, role: 'owner', joinedAt: '', lastSignInAt: null, methods: ['google'] },
  { userId: 'u2', name: 'Kiran Shah', email: 'kiran@acme.in', avatarUrl: null, role: 'tester', joinedAt: '', lastSignInAt: null, methods: ['microsoft'] },
];
const rules = {
  sign_in_methods: ['google', 'microsoft', 'github', 'email'], allowed_domains: [], workspace_creators: 'admins',
  approvals_required: 1, allow_self_approval: false, attach_recording: true, keep_run_days: 90, keep_recording_days: 365, keep_log_days: 365,
};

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
  api.ciTokens.mockResolvedValue([]);
});

describe('Admin Console', () => {
  it('asks to sign in when there is no session', async () => {
    auth.session = null;
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Continue with Microsoft/ })).toBeInTheDocument();
  });

  it('turns away someone who is only a tester', async () => {
    api.myWorkspaces.mockResolvedValue([{ ...acme, role: 'tester' }]);
    render(<App />);
    expect(await screen.findByText(/You are a tester in Acme QA/)).toBeInTheDocument();
  });

  it('opens the workspace overview for the owner', async () => {
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Acme QA' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page');
  });

  it('lists the test cases waiting for review on the overview', async () => {
    api.waitingForReview.mockResolvedValue([
      { id: 'a', title: 'Checkout', author: 'Asha Rao', submittedAt: null, approvals: 1, approvalsNeeded: 2 },
      { id: 'b', title: 'Sign in', author: 'Kiran Shah', submittedAt: null, approvals: 0, approvalsNeeded: 1 },
    ]);
    render(<App />);
    expect(await screen.findAllByTestId('waiting-row')).toHaveLength(2);
    expect(screen.getByTestId('waiting-count')).toHaveTextContent('2');
    expect(screen.getAllByTestId('waiting-row')[0]).toHaveTextContent('Asha Rao · Never · 1 of 2 approvals');
    expect(api.waitingForReview).toHaveBeenCalledWith('w1');
  });

  it('lists shared regression runs and opens a failure screenshot through a short-lived link', async () => {
    window.location.hash = '#/runs';
    api.regressionRuns.mockResolvedValue([
      { id: 'r1', suite: 'Checkout', startedAt: new Date().toISOString(), outcome: 'completed', passed: 1, failed: 1, flaky: 0, total: 2, ranBy: 'u2',
        failures: [{ title: 'Refund', error: 'Button missing', screenshots: ['w1/runs/r1/0-shot.png'] }] },
    ]);
    api.fileLink.mockResolvedValue('https://signed.example/shot.png');
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const user = userEvent.setup();
    render(<App />);
    const row = await screen.findByTestId('run-row');
    expect(row).toHaveTextContent('Checkout');
    expect(row).toHaveTextContent('1 of 2 passed, 1 failed');
    await waitFor(() => expect(row).toHaveTextContent('Kiran Shah'));
    await user.click(screen.getByRole('button', { name: 'Show 1 failure' }));
    expect(screen.getByTestId('run-failure')).toHaveTextContent('Refund');
    await user.click(screen.getByRole('button', { name: 'Open screenshot' }));
    await waitFor(() => expect(open).toHaveBeenCalledWith('https://signed.example/shot.png', '_blank', 'noopener'));
    expect(api.fileLink).toHaveBeenCalledWith('w1/runs/r1/0-shot.png');
  });

  it('lists shared scans and opens the report in a frame where nothing can run', async () => {
    window.location.hash = '#/scans';
    api.scanReports.mockResolvedValue([
      { id: 's1', origin: 'https://shop.acme.test', target: 'https://shop.acme.test/', mode: 'quick', status: 'completed', finishedAt: new Date().toISOString(),
        issues: 2, failedChecks: 2, passedChecks: 5, htmlPath: 'w1/scans/s1.html', sharedBy: 'u2' },
    ]);
    api.fileText.mockResolvedValue('<html><body><h1>Scan report</h1><script>alert(1)</script></body></html>');
    const user = userEvent.setup();
    render(<App />);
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
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Refund an order' })).toBeInTheDocument();
    expect(screen.getByTestId('case-steps')).toHaveTextContent('Expected: The order page shows');
    expect(api.sharedTestCase).toHaveBeenCalledWith('w1', 'tc-9');
  });

  it('says so when a linked test case is gone, or is in a workspace you do not manage', async () => {
    window.location.hash = '#/case/w1/gone';
    api.sharedTestCase.mockResolvedValue(null);
    const { unmount } = render(<App />);
    expect(await screen.findByTestId('case-missing')).toHaveTextContent('may have been deleted');
    unmount();
    window.location.hash = '#/case/w9/tc-1';
    render(<App />);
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
    render(<App />);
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
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const user = userEvent.setup();
    render(<App />);
    await user.type(await screen.findByLabelText('Token name'), 'Nightly');
    await user.click(screen.getByRole('button', { name: 'Create token' }));
    expect(await screen.findByLabelText('New CI token')).toHaveValue(token);
    expect(screen.getByTestId('ci-fresh')).toHaveTextContent('curl -H "Authorization: Bearer $BHRAMASTRA_CI_TOKEN" https://ref.supabase.co/functions/v1/ci-suites');
    expect(api.createCiToken).toHaveBeenCalledWith('w1', 'Nightly');
    const row = await screen.findByTestId('ci-row');
    expect(row).toHaveTextContent('last used never');
    expect(row).not.toHaveTextContent(token);
    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByLabelText('New CI token')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Revoke' }));
    expect(api.revokeCiToken).toHaveBeenCalledWith('w1', 't1');
    expect(await screen.findByText(/^Revoked/)).toBeInTheDocument();
    expect(screen.getByTestId('ci-note')).toHaveTextContent('Nightly revoked.');
  });

  it('shows the server message when a CI token cannot be created', async () => {
    window.location.hash = '#/ci';
    api.createCiToken.mockRejectedValue(new Error('This workspace has 20 CI tokens. Revoke one you no longer use first.'));
    const user = userEvent.setup();
    render(<App />);
    await user.type(await screen.findByLabelText('Token name'), 'One more');
    await user.click(screen.getByRole('button', { name: 'Create token' }));
    expect(await screen.findByText('This workspace has 20 CI tokens. Revoke one you no longer use first.')).toBeInTheDocument();
  });

  it('invites people and shows the server message when one is refused', async () => {
    window.location.hash = '#/members';
    api.emailInvites.mockResolvedValueOnce({ status: 'sent', sent: ['neha@acme.in', 'arjun@acme.in'], skipped: [] });
    api.invite.mockResolvedValueOnce([invited('i1', 'neha@acme.in'), invited('i2', 'arjun@acme.in')]).mockRejectedValueOnce(new Error('These addresses are outside the allowed domains: sam@else.com.'));
    const user = userEvent.setup();
    render(<App />);
    expect(await screen.findAllByTestId('member-row')).toHaveLength(2);

    await user.type(screen.getByLabelText('Email addresses'), 'neha@acme.in, arjun@acme.in');
    await user.selectOptions(screen.getByLabelText('Role'), 'reviewer');
    await user.click(screen.getByRole('button', { name: 'Send invite' }));
    await waitFor(() => expect(api.invite).toHaveBeenCalledWith('w1', ['neha@acme.in', 'arjun@acme.in'], 'reviewer'));
    await waitFor(() => expect(api.emailInvites).toHaveBeenCalledWith('w1', ['i1', 'i2']));
    expect(await screen.findByTestId('members-note')).toHaveTextContent('Invite emailed to neha@acme.in, arjun@acme.in.');
    expect(screen.queryByRole('button', { name: 'Copy invite message' })).not.toBeInTheDocument();

    await user.type(screen.getByLabelText('Email addresses'), 'sam@else.com');
    await user.click(screen.getByRole('button', { name: 'Send invite' }));
    expect(await screen.findByText(/outside the allowed domains/)).toBeInTheDocument();
  });

  it('offers a message to copy when invite emails are not set up', async () => {
    window.location.hash = '#/members';
    api.invite.mockResolvedValueOnce([invited('i1', 'neha@acme.in')]);
    api.emailInvites.mockResolvedValueOnce({ status: 'off', message: 'Invite emails are not set up yet.' });
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByTestId('member-row');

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
    render(<App />);

    await user.click(await screen.findByRole('button', { name: 'Resend email to kiran@else.in' }));
    expect(api.emailInvites).toHaveBeenCalledWith('w1', ['i7']);
    expect(await screen.findByTestId('members-note')).toHaveTextContent('Invite saved for kiran@else.in, but the email was not sent. The email service refused');
    expect(screen.getByLabelText('Invite message')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Resend email to kiran@else.in' }));
    await waitFor(() => expect(screen.getByTestId('members-note')).toHaveTextContent('Invite emailed to kiran@else.in.'));
    expect(screen.queryByLabelText('Invite message')).not.toBeInTheDocument();
  });

  it('shows Copy message instead of Resend email once emails are known to be off', async () => {
    window.location.hash = '#/members';
    api.pendingInvites.mockResolvedValue([invited('i7', 'kiran@acme.in')]);
    api.emailInvites.mockResolvedValue({ status: 'off', message: 'Invite emails are not set up yet.' });
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Resend email to kiran@acme.in' }));
    await user.click(screen.getByRole('button', { name: 'Hide message' }));
    await user.click(await screen.findByRole('button', { name: 'Copy message' }));
    expect((screen.getByLabelText('Invite message') as HTMLTextAreaElement).value).toContain('(kiran@acme.in)');
    expect(api.emailInvites).toHaveBeenCalledTimes(1);
  });

  it('lets the owner change a role but not their own', async () => {
    window.location.hash = '#/members';
    api.setRole.mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByTestId('member-row');
    expect(screen.queryByLabelText('Role for Ravi Chandola')).not.toBeInTheDocument();
    await act(async () => {
      await user.selectOptions(screen.getByLabelText('Role for Kiran Shah'), 'reviewer');
    });
    expect(api.setRole).toHaveBeenCalledWith('w1', 'u2', 'reviewer');
  });

  it('saves rule changes and keeps at least one sign-in method', async () => {
    window.location.hash = '#/rules';
    api.saveSettings.mockImplementation(async (_id: string, patch: object) => ({ ...rules, ...patch }));
    const user = userEvent.setup();
    render(<App />);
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

  it('deletes the workspace only after its name is typed', async () => {
    window.location.hash = '#/data';
    api.deleteWorkspace.mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Stored in Tokyo, Japan' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Delete workspace' }));
    expect(api.deleteWorkspace).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText(/to confirm/), 'Acme QA');
    await user.click(screen.getByRole('button', { name: 'Delete workspace' }));
    expect(api.deleteWorkspace).toHaveBeenCalledWith('w1', 'Acme QA');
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
