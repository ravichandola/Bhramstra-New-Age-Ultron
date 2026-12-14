import { describe, expect, it } from 'vitest';
import { buildSuiteRequest } from '../../regression/runModel';
import { parseStepDetails } from '../../regression/stepDetail';
import type { Suite } from '../../regression/types';
import { hasApprovedRevision, resolveApprovedTestCase } from '../published';
import type { TestCase, TestCaseRecording } from '../types';

const recording: TestCaseRecording = {
  session: {
    id: 's1',
    targetId: 't1',
    targetLabel: 'Acme',
    origin: 'https://app.acme.test',
    entryRoute: '/cart',
    status: 'stopped',
    collector: 'Stopped',
    startedAt: 1000,
    stoppedAt: 2000,
    segments: [],
    gaps: [],
  },
  actions: [
    { id: 'a1', sessionId: 's1', step: 1, kind: 'click', label: 'Checkout', result: 'Navigated', timestamp: 1100, durationMs: 50, selector: '#checkout' },
  ],
  checkpoints: [],
};

const baseApproved: TestCase = {
  id: 'tc-1',
  sessionId: 's1',
  title: 'Approved checkout',
  objective: 'Verify checkout',
  preconditions: '',
  steps: [
    { id: 'st-1', step: 1, action: 'Click Checkout', expected: 'Order page opens', actionId: 'a1', assertion: null, assertValue: '', target: '#checkout', observed: '', validation: 'observed', included: true, edited: false },
  ],
  status: 'approved',
  generatedAt: 1000,
  revision: 1,
  recording,
};

describe('published revision resolution and step evidence', () => {
  it('resolves legacy approved cases without publishedSnapshot', () => {
    expect(hasApprovedRevision(baseApproved)).toBe(true);
    const resolved = resolveApprovedTestCase(baseApproved);
    expect(resolved?.title).toBe('Approved checkout');
    expect(resolved?.revision).toBe(1);
  });

  it('resolves publishedSnapshot when a newer draft revision is being edited', () => {
    const editing: TestCase = {
      ...baseApproved,
      status: 'draft',
      revision: 2,
      title: 'WIP draft title',
      steps: [],
      publishedSnapshot: {
        revision: 1,
        title: 'Approved checkout',
        steps: baseApproved.steps,
        recording,
      },
    };
    expect(hasApprovedRevision(editing)).toBe(true);
    const resolved = resolveApprovedTestCase(editing);
    expect(resolved?.status).toBe('approved');
    expect(resolved?.title).toBe('Approved checkout');
    expect(resolved?.revision).toBe(1);
    expect(resolved?.steps).toHaveLength(1);

    const suite: Suite = {
      id: 'suite-1',
      name: 'Smoke',
      baseUrl: 'https://app.acme.test',
      createdAt: 1000,
      items: [{ testCaseId: 'tc-1', order: 0, mode: 'isolated', enabled: true }],
    };
    const req = buildSuiteRequest(suite, [editing]);
    expect(req.ok).toBe(true);
    if (req.ok) {
      expect(req.request.items).toHaveLength(1);
      expect(req.request.items[0]!.testCase.title).toBe('Approved checkout');
    }
  });

  it('returns null for a never-approved draft', () => {
    const draft: TestCase = { ...baseApproved, status: 'draft', publishedSnapshot: undefined };
    expect(hasApprovedRevision(draft)).toBe(false);
    expect(resolveApprovedTestCase(draft)).toBeNull();
  });

  it('parses step details with stepId and remains compatible with legacy reports', () => {
    const modern = parseStepDetails(JSON.stringify([
      { title: 'Step 1: Click Checkout', stepId: 'st-1', dataRowId: 'row-1', type: 'action', action: 'Click Checkout' },
    ]));
    expect(modern).toEqual([
      { title: 'Step 1: Click Checkout', stepId: 'st-1', dataRowId: 'row-1', type: 'action', action: 'Click Checkout' },
    ]);

    const legacy = parseStepDetails(JSON.stringify([
      { title: 'Step 1: Click Checkout', type: 'action', action: 'Click Checkout' },
    ]));
    expect(legacy).toEqual([
      { title: 'Step 1: Click Checkout', type: 'action', action: 'Click Checkout' },
    ]);
  });
});
