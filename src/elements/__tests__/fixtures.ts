import type { LocatorOption, LocatorPlan } from '../../locators/types';
import { generateTestCase } from '../../testcase/generate';
import { snapshotRecording } from '../../testcase/recording';
import type { TestCase } from '../../testcase/types';
import type { ActionItem, CheckpointItem, RecordingSession } from '../../types/session';

export const session = (id: string): RecordingSession => ({
  id, targetId: 't', targetLabel: 'Shop', origin: 'shop.test', baseUrl: 'https://shop.test', entryRoute: '/', status: 'stopped',
  collector: 'Stopped', startedAt: 0, stoppedAt: 1, segments: [], gaps: [],
});

/** The plan the recorder writes for a "Sign in" button with a test id, a role and a position fallback. */
export const signInPlan = (documentId = 'doc'): LocatorPlan => ({
  version: 1,
  selector: 'testId="login"',
  selectedId: 'candidate-0',
  frames: [],
  documentId,
  candidates: [
    { id: 'candidate-0', steps: [{ kind: 'testId', value: 'login' }], matchCount: 1, fragile: false, reason: 'Explicit test ID' },
    { id: 'candidate-1', steps: [{ kind: 'role', role: 'button', name: 'Sign in' }], matchCount: 1, fragile: false, reason: 'Exact role and accessible name' },
    { id: 'candidate-2', steps: [{ kind: 'css', value: 'form > button:nth-of-type(2)' }], matchCount: 1, fragile: true, reason: 'DOM position fallback' },
  ],
});

/** Only a position fallback: never shared. */
export const fragilePlan = (): LocatorPlan => ({
  version: 1,
  selector: 'div > span:nth-of-type(3)',
  selectedId: 'candidate-0',
  frames: [],
  documentId: 'doc',
  candidates: [{ id: 'candidate-0', steps: [{ kind: 'css', value: 'div > span:nth-of-type(3)' }], matchCount: 1, fragile: true, reason: 'DOM position fallback' } as LocatorOption],
});

export const click = (sessionId: string, over: Partial<ActionItem> = {}): ActionItem => ({
  id: `${sessionId}-a1`, sessionId, step: 1, kind: 'click', label: 'Click on "Sign in" button', timestamp: 10,
  selector: 'testId="login"', locator: signInPlan(sessionId), durationMs: 0, result: 'Clicked', ...over,
});

/** An authorized test case with its recording, as the store keeps it. */
export function authorized(id: string, actions: ActionItem[], checkpoints: CheckpointItem[] = [], over: Partial<TestCase> = {}): TestCase {
  const s = session(id);
  return { ...generateTestCase(s, actions, checkpoints), status: 'approved', reviewer: 'Rita', decidedAt: 5, recording: snapshotRecording(s, actions, checkpoints), ...over };
}
