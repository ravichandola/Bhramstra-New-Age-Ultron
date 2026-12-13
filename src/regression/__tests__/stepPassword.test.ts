// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { runEnvironment } from '../../../server/scan/suite/runner';
import { formatInputStep } from '../../content/stepFormatter';
import { buildPlaywrightSpec, typesOwnPassword } from '../../services/exportService';
import type { ActionItem, RecordingSession } from '../../types/session';

const session = { id: 's', origin: 'https://app.example.com', entryRoute: '/login', targetLabel: 'App', startedAt: 0 } as unknown as RecordingSession;
// Built the way the recorder builds it, so the test sees the same element type and label a real recording has.
const field = document.createElement('input');
field.type = 'password';
field.placeholder = 'Password';
const password = {
  ...formatInputStep(field, 'typed', true, 'PARAM_1'),
  id: 'a1', step: 1, kind: 'input', selector: 'input[placeholder="Password"]', timestamp: 1,
} as unknown as ActionItem;

describe('recorded password steps', () => {
  it('fills the password given for the run, signed out and without a trace', () => {
    const spec = buildPlaywrightSpec(session, [password], [], { regression: true });
    expect(spec).toContain("process.env.PARAM_1 ?? process.env.BH_STEP_PASS ?? ''");
    expect(spec).toContain("test.use({ storageState: { cookies: [], origins: [] }, trace: 'off' });");
  });

  it('leaves provider sign-in steps to the saved login', () => {
    expect(typesOwnPassword([password])).toBe(true);
    expect(typesOwnPassword([{ ...password, pageOrigin: 'https://login.microsoftonline.com' }])).toBe(false);
  });

  it('passes the password only for this run', () => {
    expect(runEnvironment({ BH_STEP_PASS: 'old' }, undefined)).not.toHaveProperty('BH_STEP_PASS');
    expect(runEnvironment({}, undefined, undefined, 'secret').BH_STEP_PASS).toBe('secret');
  });
});
