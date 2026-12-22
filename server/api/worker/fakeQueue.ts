import type { ResumeEntry, StepRecord } from '@bhramastra/api-core';
import type { ClaimedJob, FinishInput, Heartbeat, JobQueue, RecordBatch } from './queue.ts';

/** An in-memory queue with the database's rules: one winner per claim, a 60 s lease, an attempt as the fencing token. */
export function createFakeQueue(suite: { steps: unknown; data: unknown }, clock: { now: number }) {
  const job = { state: 'queued' as 'queued' | 'running' | 'done' | 'failed', attempt: 0, leaseUntil: 0, cancelRequested: false };
  const steps = new Map<string, StepRecord>();
  const events: { type: string; data: unknown }[] = [];
  const results: { verdict?: string; errorClass?: string | null; cancelSent?: boolean | null }[] = [];
  const claimed = (attempt: number) => {
    if (job.state !== 'running' || job.attempt !== attempt || job.leaseUntil <= clock.now) throw new Error('This job is no longer yours.');
  };
  const queue: JobQueue = {
    async claim() {
      if (job.state === 'running' && job.leaseUntil < clock.now) job.state = 'queued';
      if (job.state !== 'queued') return null;
      job.state = 'running';
      job.attempt++;
      job.leaseUntil = clock.now + 60_000;
      const resume: ResumeEntry[] = [...steps.values()].map((s) => ({ rowIndex: s.rowIndex, step: s.step, outcome: s.outcome, sent: s.sent, attempt: s.attempt, ...(s.verdict ? { verdict: s.verdict } : {}) }));
      const out: ClaimedJob = {
        jobId: 'job-1', runId: 'run-1', workspaceId: 'ws', handler: 'suite_run', attempt: job.attempt, suiteId: 's', suiteRevision: 1,
        environmentId: null, steps: suite.steps, data: suite.data, resume,
      };
      return out;
    },
    async heartbeat(j): Promise<Heartbeat> {
      claimed(j.attempt);
      job.leaseUntil = clock.now + 60_000;
      return { leaseUntil: String(job.leaseUntil), cancelRequested: job.cancelRequested };
    },
    async record(j, batch: RecordBatch) {
      claimed(j.attempt);
      for (const s of batch.steps ?? []) {
        const key = `${s.rowIndex}:${s.step}:${s.attempt}`;
        const before = steps.get(key);
        if (!before || before.outcome === 'pending') steps.set(key, { ...s, sent: s.sent || (before?.sent ?? false) });
      }
      for (const e of batch.events ?? []) events.push(e);
    },
    async finish(j, input: FinishInput) {
      claimed(j.attempt);
      job.state = 'done';
      results.push({ verdict: input.verdict, errorClass: input.errorClass, cancelSent: input.cancelSent });
    },
  };
  return { queue, job, steps, events, results };
}
