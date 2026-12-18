/**
 * A pattern with a quantified group that itself holds a quantifier, such as `(a+)+` or `(\\w+\\s?)*`, can take
 * exponential time on a cell that almost matches. Such patterns are refused when a check is saved and again when it
 * runs. The same function is written out inside `tableRuntime()` (that function is copied into generated tests and
 * cannot import); `safePattern.test.ts` keeps the two in step.
 */
export function isUnsafePattern(pattern: string): boolean {
  let s = pattern.replace(/\\./g, 'x').replace(/\[[^\]]*\]/g, 'x');
  const quantifier = /[+*]|\{\d+,\d*\}/;
  for (let i = 0; i < 100; i++) {
    const m = /\(([^()]*)\)([+*]|\{\d+,\d*\})?/.exec(s);
    if (!m) break;
    const holds = quantifier.test(m[1]!) || m[1]!.indexOf('\u0001') >= 0;
    if (holds && m[2]) return true;
    s = s.slice(0, m.index) + (holds || m[2] ? '\u0001' : 'x') + s.slice(m.index + m[0].length);
  }
  return false;
}
