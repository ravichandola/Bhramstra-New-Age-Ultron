import { describe, expect, it } from 'vitest';
import { buildPlaywrightSpec } from '../exportService';

const session: any = { id: 's', origin: 'x.test', targetLabel: 'T', entryRoute: '/' };
const plan = (steps: any[], frames: string[] = []): any => ({
  version: 1, selector: '', selectedId: 'c0', frames, documentId: 'd',
  candidates: [{ id: 'c0', steps, matchCount: 1, fragile: false, reason: '' }],
});
const click = (step: number, t: number): any => ({
  id: `a${step}`, sessionId: 's', step, kind: 'click', label: `Click ${step}`, timestamp: t,
  selector: '#x', durationMs: 0, result: 'Clicked', locator: plan([{ kind: 'testId', value: `btn${step}` }]),
});
const cp = (id: string, kind: string, createdAt: number, extra: any = {}): any => ({
  id, sessionId: 's', kind, selector: '#legacy', expectedValue: 'x', actualValue: 'x', status: 'pass', createdAt, ...extra,
});
const cpAction = (step: number, c: any): any => ({
  id: `cpa${step}`, sessionId: 's', step, kind: 'checkpoint', label: 'cp', timestamp: c.createdAt,
  selector: c.selector, durationMs: 0, result: 'Passed',
});

describe('checkpoint export', () => {
  it('places each checkpoint at its point in the journey, not at the end', () => {
    const mid = cp('c1', 'url_matches', 150, { expectedValue: '/cart' });
    const out = buildPlaywrightSpec(session, [click(1, 100), cpAction(2, mid), click(3, 200)], [mid]);
    const url = out.indexOf('toHaveURL');
    expect(url).toBeGreaterThan(out.indexOf('btn1'));
    expect(url).toBeLessThan(out.indexOf('btn3'));
    expect(out.match(/toHaveURL/g)).toHaveLength(1);
  });

  it('does not emit a bogus toBeVisible for URL or text checkpoints', () => {
    const url = cp('c1', 'url_matches', 150, { expectedValue: '/cart' });
    const text = cp('c2', 'text_equals', 160, { expectedValue: 'Total: $5', locator: plan([{ kind: 'testId', value: 'total' }]) });
    const out = buildPlaywrightSpec(session, [cpAction(1, url), cpAction(2, text)], [url, text]);
    expect(out).not.toContain('toBeVisible');
    expect(out).toContain('page.getByTestId("total")).toHaveText("Total: $5")');
  });

  it('uses the checkpoint\'s own stable locator and frame, not the legacy selector', () => {
    const c = cp('c1', 'visible', 150, { locator: plan([{ kind: 'role', role: 'alert', name: 'Saved' }], ['iframe#pay']) });
    const out = buildPlaywrightSpec(session, [cpAction(1, c)], [c]);
    expect(out).toContain('page.frameLocator("iframe#pay").getByRole("alert", { name: "Saved", exact: true })');
    expect(out).not.toContain('#legacy');
  });

  it('escapes URL checkpoints so ?, . and + are literal', () => {
    const c = cp('c1', 'url_matches', 150, { expectedValue: '/search?q=a.b+c' });
    const out = buildPlaywrightSpec(session, [cpAction(1, c)], [c]);
    expect(out).toContain('new RegExp("/search\\\\?q=a\\\\.b\\\\+c")');
  });

  it('fails on unknown kinds and flags recorded failures instead of silently asserting visibility', () => {
    const odd = cp('c1', 'bogus_kind', 150);
    const failed = cp('c2', 'visible', 160, { status: 'fail', actualValue: 'Element hidden' });
    const out = buildPlaywrightSpec(session, [cpAction(1, odd), cpAction(2, failed)], [odd, failed]);
    expect(out).toContain('throw new Error("Unsupported check: this spec has a checkpoint of kind \\"bogus_kind\\"');
    expect(out).not.toContain('// UNSUPPORTED');
    expect(out).toContain('FAILED when recorded (Element hidden)');
  });

  it('still exports checkpoints that have no timeline action, as labelled steps at the end', () => {
    const c = cp('c1', 'visible', 150);
    const out = buildPlaywrightSpec(session, [click(1, 100)], [c]);
    expect(out).toContain('test.step("Checkpoint: visible x"');
  });
});

describe('enabled / hidden / text contains checkpoints', () => {
  const loc = plan([{ kind: 'testId', value: 'pay' }]);
  const out = (kind: string, extra: any = {}) => {
    const c = cp('c1', kind, 150, { locator: loc, ...extra });
    return buildPlaywrightSpec(session, [cpAction(1, c)], [c]);
  };

  it('exports real assertions for each new kind', () => {
    expect(out('enabled')).toContain('await expect(page.getByTestId("pay")).toBeEnabled();');
    expect(out('hidden')).toContain('await expect(page.getByTestId("pay")).toBeHidden();');
    expect(out('hidden')).toContain('.not.toHaveCount(0);');
    expect(out('text_contains', { expectedValue: 'Order #' })).toContain('await expect(page.getByTestId("pay")).toContainText("Order #");');
  });

  it('never falls back to the unsupported-kind comment or a stray visibility check', () => {
    for (const kind of ['enabled', 'hidden', 'text_contains']) {
      const spec = out(kind);
      expect(spec).not.toContain('UNSUPPORTED');
      expect(spec).not.toContain('toBeVisible');
    }
  });

  it('hidden requires existence by default and for requireExists:true, so a stale locator fails', () => {
    for (const extra of [{}, { requireExists: true }]) {
      const spec = out('hidden', extra);
      expect(spec.indexOf('not.toHaveCount(0)')).toBeGreaterThan(-1);
      expect(spec.indexOf('not.toHaveCount(0)')).toBeLessThan(spec.indexOf('toBeHidden'));
    }
  });

  it('requireExists:false drops the existence assertion and says why in a warning', () => {
    const spec = out('hidden', { requireExists: false });
    expect(spec).not.toContain('toHaveCount');
    expect(spec).toContain('// WARNING: also passes when the element is removed');
    expect(spec).toContain('toBeHidden()');
  });
});
