import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { OpenedEnvironment } from '../../domain/environments';
import { SharedEnvironmentsSection } from './SharedEnvironmentsSection';

const staging: OpenedEnvironment = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Staging',
  runner: 'browser',
  allowedHosts: ['api.staging.example.com'],
  kind: 'staging',
  disposable: false,
  revision: 1,
  headRevision: 1,
  contentHash: 'h1',
  createdAt: '',
  createdByName: 'Ravi',
  values: [{ key: 'baseUrl', value: 'https://api.staging.example.com', enabled: true }],
  authProfiles: {
    admin: { type: 'bearer', values: { token: { secret: 'admin_token' } } },
  },
};

describe('SharedEnvironmentsSection', () => {
  it('makes runner and allowed hosts read-only for testers', async () => {
    render(
      <SharedEnvironmentsSection
        list={[{
          id: staging.id, name: staging.name, runner: staging.runner, allowedHosts: staging.allowedHosts,
          kind: staging.kind, disposable: staging.disposable, headRevision: 1, updatedAt: '', updatedByName: 'Ravi',
        }]}
        activeId={staging.id}
        canManageHosts={false}
        loading={false}
        onSelect={vi.fn()}
        onLoad={vi.fn(async () => staging)}
        onSave={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    expect(await screen.findByLabelText('Allowed hosts')).toBeDisabled();
    expect(screen.getByLabelText('Environment runner')).toBeDisabled();
    expect(screen.getByText('Admin only')).toBeInTheDocument();
  });

  it('requires auth profile permissions to delete an environment with saved profiles and no host rules', async () => {
    const user = userEvent.setup();
    const environment: OpenedEnvironment = { ...staging, allowedHosts: [] };
    const props = {
      list: [{ ...environment, updatedAt: '', updatedByName: 'Ravi' }],
      activeId: environment.id,
      canManageHosts: false,
      loading: false,
      onSelect: vi.fn(),
      onLoad: vi.fn(async () => environment),
      onSave: vi.fn(),
      onDelete: vi.fn().mockResolvedValue(undefined),
    };
    const { rerender } = render(<SharedEnvironmentsSection {...props} canManageAuthProfiles={false} />);
    const deleteButton = await screen.findByRole('button', { name: 'Delete' });
    expect(deleteButton).toBeDisabled();
    await user.click(deleteButton);
    expect(props.onDelete).not.toHaveBeenCalled();

    rerender(<SharedEnvironmentsSection {...props} canManageAuthProfiles />);
    expect(deleteButton).toBeEnabled();
    await user.click(deleteButton);
    expect(props.onDelete).toHaveBeenCalledWith(environment.id);
  });

  it('shows conflict banner on stale save and lets admin load their version', async () => {
    const user = userEvent.setup();
    const head: OpenedEnvironment = { ...staging, headRevision: 2, revision: 2, allowedHosts: ['v2.staging.example.com'], createdByName: 'Meera' };
    const onSave = vi.fn().mockResolvedValueOnce({ status: 'conflict', head });
    render(
      <SharedEnvironmentsSection
        list={[{
          id: staging.id, name: staging.name, runner: staging.runner, allowedHosts: staging.allowedHosts,
          kind: staging.kind, disposable: staging.disposable, headRevision: 1, updatedAt: '', updatedByName: 'Ravi',
        }]}
        activeId={staging.id}
        canManageHosts={true}
        loading={false}
        onSelect={vi.fn()}
        onLoad={vi.fn(async () => staging)}
        onSave={onSave}
        onDelete={vi.fn()}
      />,
    );
    const hosts = await screen.findByLabelText('Allowed hosts');
    expect(hosts).not.toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Save environment' }));
    expect(await screen.findByText(/Meera saved revision 2 first/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Load their version' }));
    await waitFor(() => expect(screen.getByLabelText('Allowed hosts')).toHaveValue('v2.staging.example.com'));
  });
});
