import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ApiSuiteRepository, Services } from '../../application/ports';
import { ServicesProvider } from '../../application/services';
import type { OpenedApiSuite } from '../../domain/apiSuites';
import type { WorkspaceRole } from '../../domain/workspace';
import { FeedbackProvider } from '../../shared/feedback';
import { sampleTree } from '../api-workbench/savedTestKit';
import { ApiSuiteEditor } from './ApiSuiteEditor';

const step = (id: string, requestId = 'r1') => ({ id, requestId, requestRevision: 1, onFail: 'stop' as const });
const suite = (over: Partial<OpenedApiSuite> = {}): OpenedApiSuite => ({
  id: 's1', name: 'Smoke', revision: 6, headRevision: 6, approvedRevision: 4, contentHash: 'h',
  definition: { format: 1, steps: [step('a'), step('b')], data: null }, missingSteps: [],
  createdAt: 't', createdByName: 'Asha', approvedAt: null, approvedByName: null, ...over,
});

function fake(): ApiSuiteRepository & { [K in keyof ApiSuiteRepository]: ReturnType<typeof vi.fn> } {
  return {
    list: vi.fn(async () => []),
    open: vi.fn(async (_w: string, _id: string, revision?: number) => suite({ revision: revision ?? 6 })),
    create: vi.fn(),
    save: vi.fn(async (_w: string, _id: string, definition: never, expected: number) => ({
      status: 'saved' as const, suite: suite({ revision: expected + 1, headRevision: expected + 1, definition }),
    })),
    approve: vi.fn(async (_w: string, _id: string, revision: number) => suite({ revision, approvedRevision: revision, approvedByName: 'Kiran' })),
    rename: vi.fn(),
    remove: vi.fn(),
    revisions: vi.fn(async () => [
      { revision: 6, contentHash: 'h', stepCount: 2, rowCount: 0, createdAt: 't', createdByName: 'Asha', approvedAt: null, approvedByName: null },
      { revision: 4, contentHash: 'g', stepCount: 1, rowCount: 0, createdAt: 't', createdByName: 'Asha', approvedAt: 't', approvedByName: 'Kiran' },
    ]),
  } as never;
}

function show(role: WorkspaceRole, opened = suite(), repo = fake()) {
  const services = { apiSuites: repo } as unknown as Services;
  render(
    <ServicesProvider services={services}>
      <FeedbackProvider>
        <ApiSuiteEditor workspaceId="w1" role={role} suite={opened} tree={sampleTree} onChanged={vi.fn()} />
      </FeedbackProvider>
    </ServicesProvider>,
  );
  return repo;
}

describe('api suite editor', () => {
  it('shows the banner for a revision newer than the approved one', async () => {
    show('tester');
    expect(await screen.findByText('Approved revision 4, you are editing revision 6.')).toBeInTheDocument();
  });

  it('reorders steps with the keyboard, then saves as a new revision', async () => {
    const user = userEvent.setup();
    const repo = show('tester');
    await user.tab();
    const down = screen.getByRole('button', { name: 'Move step 1 down' });
    down.focus();
    await user.keyboard('{Enter}');
    const saveBtn = screen.getByRole('button', { name: 'Save as new revision' });
    await user.click(saveBtn);
    await waitFor(() => expect(repo.save).toHaveBeenCalled());
    const [, , definition, expected] = repo.save.mock.calls[0]!;
    expect((definition as { steps: { id: string }[] }).steps.map((s) => s.id)).toEqual(['b', 'a']);
    expect(expected).toBe(6);
    expect(await screen.findByText('Saved as revision 7.')).toBeInTheDocument();
    expect(screen.getByText('Approved revision 4, you are editing revision 7.')).toBeInTheDocument();
  });

  it('disables moving past the ends', () => {
    show('tester');
    expect(screen.getByRole('button', { name: 'Move step 1 up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move step 2 down' })).toBeDisabled();
  });

  it('adds a step pinned to the saved request head revision, and removes one', async () => {
    const user = userEvent.setup();
    const repo = show('tester', suite({ definition: { format: 1, steps: [], data: null } }));
    await user.selectOptions(screen.getByLabelText('Saved request to add'), 'r1');
    await user.click(screen.getByRole('button', { name: 'Add step' }));
    expect(screen.getByText('pinned to revision 1', { exact: false })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove step 1' }));
    expect(screen.getByText(/No steps yet/)).toBeInTheDocument();
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('flags a step whose request was deleted', () => {
    show('tester', suite({ missingSteps: ['b'] }));
    expect(screen.getByText('Deleted request')).toBeInTheDocument();
  });

  it('hides Approve from a tester', async () => {
    show('tester');
    expect(screen.queryByRole('button', { name: /Approve revision/ })).not.toBeInTheDocument();
  });

  it('lets a reviewer approve and shows the server message when refused', async () => {
    const user = userEvent.setup();
    const repo = show('reviewer');
    await user.click(screen.getByRole('button', { name: 'Approve revision 6' }));
    expect(repo.approve).toHaveBeenCalledWith('w1', 's1', 6);
    expect(await screen.findByText('Revision 6 approved.')).toBeInTheDocument();
  });

  it('shows the refusal for the author of a revision', async () => {
    const user = userEvent.setup();
    const repo = fake();
    repo.approve.mockRejectedValueOnce(new Error('You wrote this revision, so someone else has to approve it.'));
    show('reviewer', suite(), repo);
    await user.click(screen.getByRole('button', { name: 'Approve revision 6' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('You wrote this revision, so someone else has to approve it.');
  });

  it('opens an older revision from the history', async () => {
    const user = userEvent.setup();
    const repo = show('tester');
    await user.click(await screen.findByRole('button', { name: 'Open revision 4' }));
    expect(repo.open).toHaveBeenCalledWith('w1', 's1', 4);
    await waitFor(() => expect(screen.queryByText(/you are editing revision 6/)).not.toBeInTheDocument());
    expect(screen.getByText(/This is revision 4; the latest is 6/)).toBeInTheDocument();
  });

  it('refuses a data file with a password column and keeps a good one with a preview', async () => {
    const user = userEvent.setup();
    const repo = show('tester');
    const input = screen.getByLabelText('Upload a data file');
    await user.upload(input, new File(['user,password\na,b'], 'bad.csv', { type: 'text/csv' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('secret reference');
    expect(screen.queryByRole('region', { name: 'Data file preview' })).not.toBeInTheDocument();

    await user.upload(input, new File(['\uFEFFuser,plan\r\n"a, b",pro\r\n'], 'ok.csv', { type: 'text/csv' }));
    const preview = await screen.findByRole('region', { name: 'Data file preview' });
    expect(within(preview).getByText('a, b')).toBeInTheDocument();
    expect(within(preview).getByText('{{data.plan}}')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save as new revision' }));
    await waitFor(() => expect(repo.save).toHaveBeenCalled());
    expect((repo.save.mock.calls[0]![2] as { data: unknown }).data).toEqual({ columns: ['user', 'plan'], rows: [{ user: 'a, b', plan: 'pro' }] });
  });
});
