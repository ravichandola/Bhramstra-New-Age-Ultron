import { describe, expect, it } from 'vitest';
import { exportPlaywrightSpec } from '../playwright';

const recording: any = { allowedOrigin: 'https://x.test', entryRoute: '/' };
const revision = (): any => ({
  title: 'T',
  parameters: {},
  steps: [
    { description: 'Click ambiguous', actionIds: ['a1'], checkpointIds: [] },
    { description: 'Click missing', actionIds: ['a2'], checkpointIds: [] },
    { description: 'Click fine', actionIds: ['a3'], checkpointIds: [] },
  ],
});
const action = (id: string, unique: boolean | null, ambiguous = false): any => ({
  actionId: id,
  kind: 'click',
  target: unique === null ? undefined : { ambiguous, candidates: [{ strategy: 'testId', value: id, unique }] },
});

describe('exportPlaywrightSpec warnings', () => {
  const result = exportPlaywrightSpec(recording, revision(), [action('a1', false), action('a2', null), action('a3', true)], []);

  it('does not block export', () => {
    expect(result.ok).toBe(true);
    expect(result.warnings).toHaveLength(2);
  });

  it('marks ambiguous steps with .first(), a comment and a title marker', () => {
    expect(result.code).toContain('test.step("⚠ Click ambiguous"');
    expect(result.code).toContain('// WARNING: locator matched multiple elements');
    expect(result.code).toContain('getByTestId("a1").first().click()');
  });

  it('marks steps with no locator and skips the action', () => {
    expect(result.code).toContain('test.step("⚠ Click missing"');
    expect(result.code).toContain('// WARNING: no locator recorded for action a2');
  });

  it('leaves clean steps unmarked', () => {
    expect(result.code).toContain('test.step("Click fine"');
    expect(result.code).toContain('getByTestId("a3").click()');
  });
});
