import { describe, expect, it } from 'vitest';
import { describeSignals, effectiveConfidence, unsureActions } from '../clickReview';

const unsure = { inferred: { confidence: 'unsure' as const, signals: [] } };
const seen = { appeared: [], disappeared: [], urlChangedTo: '/next' };

describe('effectiveConfidence', () => {
  it('treats a step with no field as fully confident', () => expect(effectiveConfidence({})).toBe('likely'));
  it('keeps a likely step likely', () => expect(effectiveConfidence({ inferred: { confidence: 'likely', signals: ['row'] } })).toBe('likely'));
  it('keeps an unsure step unsure with no outcome or an empty one', () => {
    expect(effectiveConfidence(unsure)).toBe('unsure');
    expect(effectiveConfidence({ ...unsure, outcome: { appeared: [], disappeared: [] } })).toBe('unsure');
  });
  it.each([
    ['a new address', seen],
    ['a new title', { appeared: [], disappeared: [], titleChangedTo: 'Done' }],
    ['something appearing', { appeared: [{ role: 'dialog', text: 'Hi', selector: '#d' }], disappeared: [] }],
    ['something going away', { appeared: [], disappeared: [{ role: 'dialog', text: 'Hi', selector: '#d' }] }],
    ['a count', { appeared: [], disappeared: [], countChanged: [{ text: 'Rows', selector: '#r', from: 1, to: 2 }] }],
  ])('makes an unsure step likely after %s', (_n, outcome) => {
    expect(effectiveConfidence({ ...unsure, outcome } as never)).toBe('likely');
  });
});

describe('unsureActions and describeSignals', () => {
  it('lists only the steps still unsure', () => {
    const list = [{ id: 1 }, { id: 2, ...unsure }, { id: 3, ...unsure, outcome: seen }];
    expect(unsureActions(list as never).map((a) => (a as unknown as { id: number }).id)).toEqual([2]);
  });
  it('says why in words', () => {
    expect(describeSignals(['pointer', 'row'])).toBe('Recorded because it shows a pointer cursor, it is a row.');
    expect(describeSignals([])).toContain('text clicked');
  });
});
