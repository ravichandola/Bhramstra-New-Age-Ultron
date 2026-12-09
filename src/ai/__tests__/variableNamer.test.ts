import { describe, expect, it, vi } from 'vitest';
import { suggestVariableNames } from '../variableNamer';
import type { AiProvider } from '../types';

const provider = (reply: unknown): AiProvider & { generateJson: ReturnType<typeof vi.fn> } => ({
  availability: async () => 'available', prepare: async () => {}, generateJson: vi.fn(async () => reply),
});
const vars = [
  { key: 'k1', kind: 'email' as const, fieldLabel: 'Email' },
  { key: 'k2', kind: 'card' as const, fieldLabel: 'Card number' },
];

describe('suggestVariableNames', () => {
  it('sends only kind and field, then returns valid names keyed by variable', async () => {
    const p = provider({ names: [{ n: 1, name: 'loginEmail' }, { n: 2, name: 'Bad Name' }, { n: 9, name: 'ghost' }] });
    expect(await suggestVariableNames(p, vars)).toEqual({ k1: 'loginEmail' });
    expect(p.generateJson.mock.calls[0]![0].prompt).toBe('Inputs:\nn=1: kind=email | field=Email\nn=2: kind=card | field=Card number');
  });

  it('skips the model for no variables and rejects malformed output', async () => {
    const p = provider({});
    expect(await suggestVariableNames(p, [])).toEqual({});
    expect(p.generateJson).not.toHaveBeenCalled();
    await expect(suggestVariableNames(p, vars)).rejects.toThrow(/no variable names/);
  });
});
