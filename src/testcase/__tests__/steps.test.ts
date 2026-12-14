import { describe, expect, it } from 'vitest';
import { deleteStep, duplicateStep, moveStep } from '../steps';
import type { TestCaseStep } from '../types';

const mk = (id: string, step: number): TestCaseStep => ({
  id, actionId: `a-${id}`, step, action: `Do ${id}`, expected: '', assertion: null, assertValue: '', target: '',
  observed: '', validation: 'observed', included: true, edited: false,
});
const list = () => [mk('a', 1), mk('b', 2), mk('c', 3)];
const ids = (steps: TestCaseStep[]) => steps.map((s) => `${s.step}:${s.id}`);

describe('moveStep', () => {
  it('moves a step and renumbers every step', () => {
    expect(ids(moveStep(list(), 'c', 0))).toEqual(['1:c', '2:a', '3:b']);
    expect(ids(moveStep(list(), 'a', 1))).toEqual(['1:b', '2:a', '3:c']);
  });

  it('clamps the target index to the list', () => {
    expect(ids(moveStep(list(), 'a', 99))).toEqual(['1:b', '2:c', '3:a']);
    expect(ids(moveStep(list(), 'c', -4))).toEqual(['1:c', '2:a', '3:b']);
  });

  it('leaves the list alone for an unknown step and never mutates its input', () => {
    const input = list();
    expect(ids(moveStep(input, 'zz', 0))).toEqual(['1:a', '2:b', '3:c']);
    moveStep(input, 'c', 0);
    expect(ids(input)).toEqual(['1:a', '2:b', '3:c']);
  });
});

describe('duplicateStep', () => {
  it('inserts an edited copy right after the step, replaying the same action', () => {
    const next = duplicateStep(list(), 'b', 'b2');
    expect(ids(next)).toEqual(['1:a', '2:b', '3:b2', '4:c']);
    expect(next[2]).toMatchObject({ actionId: 'a-b', action: 'Do b', edited: true });
    expect(next[1]!.edited).toBe(false);
  });

  it('ignores an unknown step', () => {
    expect(ids(duplicateStep(list(), 'zz', 'x'))).toEqual(['1:a', '2:b', '3:c']);
  });
});

describe('deleteStep', () => {
  it('removes the step and renumbers the rest', () => {
    expect(ids(deleteStep(list(), 'a'))).toEqual(['1:b', '2:c']);
    expect(ids(deleteStep(list(), 'zz'))).toEqual(['1:a', '2:b', '3:c']);
  });
});
