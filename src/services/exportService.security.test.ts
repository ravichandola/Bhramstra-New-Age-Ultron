import { describe, expect, it } from 'vitest';
import type { ActionItem, CheckpointItem, RecordingSession } from '../types/session';
import { buildSessionCsv, buildSessionJson } from './exportService';

const MARKER = 'sk_test_000000000000synthetic44';
const PASSWORD = 'fixture-password-value-99';

const session: RecordingSession = {
  id: 'sess-sec-1',
  origin: 'https://fixture.test',
  targetId: 'staging',
  targetLabel: 'Fixture',
  entryRoute: `/login?token=${MARKER}`,
  status: 'stopped',
  collector: 'Stopped',
  startedAt: 1,
  stoppedAt: 2,
  segments: [],
  gaps: [],
  pages: [`/orders?api_key=${MARKER}`],
};

const actions: ActionItem[] = [
  {
    id: 'a1',
    sessionId: 'sess-sec-1',
    step: 1,
    kind: 'input',
    label: `Enter "${PASSWORD}" in "Password" field`,
    elementType: 'password',
    inputValue: PASSWORD,
    selector: 'input[type="password"]',
    timestamp: 1000,
    durationMs: 10,
    result: `Entered ${MARKER}`,
  } as ActionItem,
];

const checkpoints: CheckpointItem[] = [
  {
    id: 'c1',
    sessionId: 'sess-sec-1',
    kind: 'text_contains',
    expectedValue: `Bearer ${MARKER}`,
    actualValue: `got ${MARKER}`,
    status: 'fail',
    createdAt: 1000,
    selector: '#out',
  },
];

describe('exportService security redaction (SEC-07)', () => {
  it('T13 redacts credential literals and password fields in JSON and CSV even without applyTestData', () => {
    const json = buildSessionJson(session, actions, checkpoints);
    const csv = buildSessionCsv(session, actions, checkpoints);

    expect(json).not.toContain(MARKER);
    expect(json).not.toContain(PASSWORD);
    expect(csv).not.toContain(MARKER);
    expect(csv).not.toContain(PASSWORD);
  });
});
