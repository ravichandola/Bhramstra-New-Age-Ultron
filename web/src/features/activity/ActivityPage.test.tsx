import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Services } from '../../application/ports';
import type { ScreenProps } from '../../application/screen';
import { ServicesProvider } from '../../application/services';
import type { LogEntry } from '../../domain/activity';
import { requestActivityHref } from '../../shared/workbenchActivityLink';
import { ActivityPage } from './ActivityPage';

const workspaceId = 'workspace-1';
const requestId = 'request-1';
const makeEntry = (id: number, message: string, request: string, revision: number, kind: LogEntry['kind'] = 'workbench'): LogEntry => ({
  id, message, kind, actorId: null, createdAt: '2026-12-22T00:00:00Z', detail: { request, revision, event: 'workbench.request.updated' },
});

const entries = [
  makeEntry(1, 'First revision of the linked request', requestId, 1),
  makeEntry(2, 'Second revision of the linked request', requestId, 2),
  makeEntry(3, 'Same revision of a different request', 'request-2', 2),
  makeEntry(4, 'Unrelated activity with the same details', requestId, 2, 'settings'),
];

function renderActivity(hash: string) {
  window.history.replaceState(null, '', hash);
  const activity = vi.fn(async () => entries);
  const services = { workspaces: { activity }, members: { list: vi.fn(async () => []) } } as unknown as Services;
  const props: ScreenProps = {
    workspace: { id: workspaceId, name: 'Test workspace', role: 'owner', memberCount: 1 },
    me: { id: 'user-1', name: 'Tester', email: 'tester@example.test' },
    reloadWorkspaces: vi.fn(async () => {}), go: vi.fn(),
  };
  render(<ServicesProvider services={services}><ActivityPage {...props} /></ServicesProvider>);
  return activity;
}

afterEach(() => window.history.replaceState(null, '', '#/overview'));

describe('Activity log Workbench links', () => {
  it('shows only the request revision in the link', async () => {
    const load = renderActivity(requestActivityHref({ workspaceId, requestId, revision: 2 }));

    expect(await screen.findByText(entries[1]!.message)).toBeInTheDocument();
    expect(screen.getAllByTestId('log-row')).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'View all activity' })).toHaveAttribute('href', '#/activity');
    expect(load).toHaveBeenCalledWith(workspaceId, 1000);
  });

  it('shows all recent Workbench revisions for the request when no revision is linked', async () => {
    renderActivity(requestActivityHref({ workspaceId, requestId }));

    expect(await screen.findByText(entries[0]!.message)).toBeInTheDocument();
    expect(screen.getByText(entries[1]!.message)).toBeInTheDocument();
    expect(screen.getAllByTestId('log-row')).toHaveLength(2);
  });

  it('does not show activity from the currently selected workspace for another workspace link', async () => {
    renderActivity(requestActivityHref({ workspaceId: 'workspace-2', requestId, revision: 2 }));

    expect(await screen.findByText('0 of 4 entries')).toBeInTheDocument();
    expect(screen.getByText(/select the linked workspace/i)).toBeInTheDocument();
    expect(screen.queryAllByTestId('log-row')).toHaveLength(0);
  });
});
