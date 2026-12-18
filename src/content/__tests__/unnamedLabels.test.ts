import { describe, expect, it } from 'vitest';
import { describeUnnamed, findElementLabel, formatClickStep, formatContextClickStep, formatDoubleClickStep, formatHoverStep, formatInputStep } from '../stepFormatter';

const render = (html: string) => {
  document.body.innerHTML = html;
  return document.querySelector('[data-t]')!;
};

describe('steps for elements with no name', () => {
  it('says where an icon-only link goes, without the query', () => {
    const el = render('<a data-t href="https://shop.example/warenkorb/?x=1"><svg></svg></a>');
    expect(describeUnnamed(el)).toEqual({ kind: 'link', path: '/warenkorb/' });
    const click = formatClickStep(el);
    expect(click.label).toBe('Click on link linking to /warenkorb/');
    expect(click.result).toBe('Clicked link linking to /warenkorb/');
  });

  it('finds the link around an unnamed icon inside it', () => {
    expect(describeUnnamed(render('<a href="/cart"><span data-t></span></a>'))).toEqual({ kind: 'link', path: '/cart' });
  });

  it('keeps record ids out of the label', () => {
    expect(describeUnnamed(render('<a data-t href="/orders/48213/invoice"></a>'))).toEqual({ kind: 'link', path: '/orders/…/invoice' });
    expect(describeUnnamed(render('<a data-t href="/reset/Ab3xK9qLm2"></a>'))).toEqual({ kind: 'link', path: '/reset/…' });
    expect(describeUnnamed(render('<a data-t href="/u/3f2b8c1e-9d4a-4e7b-8a21-5c6d7e8f9a0b/edit"></a>'))).toEqual({ kind: 'link', path: '/u/…/edit' });
    expect(describeUnnamed(render('<a data-t href="/settings/profile"></a>'))).toEqual({ kind: 'link', path: '/settings/profile' });
  });

  it('says which labelled area an unnamed button sits in, as a place and not as its name', () => {
    const el = render('<nav aria-label="Hauptnavigation"><div><button data-t></button></div></nav>');
    expect(formatClickStep(el).label).toBe('Click on button in "Hauptnavigation"');
    expect(formatHoverStep(el).label).toBe('Hover on button in "Hauptnavigation"');
    expect(formatClickStep(el).result).toBe('Clicked button in "Hauptnavigation"');
  });

  it('uses an area named through aria-labelledby', () => {
    const el = render('<h2 id="h">Warenkorb</h2><section aria-labelledby="h"><button data-t></button></section>');
    expect(describeUnnamed(el)).toEqual({ kind: 'area', area: 'Warenkorb' });
  });

  it('says so when nothing names the element, instead of calling a button "button"', () => {
    const el = render('<div><button data-t></button></div>');
    expect(describeUnnamed(el)).toBeNull();
    expect(findElementLabel(el)).toBeNull();
    expect(formatClickStep(el).label).toBe('Click on unnamed button (needs review)');
    expect(formatClickStep(el).result).toBe('Clicked unnamed button');
    expect(formatHoverStep(el).label).toBe('Hover on unnamed button (needs review)');
    expect(formatDoubleClickStep(el).label).toBe('Double-click on unnamed button (needs review)');
    expect(formatContextClickStep(el).label).toBe('Right-click on unnamed button (needs review)');
  });

  it('skips a link to the same page, a script or the home page', () => {
    for (const href of ['#top', 'javascript:void(0)', '/']) expect(describeUnnamed(render(`<a data-t href="${href}"></a>`))).toBeNull();
  });

  it('does not take a real name that equals the element type for no name', () => {
    expect(formatHoverStep(render('<div data-t aria-label="menu" aria-haspopup="menu"></div>')).label).toBe('Hover on "menu" menu');
  });

  it('keeps using an element id when there is one, and named elements as they were', () => {
    expect(formatClickStep(render('<button data-t id="cart-btn"></button>')).label).toBe('Click on "#cart-btn" button');
    expect(formatClickStep(render('<button data-t aria-label="Open cart"></button>')).label).toBe('Click on "Open cart" button');
  });

  it('leaves the area out of the name of a field inside it', () => {
    const field = render('<form aria-label="Checkout"><input data-t type="text"></form>');
    expect(formatInputStep(field, 'x', false, 'PARAM_1').label).not.toContain('Checkout');
  });
});

describe('the other step types with no name', () => {
  const field = () => render('<div><input data-t type="text"></div>') as HTMLInputElement;

  it('input, key, dropdown and upload say the field is unnamed instead of repeating its type', async () => {
    const { formatKeyStep, formatSelectStep, formatUploadStep } = await import('../stepFormatter');
    expect(formatInputStep(field(), 'Ravi', false, '').label).toBe('Enter "Ravi" in unnamed text box (needs review)');
    expect(formatInputStep(field(), 'x', true, '{{password}}').label).toBe('Enter {{password}} in unnamed text box (needs review)');
    expect(formatKeyStep(field(), 'Enter').label).toBe('Press Enter in unnamed text box (needs review)');
    const select = render('<select data-t><option>A</option></select>') as HTMLSelectElement;
    expect(formatSelectStep(select, 'A').label).toBe('Select "A" in unnamed dropdown (needs review)');
    const file = render('<input data-t type="file">');
    expect(formatUploadStep(file, ['a.pdf']).label).toBe('Upload "a.pdf" to unnamed file input (needs review)');
  });

  it('checkbox, radio and suggestion steps say so', () => {
    expect(formatClickStep(render('<input data-t type="checkbox">'), true).label).toBe('Check unnamed checkbox (needs review)');
    expect(formatClickStep(render('<input data-t type="checkbox">'), false).label).toBe('Uncheck unnamed checkbox (needs review)');
    const radio = formatClickStep(render('<input data-t type="radio">'));
    expect(radio.label).toBe('Select unnamed radio option (needs review)');
    expect(radio.result).toBe('Selected unnamed radio option');
    expect(formatClickStep(render('<div data-t role="option" class="s-suggestion"></div>')).label).toBe('Select unnamed suggestion (needs review) from search suggestions');
  });

  it('named ones are unchanged', () => {
    expect(formatInputStep(render('<input data-t placeholder="Email">'), 'a@b.co', false, '').label).toBe('Enter "a@b.co" in "Email" text box');
    expect(formatClickStep(render('<label><input data-t type="checkbox"> Remember me</label>'), true).label).toBe('Check "Remember me" checkbox');
  });

  it('a drag names each end, or says it is unnamed', async () => {
    const { formatDragStep } = await import('../stepFormatter');
    document.body.innerHTML = '<button id="a" aria-label="Card">x</button><div id="b"></div>';
    const step = formatDragStep(document.getElementById('a')!, document.getElementById('b')!);
    expect(step.label).toBe('Drag "Card" button to "#b"');
    document.body.innerHTML = '<section><div></div><div></div></section>';
    const [from, to] = Array.from(document.querySelectorAll('section > div')) as [Element, Element];
    const bare = formatDragStep(from, to);
    expect(bare.label).toBe('Drag unnamed element (needs review) to unnamed element (needs review)');
    expect(bare.result).toBe('Dropped on unnamed element');
  });
});
