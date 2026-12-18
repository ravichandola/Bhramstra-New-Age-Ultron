import { describe, expect, it } from 'vitest';
import { isUnsafePattern } from '../safePattern';
import { rt } from './fixtures';

const UNSAFE = ['(a+)+', '^(a+)+$', '(\\w+\\s?)+$', '((a+)b)*', '(a*)*', '(x{2,})+'];
const SAFE = ['^(Paid|Due)$', '(\\d{3})+', '(?:INV-)?\\d+', '[a-z]+', '^\\(a+\\)+$', '([+*])x'];

describe('isUnsafePattern', () => {
  it.each(UNSAFE)('refuses %s', (p) => expect(isUnsafePattern(p)).toBe(true));
  it.each(SAFE)('accepts %s', (p) => expect(isUnsafePattern(p)).toBe(false));
  it('the copy inside the runtime refuses and accepts the same patterns', () => {
    document.body.innerHTML = '<table id="t"><thead><tr><th>A</th></tr></thead><tbody><tr><td>aaaa</td></tr></tbody></table>';
    const root = document.getElementById('t') as Element;
    const refused = (p: string) => rt.run(root, { version: 1, source: 'native', columns: [{ name: 'A' }], scope: 'all', check: { type: 'column', column: { name: 'A' }, quantifier: 'every', match: { op: 'matches', pattern: p } } }).message.includes('pattern not allowed');
    for (const p of [...UNSAFE, ...SAFE]) expect(refused(p)).toBe(isUnsafePattern(p));
  });
});
