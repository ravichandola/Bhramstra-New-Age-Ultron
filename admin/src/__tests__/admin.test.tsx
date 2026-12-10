import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  myWorkspaces: vi.fn(),
  people: vi.fn(),
  pendingInvites: vi.fn(),
  invite: vi.fn(),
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
}));
vi.mock('../api', async (importOriginal) => ({ ...(await importOriginal<typeof import('../api')>()), ...api }));

const session = { user: { id: 'u1', email: 'ravi@acme.in', user_metadata: { full_name: 'Ravi Chandola' } } };
const auth = vi.hoisted(() => ({ session: null as unknown, signOut: vi.fn() }));
vi.mock('../supabase', () => ({
  configured: () => true,
  REGION: 'ap-northeast-1',
  sb: () => ({
    auth: {
      getSession: async () => ({ data: { session: auth.session } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      signOut: auth.signOut,
    },
  }),
}));

import { App } from '../App';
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

beforeEach(() => {
  vi.clearAllMocks();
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

  it('invites people and shows the server message when one is refused', async () => {
    window.location.hash = '#/members';
    api.invite.mockResolvedValueOnce(2).mockRejectedValueOnce(new Error('These addresses are outside the allowed domains: sam@else.com.'));
    const user = userEvent.setup();
    render(<App />);
    expect(await screen.findAllByTestId('member-row')).toHaveLength(2);

    await user.type(screen.getByLabelText('Email addresses'), 'neha@acme.in, arjun@acme.in');
    await user.selectOptions(screen.getByLabelText('Role'), 'reviewer');
    await user.click(screen.getByRole('button', { name: 'Send invite' }));
    await waitFor(() => expect(api.invite).toHaveBeenCalledWith('w1', ['neha@acme.in', 'arjun@acme.in'], 'reviewer'));
    expect(await screen.findByTestId('members-note')).toHaveTextContent('Invite sent to neha@acme.in, arjun@acme.in');

    await user.type(screen.getByLabelText('Email addresses'), 'sam@else.com');
    await user.click(screen.getByRole('button', { name: 'Send invite' }));
    expect(await screen.findByText(/outside the allowed domains/)).toBeInTheDocument();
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
