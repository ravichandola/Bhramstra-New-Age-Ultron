import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { HostedAdminRepository, Services } from '../../../application/ports';
import type { ScreenProps } from '../../../application/screen';
import { ServicesProvider } from '../../../application/services';
import type { DomainProof, HostedSecret } from '../../../domain/hostedAdmin';
import { FeedbackProvider } from '../../../shared/feedback';
import { HostedAdminPage } from './HostedAdminPage';

const CANARY = 'canary-s3cr3t-VALUE-9f2c1';
const ws = 'workspace-1';
const env = { id: 'env-1', name: 'Staging' };

function setup(over: Partial<HostedAdminRepository> = {}, role: 'owner' | 'tester' = 'owner') {
  let secrets: HostedSecret[] = [{ key: 'API_TOKEN', hasValue: true, updatedAt: '2027-01-02T00:00:00Z', updatedByName: 'Ravi' }];
  const hostedAdmin: HostedAdminRepository = {
    listSecrets: vi.fn(async () => secrets),
    setSecret: vi.fn(async (_w, _e, key) => { secrets = [...secrets, { key, hasValue: true, updatedAt: '2027-01-03T00:00:00Z', updatedByName: 'Ravi' }]; }),
    deleteSecret: vi.fn(async () => { secrets = []; }),
    usage: vi.fn(async () => [{ day: '2027-01-02', sends: 12, runSeconds: 90, storedBytes: 2048 }]),
    retentionDays: vi.fn(async () => 0),
    setRetentionDays: vi.fn(async (_w, days) => days),
    listDomains: vi.fn(async (): Promise<DomainProof[]> => [{ id: 'p1', host: 'api.example.com', status: 'pending', verifiedAt: null, expiresAt: null, txtName: '_bhramastra-verify.api.example.com', txtValue: 'bhramastra-verify=abc', wellKnownUrl: 'https://api.example.com/.well-known/bhramastra-verify.txt', wellKnownBody: 'bhramastra-verify=abc' }]),
    startDomainProof: vi.fn(async () => ({ id: 'p2', host: 'new.example.com', status: 'pending', verifiedAt: null, expiresAt: null, txtName: '', txtValue: '', wellKnownUrl: '', wellKnownBody: '' } as DomainProof)),
    removeDomain: vi.fn(async () => {}),
    ...over,
  };
  const services = { hostedAdmin, environments: { list: vi.fn(async () => [env]) } } as unknown as Services;
  const props: ScreenProps = {
    workspace: { id: ws, name: 'Acme', role, memberCount: 3 },
    me: { id: 'u1', name: 'Ravi', email: 'r@example.test' },
    reloadWorkspaces: vi.fn(async () => {}),
    go: vi.fn(),
    workbench: { access: { state: 'ready', enabled: true }, reload: vi.fn(), save: vi.fn(async () => {}) },
  };
  render(<ServicesProvider services={services}><FeedbackProvider><HostedAdminPage {...props} /></FeedbackProvider></ServicesProvider>);
  return { hostedAdmin };
}

describe('Workbench hosted settings', () => {
  it('shows only names and the set date, never a value', async () => {
    setup();
    const row = await screen.findByTestId('secret-row');
    expect(within(row).getByText('API_TOKEN')).toBeInTheDocument();
    expect(row.textContent).toMatch(/Set on/);
    expect(row.textContent).not.toContain(CANARY);
  });

  it('writes a secret with a write-only field, clears it, and never echoes it', async () => {
    const { hostedAdmin } = setup();
    await screen.findByTestId('secret-row');
    const value = screen.getByLabelText(/Value \(write-only/);
    expect(value).toHaveAttribute('type', 'password');
    fireEvent.change(screen.getByLabelText('Secret name'), { target: { value: 'NEW_KEY' } });
    fireEvent.change(value, { target: { value: CANARY } });
    fireEvent.click(screen.getByRole('button', { name: 'Save secret' }));
    await waitFor(() => expect(hostedAdmin.setSecret).toHaveBeenCalledWith(ws, 'env-1', 'NEW_KEY', CANARY));
    await screen.findByText(/NEW_KEY is saved/);
    expect(screen.getByLabelText(/Value \(write-only/)).toHaveValue('');
    expect(document.body.innerHTML).not.toContain(CANARY);
  });

  it('clears the value and shows the server message when saving fails, without echoing it', async () => {
    setup({ setSecret: vi.fn(async () => { throw new Error('The secret could not be stored. Try again in a moment.'); }) });
    await screen.findByTestId('secret-row');
    fireEvent.change(screen.getByLabelText('Secret name'), { target: { value: 'K' } });
    fireEvent.change(screen.getByLabelText(/Value \(write-only/), { target: { value: CANARY } });
    fireEvent.click(screen.getByRole('button', { name: 'Save secret' }));
    expect(await screen.findByTestId('hosted-note')).toHaveTextContent(/could not be stored/);
    expect(screen.getByLabelText(/Value \(write-only/)).toHaveValue('');
    expect(document.body.innerHTML).not.toContain(CANARY);
  });

  it('deletes a secret after confirming', async () => {
    const { hostedAdmin } = setup();
    await screen.findByTestId('secret-row');
    fireEvent.click(screen.getByRole('button', { name: 'Delete API_TOKEN' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete secret' }));
    await waitFor(() => expect(hostedAdmin.deleteSecret).toHaveBeenCalledWith(ws, 'env-1', 'API_TOKEN'));
  });

  it('shows usage in a table and says nothing is billed', async () => {
    setup();
    fireEvent.click(screen.getByRole('tab', { name: 'Usage' }));
    const row = await screen.findByTestId('usage-row');
    expect(row).toHaveTextContent('2027-01-02');
    expect(row).toHaveTextContent('12');
    expect(row).toHaveTextContent('1.5');
    expect(row).toHaveTextContent('2 KB');
    expect(screen.getByText(/Nothing is billed yet/)).toBeInTheDocument();
  });

  it('saves retention only for 0 to 90 days', async () => {
    const { hostedAdmin } = setup();
    fireEvent.click(screen.getByRole('tab', { name: 'Retention' }));
    const input = await screen.findByLabelText(/Days to keep bodies/);
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    fireEvent.change(input, { target: { value: '120' } });
    expect(save).toBeDisabled();
    fireEvent.change(input, { target: { value: '30' } });
    fireEvent.click(save);
    await waitFor(() => expect(hostedAdmin.setRetentionDays).toHaveBeenCalledWith(ws, 30));
    expect(await screen.findByText('Response bodies are kept for 30 days.', { selector: '[data-testid="retention-note"]' })).toBeInTheDocument();
  });

  it('lists hosts with their DNS and file instructions and starts a proof', async () => {
    const { hostedAdmin } = setup();
    fireEvent.click(screen.getByRole('tab', { name: 'Domains' }));
    expect(await screen.findByTestId('proof-txt')).toHaveTextContent('bhramastra-verify=abc');
    const add = screen.getByRole('button', { name: 'Get instructions' });
    expect(add).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Host'), { target: { value: 'https://bad.example.com' } });
    expect(add).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Host'), { target: { value: 'new.example.com' } });
    fireEvent.click(add);
    await waitFor(() => expect(hostedAdmin.startDomainProof).toHaveBeenCalledWith(ws, 'new.example.com'));
  });

  it('is closed to people who are not admins', () => {
    setup({}, 'tester');
    expect(screen.getByText(/Only workspace owners and admins/)).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Secrets' })).toBeNull();
  });
});
