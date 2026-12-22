import type { SavedRequestContent } from '@bhramastra/api-contracts';
import { describe, expect, it } from 'vitest';
import { describeChange, diffContent } from './requestDiff';

const base = (over: Record<string, unknown> = {}, variables: { key: string; value: string }[] = []): SavedRequestContent => ({
  format: 1,
  definition: {
    method: 'GET', url: 'https://a.test', query: [], headers: [], auth: { type: 'none' }, body: { kind: 'none' },
    settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 1, headersMs: 1, totalMs: 1 } },
    ...over,
  },
  variables,
}) as SavedRequestContent;
const row = (key: string, value = '1', enabled = true) => ({ key, value, enabled });

describe('diffContent', () => {
  it('finds nothing when the content is the same', () => {
    expect(diffContent(base(), base())).toEqual([]);
  });

  it('reports a changed method, URL, body and settings', () => {
    const after = base({
      method: 'POST', url: 'https://b.test', body: { kind: 'raw', mime: 'text/plain', text: 'x' },
      settings: { followRedirects: true, maxRedirects: 1, timeouts: { connectMs: 1, headersMs: 1, totalMs: 1 } },
    });
    expect(diffContent(base(), after).map((c) => c.section)).toEqual(['Method', 'URL', 'Body', 'Settings']);
  });

  it('ignores JSON key order in settings and reports allowDowngrade changes', () => {
    const reordered = base({
      settings: { timeouts: { totalMs: 1, headersMs: 1, connectMs: 1 }, maxRedirects: 0, followRedirects: false },
    });
    expect(diffContent(base(), reordered)).toEqual([]);

    const downgraded = base({
      settings: { followRedirects: false, maxRedirects: 0, allowDowngrade: true, timeouts: { connectMs: 1, headersMs: 1, totalMs: 1 } },
    });
    expect(diffContent(base(), downgraded).map((c) => c.section)).toEqual(['Settings']);
  });

  it('reports a changed, added and removed row in each group', () => {
    const before = base({ query: [row('a'), row('b')], headers: [row('Accept', 'x')] }, [{ key: 'host', value: 'a' }, { key: 'gone', value: '' }]);
    const after = base({ query: [row('a', '2'), row('c')], headers: [row('Accept', 'x', false)] }, [{ key: 'host', value: 'b' }, { key: 'new', value: '' }]);
    expect(diffContent(before, after)).toEqual([
      { section: 'Query parameters', change: 'changed', name: 'a' },
      { section: 'Query parameters', change: 'added', name: 'c' },
      { section: 'Query parameters', change: 'removed', name: 'b' },
      { section: 'Headers', change: 'changed', name: 'Accept' },
      { section: 'Variables', change: 'changed', name: 'host' },
      { section: 'Variables', change: 'added', name: 'new' },
      { section: 'Variables', change: 'removed', name: 'gone' },
    ]);
  });

  it('matches repeated names by their order', () => {
    const before = base({ query: [row('tag', 'a'), row('tag', 'b')] });
    expect(diffContent(before, base({ query: [row('tag', 'a'), row('tag', 'c')] }))).toEqual([
      { section: 'Query parameters', change: 'changed', name: 'tag' },
    ]);
    expect(diffContent(before, base({ query: [row('tag', 'a')] }))).toEqual([
      { section: 'Query parameters', change: 'removed', name: 'tag' },
    ]);
  });
});

describe('describeChange', () => {
  it('words a change with or without a row name', () => {
    expect(describeChange({ section: 'URL', change: 'changed' })).toBe('URL changed');
    expect(describeChange({ section: 'Headers', change: 'added', name: 'Accept' })).toBe('Headers: Accept added');
  });
});
