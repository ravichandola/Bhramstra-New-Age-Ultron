// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { RUN_TIMEOUTS } from '../../../src/regression/limits.ts';
import { replayConfig, replayEnvironment } from '../replay.ts';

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

describe('the replay environment', () => {
  it('drops runtime inputs left in the companion shell, and keeps the rest', () => {
    const env = replayEnvironment({ PATH: '/bin', UPLOAD_1: '/home/me/real.pdf', PARAM_2: 'x', UPLOAD_X: 'kept' }, '/tmp/auth.json');
    expect(env).toEqual({ PATH: '/bin', UPLOAD_X: 'kept', AUTH_STATE_PATH: '/tmp/auth.json' });
  });
});
