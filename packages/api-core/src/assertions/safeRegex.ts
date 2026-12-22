/** Longest pattern and input accepted, so a hostile pattern cannot hang a runner. */
export const MAX_PATTERN_LENGTH = 256;
export const MAX_REGEX_INPUT = 16 * 1024;
const MAX_UNBOUNDED = 3;

export type SafeRegex = { ok: true; regex: RegExp } | { ok: false; reason: string };

const TOO_SLOW = 'The pattern could take too long to run. Simplify it.';

/**
 * Scans a pattern without running it. Refuses the shapes that make a backtracking engine slow: a repeated group that
 * contains a repeat, an alternation or another group, lookarounds, back references, and more than three open-ended
 * repeats. This is stricter than needed on purpose: a test that cannot run says "not checked", it never hangs.
 */
function risky(pattern: string): boolean {
  if (/\\[1-9]|\\k</.test(pattern) || /\(\?(?:=|!|<=|<!)/.test(pattern)) return true;
  type Frame = { hasRepeat: boolean; hasAlt: boolean; hasGroup: boolean };
  const stack: Frame[] = [];
  let unbounded = 0;
  let inClass = false;
  const quantifierAt = (i: number): { len: number; open: boolean } | null => {
    const ch = pattern[i];
    if (ch === '*' || ch === '+') return { len: 1, open: true };
    if (ch === '?') return { len: 1, open: false };
    if (ch === '{') {
      const m = /^\{(\d+)(?:(,)(\d*))?\}/.exec(pattern.slice(i));
      if (m) return { len: m[0].length, open: m[2] === ',' && m[3] === '' };
    }
    return null;
  };
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i]!;
    if (ch === '\\') { i += 1; continue; }
    if (inClass) { if (ch === ']') inClass = false; continue; }
    if (ch === '[') { inClass = true; continue; }
    if (ch === '(') {
      const top = stack[stack.length - 1];
      if (top) top.hasGroup = true;
      stack.push({ hasRepeat: false, hasAlt: false, hasGroup: false });
      if (pattern.startsWith('?:', i + 1)) i += 2;
      else if (pattern[i + 1] === '?') return true; // named groups and anything unusual
      continue;
    }
    if (ch === '|') { const top = stack[stack.length - 1]; if (top) top.hasAlt = true; continue; }
    if (ch === ')') {
      const frame = stack.pop();
      const after = quantifierAt(i + 1);
      if (frame && after && (frame.hasRepeat || frame.hasAlt || frame.hasGroup)) return true;
      if (after) {
        if (after.open) unbounded += 1;
        const top = stack[stack.length - 1];
        if (top) top.hasRepeat = true;
        i += after.len;
      }
      continue;
    }
    const q = quantifierAt(i);
    if (q) {
      if (q.open) unbounded += 1;
      const top = stack[stack.length - 1];
      if (top) top.hasRepeat = true;
      i += q.len - 1;
      // a lazy suffix is not another repeat
      if (pattern[i + 1] === '?') i += 1;
    }
  }
  return unbounded > MAX_UNBOUNDED;
}

/** Builds a regular expression only when it passes the guards. Never throws. */
export function safeRegex(pattern: string, flags = ''): SafeRegex {
  if (pattern.length === 0) return { ok: false, reason: 'The pattern is empty.' };
  if (pattern.length > MAX_PATTERN_LENGTH) return { ok: false, reason: `The pattern is longer than ${MAX_PATTERN_LENGTH} characters.` };
  if (risky(pattern)) return { ok: false, reason: TOO_SLOW };
  try {
    return { ok: true, regex: new RegExp(pattern, flags) };
  } catch {
    return { ok: false, reason: 'The pattern is not a valid regular expression.' };
  }
}

/** True when the input is small enough to match. */
export function regexInputOk(input: string): boolean {
  return input.length <= MAX_REGEX_INPUT;
}
