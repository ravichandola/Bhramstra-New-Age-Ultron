import { generateTestCase } from '../../testcase/generate';
import { snapshotRecording } from '../../testcase/recording';
import type { TestCase } from '../../testcase/types';
import type { ActionItem, CheckpointItem, RecordingSession } from '../../types/session';

export const session = (id: string, entryRoute = '/'): RecordingSession => ({
  id, targetId: 't', targetLabel: 'Shop', origin: 'shop.test', baseUrl: 'https://shop.test', entryRoute, status: 'stopped', collector: 'Stopped',
  startedAt: 1_000, stoppedAt: 9_000, segments: [], gaps: [],
} as RecordingSession);

let seq = 0;
export function act(sessionId: string, over: Partial<ActionItem> & Pick<ActionItem, 'id' | 'kind' | 'label'>): ActionItem {
  seq += 1;
  return { sessionId, step: seq, timestamp: 1_000 + seq * 10_000, selector: `#${over.id}`, durationMs: 0, result: 'ok', sourceTabId: 7, ...over };
}

/** A test case approved with its recording, like the ones a regression run replays. */
export function approved(s: RecordingSession, actions: ActionItem[], checkpoints: CheckpointItem[] = [], over: Partial<TestCase> = {}): TestCase {
  return {
    ...generateTestCase(s, actions, checkpoints, 5),
    status: 'approved',
    reviewer: 'Rita',
    decidedAt: 10,
    recording: snapshotRecording(s, actions, checkpoints),
    ...over,
  };
}

/**
 * A recording that signs in on /login, then shops: open login, type email, type password, press Sign in,
 * land on /home (with a check of the greeting), open the cart.
 */
export function shopJourney(id = 'rec') {
  const s = session(id, '/login');
  const email = act(id, { id: `${id}-email`, kind: 'input', label: 'Email', inputValue: 'asha@shop.test', selector: '[data-testid="email"]' });
  const password = act(id, { id: `${id}-pass`, kind: 'input', label: 'Password', elementType: 'password', selector: '[data-testid="password"]' });
  const submit = act(id, { id: `${id}-submit`, kind: 'click', label: 'button "Sign in"', selector: '[data-testid="sign-in"]' });
  const home = act(id, { id: `${id}-home`, kind: 'navigation', label: 'Navigate to /home', result: 'Route changed → /home', timestamp: submit.timestamp + 800 });
  const greet = act(id, { id: `${id}-greet`, kind: 'checkpoint', label: 'Greeting visible', selector: '[data-testid="greeting"]' });
  const greetCheck: CheckpointItem = { id: `${id}-cp`, sessionId: id, kind: 'text_contains', selector: '[data-testid="greeting"]', expectedValue: 'Hello', actualValue: 'Hello Asha', status: 'pass', createdAt: greet.timestamp };
  const cart = act(id, { id: `${id}-cart`, kind: 'click', label: 'link "Cart"', selector: '[data-testid="cart"]' });
  const actions = [email, password, submit, home, greet, cart];
  return { session: s, actions, checkpoints: [greetCheck], testCase: approved(s, actions, [greetCheck]) };
}
