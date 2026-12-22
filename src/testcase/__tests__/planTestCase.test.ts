import { describe, expect, it } from 'vitest';
import { buildPlaywrightSpec } from '../../services/exportService';
import type { ActionItem, CheckpointItem, RecordingSession } from '../../types/session';
import { planTestCase } from '../export';
import type { TestCase, TestCaseStep } from '../types';

const session = { id: 's', origin: 'http://app.test', entryRoute: '/', startedAt: 0, segments: [], gaps: [] } as unknown as RecordingSession;
const locator = { version: 1 as const, selector: 'text="Saved"', selectedId: 'c0', frames: [], documentId: 'd', candidates: [{ id: 'c0', steps: [{ kind: 'text' as const, value: 'Saved' }], matchCount: 1, fragile: false, reason: 'Exact visible text' }] };
const actions: ActionItem[] = [
  { id: 'save', sessionId: 's', step: 1, kind: 'click', elementType: 'button', label: 'Click Save', selector: '#save', timestamp: 10, durationMs: 0, result: '' },
  { id: 'check', sessionId: 's', step: 2, kind: 'checkpoint', elementType: 'checkpoint', label: 'Text equals: Saved', selector: 'text="Saved"', timestamp: 20, durationMs: 0, result: 'Passed' },
  { id: 'next', sessionId: 's', step: 3, kind: 'click', elementType: 'button', label: 'Click Next', selector: '#next', timestamp: 30, durationMs: 0, result: '' },
];
const checkpoints: CheckpointItem[] = [
  { id: 'cp', sessionId: 's', kind: 'text_equals', selector: 'text="Saved"', locator, expectedValue: 'Saved', actualValue: 'Saved', status: 'pass', createdAt: 20 },
];
const step = (id: string, extra: Partial<TestCaseStep> = {}): TestCaseStep => ({ id, actionId: id, step: 1, action: id, expected: '', assertion: null, assertValue: '', target: '', observed: '', validation: 'passed', included: true, edited: false, ...extra });
const plan = (checkStep: Partial<TestCaseStep>) =>
  planTestCase({ id: 't', sessionId: 's', steps: [step('save'), step('check', { assertion: 'text_equals', assertValue: 'Saved', ...checkStep }), step('next')] } as TestCase, actions, checkpoints);

describe('planTestCase: a recorded check whose target the reviewer changed', () => {
  it('runs the check right after its step, on the new target', () => {
    const { outActions, outChecks } = plan({ target: '#status', edited: true });
    const spec = buildPlaywrightSpec(session, outActions, outChecks);

    expect(outActions[1]).toMatchObject({ id: 'check', selector: '#status' });
    expect(outChecks[0]).toMatchObject({ selector: '#status' });
    const check = spec.indexOf('await expect(page.locator("#status")).toHaveText("Saved");');
    expect(check).toBeGreaterThan(spec.indexOf('page.locator("#save").click()'));
    expect(check).toBeLessThan(spec.indexOf('page.locator("#next").click()'));
  });

  it('drops the recorded locator, so the new target is the one checked', () => {
    const { outActions, outChecks } = plan({ target: '#status', edited: true });
    expect(outChecks[0]!.locator).toBeUndefined();
    expect(outActions[1]!.locator).toBeUndefined();
    expect(buildPlaywrightSpec(session, outActions, outChecks)).not.toContain("getByText('Saved'");
  });

  it('keeps the recorded locator when the target was not changed', () => {
    const { outChecks } = plan({ target: 'text="Saved"' });
    expect(outChecks[0]).toMatchObject({ selector: 'text="Saved"', locator });
  });
});
