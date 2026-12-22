import { describe, expect, it, vi } from 'vitest';
import { applyAiSummary, buildOutline, cleanTags, MAX_OUTLINE_STEPS, summarizeSession } from '../sessionSummarizer';
import type { AiProvider } from '../types';

const session = { id: 's1', targetLabel: 'Shop', entryRoute: '/', pages: ['Cart'] };
const step = (n: number, over = {}) => ({ step: n, kind: 'click' as const, label: `Click on "Btn ${n}" button`, ...over });
const provider = (reply: unknown): AiProvider & { generateJson: ReturnType<typeof vi.fn> } => ({
  availability: async () => 'available',
  prepare: async () => {},
  generateJson: vi.fn(async () => reply),
});

describe('buildOutline', () => {
  it('prefers AI step names and redacts typed values from recorded labels', () => {
    const outline = buildOutline(session, [
      step(1, { aiLabel: 'Open the cart' }),
      step(2, { kind: 'input', label: 'Enter "hunter2" in "Password" text box', inputValue: 'hunter2' }),
    ], [{ kind: 'text_contains', expectedValue: 'Order placed' }]);
    expect(outline).toContain('1. Open the cart');
    expect(outline).not.toContain('hunter2');
    expect(outline).toContain('<value>');
    expect(outline).toContain('Pages: Cart');
    expect(outline).toContain('text_contains: Order placed');
    expect(outline).toContain('<untrusted_data label="session_outline"');
  });

  it('redacts credential literals from outlines before sending to a model', () => {
    const marker = 'sk_test_000000000000synthetic77';
    const outline = buildOutline(session, [
      step(1, { aiLabel: `Copied ${marker}` }),
    ]);
    expect(outline).not.toContain(marker);
    expect(outline).toContain('[redacted-credential]');
  });

  it('samples long journeys instead of sending every step', () => {
    const outline = buildOutline(session, Array.from({ length: 100 }, (_, i) => step(i + 1)));
    expect(outline).toContain('60 more steps omitted');
    expect(outline).toContain('1. Click on "Btn 1"');
    expect(outline).toContain('100. Click on "Btn 100"');
    expect(outline.split('\n').filter((l) => /^\d+\./.test(l))).toHaveLength(MAX_OUTLINE_STEPS);
  });
});

describe('cleanTags', () => {
  it('normalises, dedupes and caps tags', () => {
    expect(cleanTags(['@Checkout', 'checkout', 'Add To Cart!', 'a', 'x'.repeat(40), 7])).toEqual(['checkout', 'add-to-cart']);
    expect(cleanTags('One, two ,three,four,five,six')).toEqual(['one', 'two', 'three', 'four', 'five']);
    expect(cleanTags(undefined)).toEqual([]);
  });
});

describe('summarizeSession', () => {
  it('returns a cleaned title, summary and tags', async () => {
    const p = provider({ title: ' "Checkout Flow." ', summary: 'Adds an item and pays for it.', tags: ['Checkout', 'Payments'] });
    expect(await summarizeSession({ provider: p, session, actions: [step(1)] })).toEqual({
      title: 'Checkout Flow', summary: 'Adds an item and pays for it', tags: ['checkout', 'payments'],
    });
  });

  it('rejects output without a usable title or summary', async () => {
    await expect(summarizeSession({ provider: provider({ title: 'ok', summary: 'x', tags: [] }), session, actions: [] })).rejects.toThrow(/unusable/);
    await expect(summarizeSession({ provider: provider(null), session, actions: [] })).rejects.toThrow(/unusable/);
  });
});

describe('applyAiSummary', () => {
  const value = { title: 'T', summary: 'S', tags: [] };
  it('applies only to the session it was generated for', () => {
    expect(applyAiSummary(session, { sessionId: 's1', value }).aiSummary).toEqual(value);
    expect(applyAiSummary(session, { sessionId: 'other', value }).aiSummary).toBeUndefined();
    expect(applyAiSummary(session, null).aiSummary).toBeUndefined();
  });
});
