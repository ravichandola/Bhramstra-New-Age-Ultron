import { beforeEach, describe, expect, it } from 'vitest';
import { clearAllDatabases, db } from '../../storage/db';
import type { ActionItem, RecordingSession } from '../../types/session';
import { MockSessionService } from '../mockSessionService';

const session = { id: 's1', targetId: 't', targetLabel: 'Shop', origin: 'x', entryRoute: '/', status: 'stopped', collector: 'Stopped', startedAt: 0, stoppedAt: 1, segments: [], gaps: [] } as unknown as RecordingSession;
const action = (n: number) => ({ id: `a${n}`, sessionId: 's1', step: n, kind: 'click', label: `Go ${n}`, timestamp: n, selector: `#b${n}`, durationMs: 0, result: 'ok' }) as ActionItem;

describe('MockSessionService.deleteActions', () => {
  beforeEach(async () => {
    await db.open();
    await clearAllDatabases();
    await db.sessions.put(session);
    await db.actions.bulkPut([1, 2, 3, 4, 5].map(action));
  });

  it('removes several steps and renumbers the rest in one go', async () => {
    await new MockSessionService().deleteActions(['a2', 'a4', 'missing']);
    const left = await db.actions.where('sessionId').equals('s1').sortBy('step');
    expect(left.map((a) => [a.id, a.step])).toEqual([['a1', 1], ['a3', 2], ['a5', 3]]);
  });

  it('does nothing for an empty or unknown list', async () => {
    await new MockSessionService().deleteActions(['nope']);
    expect(await db.actions.count()).toBe(5);
  });
});
