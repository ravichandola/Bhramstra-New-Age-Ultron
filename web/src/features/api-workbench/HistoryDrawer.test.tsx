import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { HistoryRepository, Services } from '../../application/ports';
import { ServicesProvider } from '../../application/services';
import type { ShareHistoryInput, SharedHistoryEntry } from '../../domain/apiHistory';
import { FeedbackProvider } from '../../shared/feedback';
import { EMPTY_DRAFT } from './draftRequest';
import { HistoryDrawer } from './HistoryDrawer';
import { content } from './savedTestKit';

const entry = (over: Partial<SharedHistoryEntry> = {}): SharedHistoryEntry => ({
  id: 'h1', method: 'GET', url: 'https://api.test/items', status: 200, timings: {}, runner: 'browser',
  createdAt: '2027-01-03T09:00:00Z', createdByName: 'Asha Rao', mine: false, bodyState: 'none', ...over,
});

function setup(opts: { entries?: SharedHistoryEntry[]; retentionDays?: number; canDeleteAny?: boolean; withHistory?: boolean } = {}) {
  const history = {
    settings: vi.fn(async () => ({ retentionDays: opts.retentionDays ?? 0 })),
    list: vi.fn(async () => opts.entries ?? []),
    get: vi.fn(async () => ({ id: 'h1', content: content('https://api.test/opened'), status: 200, timings: {}, runner: 'browser' as const, createdAt: '', createdByName: null, body: null })),
    share: vi.fn(async (_w: string, _input: ShareHistoryInput) => ({ id: 'new' })),
    remove: vi.fn(async () => undefined),
  } satisfies HistoryRepository;
  const onOpenDraft = vi.fn();
  const services = { history: opts.withHistory === false ? undefined : history } as unknown as Services;
  render(<ServicesProvider services={services}><FeedbackProvider>
    <HistoryDrawer workspaceId="w1" canDeleteAny={opts.canDeleteAny ?? false} onOpenDraft={onOpenDraft} onClose={vi.fn()}
      local={[{ id: 'recent-1', method: 'POST', url: 'https://api.test/orders', status: 201, time: '10:00', draft: { ...EMPTY_DRAFT, method: 'POST', url: 'https://api.test/orders' } }]} />
  </FeedbackProvider></ServicesProvider>);
  return { history, onOpenDraft };
}

describe('HistoryDrawer', () => {
  it('shows this computer\'s sends in Mine and the workspace\'s in Shared, with who and when', async () => {
    const user = userEvent.setup();
    setup({ entries: [entry()] });
    expect(screen.getByRole('tab', { name: 'Mine' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('https://api.test/orders')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Shared' }));
    expect(await screen.findByText('https://api.test/items')).toBeInTheDocument();
    expect(screen.getByText(/Asha Rao/)).toBeInTheDocument();
  });

  it('opens a shared entry as an unsaved draft', async () => {
    const user = userEvent.setup();
    const { history, onOpenDraft } = setup({ entries: [entry()] });
    await user.click(screen.getByRole('tab', { name: 'Shared' }));
    await user.click(await screen.findByRole('button', { name: 'Open as draft GET https://api.test/items' }));
    await waitFor(() => expect(onOpenDraft).toHaveBeenCalled());
    expect(history.get).toHaveBeenCalledWith('w1', 'h1');
    expect(onOpenDraft.mock.calls[0]![0].url).toBe('https://api.test/opened');
  });

  it('lets people delete their own entries, and admins any', async () => {
    const user = userEvent.setup();
    const { history } = setup({ entries: [entry({ id: 'a', mine: true }), entry({ id: 'b', url: 'https://api.test/b' })] });
    await user.click(screen.getByRole('tab', { name: 'Shared' }));
    const list = await screen.findByRole('list', { name: 'Shared history' });
    expect(within(list).getAllByRole('button', { name: /^Delete/ })).toHaveLength(1);
    await user.click(within(list).getByRole('button', { name: /^Delete/ }));
    await waitFor(() => expect(history.remove).toHaveBeenCalledWith('w1', 'a'));
  });

  it('admins see delete on every entry', async () => {
    const user = userEvent.setup();
    setup({ canDeleteAny: true, entries: [entry({ id: 'a', mine: true }), entry({ id: 'b' })] });
    await user.click(screen.getByRole('tab', { name: 'Shared' }));
    const list = await screen.findByRole('list', { name: 'Shared history' });
    expect(within(list).getAllByRole('button', { name: /^Delete/ })).toHaveLength(2);
  });

  it('labels an expired body but keeps the entry', async () => {
    const user = userEvent.setup();
    setup({ entries: [entry({ bodyState: 'expired' })] });
    await user.click(screen.getByRole('tab', { name: 'Shared' }));
    expect(await screen.findByText('Body expired')).toBeInTheDocument();
  });

  it('share dialog explains what is shared, and disables the body option with a reason at retention 0', async () => {
    const user = userEvent.setup();
    const { history } = setup({ retentionDays: 0 });
    await user.click(screen.getByRole('button', { name: 'Share POST https://api.test/orders' }));
    expect(await screen.findByText(/Everyone in this workspace can see/)).toBeInTheDocument();
    expect(screen.getByText(/secret values are never shared/i)).toBeInTheDocument();
    const box = screen.getByRole('checkbox', { name: 'Include the response body' });
    expect(box).toBeDisabled();
    expect(screen.getByText(/does not store response bodies/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Share with workspace' }));
    await waitFor(() => expect(history.share).toHaveBeenCalledOnce());
    const input = history.share.mock.calls[0]![1];
    expect(input.body).toBeUndefined();
    expect(input).toMatchObject({ status: 201, runner: 'browser' });
  });

  it('explains when sharing is not available', () => {
    setup({ withHistory: false });
    expect(screen.getByText(/needs the team backend/i)).toBeInTheDocument();
  });
});
