import { generateTestCase } from '../../../../src/testcase/generate.ts';
import { snapshotRecording } from '../../../../src/testcase/recording.ts';
import type { TestCase } from '../../../../src/testcase/types.ts';
import type { ActionItem, RecordingSession } from '../../../../src/types/session.ts';

export function authorizedTestCase(id: string, baseUrl = 'http://127.0.0.1:9', over: Partial<TestCase> = {}, route = '/'): TestCase {
  const session = {
    id, targetId: 't', targetLabel: 'Fixture', origin: baseUrl, baseUrl, entryRoute: route, status: 'stopped',
    collector: 'Stopped', startedAt: 0, stoppedAt: 1, segments: [], gaps: [],
  } as RecordingSession;
  const click = {
    id: `${id}-a`, sessionId: id, step: 1, kind: 'click', label: 'button "Go"', timestamp: 1,
    selector: '[data-testid="go"]', durationMs: 0, result: 'Clicked',
    outcome: { appeared: [{ role: 'alert', text: 'Done', selector: '[data-testid="result"]' }], disappeared: [] },
  } as ActionItem;
  const draft = generateTestCase(session, [click], []);
  return { ...draft, id, status: 'approved', reviewer: 'Rita', decidedAt: 1, recording: snapshotRecording(session, [click], []), ...over };
}
