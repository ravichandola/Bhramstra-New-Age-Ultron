/** Longest pattern and input accepted, so a hostile pattern cannot hang a runner. */
export const MAX_PATTERN_LENGTH = 256;
export const MAX_REGEX_INPUT = 64 * 1024;

// A group that repeats something that itself repeats, such as (a+)+ or (.*)*, is the classic catastrophic shape.
const nestedQuantifier = /\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)\s*(?:[+*]|\{\d+,?\d*\})/;
const backReference = /\\[1-9]/;

export type SafeRegex = { ok: true; regex: RegExp } | { ok: false; reason: string };

/** Builds a regular expression only when it passes the guards. Never throws. */
export function safeRegex(pattern: string, flags = ''): SafeRegex {
  if (pattern.length === 0) return { ok: false, reason: 'The pattern is empty.' };
  if (pattern.length > MAX_PATTERN_LENGTH) return { ok: false, reason: `The pattern is longer than ${MAX_PATTERN_LENGTH} characters.` };
  if (nestedQuantifier.test(pattern) || backReference.test(pattern)) {
    return { ok: false, reason: 'The pattern could take too long to run. Simplify it.' };
  }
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
