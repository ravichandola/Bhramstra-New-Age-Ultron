import { beforeEach, describe, expect, it } from 'vitest';
import { createLocalNativeGitRepository } from './localNativeGitRepository';

describe('localNativeGitRepository', () => {
  beforeEach(() => {
    globalThis.localStorage.clear();
  });

  it('initializes, persists, reloads, and resets per workspace', async () => {
    const repo = createLocalNativeGitRepository();
    expect(await repo.load('ws-1')).toBeNull();

    const starter = await repo.initStarter('ws-1', 'Ravi', 'ravi@example.com');
    expect(starter.branches[0]?.name).toBe('main');
    expect(starter.workingFiles['bhramastra-api/requests/auth/login.yaml']).toBeDefined();

    const reloaded = await repo.load('ws-1');
    expect(reloaded?.id).toBe(starter.id);

    const updated = await repo.save('ws-1', { ...starter, name: 'renamed-repo' });
    expect((await repo.load('ws-1'))?.name).toBe(updated.name);
    expect(await repo.load('ws-2')).toBeNull();

    const reset = await repo.reset('ws-1', 'Lead', 'lead@example.com');
    expect(reset.name).toBe('bhramastra-api-repo');
    expect(reset.commits[0]?.authorName).toBe('Lead');
  });
});
