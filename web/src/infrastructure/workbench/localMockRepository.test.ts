import { beforeEach, describe, expect, it } from 'vitest';
import { createStarterOrderSimulator, createStarterPaymentMockServer } from '@bhramastra/api-core';
import { createLocalMockServerRepository, createLocalSimulatorRepository } from './localMockRepository';

describe('localMockRepository', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('persists mock servers and history per workspace', async () => {
    const repo = createLocalMockServerRepository();
    const server = createStarterPaymentMockServer('ws-1');
    await repo.save('ws-1', server);
    expect(await repo.list('ws-1')).toHaveLength(1);
    expect(await repo.list('ws-2')).toHaveLength(0);

    await repo.saveHistory('ws-1', server.id, [
      {
        id: 'h1', timestamp: '2026-01-01T00:00:00Z', method: 'POST', path: '/payments',
        query: {}, requestHeaders: {}, requestBodyPreview: '', status: 200, responseHeaders: {},
        responseBodyPreview: '{}', latencyMs: 50, simulatedDelayMs: 50, fault: 'none', timedOut: false, stateChanges: [],
      },
    ]);
    expect(await repo.history('ws-1', server.id)).toHaveLength(1);

    await repo.remove('ws-1', server.id);
    expect(await repo.list('ws-1')).toHaveLength(0);
    expect(await repo.history('ws-1', server.id)).toHaveLength(0);
  });

  it('persists simulator environments and history per workspace', async () => {
    const repo = createLocalSimulatorRepository();
    const env = createStarterOrderSimulator('ws-1');
    await repo.save('ws-1', env);
    expect(await repo.list('ws-1')).toHaveLength(1);
    await repo.remove('ws-1', env.id);
    expect(await repo.list('ws-1')).toHaveLength(0);
  });
});
