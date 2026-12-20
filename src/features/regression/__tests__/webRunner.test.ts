import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createWebRunner, runQueueTopic, type LocalRunner, type QueuedRun, type RunQueue } from '../webRunner';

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
  describe('what a tick says to do next', () => {
    it('says idle when nothing is queued, so the panel can wait for a push', async () => {
      queue.claim.mockResolvedValue(null);
      expect(await runner().tick()).toBe('idle');
    });

    it('says active while a queued run goes, and once more after it ends to look for the next', async () => {
      const r = runner();
      expect(await r.tick()).toBe('active');
      expect(await r.tick()).toBe('active');
      running = false;
      expect(await r.tick()).toBe('active');
      queue.claim.mockResolvedValue(null);
      expect(await r.tick()).toBe('idle');
    });

    it('says active, asking nothing, while the panel runs a suite of its own', async () => {
      running = true;
      expect(await runner().tick()).toBe('active');
      expect(queue.claim).not.toHaveBeenCalled();
    });

    it('says error when the claim fails, so the panel backs off', async () => {
      queue.claim.mockRejectedValue(new Error('offline'));
      expect(await runner().tick()).toBe('error');
    });

    it('keeps saying active when progress fails during a run, so the run stays alive', async () => {
      const r = runner();
      await r.tick();
      queue.progress.mockRejectedValue(new Error('offline'));
      expect(await r.tick()).toBe('active');
    });

    it('keeps saying active while an end cannot be sent, so the result is not lost to the 2-minute expiry', async () => {
      const r = runner();
      await r.tick();
      running = false;
      queue.finish.mockRejectedValue(new Error('offline'));
      expect(await r.tick()).toBe('active');
      expect(await r.tick()).toBe('active');
      queue.finish.mockResolvedValue(undefined);
      expect(await r.tick()).toBe('active');
      queue.claim.mockResolvedValue(null);
      expect(await r.tick()).toBe('idle');
    });

    it('says active after reporting a run that could not start', async () => {
      local.start.mockResolvedValue('No companion.');
      expect(await runner().tick()).toBe('active');
    });
  });
});

describe('runQueueTopic', () => {
  it('names the topic in lowercase, as the database sends on it', () => {
    expect(runQueueTopic('A1B2-WS', 'C3D4-USER')).toBe('runs:a1b2-ws:c3d4-user');
  });
});
