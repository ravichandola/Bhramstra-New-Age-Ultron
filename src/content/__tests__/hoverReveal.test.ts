import { describe, expect, it } from 'vitest';
import { collectHoverRules, hoverTriggerFor } from '../hoverReveal';

const rules = (css: string) => {
  document.head.innerHTML = `<style>${css}</style>`;
  return collectHoverRules(document.styleSheets);
};

describe('hover reveal', () => {
  it('reads rules that show something on hover, including inside media queries', () => {
    expect(rules('.row:hover .a { visibility: visible } @media screen { li:hover > button { opacity: 1 } }')).toEqual([
      { hover: '.row', revealed: '.row .a' },
      { hover: 'li', revealed: 'li > button' },
    ]);
  });

  it('ignores colour changes, self styles and hiding rules', () => {
    expect(rules('.row:hover .a { color: red } .btn:hover { display: block } .row:hover .b { display: none }')).toEqual([]);
  });

  it('skips a stylesheet it may not read', () => {
    const blocked = { get cssRules(): CSSRuleList { throw new Error('cross origin'); } } as unknown as CSSStyleSheet;
    expect(collectHoverRules([blocked])).toEqual([]);
  });

  it('names the element to hover, or none', () => {
    const list = rules('.row:hover .a { display: inline }');
    document.body.innerHTML = '<div class="row"><span class="a"><button id="t">x</button></span></div><button id="u">y</button>';
    expect(hoverTriggerFor(document.getElementById('t')!, list)?.className).toBe('row');
    expect(hoverTriggerFor(document.getElementById('u')!, list)).toBeNull();
  });
});
