import { expect, it } from 'vitest';
import { companionApiStatusSchema, companionCancelSchema, companionExecuteSchema } from './companionApi.ts';

const id = '3b241101-e2bb-4255-8caf-4136c566a962';
const execute = {
  type: 'BHRAMASTRA_WORKBENCH_EXECUTE', version: 1, executionId: id,
  userId: id, workspaceId: id, variables: {},
  definition: {
    id: 'r', revision: 1, method: 'GET', url: 'http://127.0.0.1:1/echo', query: [], headers: [], auth: { type: 'none' },
    body: { kind: 'none' },
    settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 1000, headersMs: 1000, totalMs: 1000 } },
  },
};

it('accepts an execute request with approved origins and an environment', () => {
  expect(companionExecuteSchema.safeParse({
    protocol: 1, environmentId: 'env', approvedOrigins: ['http://127.0.0.1:1'], execute,
  }).success).toBe(true);
});

it.each([
  ['no approved origin', { approvedOrigins: [] }],
  ['no environment', { environmentId: '' }],
  ['another protocol', { protocol: 2 }],
  ['an unknown field', { extra: true }],
  ['a bad request inside', { execute: { ...execute, definition: { ...execute.definition, body: { kind: 'xml' } } } }],
])('refuses %s', (_name, patch) => {
  const base = { protocol: 1, environmentId: 'env', approvedOrigins: ['http://127.0.0.1:1'], execute };
  expect(companionExecuteSchema.safeParse({ ...base, ...patch }).success).toBe(false);
});

it('describes cancel and status', () => {
  expect(companionCancelSchema.safeParse({ protocol: 1, executionId: id }).success).toBe(true);
  expect(companionCancelSchema.safeParse({ protocol: 1, executionId: 'x' }).success).toBe(false);
  expect(companionApiStatusSchema.safeParse({
    protocol: 1, keyring: 'unavailable',
    capabilities: {
      runner: 'companion', protocol: 1, forbiddenHeaders: true, redirectHops: true, cookieJar: true, phaseTiming: true,
      http2: true, maxBodyBytes: 10, privateNetwork: true,
    },
  }).success).toBe(true);
});
