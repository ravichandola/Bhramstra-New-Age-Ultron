import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { IssueStatusResult, IssueTracker } from '../../../issues/tracker';
import { IssuePanel, type IssuePanelProps } from '../IssuePanel';

const connected: IssueStatusResult = {
  connectionStatus: 'connected', siteName: 'Acme', projectKey: 'WEB', projectName: 'Web', issueTypeName: 'Bug',
  canCreate: true, attachScreenshot: false, existingLink: null,
};

function tracker(status: Partial<IssueStatusResult> = {}): IssueTracker {
  return {
    status: vi.fn().mockResolvedValue({ ...connected, ...status }),
    preview: vi.fn().mockResolvedValue({
      projectKey: 'WEB', projectName: 'Web', issueTypeId: '1', issueTypeName: 'Bug', priority: 'Medium',
      priorities: ['High', 'Medium'], attachScreenshot: false, duplicate: null,
    }),
    create: vi.fn().mockRejectedValueOnce(new Error('Jira did not confirm the issue.')).mockResolvedValue({ key: 'WEB-41', url: 'https://a/browse/WEB-41', attachmentWarning: null }),
    comment: vi.fn(),
  };
}

const show = (t: IssueTracker, over: Partial<IssuePanelProps> = {}) =>
  render(
    <IssuePanel
      tracker={t} workspaceId="w1" source="regression_run" isAdmin={false} offline={false}
      failure={{ kind: 'testCase', testCaseId: 'tc-1', failedStep: 'Pay', error: 'boom' }}
      report={{ summary: 'Checkout: Pay', actual: 'boom' }} {...over}
    />,
  );

describe('IssuePanel', () => {
  it('previews, then sends a retry with the same request id', async () => {
    const t = tracker();
    show(t);
    await userEvent.click(await screen.findByRole('button', { name: 'Create Jira issue' }));
    await userEvent.click(await screen.findByTestId('jira-send-btn'));
    expect(await screen.findByRole('alert')).toHaveTextContent('did not confirm');
    await userEvent.click(screen.getByTestId('jira-send-btn'));
    expect(await screen.findByTestId('jira-created-result')).toHaveTextContent('WEB-41 created');
    const [first, second] = vi.mocked(t.create).mock.calls;
    expect(second![1].requestId).toBe(first![1].requestId);
    expect(second![1].priority).toBe('Medium');
  });

  it('tells a tester to ask an admin when Jira is not connected', async () => {
    show(tracker({ connectionStatus: 'not_connected', canCreate: false }));
    expect(await screen.findByText('Ask your admin to connect Jira')).toBeInTheDocument();
  });
});
