import { afterEach, describe, expect, it, vi } from 'vitest';
import { chromePromptProvider } from '../chromePromptProvider';

const g = globalThis as { LanguageModel?: unknown };
afterEach(() => { delete g.LanguageModel; });

describe('chromePromptProvider', () => {
  it('reports unsupported when the API is missing', async () => {
    expect(await chromePromptProvider.availability()).toBe('unsupported');
  });

  it('maps availability and treats unknown values as unavailable', async () => {
    g.LanguageModel = { availability: async () => 'downloadable' };
    expect(await chromePromptProvider.availability()).toBe('downloadable');
    g.LanguageModel = { availability: async () => 'weird' };
    expect(await chromePromptProvider.availability()).toBe('unavailable');
    g.LanguageModel = { availability: async () => { throw new Error('x'); } };
    expect(await chromePromptProvider.availability()).toBe('unavailable');
  });

  it('constrains output to the schema, parses JSON and always destroys the session', async () => {
    const destroy = vi.fn();
    const prompt = vi.fn(async () => '{"ok":true}');
    const create = vi.fn(async (_options: unknown) => ({ prompt, destroy }));
    g.LanguageModel = { create };
    const schema = { type: 'object' };
    expect(await chromePromptProvider.generateJson({ system: 'sys', prompt: 'hi', schema })).toEqual({ ok: true });
    expect(prompt).toHaveBeenCalledWith('hi', expect.objectContaining({ responseConstraint: schema }));
    expect(create.mock.calls[0]![0]).toMatchObject({ initialPrompts: [{ role: 'system', content: 'sys' }] });
    expect(destroy).toHaveBeenCalledTimes(1);

    prompt.mockResolvedValueOnce('not json');
    await expect(chromePromptProvider.generateJson({ system: 's', prompt: 'p', schema })).rejects.toThrow();
    expect(destroy).toHaveBeenCalledTimes(2);
  });

  it('forwards download progress while preparing', async () => {
    let monitorTarget: EventTarget | undefined;
    g.LanguageModel = { create: async (o: { monitor: (m: EventTarget) => void }) => { monitorTarget = new EventTarget(); o.monitor(monitorTarget); monitorTarget.dispatchEvent(Object.assign(new Event('downloadprogress'), { loaded: 0.5 })); return { destroy() {} }; } };
    const seen: number[] = [];
    await chromePromptProvider.prepare((f) => seen.push(f));
    expect(seen).toEqual([0.5]);
  });
});
