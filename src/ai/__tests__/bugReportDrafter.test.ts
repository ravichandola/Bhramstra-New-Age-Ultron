import { describe, expect, it, vi } from 'vitest';
import { draftBugReport } from '../bugReportDrafter';
import type { AiProvider } from '../types';

const provider = (reply: unknown): AiProvider & { generateJson: ReturnType<typeof vi.fn> } => ({
  availability: async () => 'available', prepare: async () => {}, generateJson: vi.fn(async () => reply),
});
const facts = { source: 'checkpoint' as const, page: 'Cart', expectation: 'element `#total` shows "$20"', actual: '$0', recentSteps: ['Open the cart'] };

describe('draftBugReport', () => {
  it('returns a cleaned draft and sends only the scrubbed facts', async () => {
    const p = provider({ title: 'Cart total shows $0 instead of $20', expected: 'The cart total should be $20', actual: 'The cart total is $0.' });
    expect(await draftBugReport(p, facts)).toEqual({
      title: 'Cart total shows $0 instead of $20', expected: 'The cart total should be $20.', actual: 'The cart total is $0.',
    });
    const { prompt } = p.generateJson.mock.calls[0]![0];
    expect(prompt).toContain('Page: Cart');
    expect(prompt).toContain('1. Open the cart');
  });

  it('rejects incomplete drafts', async () => {
    await expect(draftBugReport(provider({ title: 'Short title here', expected: '', actual: 'x' }), facts)).rejects.toThrow(/unusable/);
    await expect(draftBugReport(provider(null), facts)).rejects.toThrow(/unusable/);
  });
});
