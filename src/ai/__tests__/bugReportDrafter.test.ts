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
    expect(prompt).toContain('<untrusted_data label="bug_facts"');
  });

  it('redacts credential literals from bug report prompts', async () => {
    const marker = 'sk_test_000000000000synthetic66';
    const p = provider({ title: 'API call failed unexpectedly', expected: 'The API request should succeed', actual: 'The API request failed.' });
    await draftBugReport(p, { ...facts, actual: `Got Bearer ${marker}` });
    const { prompt } = p.generateJson.mock.calls[0]![0];
    expect(prompt).not.toContain(marker);
    expect(prompt).toMatch(/\[token\]|\[redacted-credential\]/);
  });

  it('rejects incomplete drafts', async () => {
    await expect(draftBugReport(provider({ title: 'Short title here', expected: '', actual: 'x' }), facts)).rejects.toThrow(/unusable/);
    await expect(draftBugReport(provider(null), facts)).rejects.toThrow(/unusable/);
  });
});
