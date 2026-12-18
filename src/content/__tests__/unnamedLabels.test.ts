import { describe, expect, it } from 'vitest';
import { describeUnnamed, formatClickStep, formatContextClickStep, formatDoubleClickStep, formatHoverStep } from '../stepFormatter';

const render = (html: string) => {
  document.body.innerHTML = html;
  return document.querySelector('[data-t]')!;
};

describe('steps for elements with no name', () => {
  it('names an icon-only link by where it goes', () => {
    const el = render('<a data-t href="https://shop.example/warenkorb/?x=1"><svg></svg></a>');
    expect(describeUnnamed(el)).toBe('/warenkorb/');
    expect(formatClickStep(el).label).toBe('Click on "/warenkorb/" link');
  });

  it('finds the link around an unnamed icon inside it', () => {
    const el = render('<a href="/cart"><span data-t></span></a>');
    expect(describeUnnamed(el)).toBe('/cart');
  });

  it('names an unnamed button by the labelled area around it', () => {
    const el = render('<nav aria-label="Hauptnavigation"><div><button data-t></button></div></nav>');
    expect(formatClickStep(el).label).toBe('Click on "Hauptnavigation area" button');
    expect(formatHoverStep(el).label).toBe('Hover on "Hauptnavigation area" button');
  });

  it('uses an area named through aria-labelledby', () => {
    const el = render('<h2 id="h">Warenkorb</h2><section aria-labelledby="h"><button data-t></button></section>');
    expect(describeUnnamed(el)).toBe('Warenkorb area');
  });

  it('says so when nothing names the element, instead of calling a button "button"', () => {
    const el = render('<div><button data-t></button></div>');
    expect(describeUnnamed(el)).toBeNull();
    const click = formatClickStep(el);
    expect(click.label).toBe('Click on unnamed button (needs review)');
    expect(click.result).toBe('Clicked unnamed button');
    expect(formatHoverStep(el).label).toBe('Hover on unnamed button (needs review)');
    expect(formatDoubleClickStep(el).label).toBe('Double-click on unnamed button (needs review)');
    expect(formatContextClickStep(el).label).toBe('Right-click on unnamed button (needs review)');
  });

  it('skips a link to the same page or a script', () => {
    expect(describeUnnamed(render('<a data-t href="#top"></a>'))).toBeNull();
    expect(describeUnnamed(render('<a data-t href="javascript:void(0)"></a>'))).toBeNull();
    expect(describeUnnamed(render('<a data-t href="/"></a>'))).toBeNull();
  });

  it('keeps using an element id when there is one', () => {
    expect(formatClickStep(render('<button id="cart-btn" data-t></button>')).label).toBe('Click on "#cart-btn" button');
  });

  it('leaves named elements as they were', () => {
    const el = render('<button data-t aria-label="Open cart"></button>');
    expect(formatClickStep(el).label).toBe('Click on "Open cart" button');
  });
});
