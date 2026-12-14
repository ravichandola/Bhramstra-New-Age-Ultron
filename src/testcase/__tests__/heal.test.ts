import { describe, expect, it } from 'vitest';
import type { LocatorPlan } from '../../locators/types';
import type { ActionItem, RecordingSession } from '../../types/session';
import { acceptHeal } from '../heal';
import type { TestCase } from '../types';

const plan: LocatorPlan = {
  version: 1, selector: 'testId="save"', selectedId: 'c1', frames: [], documentId: 'd',
  candidates: [
    { id: 'c1', steps: [{ kind: 'testId', value: 'save' }], matchCount: 1, fragile: false, reason: 'Test id' },
    { id: 'c2', steps: [{ kind: 'role', role: 'button', name: 'Save' }], matchCount: 1, fragile: false, reason: 'Role and name' },
  ],
};
const action = (id: string): ActionItem => ({
  id, sessionId: 's1', step: 1, kind: 'click', label: 'button "Save"', timestamp: 1, selector: '#save', durationMs: 0, result: 'Clicked', locator: plan,
});
const tc = (): TestCase => ({
  id: 's1', sessionId: 's1', title: 'Save', objective: '', preconditions: '', steps: [], status: 'approved', generatedAt: 1,
  recording: { session: { id: 's1' } as RecordingSession, actions: [action('a1'), action('a2')], checkpoints: [] },
});
const heal = { actionId: 'a1', candidateId: 'c2', selector: 'page.getByRole("button")' };

describe('acceptHeal', () => {
  it('selects the candidate that worked for that action only', () => {
    const input = tc();
    const next = acceptHeal(input, heal);
    const [a1, a2] = next.recording!.actions;
    expect(a1!.locator).toMatchObject({ selectedId: 'c2', selector: 'role=button[name="Save"]' });
    expect(a1!.selector).toBe('#save');
    expect(a2!.locator!.selectedId).toBe('c1');
    expect(input.recording!.actions[0]!.locator!.selectedId).toBe('c1');
  });

  it('returns the test case unchanged when the heal does not fit it', () => {
    const input = tc();
    expect(acceptHeal(input, { ...heal, actionId: 'gone' })).toBe(input);
    expect(acceptHeal(input, { ...heal, candidateId: 'c9' })).toBe(input);
    expect(acceptHeal(input, { ...heal, candidateId: 'c1' })).toBe(input);
    const bare = { ...input, recording: undefined };
    expect(acceptHeal(bare, heal)).toBe(bare);
  });
});
