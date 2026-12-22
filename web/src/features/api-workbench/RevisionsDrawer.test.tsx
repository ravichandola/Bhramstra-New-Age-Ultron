import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { fakeRepository, renderWithServices } from './savedTestKit';
import { RevisionsDrawer } from './RevisionsDrawer';

function drawer(canViewActivity: boolean) {
  const requestId = 'request-1';
  const workspaceId = 'workspace-1';
  const repo = fakeRepository();
  repo.revisions.mockResolvedValue([
    { revision: 2, contentHash: 'hash', createdByName: 'Asha Rao', createdAt: '2026-12-22T00:00:00Z', bytes: 256 },
  ]);
  renderWithServices(<RevisionsDrawer workspaceId={workspaceId} requestId={requestId} headRevision={2}
    dirty={false} canViewActivity={canViewActivity} onRestore={vi.fn()} onClose={vi.fn()} />, repo);
}

describe('request revision history activity links', () => {
  it('links to the saved request and to the individual revision', async () => {
    drawer(true);
    expect(await screen.findByRole('link', { name: 'Activity for revision 2' })).toHaveAttribute('href',
      '#/activity?workspace=workspace-1&request=request-1&revision=2');
    expect(screen.getByRole('link', { name: 'View request activity' })).toHaveAttribute('href',
      '#/activity?workspace=workspace-1&request=request-1');
  });

  it('keeps revision history available when Activity is restricted', async () => {
    drawer(false);
    expect(await screen.findByText('Revision 2')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /activity/i })).not.toBeInTheDocument();
  });
});
