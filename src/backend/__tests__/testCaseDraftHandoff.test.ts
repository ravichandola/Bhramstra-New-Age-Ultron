import { afterEach, describe, expect, it, vi } from 'vitest';
import { casesListLink, sharedCaseLink } from '../adminConsole';
import { mergeRemoteTestCase } from '../testCaseSync';
import type { TestCase } from '../../testcase/types';

describe('test case draft handoff and sync', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('builds casesListLink and sharedCaseLink when WXT_ADMIN_URL is set', () => {
    vi.stubEnv('WXT_ADMIN_URL', '');
    expect(casesListLink('w1')).toBeNull();

    vi.stubEnv('WXT_ADMIN_URL', 'https://admin.acme.test/');
    expect(casesListLink('w1')).toBe('https://admin.acme.test/#/cases/w1');
    expect(casesListLink()).toBe('https://admin.acme.test/#/cases');
    expect(sharedCaseLink('w1', 'tc-1')).toBe('https://admin.acme.test/#/case/w1/tc-1');
  });

  it('mergeRemoteTestCase preserves dirtyLocal edits and maps revision', () => {
    const local: TestCase = {
      id: 'tc-1',
      sessionId: 'tc-1',
      title: 'Unsynced local title',
      objective: 'Local objective',
      preconditions: '',
      steps: [],
      status: 'draft',
      generatedAt: 1000,
      workspaceId: 'w1',
      authorId: 'u1',
      round: 0,
      revision: 1,
      dirtyLocal: true,
    };
    const merged = mergeRemoteTestCase(local, {
      id: 'tc-1',
      workspace_id: 'w1',
      title: 'Remote title',
      objective: 'Remote objective',
      preconditions: '',
      steps: [{ id: 's1', step: 1, action: 'Remote step', expected: '', assertion: null, assertValue: '', target: '', observed: '', validation: 'inferred', included: true, edited: false }],
      status: 'draft',
      author_id: 'u1',
      author_name: 'Ravi',
      round: 0,
      revision: 2,
      updated_at: '2026-12-14T10:00:00Z',
    });

    expect(merged.title).toBe('Unsynced local title');
    expect(merged.objective).toBe('Local objective');
    expect(merged.dirtyLocal).toBe(true);
    // The edits were made on revision 1, so saving them over the teammate's revision 2 is refused.
    expect(merged.revision).toBe(1);
  });

  it('mergeRemoteTestCase accepts remote edits when local has no unsynced changes', () => {
    const local: TestCase = {
      id: 'tc-1',
      sessionId: 'tc-1',
      title: 'Old local title',
      objective: '',
      preconditions: '',
      steps: [],
      status: 'draft',
      generatedAt: 1000,
      workspaceId: 'w1',
      authorId: 'u1',
      round: 0,
      revision: 1,
      dirtyLocal: false,
    };
    const merged = mergeRemoteTestCase(local, {
      id: 'tc-1',
      workspace_id: 'w1',
      title: 'Updated web title',
      objective: 'Updated objective',
      preconditions: '',
      steps: [],
      status: 'draft',
      author_id: 'u1',
      author_name: 'Ravi',
      round: 0,
      revision: 2,
      updated_at: '2026-12-14T10:00:00Z',
    });

    expect(merged.title).toBe('Updated web title');
    expect(merged.objective).toBe('Updated objective');
    expect(merged.revision).toBe(2);
  });
});
