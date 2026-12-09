import { describe, expect, it } from 'vitest';
import {
  SLOW_LAYOUT_SHIFT_DELTA,
  SLOW_LOAD_FLOOR_MS,
  evaluateThrottleRun,
  type LoadSample,
  type ThrottleRun,
} from '../checks/throttleEvaluator';

const sample = (over: Partial<LoadSample> = {}): LoadSample => ({
  loadMs: 500,
  probe: { textLength: 1000, interactiveCount: 10, errorUiCount: 0, busyCount: 0 },
  cls: 0,
  ...over,
});
const run = (over: Partial<ThrottleRun> = {}): ThrottleRun => ({
  profile: 'slow_4g',
  baseline: sample(),
  throttled: sample({ loadMs: 3000 }),
  ...over,
});
const evaluate = (r: ThrottleRun) =>
  evaluateThrottleRun({ pageId: 'p1', pageUrl: 'http://127.0.0.1:1/page?token=abc', run: r, failSeverity: 'medium' });

describe('evaluateThrottleRun', () => {
  it('passes a page that is slower but keeps its content and stays steady', () => {
    const r = evaluate(run());
    expect(r.outcomes).toHaveLength(1);
    expect(r.outcomes[0]).toMatchObject({ status: 'PASS', ruleId: 'slow-ok', checkType: 'Throttling' });
    expect(r.outcomes[0]!.evidence.observed).toContain('3.0s');
    expect(r.outcomes[0]!.severity).toBeUndefined();
  });

  it('fails slow-load only when over both the ratio and the absolute floor, and names the slowest request', () => {
    const r = evaluate(
      run({
        throttled: sample({ loadMs: 9500 }),
        slowest: { url: 'http://127.0.0.1:1/assets/hero.jpg?sig=secret', bytes: 2_097_152 },
      })
    );
    expect(r.outcomes).toHaveLength(1);
    expect(r.outcomes[0]).toMatchObject({ status: 'FAIL', ruleId: 'slow-load', category: 'SLOW_NETWORK', severity: 'medium' });
    const observed = r.outcomes[0]!.evidence.observed;
    expect(observed).toContain('9.5s');
    expect(observed).toContain('possible problem');
    expect(observed).toContain('/assets/hero.jpg');
    expect(observed).toContain('2048 KB');
    expect(observed).not.toContain('secret');
  });

  it('shows times under a second in milliseconds', () => {
    const r = evaluate(run({ baseline: sample({ loadMs: 40 }), throttled: sample({ loadMs: 9000 }) }));
    expect(r.outcomes[0]!.evidence.observed).toContain('(40 ms normally)');
  });

  it('says so when the slowest request had not finished, and omits a size it does not know', () => {
    const unfinished = evaluate(run({ throttled: sample({ loadMs: 12_000 }), slowest: { url: 'http://127.0.0.1:1/assets/app.js', unfinished: true } }));
    expect(unfinished.outcomes[0]!.evidence.observed).toContain('slowest: /assets/app.js (still loading)');
    const noSize = evaluate(run({ throttled: sample({ loadMs: 12_000 }), slowest: { url: 'http://127.0.0.1:1/assets/app.js' } }));
    expect(noSize.outcomes[0]!.evidence.observed).toContain('slowest: /assets/app.js');
    expect(noSize.outcomes[0]!.evidence.observed).not.toContain('KB');
  });

  it('does not fail slow-load when the baseline is slow too, or below the floor', () => {
    expect(evaluate(run({ baseline: sample({ loadMs: 4000 }), throttled: sample({ loadMs: 9000 }) })).outcomes[0]!.ruleId).toBe('slow-ok');
    expect(evaluate(run({ throttled: sample({ loadMs: SLOW_LOAD_FLOOR_MS }) })).outcomes[0]!.ruleId).toBe('slow-ok');
  });

  it('fails slow-stuck when most content is missing, and high when almost all of it is', () => {
    const half = evaluate(run({ throttled: sample({ probe: { textLength: 400, interactiveCount: 3, errorUiCount: 0, busyCount: 0 } }) }));
    expect(half.outcomes[0]).toMatchObject({ status: 'FAIL', ruleId: 'slow-stuck', severity: 'medium' });
    expect(half.outcomes[0]!.evidence.observed).toContain('60%');
    const blank = evaluate(run({ throttled: sample({ probe: { textLength: 20, interactiveCount: 0, errorUiCount: 0, busyCount: 0 } }) }));
    expect(blank.outcomes[0]).toMatchObject({ ruleId: 'slow-stuck', severity: 'high' });
  });

  it('fails slow-stuck when a loading indicator never goes away', () => {
    const r = evaluate(run({ throttled: sample({ probe: { textLength: 1000, interactiveCount: 10, errorUiCount: 0, busyCount: 2 } }) }));
    expect(r.outcomes[0]).toMatchObject({ status: 'FAIL', ruleId: 'slow-stuck' });
    expect(r.outcomes[0]!.evidence.observed).toContain('loading indicator');
  });

  it('ignores a loading indicator that is also there normally, and tiny baselines for content loss', () => {
    const busy = { textLength: 1000, interactiveCount: 10, errorUiCount: 0, busyCount: 1 };
    expect(evaluate(run({ baseline: sample({ probe: busy }), throttled: sample({ probe: busy }) })).outcomes[0]!.ruleId).toBe('slow-ok');
    const tiny = { textLength: 100, interactiveCount: 1, errorUiCount: 0, busyCount: 0 };
    expect(evaluate(run({ baseline: sample({ probe: tiny }), throttled: sample({ probe: { ...tiny, textLength: 0 } }) })).outcomes[0]!.ruleId).toBe('slow-ok');
  });

  it('fails slow-layout-shift when throttling adds enough shift and names the element', () => {
    const r = evaluate(run({ throttled: sample({ cls: 0.25, shiftTarget: 'div#banner' }) }));
    expect(r.outcomes[0]).toMatchObject({ status: 'FAIL', ruleId: 'slow-layout-shift', target: 'div#banner' });
    expect(r.outcomes[0]!.evidence.observed).toContain('0.25');
    expect(evaluate(run({ throttled: sample({ cls: SLOW_LAYOUT_SHIFT_DELTA - 0.01 }) })).outcomes[0]!.ruleId).toBe('slow-ok');
  });

  it('skips layout shift when either load did not measure it', () => {
    expect(evaluate(run({ baseline: sample({ cls: undefined }), throttled: sample({ cls: 0.9 }) })).outcomes[0]!.ruleId).toBe('slow-ok');
  });

  it('can report several problems for one page with distinct ids', () => {
    const r = evaluate(
      run({
        throttled: sample({ loadMs: 12000, cls: 0.5, probe: { textLength: 0, interactiveCount: 0, errorUiCount: 0, busyCount: 0 } }),
      })
    );
    expect(r.outcomes.map((o) => o.ruleId).sort()).toEqual(['slow-layout-shift', 'slow-load', 'slow-stuck']);
    expect(new Set(r.outcomes.map((o) => o.id)).size).toBe(3);
  });

  it('fails slow-load when the slow load never finished within the full limit, and names what it was waiting on', () => {
    const r = evaluate(
      run({ throttled: null, throttledTimeout: { afterMs: 15_000, slowest: { url: 'http://127.0.0.1:1/assets/app.js?x=1', unfinished: true } } })
    );
    expect(r.coverageEvents).toEqual([]);
    expect(r.outcomes).toHaveLength(1);
    expect(r.outcomes[0]).toMatchObject({ status: 'FAIL', ruleId: 'slow-load', category: 'SLOW_NETWORK', severity: 'medium' });
    const observed = r.outcomes[0]!.evidence.observed ?? '';
    expect(observed).toContain('was still loading after 15.0s');
    expect(observed).toContain('(500 ms normally)');
    expect(observed).toContain('waiting on /assets/app.js');
    expect(observed).not.toContain('x=1');
    expect(observed.length).toBeLessThanOrEqual(140);
  });

  it('still skips a timeout when the normal load was nearly as slow', () => {
    const r = evaluate(run({ baseline: sample({ loadMs: 6000 }), throttled: null, throttledTimeout: { afterMs: 15_000 } }));
    expect(r.outcomes).toEqual([]);
    expect(r.coverageEvents[0]).toMatchObject({ code: 'throttling_skipped' });
  });

  it('reports a coverage gap, not a result, when the page could not be inspected under throttling', () => {
    const r = evaluate(run({ throttled: null }));
    expect(r.outcomes).toEqual([]);
    expect(r.coverageEvents[0]).toMatchObject({ code: 'throttling_skipped', pageId: 'p1' });
    expect(r.coverageEvents[0]!.target).not.toContain('token');
  });
});
