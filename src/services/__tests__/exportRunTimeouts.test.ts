import { describe, expect, it } from 'vitest';
import { RUN_TIMEOUTS } from '../../regression/limits';
import type { ActionItem, RecordingSession } from '../../types/session';
import { buildPlaywrightSpec } from '../exportService';

const session = { id: 's', origin: 'http://app.test', entryRoute: '/', startedAt: 0, segments: [], gaps: [] } as unknown as RecordingSession;
const click = (id: string, timestamp: number, extra: Partial<ActionItem> = {}): ActionItem => ({ id, sessionId: 's', step: 1, kind: 'click', elementType: 'button', label: `Click ${id}`, selector: `#${id}`, timestamp, durationMs: 0, result: '', ...extra });
const slowStep = [click('pay', 1, { timeoutSec: 45 }), click('next', 10)];

describe('timeouts put back after a step that may take longer', () => {
  it('restores the timeouts the run sets, so later steps still fail fast on a missing element', () => {
    const out = buildPlaywrightSpec(session, slowStep, [], { runTimeouts: RUN_TIMEOUTS });
    expect(out).toContain('page.context().setDefaultTimeout(45000);');
    expect(out).toContain(`page.context().setDefaultTimeout(${RUN_TIMEOUTS.action});`);
    expect(out).toContain(`page.context().setDefaultNavigationTimeout(${RUN_TIMEOUTS.navigation});`);
    expect(out).not.toContain('page.context().setDefaultTimeout(0);');
  });

  it('uses the run timeouts for a regression run without being told', () => {
    const out = buildPlaywrightSpec(session, slowStep, [], { regression: true });
    expect(out).toContain(`page.context().setDefaultTimeout(${RUN_TIMEOUTS.action});`);
  });

  it('leaves a plain export without a limit of its own, as before', () => {
    const out = buildPlaywrightSpec(session, slowStep, []);
    expect(out).toContain('page.context().setDefaultTimeout(0);');
  });
});
