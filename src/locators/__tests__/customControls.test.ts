import { beforeAll, describe, expect, it } from 'vitest';
import { captureLocator } from '../engine';

beforeAll(() => {
  if (!globalThis.CSS?.escape) Object.assign(globalThis, { CSS: { escape: (v: string) => v.replace(/(["\\])/g, '\\$1') } });
});

const render = (html: string) => {
  document.body.innerHTML = html;
  return document.getElementById('t')!;
};
const options = (el: Element) => captureLocator(el, 'doc').candidates;

describe('locators for custom controls', () => {
  it('finds a div by its text inside a named container', () => {
    const el = render('<section data-testid="plans"><div id="t">Upgrade</div></section><section data-testid="other"><div>Upgrade</div></section>');
    const scoped = options(el).find((c) => c.reason === 'Text inside a named container');
    expect(scoped?.steps).toEqual([{ kind: 'testId', value: 'plans' }, { kind: 'text', value: 'Upgrade' }]);
    expect(scoped?.matchCount).toBe(1);
  });

  it('finds a plain cell in a row by the row key and its text', () => {
    const el = render('<table><tbody><tr><td>Asha</td><td><span>Open</span></td></tr><tr><td>Ravi</td><td><span id="t">Open</span></td></tr></tbody></table>');
    const scoped = options(el).find((c) => c.reason === 'Text inside the row with this value');
    expect(scoped?.steps).toEqual([{ kind: 'row', value: 'Ravi' }, { kind: 'text', value: 'Open' }]);
    expect(scoped?.matchCount).toBe(1);
  });

  it.each(['aria-label', 'title', 'alt'])('offers a stable %s', (key) => {
    const el = render(`<div><i id="t" ${key}="Close"></i><i ${key}="Open"></i></div>`);
    const c = options(el).find((o) => o.reason === `Exact ${key}`);
    expect(c?.steps).toEqual([{ kind: 'css', value: `[${key}="Close"]` }]);
    expect(c?.matchCount).toBe(1);
  });

  it('skips a generated or sensitive attribute value', () => {
    const el = render('<i id="t" aria-label="id-84738201"></i>');
    expect(options(el).some((c) => c.reason === 'Exact aria-label')).toBe(false);
  });

  it('keeps the DOM position fallback fragile', () => {
    const el = render('<div><i id="t"></i></div>');
    expect(options(el).at(-1)).toMatchObject({ fragile: true });
  });
});
