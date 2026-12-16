import { beforeAll, describe, expect, it } from 'vitest';
import { candidateSelector, describeCandidate } from '../../elements/key';
import { captureLocator, matchSteps } from '../engine';
import { healCandidates, renderSteps, selectorOf } from '../playwright';
import { rowHasText, rowKeyCandidates } from '../rowKey';
import type { LocatorPlan } from '../types';

beforeAll(() => {
  // jsdom has no CSS.escape; the values used here only need quotes escaped.
  if (!globalThis.CSS?.escape) Object.assign(globalThis, { CSS: { escape: (v: string) => v.replace(/(["\\])/g, '\\$1') } });
});

const render = (html: string) => {
  document.body.innerHTML = html;
  return document.getElementById('t')!;
};
const selected = (plan: LocatorPlan) => plan.candidates.find((c) => c.id === plan.selectedId)!;
const invoiceRows = (second = 'INV-1042') => `<table><tbody>
  <tr><td>INV-1041</td><td>Asha</td><td><button>Edit</button></td></tr>
  <tr><td>${second}</td><td>Ravi</td><td><button id="t">Edit</button></td></tr>
</tbody></table>`;

describe('row keys', () => {
  it('prefers the row header, then an identifier, then other cells', () => {
    const target = render('<table><tr><td>Active</td><td>INV-7</td><th>Acme</th><td><button id="t">Edit</button></td></tr></table>');
    expect(rowKeyCandidates(target.closest('tr')!, target)).toEqual(['Acme', 'INV-7', 'Active']);
  });

  it.each(['7', '12/11/2026', '2026-12-11', '₹ 500', '1,200.50', 'x', 'a'.repeat(61)])('never names a row by %s', (value) => {
    const target = render(`<table><tr><td>${value}</td><td><button id="t">Edit</button></td></tr></table>`);
    expect(rowKeyCandidates(target.closest('tr')!, target)).toEqual([]);
  });

  it('matches whole texts only, so INV-104 is not INV-1042', () => {
    render(invoiceRows());
    const row = document.querySelectorAll('tr')[1]!;
    expect(rowHasText(row, 'INV-1042')).toBe(true);
    expect(rowHasText(row, 'INV-104')).toBe(false);
  });
});

describe('captureLocator in tables', () => {
  it('scopes a repeated button to the row of its record', () => {
    const plan = captureLocator(render(invoiceRows()), 'doc');
    expect(selected(plan).steps).toEqual([{ kind: 'row', value: 'INV-1042' }, { kind: 'role', role: 'button', name: 'Edit' }]);
    expect(selected(plan).fragile).toBe(false);
    expect(plan.selector).toBe(':is(tr, [role="row"]):has(:text-is("INV-1042")) >> role=button[name="Edit"]');
  });

  it('finds the same record after the rows are sorted', () => {
    const plan = captureLocator(render(invoiceRows()), 'doc');
    const body = document.querySelector('tbody')!;
    body.prepend(body.lastElementChild!);
    expect(matchSteps(selected(plan).steps)).toEqual([document.getElementById('t')]);
  });

  it('matches nothing, not a neighbour, when the record is gone', () => {
    const plan = captureLocator(render(invoiceRows()), 'doc');
    document.getElementById('t')!.closest('tr')!.remove();
    expect(matchSteps(selected(plan).steps)).toEqual([]);
  });

  it('keeps the row scope when the name alone is unique at recording time', () => {
    const plan = captureLocator(render('<table><tr><td>INV-9</td><td><button id="t">Delete</button></td></tr></table>'), 'doc');
    expect(selected(plan).steps[0]).toEqual({ kind: 'row', value: 'INV-9' });
  });

  it('works for ARIA grids', () => {
    const plan = captureLocator(render('<div role="grid"><div role="row"><div role="gridcell">ORD-1</div><button>Open</button></div><div role="row"><div role="gridcell">ORD-2</div><button id="t">Open</button></div></div>'), 'doc');
    expect(selected(plan).steps[0]).toEqual({ kind: 'row', value: 'ORD-2' });
  });

  it('adds no row scope when no value tells the rows apart', () => {
    const plan = captureLocator(render('<table><tr><td>Draft</td><td><button>Edit</button></td></tr><tr><td>Draft</td><td><button id="t">Edit</button></td></tr></table>'), 'doc');
    expect(plan.candidates.some((c) => c.steps.some((s) => s.kind === 'row'))).toBe(false);
  });

  it('uses the row-id attribute, but not a bare position number', () => {
    const grid = (a: string, b: string) => `<div role="grid"><div role="row" row-id="${a}"><button>Edit</button></div><div role="row" row-id="${b}"><button id="t">Edit</button></div></div>`;
    expect(selected(captureLocator(render(grid('cust-a', 'cust-b')), 'doc')).steps[0]).toEqual({ kind: 'css', value: '[row-id="cust-b"]' });
    expect(JSON.stringify(captureLocator(render(grid('0', '1')), 'doc').candidates)).not.toContain('row-id=');
  });
});

describe('test attributes', () => {
  it.each(['data-cy', 'data-test', 'data-qa'])('uses %s', (attribute) => {
    const plan = captureLocator(render(`<button>Go</button><button id="t" ${attribute}="save-btn">Go</button>`), 'doc');
    expect(selected(plan).steps).toEqual([{ kind: 'css', value: `[${attribute}="save-btn"]` }]);
  });

  it('marks a generated value fragile', () => {
    const plan = captureLocator(render('<button id="t" data-cy="btn-839201">Go</button>'), 'doc');
    expect(plan.candidates.find((c) => c.reason.includes('generated'))?.fragile).toBe(true);
  });

  it('scopes by a container test attribute', () => {
    const plan = captureLocator(render('<div data-qa="billing"><button id="t">Save</button></div><div><button>Save</button></div>'), 'doc');
    expect(selected(plan).steps[0]).toEqual({ kind: 'css', value: '[data-qa="billing"]' });
  });
});

describe('rendering and healing row steps', () => {
  const steps = [{ kind: 'row' as const, value: 'INV-2' }, { kind: 'role' as const, role: 'button', name: 'Edit' }];

  it('renders a Playwright row filter rooted in the same frame', () => {
    expect(renderSteps(steps, 'page.frameLocator("#f")')).toContain('.filter({ has: page.frameLocator("#f").getByText("INV-2", { exact: true }) })');
    expect(candidateSelector({ id: 'c', steps, matchCount: 1, fragile: false, reason: '' })).toBe(selectorOf(steps));
    expect(describeCandidate({ id: 'c', steps, matchCount: 1, fragile: false, reason: '' })).toBe('Button named "Edit" inside Row with "INV-2"');
  });

  it('never heals a row-scoped step with a locator that ignores the row', () => {
    const option = (id: string, s: LocatorPlan['candidates'][number]['steps']) => ({ id, steps: s, matchCount: 1, fragile: false, reason: '' });
    const plan: LocatorPlan = { version: 1, selector: '', frames: [], documentId: 'd', selectedId: 'a', candidates: [option('a', steps), option('b', [steps[1]!])] };
    expect(healCandidates(plan)).toEqual([]);
  });
});
