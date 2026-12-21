import { describe, expect, it } from 'vitest';
import { approvalBanner, canApproveSuite, flaggedStepIds, moveStep, newStepId, type OpenedApiSuite } from './apiSuites';

const suite = (over: Partial<OpenedApiSuite> = {}): OpenedApiSuite => ({
  id: 's', name: 'Smoke', revision: 6, headRevision: 6, approvedRevision: 4, contentHash: 'h',
  definition: { format: 1, steps: [], data: null }, missingSteps: [], createdAt: 't', createdByName: 'Asha', approvedAt: null, approvedByName: null, ...over,
});
const steps = ['a', 'b', 'c'].map((id) => ({ id, requestId: 'r', requestRevision: 1, onFail: 'stop' as const }));

describe('moveStep', () => {
  it('moves a step up or down by one and keeps the others in order', () => {
    expect(moveStep(steps, 1, -1).map((s) => s.id)).toEqual(['b', 'a', 'c']);
    expect(moveStep(steps, 1, 1).map((s) => s.id)).toEqual(['a', 'c', 'b']);
  });
  it('does nothing at the ends or for a bad index, and does not change the input', () => {
    expect(moveStep(steps, 0, -1)).toBe(steps);
    expect(moveStep(steps, 2, 1)).toBe(steps);
    expect(moveStep(steps, 9, -1)).toBe(steps);
    expect(steps.map((s) => s.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('newStepId', () => {
  it('is not one already used', () => {
    const taken = ['step-1', 'step-2'];
    expect(taken).not.toContain(newStepId(taken));
    expect(newStepId([])).toBe('step-1');
  });
});

describe('approvalBanner', () => {
  it('says which revision is approved and which one you are editing', () => {
    expect(approvalBanner(suite())).toBe('Approved revision 4, you are editing revision 6.');
  });
  it('is quiet when the open revision is the approved one, and says so when nothing is approved', () => {
    expect(approvalBanner(suite({ revision: 4, headRevision: 6 }))).toBeNull();
    expect(approvalBanner(suite({ approvedRevision: null }))).toBe('No revision is approved yet, so CI and schedules cannot run this suite.');
  });
  it('names a revision older than the approved one', () => {
    expect(approvalBanner(suite({ revision: 3, headRevision: 6 }))).toBe('Approved revision 4, you are looking at the older revision 3.');
  });
});

describe('canApproveSuite', () => {
  it('shows Approve to reviewers, admins and owners for a revision that is not yet the approved one', () => {
    for (const role of ['reviewer', 'admin', 'owner'] as const) expect(canApproveSuite(role, suite())).toBe(true);
    expect(canApproveSuite('tester', suite())).toBe(false);
    expect(canApproveSuite('reviewer', suite({ revision: 4 }))).toBe(false);
  });
});

describe('flaggedStepIds', () => {
  it('lists steps whose request is gone', () => {
    expect(flaggedStepIds(suite({ missingSteps: ['b'] }))).toEqual(new Set(['b']));
  });
});
