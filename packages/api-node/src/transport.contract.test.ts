// @vitest-environment node
import { startWorkbenchFixtureServer, type WorkbenchFixtureServer } from '@bhramastra/api-testing';
import { runRunnerContract } from '@bhramastra/api-testing/runnerContract';
import { createRunner, matchCookies, applySetCookies, type CookieStore, type StoredCookie } from '@bhramastra/api-core';
import { afterAll, beforeAll } from 'vitest';
import { createUndiciTransport } from './transport.ts';

let fixture: WorkbenchFixtureServer;
beforeAll(async () => { fixture = await startWorkbenchFixtureServer(); });
afterAll(async () => { await fixture.close(); });

function memoryJar(): CookieStore {
  let cookies: StoredCookie[] = [];
  return {
    read: async (url) => matchCookies(cookies, url),
    apply: async (url, headers) => { cookies = applySetCookies(cookies, headers, url); },
  };
}

runRunnerContract('companion runner (undici)', ({ origin, secretValue, previewBytes }) => createRunner({
  transport: createUndiciTransport({ isApproved: (url) => new URL(url).origin === origin }),
  cookies: memoryJar(),
  secrets: { resolve: async () => secretValue },
  checkDestination: async (url) => new URL(url).origin === origin,
  ...(previewBytes === undefined ? {} : { previewBytes }),
}), () => fixture.origin);
