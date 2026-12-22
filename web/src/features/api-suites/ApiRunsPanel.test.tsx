import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiRunRepository, Services } from '../../application/ports';
import { ServicesProvider } from '../../application/services';
import type { ApiRun, ApiRunEvent } from '../../domain/apiRuns';
import type { OpenedApiSuite } from '../../domain/apiSuites';
import { FeedbackProvider } from '../../shared/feedback';
import { ApiRunsPanel } from './ApiRunsPanel';

const suite = (over: Partial<OpenedApiSuite> = {}): OpenedApiSuite => ({
  id: 's1', name: 'Smoke', revision: 2, headRevision: 2, approvedRevision: 2, contentHash: 'h',
  definition: { format: 1, steps: [{ id: 'a', requestId: 'r', requestRevision: 1, onFail: 'stop' }], data: null }, missingSteps: [],
  createdAt: 't', createdByName: 'Asha', approvedAt: null, approvedByName: null, ...over,
});
const run = (over: Partial<ApiRun> = {}): ApiRun => ({
  id: 'run1', suiteId: 's1', suiteRevision: 2, environmentId: null, runner: 'cloud', trigger: 'manual', state: 'running', verdict: null,
  cancelRequested: false, cancelSent: null, lastEventSeq: 3, createdAt: 't', startedAt: 't', finishedAt: null, createdByName: 'Asha', ...over,
});
const ev = (seq: number, type: string, data: ApiRunEvent['data'] = {}): ApiRunEvent => ({ seq, type, data, at: 't' });

function fake(over: Partial<ApiRunRepository> = {}) {
  const repo = {
    start: vi.fn(async () => ({ ...run({ state: 'queued' }), deduplicated: false })),
    list: vi.fn(async () => [] as ApiRun[]),
    open: vi.fn(async () => ({ run: run({ state: 'completed', verdict: 'passed' }), steps: [{ rowIndex: 0, step: 'a', attempt: 1, outcome: 'response' as const, status: 200, sent: true, durationMs: 12, verdict: 'passed' as const, bodyHash: null }], assertions: [{ rowIndex: 0, step: 'a', attempt: 1, index: 0, verdict: 'passed' as const, expected: {}, actual: '200' }] })),
    eventsAfter: vi.fn(async () => ({ run: run(), events: [ev(1, 'row_started'), ev(2, 'step_started', { step: 'a' }), ev(3, 'step_sent')] })),
    cancel: vi.fn(async () => run({ cancelRequested: true })),
    compare: vi.fn(async () => ({ baseline: null, differences: [] })),
    ...over,
  };
  return repo as typeof repo & ApiRunRepository;
}
const show = (repo: ApiRunRepository, s = suite()) => render(
  <ServicesProvider services={{ apiRuns: repo } as unknown as Services}>
    <FeedbackProvider><ApiRunsPanel workspaceId="w" suite={s} /></FeedbackProvider>
  </ServicesProvider>,
);

afterEach(() => vi.useRealTimers());

describe('ApiRunsPanel', () => {
  it('shows nothing when runs are not available', () => {
    const { container } = render(<ServicesProvider services={{} as Services}><FeedbackProvider><ApiRunsPanel workspaceId="w" suite={suite()} /></FeedbackProvider></ServicesProvider>);
    expect(container).toBeEmptyDOMElement();
  });

  it('only runs an approved revision, and the computer option waits for the extension', async () => {
    show(fake(), suite({ approvedRevision: 1 }));
    expect(await screen.findByRole('button', { name: /Run revision 2/ })).toBeDisabled();
    expect(screen.getByRole('option', { name: /On this computer/ })).toBeDisabled();
  });

  it('starts one run for a double click and follows its progress', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const start = vi.fn(async (..._a: unknown[]) => { await gate; return { ...run({ state: 'queued' }), deduplicated: false }; });
    const repo = fake({ start });
    show(repo);
    const button = await screen.findByRole('button', { name: /Run revision 2/ });
    await userEvent.dblClick(button);
    release();
    expect(start).toHaveBeenCalledTimes(1);
    expect(start.mock.calls[0]![1]).toMatchObject({ suiteId: 's1', revision: 2, runner: 'cloud' });
    expect(await screen.findByText(/now on a \(request sent\)/)).toBeInTheDocument();
    expect(repo.eventsAfter).toHaveBeenCalledWith('w', 'run1', 0);
  });

  it('asks only for events after the last one it has, and shows details when the run is over', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const finished = run({ state: 'completed', verdict: 'passed', lastEventSeq: 4 });
    const eventsAfter = vi.fn()
      .mockResolvedValueOnce({ run: run(), events: [ev(1, 'row_started'), ev(2, 'step_started', { step: 'a' }), ev(3, 'step_sent')] })
      .mockResolvedValueOnce({ run: finished, events: [ev(4, 'step_finished', { step: 'a' })] });
    const repo = fake({ eventsAfter, list: vi.fn(async () => [run()]) });
    show(repo);
    await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).click(await screen.findByRole('button', { name: 'Open run' }));
    await screen.findByText(/now on a/);
    await act(async () => { await vi.advanceTimersByTimeAsync(1600); });
    expect(eventsAfter.mock.calls.map((c) => c[2])).toEqual([0, 3]);
    expect(await screen.findByRole('table', { name: 'Steps of this run' })).toBeInTheDocument();
    expect(screen.getByText('Passed: 200')).toBeInTheDocument();
    expect(screen.getByText(/No earlier passing run/)).toBeInTheDocument();
  });

  it('cancels a running run and says when a request had already left', async () => {
    const repo = fake({ list: vi.fn(async () => [run()]) });
    show(repo);
    await userEvent.click(await screen.findByRole('button', { name: 'Open run' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel run' }));
    expect(repo.cancel).toHaveBeenCalledWith('w', 'run1');
    await waitFor(() => expect(screen.getByText('Cancelling…')).toBeInTheDocument());
  });

  it('explains a run that needs attention', async () => {
    const repo = fake({
      list: vi.fn(async () => [run({ state: 'completed', verdict: 'needs_attention', lastEventSeq: 1 })]),
      eventsAfter: vi.fn(async () => ({ run: run({ state: 'completed', verdict: 'needs_attention', lastEventSeq: 1 }), events: [ev(1, 'row_started')] })),
    });
    show(repo);
    await userEvent.click(await screen.findByRole('button', { name: 'Open run' }));
    expect(await screen.findByText(/It was not sent again/)).toBeInTheDocument();
  });
});
