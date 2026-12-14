// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildPlaywrightConfig } from '../suite/playwrightConfig';
import { validateSuiteRunRequest } from '../suite/validate';

describe('how many tests of a run go at once', () => {
  it('runs one after another unless asked for more', () => {
    const config = buildPlaywrightConfig({ outputDir: '/tmp/out', headless: true });
    expect(config).toContain('workers: 1,');
    expect(config).toContain('fullyParallel: false,');
  });

  it('runs side by side when asked', () => {
    const config = buildPlaywrightConfig({ outputDir: '/tmp/out', headless: true, workers: 4 });
    expect(config).toContain('workers: 4,');
    expect(config).toContain('fullyParallel: true,');
  });

  it('refuses a number of workers outside 1 to 8', () => {
    for (const workers of [0, 9, 1.5, '4']) {
      expect(validateSuiteRunRequest({ suiteId: 's1', items: [], workers })).toEqual({ ok: false, error: 'workers must be a whole number from 1 to 8.' });
    }
  });
});
