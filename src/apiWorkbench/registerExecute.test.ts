// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { isWorkbenchPageMessage } from './registerExecute';

vi.mock('../backend/supabase', () => ({ backendConfigured: () => false, supabase: vi.fn() }));
vi.mock('../backend/workspaces', () => ({ listWorkspaces: vi.fn() }));

describe('isWorkbenchPageMessage', () => {
  it('matches only the messages the Workbench listener answers', () => {
    expect(isWorkbenchPageMessage({ type: 'BHRAMASTRA_WORKBENCH_DECISION', id: 'x', allow: true })).toBe(true);
    expect(isWorkbenchPageMessage({ type: 'BHRAMASTRA_WORKBENCH_REMOVE_DESTINATION', origin: 'https://a.test' })).toBe(true);
    expect(isWorkbenchPageMessage({ type: 'BHRAMASTRA_WORKBENCH_OAUTH_CALLBACK', id: 'x', redirectUrl: 'https://a.test/cb' })).toBe(true);
    for (const other of [{ type: 'BHRAMASTRA_START_CAPTURE' }, { type: 5 }, {}, null, undefined, 'x']) {
      expect(isWorkbenchPageMessage(other)).toBe(false);
    }
  });
});
