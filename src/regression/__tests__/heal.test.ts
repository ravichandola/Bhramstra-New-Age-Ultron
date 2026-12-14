import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import type { LocatorPlan } from '../../locators/types';
import { buildPlaywrightSpec } from '../../services/exportService';
import type { ActionItem, RecordingSession } from '../../types/session';
import { HEAL_ANNOTATION, healsOf, parseHeal } from '../heal';

const session = {
  id: 's1', targetId: 't', targetLabel: 'Shop', origin: 'x', baseUrl: 'http://127.0.0.1:9', entryRoute: '/', status: 'stopped',
  collector: 'Stopped', startedAt: 0, stoppedAt: 1, segments: [], gaps: [],
} as RecordingSession;
const plan: LocatorPlan = {
  version: 1, selector: 'testId="save"', selectedId: 'c1', frames: [], documentId: 'd',
  candidates: [
    { id: 'c1', steps: [{ kind: 'testId', value: 'save' }], matchCount: 1, fragile: false, reason: 'Test id' },
    { id: 'c2', steps: [{ kind: 'role', role: 'button', name: 'Save' }], matchCount: 1, fragile: false, reason: 'Role and name' },
    { id: 'c3', steps: [{ kind: 'css', value: 'div > button:nth-child(2)' }], matchCount: 1, fragile: true, reason: 'DOM position' },
  ],
};
const act = (o: Partial<ActionItem>): ActionItem => ({
  id: 'a1', sessionId: 's1', step: 1, kind: 'click', label: 'button "Save"', timestamp: 1,
  selector: '[data-testid="save"]', durationMs: 0, result: 'Clicked', locator: plan, ...o,
});

describe('self-healing in the generated spec', () => {
  it('resolves a regression step through the recorded candidates, skipping position-only CSS', () => {
    const spec = buildPlaywrightSpec(session, [act({})], [], { regression: true });
    expect(spec).toContain('type Locator');
    expect(spec).toContain('const target = await healTarget("a1", [');
    expect(spec).toContain('["c1", "page.getByTestId(\\"save\\")", page.getByTestId("save")],');
    expect(spec).toContain('["c2", "page.getByRole(\\"button\\", { name: \\"Save\\", exact: true })", page.getByRole("button", { name: "Save", exact: true })],');
    expect(spec).not.toContain('"c3"');
    expect(spec).toContain('await target.click()');
  });

  it('leaves plain exports, checks and single-candidate steps alone', () => {
    expect(buildPlaywrightSpec(session, [act({})], [])).not.toContain('healTarget');
    const single = { ...plan, candidates: [plan.candidates[0]!] };
    expect(buildPlaywrightSpec(session, [act({ locator: single })], [], { regression: true })).not.toContain('healTarget');
    expect(buildPlaywrightSpec(session, [act({ kind: 'checkpoint' })], [], { regression: true })).not.toContain('healTarget');
  });

  describe('the emitted helper at run time', () => {
    const spec = buildPlaywrightSpec(session, [act({})], [], { regression: true });
    const start = spec.indexOf('const healTarget = ');
    const source = spec.slice(start, spec.indexOf('\n};\n', start) + 3);
    const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
    const annotations: { type: string; description: string }[] = [];
    const fakeTest = { info: () => ({ annotations }) };
    const healTarget = new Function('test', `${js}\nreturn healTarget;`)(fakeTest) as (id: string, c: [string, string, unknown][]) => Promise<unknown>;
    const locator = (count: number) => ({
      count: async () => count,
      first: () => ({ waitFor: async () => { if (count === 0) throw new Error('timeout'); } }),
    });

    it('keeps the recorded locator when it matches exactly one element', async () => {
      annotations.length = 0;
      const recorded = locator(1);
      expect(await healTarget('a1', [['c1', 's1', recorded], ['c2', 's2', locator(1)]])).toBe(recorded);
      expect(annotations).toEqual([]);
    });

    it('uses the first fallback that matches exactly one element and reports it', async () => {
      annotations.length = 0;
      const good = locator(1);
      expect(await healTarget('a1', [['c1', 's1', locator(0)], ['c2', 's2', locator(2)], ['c3', 's3', good]])).toBe(good);
      expect(annotations).toEqual([{ type: HEAL_ANNOTATION, description: JSON.stringify({ actionId: 'a1', candidateId: 'c3', selector: 's3' }) }]);
      expect(parseHeal(annotations[0]!.description)).toEqual({ actionId: 'a1', candidateId: 'c3', selector: 's3' });
    });

    it('never uses a candidate that matches none or several elements', async () => {
      annotations.length = 0;
      const recorded = locator(3);
      expect(await healTarget('a1', [['c1', 's1', recorded], ['c2', 's2', locator(0)], ['c3', 's3', locator(2)]])).toBe(recorded);
      expect(annotations).toEqual([]);
    });
  });
});

describe('healsOf', () => {
  it('keeps the first heal per action and drops anything malformed', () => {
    const d = (o: unknown) => ({ type: HEAL_ANNOTATION, description: JSON.stringify(o) });
    expect(healsOf([
      d({ actionId: 'a', candidateId: 'c2', selector: 'x', stepTitle: 'Step 1' }),
      d({ actionId: 'a', candidateId: 'c3', selector: 'y' }),
      d({ actionId: 'b', candidateId: 'c1' }),
      { type: 'other', description: JSON.stringify({ actionId: 'z', candidateId: 'c', selector: 's' }) },
      { type: HEAL_ANNOTATION, description: '{' },
    ])).toEqual([{ actionId: 'a', candidateId: 'c2', selector: 'x', stepTitle: 'Step 1' }]);
    expect(healsOf(undefined)).toEqual([]);
  });
});
