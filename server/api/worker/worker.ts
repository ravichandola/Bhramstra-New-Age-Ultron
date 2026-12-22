import type { ClaimedJob, FinishInput, JobQueue, RecordBatch } from './queue.ts';

export interface HandlerContext {
  job: ClaimedJob;
  /** Aborts when the run is cancelled, the lease is lost, or the worker stops. */
  signal: AbortSignal;
  record(batch: RecordBatch): Promise<void>;
}
export type HandlerResult = Pick<FinishInput, 'verdict' | 'cancelSent'> & { errorClass?: string | null };
export type JobHandler = (context: HandlerContext) => Promise<HandlerResult>;

/** WB-EXT-06: jobs are dispatched by their `handler` name, so a new kind of job is a new entry, not a change here. */
export class HandlerTable {
  private readonly handlers = new Map<string, JobHandler>();
  register(name: string, handler: JobHandler): this {
    if (this.handlers.has(name)) throw new Error(`A handler named ${name} is already registered.`);
    this.handlers.set(name, handler);
    return this;
  }
  get(name: string): JobHandler | undefined { return this.handlers.get(name); }
  names(): string[] { return [...this.handlers.keys()]; }
}

export interface WorkerOptions {
  workerId: string;
  queue: JobQueue;
  handlers: HandlerTable;
  /** The lease lasts 60 s; renewing every 20 s leaves two missed beats. */
  heartbeatMs?: number;
}

export interface Worker {
  /** Claims and runs one job. Resolves false when the queue was empty. */
  tick(): Promise<boolean>;
  /** Stops at once, as a crashed process would: no more writes, no finish. Used by the chaos tests. */
  kill(): void;
}

export function createWorker(options: WorkerOptions): Worker {
  const { queue, handlers, workerId, heartbeatMs = 20_000 } = options;
  let dead = false;
  const killers = new Set<() => void>();

  const alive = <T,>(work: () => Promise<T>): Promise<T> => (dead ? Promise.reject(new Error('worker stopped')) : work());

  return {
    kill() {
      dead = true;
      for (const abort of killers) abort();
    },
    async tick() {
      if (dead) return false;
      const job = await queue.claim(workerId);
      if (!job) return false;
      const controller = new AbortController();
      let leaseLost = false;
      killers.add(() => controller.abort());
      const beat = setInterval(() => {
        alive(() => queue.heartbeat(job)).then((hb) => {
          if (hb.cancelRequested) controller.abort();
        }, () => { leaseLost = true; controller.abort(); });
      }, heartbeatMs);

      try {
        const handler = handlers.get(job.handler);
        if (!handler) {
          await alive(() => queue.finish(job, { verdict: 'needs_attention', errorClass: 'unknown_handler', cancelSent: null }));
          return true;
        }
        let result: HandlerResult;
        try {
          result = await handler({ job, signal: controller.signal, record: (batch) => alive(() => queue.record(job, batch)) });
        } catch {
          if (leaseLost || dead) return true;
          await alive(() => queue.finish(job, { verdict: 'needs_attention', errorClass: 'handler_error', cancelSent: null })).catch(() => undefined);
          return true;
        }
        if (leaseLost || dead) return true;
        await alive(() => queue.finish(job, { verdict: result.verdict, errorClass: result.errorClass ?? null, cancelSent: result.cancelSent }))
          .catch(() => undefined);
        return true;
      } finally {
        clearInterval(beat);
      }
    },
  };
}

/** Polls until stopped. The scheduler tick runs here too, once a minute, where `pg_cron` is not available. */
export async function runLoop(worker: Worker, signal: AbortSignal, idleMs = 1_000, wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))): Promise<void> {
  while (!signal.aborted) {
    const worked = await worker.tick().catch(() => false);
    if (!worked) await wait(idleMs);
  }
}
