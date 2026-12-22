// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { RUN_TIMEOUTS } from '../../../src/regression/limits.ts';
import { replayConfig } from '../replay.ts';

const useOf = (config: string) => JSON.parse(config.match(/use: (\{.*\}) \}\);$/)![1]!) as Record<string, unknown>;

describe('the replay Playwright config', () => {
  it('gives each action and navigation the suite run limits, so a missing element fails on its own step', () => {
    const use = useOf(replayConfig(60_000, true));
    expect(use).toMatchObject({ actionTimeout: RUN_TIMEOUTS.action, navigationTimeout: RUN_TIMEOUTS.navigation, headless: true });
  });

  it('keeps the whole test budget and the headed choice', () => {
    const config = replayConfig(90_000, false);
    expect(config).toContain('timeout: 90000');
    expect(config).toContain('retries: 0');
    expect(useOf(config)).toMatchObject({ headless: false });
  });

  it('fails an action well before the smallest test budget runs out', () => {
    expect(RUN_TIMEOUTS.action).toBeLessThan(60_000 / 2);
  });
});
