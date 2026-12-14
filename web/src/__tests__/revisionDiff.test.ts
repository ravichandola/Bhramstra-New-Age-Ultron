import { describe, expect, it } from 'vitest';
import type { PublishedSnapshot, SharedTestCaseStep } from '../domain/testCase';
import { computeRevisionDiff } from '../domain/testCaseDiff';

const step = { id: 's1', step: 1, action: 'Click Sign in', expected: 'The dashboard opens' } as SharedTestCaseStep;
const published: PublishedSnapshot = {
  revision: 2,
  title: 'Sign in',
  objective: 'A person signs in',
  preconditions: '',
  steps: [step],
  data_sets: [{ id: 'r1', name: 'Valid', enabled: true, values: { a1: 'x', a2: 'y' } }],
};
const same = { title: 'Sign in', objective: 'A person signs in', preconditions: '', steps: [{ ...step, assertion: null }], dataSets: published.data_sets };

describe('computeRevisionDiff', () => {
  it('reports nothing for the same content', () => {
    expect(computeRevisionDiff(published, same)).toEqual([]);
  });

  it('reports edited text and data rows', () => {
    const diff = computeRevisionDiff(published, {
      ...same,
      objective: 'Another goal',
      preconditions: 'An account exists',
      steps: [{ ...step, action: 'Press Enter', expected: 'An error shows' }],
      dataSets: [{ id: 'r1', name: 'Valid', enabled: true, values: { a1: 'z', a2: 'y' } }],
    });
    expect(diff.map((d) => d.label)).toEqual([
      'Objective changed',
      'Preconditions changed',
      'Action changed on step 1',
      'Expected result changed on step 1',
      'Data row changed',
    ]);
  });
});
