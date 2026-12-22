import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { EnvironmentSaveOutcome, OpenedEnvironment } from '../../domain/environments';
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
    expect(screen.getAllByText('Admin only')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled();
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

  it('keeps auth profiles read-only for testers and only sends validated profile changes for admins', async () => {
    const user = userEvent.setup();
    const cleared = { ...staging, authProfiles: {} };
    const onSave = vi.fn()
      .mockResolvedValueOnce({ status: 'unchanged', environment: staging })
      .mockResolvedValueOnce({ status: 'saved', environment: cleared })
      .mockResolvedValueOnce({ status: 'saved', environment: staging });
    const summary = {
      id: staging.id, name: staging.name, runner: staging.runner, allowedHosts: staging.allowedHosts,
      kind: staging.kind, disposable: staging.disposable, headRevision: 1, updatedAt: '', updatedByName: 'Ravi',
    };
    const props = {
      list: [summary], activeId: staging.id, canManageHosts: false, loading: false,
      onSelect: vi.fn(), onLoad: vi.fn(async () => staging), onSave, onDelete: vi.fn(),
    };
    const { rerender } = render(<SharedEnvironmentsSection {...props} canManageAuthProfiles={false} />);
    expect(await screen.findByLabelText('Auth profile admin type')).toBeDisabled();
    expect(screen.queryByLabelText('New auth profile name')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save environment' }));
    expect(onSave.mock.calls[0]?.[0]).not.toHaveProperty('authProfiles');

    rerender(<SharedEnvironmentsSection {...props} canManageAuthProfiles />);
    await user.click(screen.getByRole('button', { name: 'Remove auth profile admin' }));
    await user.click(screen.getByRole('button', { name: 'Save environment' }));
    expect(onSave.mock.calls[1]?.[0]).toHaveProperty('authProfiles', {});
    await user.type(screen.getByLabelText('New auth profile name'), 'user');
    await user.click(screen.getByRole('button', { name: 'Add auth profile' }));

    const slot = screen.getByLabelText('Auth profile user secret name');
    expect(slot).toHaveValue('');
    await user.type(slot, 'invalid.slot');
    await user.click(screen.getByRole('button', { name: 'Save environment' }));
    expect(screen.getByRole('alert')).toHaveTextContent('valid secret slot names');
    expect(screen.getByRole('alert')).not.toHaveTextContent('invalid.slot');
    expect(onSave).toHaveBeenCalledTimes(2);

    await user.clear(slot);
    await user.type(slot, 'test_token');
    await user.click(screen.getByRole('button', { name: 'Save environment' }));
    expect(onSave.mock.calls[2]?.[0]).toHaveProperty('authProfiles', {
      user: { type: 'bearer', values: { token: { secret: 'test_token' } } },
    });
  });

  it('preserves a newer profile revision when retrying a save that only edited environment settings', async () => {
    const user = userEvent.setup();
    const head = { ...staging, revision: 2, headRevision: 2, authProfiles: {} };
    const onSave = vi.fn()
      .mockResolvedValueOnce({ status: 'conflict', head })
      .mockResolvedValueOnce({ status: 'saved', environment: { ...head, revision: 3, headRevision: 3 } });
    render(
      <SharedEnvironmentsSection
        list={[{ ...staging, updatedAt: '', updatedByName: 'Ravi' }]}
        activeId={staging.id}
        canManageHosts
        loading={false}
        onSelect={vi.fn()}
        onLoad={vi.fn(async () => staging)}
        onSave={onSave}
        onDelete={vi.fn()}
      />,
    );
    const name = await screen.findByLabelText('Environment name');
    await user.clear(name);
    await user.type(name, 'Renamed staging');
    await user.click(screen.getByRole('button', { name: 'Save environment' }));
    expect(onSave.mock.calls[0]?.[0]).not.toHaveProperty('authProfiles');

    await user.click(await screen.findByRole('button', { name: 'Save mine as next revision' }));
    expect(onSave.mock.calls[1]?.[0]).toMatchObject({ name: 'Renamed staging', expectedRevision: 2 });
    expect(onSave.mock.calls[1]?.[0]).not.toHaveProperty('authProfiles');
  });

  it('keeps profile controls disabled until the in-flight save finishes', async () => {
    const user = userEvent.setup();
    const save = Promise.withResolvers<EnvironmentSaveOutcome>();
    render(
      <SharedEnvironmentsSection
        list={[{ ...staging, updatedAt: '', updatedByName: 'Ravi' }]}
        activeId={staging.id}
        canManageHosts
        loading={false}
        onSelect={vi.fn()}
        onLoad={vi.fn(async () => staging)}
        onSave={() => save.promise}
        onDelete={vi.fn()}
      />,
    );
    const slot = await screen.findByLabelText('Auth profile admin secret name');
    await user.click(screen.getByRole('button', { name: 'Save environment' }));
    expect(slot).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Add auth profile' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Remove auth profile admin' })).toBeDisabled();

    save.resolve({ status: 'unchanged', environment: staging });
    await waitFor(() => expect(slot).toBeEnabled());
  });
});
