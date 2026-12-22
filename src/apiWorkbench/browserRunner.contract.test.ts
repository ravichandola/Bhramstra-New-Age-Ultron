// @vitest-environment node
import { startWorkbenchFixtureServer, type WorkbenchFixtureServer } from '@bhramastra/api-testing';
import { runRunnerContract } from '@bhramastra/api-testing/runnerContract';
import { afterAll, beforeAll } from 'vitest';
import { createBrowserWorkbenchRunner } from './browserRunner.ts';

let fixture: WorkbenchFixtureServer;
beforeAll(async () => { fixture = await startWorkbenchFixtureServer(); });
afterAll(async () => { await fixture.close(); });

runRunnerContract('browser runner', ({ origin, secretValue, previewBytes }) =>
  createBrowserWorkbenchRunner({
    approvedOrigins: [origin], secrets: { resolve: async () => secretValue },
    ...(previewBytes === undefined ? {} : { previewBytes }),
  }),
() => fixture.origin);
