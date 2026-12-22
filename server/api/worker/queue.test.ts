// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { createRpcQueue } from './queue.ts';

const row = { jobId: 'j', runId: 'r', workspaceId: 'w', handler: 'suite_run', attempt: 2, suiteId: 's', suiteRevision: 3, environmentId: null, steps: [], data: null, resume: [] };

describe('createRpcQueue', () => {
  it('calls the cloud functions with the attempt as the fence', async () => {
    const calls: [string, Record<string, unknown>][] = [];
    const q = createRpcQueue(async (fn, args) => { calls.push([fn, args]); return fn.endsWith('claim') ? row : { leaseUntil: 'x', cancelRequested: false }; });
    const job = (await q.claim('w1'))!;
    await q.heartbeat(job);
    await q.record(job, { events: [{ type: 'row_started', data: { row: 0 } }] });
    await q.finish(job, { verdict: 'passed', errorClass: null, cancelSent: null });
    expect(calls.map(([fn]) => fn)).toEqual(['api_cloud_job_claim', 'api_cloud_job_heartbeat', 'api_cloud_job_record', 'api_cloud_job_finish']);
    expect(calls.slice(1).every(([, a]) => a.p_attempt === 2 && a.p_job === 'j')).toBe(true);
  });

  it('calls the local functions with the workspace', async () => {
    const calls: [string, Record<string, unknown>][] = [];
    const q = createRpcQueue(async (fn, args) => { calls.push([fn, args]); return null; }, { workspaceId: 'ws1' });
    expect(await q.claim('ext')).toBeNull();
    expect(calls).toEqual([['api_local_job_claim', { p_workspace: 'ws1', p_worker: 'ext' }]]);
  });
});
