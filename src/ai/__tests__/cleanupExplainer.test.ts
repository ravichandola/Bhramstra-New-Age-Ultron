import { describe, expect, it, vi } from 'vitest';
import { explainCleanup } from '../cleanupExplainer';
import type { AiProvider } from '../types';

const provider = (reply: unknown): AiProvider & { generateJson: ReturnType<typeof vi.fn> } => ({
  availability: async () => 'available', prepare: async () => {}, generateJson: vi.fn(async () => reply),
});
const items = [
  { id: 'overwritten_input:a1', rule: 'overwritten_input' as const, step: 1, keptStep: 2, label: 'Enter "hunter2" in "Q" text box', inputValue: 'hunter2' },
  { id: 'duplicate_click:a3', rule: 'duplicate_click' as const, step: 3, keptStep: 2, label: 'Click on "Pay" button' },
];

describe('explainCleanup', () => {
  it('sends redacted labels and returns validated reasons keyed by suggestion', async () => {
    const p = provider({ reasons: [{ n: 1, reason: 'Looks redundant because step 2 refills the field' }, { n: 2, reason: '' }, { n: 7, reason: 'Ghost entry here ok' }] });
    expect(await explainCleanup(p, items)).toEqual({ 'overwritten_input:a1': 'Looks redundant because step 2 refills the field.' });
    const { prompt } = p.generateJson.mock.calls[0]![0];
    expect(prompt).not.toContain('hunter2');
    expect(prompt).toContain('rule=duplicate_click | step 3');
  });

  it('skips the model when empty and rejects malformed output', async () => {
    const p = provider({});
    expect(await explainCleanup(p, [])).toEqual({});
    expect(p.generateJson).not.toHaveBeenCalled();
    await expect(explainCleanup(p, items)).rejects.toThrow(/no explanations/);
  });
});
