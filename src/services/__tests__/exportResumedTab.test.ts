import { describe, expect, it } from 'vitest';
import { buildPlaywrightSpec } from '../exportService';

const session: any = { id: 's', origin: 'https://shop.test', targetLabel: 'T', entryRoute: '/cart' };
let n = 0;
const act = (over: Record<string, unknown> = {}): any => {
  n += 1;
  return { id: `a${n}`, sessionId: 's', step: n, kind: 'click', label: `Click ${n}`, timestamp: n * 10_000, selector: '#go', durationMs: 0, result: 'Clicked', ...over };
};
const nav = (route: string) => act({ kind: 'navigation', label: `Navigate to ${route}`, result: `Route changed → ${route}`, selector: 'window.location.pathname' });

/**
 * Close the recorded tab, open the site again and press Resume: steps then come from a new browser tab. The recorder
 * stamps them with the id of the tab they replace (canonicalTabId), so the exported test stays on one page.
 */
describe('a recording resumed in a reopened tab', () => {
  it('exports one page, with the navigation, and never waits for a tab that replay does not open', () => {
    const spec = buildPlaywrightSpec(session, [act({ sourceTabId: 1 }), nav('/orders'), act({ sourceTabId: 1 })], []);
    expect(spec).not.toContain('nextPage');
    expect(spec).not.toContain('Expected a new tab or window');
    expect(spec).toContain('/orders');
  });

  it('(why it matters) steps stamped with the new tab id would wait for a tab that never opens', () => {
    const spec = buildPlaywrightSpec(session, [act({ sourceTabId: 1 }), nav('/orders'), act({ sourceTabId: 7 })], []);
    expect(spec).toContain('page = await nextPage();');
  });
});
