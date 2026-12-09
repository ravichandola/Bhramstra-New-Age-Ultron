import { describe, expect, it } from 'vitest';
import { parseModelJson } from '../chromePromptProvider';

describe('parseModelJson', () => {
  it('reads plain JSON, fenced JSON and JSON with a sentence around it', () => {
    expect(parseModelJson('{"a":1}')).toEqual({ a: 1 });
    expect(parseModelJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseModelJson('Sure! Here you go: {"a":1} Hope that helps')).toEqual({ a: 1 });
  });
  it('fails clearly when there is no object', () => {
    expect(() => parseModelJson('no json here')).toThrow(/did not return JSON/);
  });
});
