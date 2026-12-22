import type { AssertionRecord, ResumeEntry, RunEventType, RunVerdict, StepRecord } from '@bhramastra/api-core';

/** A job a worker holds. `attempt` is the fencing token: every write sends it back. */
export interface ClaimedJob {
  jobId: string;
  runId: string;
  workspaceId: string;
  handler: string;
  attempt: number;
  suiteId: string;
  suiteRevision: number;
  environmentId: string | null;
  steps: unknown;
  data: unknown;
  resume: ResumeEntry[];
}

export interface RecordBatch {
  events?: { type: RunEventType; data: Record<string, string | number | boolean | null> }[];
  steps?: StepRecord[];
  assertions?: AssertionRecord[];
}

export interface Heartbeat { leaseUntil: string; cancelRequested: boolean }

export interface FinishInput { verdict: RunVerdict; errorClass: string | null; cancelSent: boolean | null }

/** The queue as the worker sees it. The database function of the same name does the work and checks the fence. */
export interface JobQueue {
  claim(workerId: string): Promise<ClaimedJob | null>;
  heartbeat(job: ClaimedJob): Promise<Heartbeat>;
  record(job: ClaimedJob, batch: RecordBatch): Promise<void>;
  finish(job: ClaimedJob, input: FinishInput): Promise<void>;
}

/** Calls a database function as the service role. Supplied by whoever owns the Supabase client. */
export type Rpc = (fn: string, args: Record<string, unknown>) => Promise<unknown>;

const num = (v: unknown, d = 0) => (typeof v === 'number' ? v : d);

/**
 * `JobQueue` over the `api_cloud_job_*` functions (supabase/migrations/20270107090000_api_runs.sql), or, for the
 * Computer, over `api_local_job_*` (the signed-in owner of the job; pass the workspace). The extension wiring that
 * calls this is not built yet (plan 12, slice 4).
 */
export function createRpcQueue(rpc: Rpc, local?: { workspaceId: string }): JobQueue {
  const kind = local ? 'local' : 'cloud';
  const scope = (args: Record<string, unknown>) => (local ? { p_workspace: local.workspaceId, ...args } : args);
  const batchJson = (b: RecordBatch) => ({
    events: b.events ?? [],
    steps: (b.steps ?? []).map((s) => ({ ...s })),
    assertions: (b.assertions ?? []).map((a) => ({ ...a })),
  });
  return {
    async claim(workerId) {
      const row = (await rpc(`api_${kind}_job_claim`, scope({ p_worker: workerId }))) as Record<string, unknown> | null;
      if (!row) return null;
      return {
        jobId: String(row.jobId), runId: String(row.runId), workspaceId: String(row.workspaceId), handler: String(row.handler),
        attempt: num(row.attempt), suiteId: String(row.suiteId), suiteRevision: num(row.suiteRevision),
        environmentId: (row.environmentId as string | null) ?? null, steps: row.steps, data: row.data,
        resume: (row.resume as ResumeEntry[] | undefined) ?? [],
      };
    },
    async heartbeat(job) {
      const r = (await rpc(`api_${kind}_job_heartbeat`, scope({ p_job: job.jobId, p_attempt: job.attempt }))) as Heartbeat;
      return r;
    },
    async record(job, batch) {
      await rpc(`api_${kind}_job_record`, scope({ p_job: job.jobId, p_attempt: job.attempt, p_batch: batchJson(batch) }));
    },
    async finish(job, input) {
      await rpc(`api_${kind}_job_finish`, scope({
        p_job: job.jobId, p_attempt: job.attempt, p_verdict: input.verdict, p_error_class: input.errorClass, p_cancel_sent: input.cancelSent,
      }));
    },
  };
}
