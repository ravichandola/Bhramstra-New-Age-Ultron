import { describe, expect, it, vi } from 'vitest';
import { applyAiLabels, fingerprint, labelSteps, LABEL_BATCH_SIZE, type LabelableAction } from '../stepLabeler';
import type { AiProvider } from '../types';

const action = (step: number, over: Partial<LabelableAction> = {}): LabelableAction => ({
  id: `a${step}`, step, kind: 'click', label: `Click on "Btn ${step}" button`, elementType: 'button', ...over,
});

function fakeProvider(reply: (prompt: string) => unknown): AiProvider & { generateJson: ReturnType<typeof vi.fn> } {
  return {
    availability: async () => 'available',
    prepare: async () => {},
    generateJson: vi.fn(async ({ prompt }: { prompt: string }) => reply(prompt)),
  };
}
const echo = (prompt: string) => ({
  labels: [...prompt.matchAll(/n=(\d+):/g)].map((m) => ({ n: Number(m[1]), label: `Do step ${m[1]}` })),
});

describe('labelSteps', () => {
  it('labels click/input/hover steps and skips navigation and checkpoints', async () => {
    const provider = fakeProvider(echo);
    const result = await labelSteps({ provider, actions: [action(1), action(2, { kind: 'navigation' }), action(3, { kind: 'checkpoint' })] });
    expect(Object.keys(result)).toEqual(['a1']);
    expect(result.a1?.label).toBe('Do step 1');
  });

  it('never sends typed values to the model', async () => {
    const provider = fakeProvider(echo);
    await labelSteps({ provider, actions: [action(1, { kind: 'input', label: 'Enter "hunter2" in "Password" text box', inputValue: 'hunter2' })] });
    const { prompt, system } = provider.generateJson.mock.calls[0]![0];
    expect(prompt).not.toContain('hunter2');
    expect(prompt).toContain('<value>');
    expect(system).toBeTruthy();
  });

  it('splits work into batches', async () => {
    const provider = fakeProvider(echo);
    const actions = Array.from({ length: LABEL_BATCH_SIZE + 1 }, (_, i) => action(i + 1));
    const progress: Array<[number, number]> = [];
    const result = await labelSteps({ provider, actions, onProgress: (d, t) => progress.push([d, t]) });
    expect(provider.generateJson).toHaveBeenCalledTimes(2);
    expect(Object.keys(result)).toHaveLength(LABEL_BATCH_SIZE + 1);
    expect(progress).toEqual([[1, 2], [2, 2]]);
  });

  it('does not re-send steps whose cached suggestion still matches', async () => {
    const provider = fakeProvider(echo);
    const a = action(1);
    const cache = { a1: { hash: fingerprint(a), label: 'Cached' } };
    await labelSteps({ provider, actions: [a, action(2)], cache });
    expect(provider.generateJson.mock.calls[0]![0].prompt).not.toContain('n=1:');
    expect(provider.generateJson.mock.calls[0]![0].prompt).toContain('n=2:');
  });

  it('drops malformed, unknown, empty and overlong suggestions', async () => {
    const provider = fakeProvider(() => ({
      labels: [{ n: 1, label: '  "Click the Save button."  ' }, { n: 2, label: '' }, { n: 99, label: 'Ghost' }, { n: 3, label: 'x'.repeat(200) }, { n: 4 }, null],
    }));
    const result = await labelSteps({ provider, actions: [1, 2, 3, 4].map((n) => action(n)) });
    expect(Object.fromEntries(Object.entries(result).map(([k, v]) => [k, v.label]))).toEqual({ a1: 'Click the Save button' });
  });

  it('survives one failed batch but throws when every batch fails', async () => {
    let calls = 0;
    const partial = fakeProvider((p) => { calls += 1; if (calls === 1) throw new Error('boom'); return echo(p); });
    const actions = Array.from({ length: LABEL_BATCH_SIZE + 1 }, (_, i) => action(i + 1));
    expect(Object.keys(await labelSteps({ provider: partial, actions }))).toEqual(['a13']);
    const broken = fakeProvider(() => { throw new Error('boom'); });
    await expect(labelSteps({ provider: broken, actions: [action(1)] })).rejects.toThrow('boom');
  });
});

describe('applyAiLabels', () => {
  it('overlays labels only while the step is unchanged', () => {
    const a = action(1);
    const labels = { a1: { hash: fingerprint(a), label: 'Save the form' } };
    expect(applyAiLabels([a], labels)[0]?.aiLabel).toBe('Save the form');
    expect(applyAiLabels([{ ...a, label: 'Click on "Other" button' }], labels)[0]?.aiLabel).toBeUndefined();
  });
});
