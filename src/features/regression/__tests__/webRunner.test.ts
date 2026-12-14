import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createWebRunner, type LocalRunner, type QueuedRun, type RunQueue } from '../webRunner';

const job: QueuedRun = { id: 'q1', suiteId: 's1', suiteName: 'Checkout', testCaseIds: null };

let running = false;
const queue = { claim: vi.fn(), progress: vi.fn(), finish: vi.fn() } satisfies RunQueue;
const local = {
  busy: vi.fn(() => running),
  start: vi.fn(),
  progress: vi.fn(() => ({ running, done: 1, total: 3 })),
  end: vi.fn(() => ({ status: 'finished' as const, runId: 'run-9' })),
  stop: vi.fn(async () => {
    running = false;
  }),
} satisfies LocalRunner;

beforeEach(() => {
  vi.clearAllMocks();
  running = false;
  queue.claim.mockResolvedValue(job);
  queue.progress.mockResolvedValue(false);
  queue.finish.mockResolvedValue(undefined);
  local.start.mockImplementation(async () => {
    running = true;
    return null;
  });
});

const runner = () => createWebRunner({ workspaceId: 'w1', queue, local });

describe('web runner', () => {
  it('claims a request, reports progress, and reports the end once', async () => {
    const r = runner();
    await r.tick();
    expect(local.start).toHaveBeenCalledWith(job);
    await r.tick();
    expect(queue.progress).toHaveBeenCalledWith('w1', 'q1', 1, 3);
    running = false;
    await r.tick();
    expect(queue.finish).toHaveBeenCalledExactlyOnceWith('w1', 'q1', { status: 'finished', runId: 'run-9' });
    expect(queue.claim).toHaveBeenCalledTimes(1);
  });

  it('takes nothing while a run started in the panel is going', async () => {
    running = true;
    await runner().tick();
    expect(queue.claim).not.toHaveBeenCalled();
  });

  it('stops the run when the person cancels it', async () => {
    const r = runner();
    await r.tick();
    queue.progress.mockResolvedValue(true);
    await r.tick();
    expect(local.stop).toHaveBeenCalled();
  });

  it('says why a run could not start', async () => {
    local.start.mockResolvedValue('The local companion did not answer.');
    await runner().tick();
    expect(queue.finish).toHaveBeenCalledWith('w1', 'q1', { status: 'error', message: 'The local companion did not answer.' });
  });

  it('keeps an end it could not send, and sends it later', async () => {
    const r = runner();
    await r.tick();
    running = false;
    queue.finish.mockRejectedValueOnce(new Error('offline'));
    await r.tick();
    await r.tick();
    expect(queue.finish).toHaveBeenCalledTimes(2);
    expect(queue.claim).toHaveBeenCalledTimes(1);
  });
});
