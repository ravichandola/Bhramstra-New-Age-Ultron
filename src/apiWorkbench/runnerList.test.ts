// @vitest-environment node
import { workbenchRunnersResponseSchema, type CompanionApiStatus } from '@bhramastra/api-contracts';
import { describe, expect, it, vi } from 'vitest';
import { browserCapabilities, createRunnersListener } from './runnerList';

const origin = 'http://localhost:5174';
const sender = { origin, frameId: 0 };
const request = { type: 'BHRAMASTRA_WORKBENCH_RUNNERS', version: 1 };
const status: CompanionApiStatus = {
  protocol: 1, keyring: 'unavailable',
  capabilities: {
    runner: 'companion', protocol: 1, forbiddenHeaders: true, redirectHops: true, cookieJar: true, phaseTiming: true, http2: true,
    maxBodyBytes: 1000, privateNetwork: true, cookieHeader: true, rawCapture: false, concurrentSends: false,
  },
};

async function ask(message: unknown, answer: CompanionApiStatus | undefined, from: object = sender) {
  const respond = vi.fn();
  const listener = createRunnersListener(origin, { companion: { status: async () => answer } });
  const handled = listener(message, from as never, respond);
  await vi.waitFor(() => { if (handled) expect(respond).toHaveBeenCalled(); });
  return { handled, respond };
}

describe('runner list', () => {
  it('lists the browser runner and a ready Computer runner with its capabilities and keyring state', async () => {
    const { handled, respond } = await ask(request, status);
    expect(handled).toBe(true);
    const reply = workbenchRunnersResponseSchema.parse(respond.mock.calls[0]![0]);
    expect(reply.runners).toEqual([
      { runner: 'browser', state: 'ready', capabilities: browserCapabilities() },
      { runner: 'companion', state: 'ready', capabilities: status.capabilities, keyring: 'unavailable' },
    ]);
  });

  it('shows the Computer runner as unavailable when the companion does not answer', async () => {
    const { respond } = await ask(request, undefined);
    expect(respond.mock.calls[0]![0].runners[1]).toEqual({ runner: 'companion', state: 'unavailable' });
  });

  it('describes the browser runner honestly: no forbidden headers, redirects, jar or phase timing', () => {
    expect(browserCapabilities()).toMatchObject({
      runner: 'browser', forbiddenHeaders: false, redirectHops: false, cookieJar: false, phaseTiming: false, http2: false,
    });
  });

  it.each([
    ['another page', request, { origin: 'http://evil.test', frameId: 0 }],
    ['a frame', request, { origin, frameId: 1 }],
    ['another message', { type: 'BHRAMASTRA_WORKBENCH_HELLO' }, sender],
    ['an unknown field', { ...request, userId: 'x' }, sender],
    ['another version', { ...request, version: 2 }, sender],
  ])('ignores %s', (_name, message, from) => {
    const respond = vi.fn();
    const companion = { status: vi.fn(async () => status) };
    expect(createRunnersListener(origin, { companion })(message, from as never, respond)).toBeUndefined();
    expect(companion.status).not.toHaveBeenCalled();
    expect(respond).not.toHaveBeenCalled();
  });
});
