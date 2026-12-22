import { runSuite, type RunSink, type SuiteRunnerPorts } from '@bhramastra/api-core';
import { suiteDefinitionSchema } from '@bhramastra/api-contracts';
import type { ClaimedJob } from './queue.ts';
import type { JobHandler } from './worker.ts';

/** What the cloud gateway (plan 09) provides: the runner, the request loader and the environment for one job. */
export type SuitePortsFactory = (job: ClaimedJob, sink: RunSink) => SuiteRunnerPorts;

/** The `suite_run` handler: runs the pinned suite revision and writes progress through the fenced queue. */
export function createSuiteRunHandler(makePorts: SuitePortsFactory): JobHandler {
  return async ({ job, signal, record }) => {
    const parsed = suiteDefinitionSchema.safeParse({ format: 1, steps: job.steps, data: job.data ?? null });
    if (!parsed.success) return { verdict: 'needs_attention', cancelSent: null, errorClass: 'invalid_suite' };
    const sink: RunSink = {
      event: (type, data) => record({ events: [{ type, data }] }),
      step: (step) => record({ steps: [step] }),
      assertions: (assertions) => (assertions.length > 0 ? record({ assertions }) : undefined),
    };
    const result = await runSuite(parsed.data, makePorts(job, sink), signal, job.resume, job.runId);
    return { verdict: result.verdict, cancelSent: result.cancelSent };
  };
}
