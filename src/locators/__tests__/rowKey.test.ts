import { afterEach, describe, expect, it } from 'vitest';
import { isRow, looksLikeIdentifier, rowHasText, rowKeyCandidates, uniqueRowKey, VOLATILE } from '../rowKey';

afterEach(() => {
  document.body.innerHTML = '';
});

const table = (rows: string[]) => {
  document.body.innerHTML = `<table><tbody>${rows.join('')}</tbody></table>`;
  return Array.from(document.querySelectorAll('tr'));
};
const target = (row: Element) => row.querySelector('button')!;

describe('isRow', () => {
  it('accepts a table row and an ARIA row', () => {
    document.body.innerHTML = '<table><tr id="a"></tr></table><div id="b" role="row"></div><div id="c"></div>';
    expect(isRow(document.getElementById('a')!)).toBe(true);
    expect(isRow(document.getElementById('b')!)).toBe(true);
    expect(isRow(document.getElementById('c')!)).toBe(false);
  });
});

describe('looksLikeIdentifier', () => {
  it.each([['INV-1041', true], ['#12', true], ['A1', true], ['Asha', false], ['12345', false], ['two words 1', false], ['', false]])('%j -> %s', (text, expected) => {
    expect(looksLikeIdentifier(text)).toBe(expected);
  });
});

describe('VOLATILE', () => {
  it.each(['7', '123', '01/02/2024', '1.2.24', '2024-05-01', '2024-05-01 10:00', '$5', '€ 3', '₹10', '12.50', '-3.5', '1,234.00'])('treats %s as changing data', (text) => {
    expect(VOLATILE.test(text)).toBe(true);
  });
  it.each(['INV-1041', 'Asha', '1234', 'Paid'])('keeps %s as a possible key', (text) => {
    expect(VOLATILE.test(text)).toBe(false);
  });
});

describe('rowHasText', () => {
  it('needs an element that shows exactly the text, ignoring extra white space', () => {
    const [row] = table(['<tr><td>INV-104</td><td>  Asha \n Rao </td></tr>']);
    expect(rowHasText(row!, 'INV-104')).toBe(true);
    expect(rowHasText(row!, 'Asha Rao')).toBe(true);
    expect(rowHasText(row!, 'INV-10')).toBe(false);
    expect(rowHasText(row!, 'Asha')).toBe(false);
  });
});

describe('rowKeyCandidates', () => {
  it('lists the row header first, then identifiers, then the other cells', () => {
    const [row] = table(['<tr><td>Asha</td><td>INV-1041</td><th scope="row">Acme</th><td><button>Edit</button></td></tr>']);
    expect(rowKeyCandidates(row!, target(row!))).toEqual(['Acme', 'INV-1041', 'Asha']);
  });

  it('leaves out the cell that holds the target', () => {
    const [row] = table(['<tr><td>Asha</td><td><button>Edit</button> Edit now</td></tr>']);
    expect(rowKeyCandidates(row!, target(row!))).toEqual(['Asha']);
  });

  it('leaves out short, long and changing values', () => {
    const [row] = table([`<tr><td>A</td><td>${'x'.repeat(61)}</td><td>12</td><td>2024-05-01</td><td>$9.99</td><td>Asha</td><td><button>Edit</button></td></tr>`]);
    expect(rowKeyCandidates(row!, target(row!))).toEqual(['Asha']);
  });

  it('keeps a value of 2 characters and one of 60, and drops 1 and 61', () => {
    const [row] = table([`<tr><td>A</td><td>Ab</td><td>${'x'.repeat(60)}</td><td>${'y'.repeat(61)}</td><td><button>Edit</button></td></tr>`]);
    expect(rowKeyCandidates(row!, target(row!))).toEqual(['Ab', 'x'.repeat(60)]);
  });

  it('never offers an email address as a key', () => {
    const [row] = table(['<tr><td>asha@example.com</td><td>Asha</td><td><button>Edit</button></td></tr>']);
    expect(rowKeyCandidates(row!, target(row!))).toEqual(['Asha']);
  });

  it('lists a repeated value once and reads ARIA grid cells', () => {
    document.body.innerHTML = '<div role="row" id="r"><div role="rowheader">Acme</div><div role="gridcell">Acme</div><div role="gridcell"><button>Edit</button></div></div>';
    const row = document.getElementById('r')!;
    expect(rowKeyCandidates(row, target(row))).toEqual(['Acme']);
  });

  it('is empty when the row has no usable cell', () => {
    const [row] = table(['<tr><td>12</td><td><button>Edit</button></td></tr>']);
    expect(rowKeyCandidates(row!, target(row!))).toEqual([]);
  });
});

describe('uniqueRowKey', () => {
  it('ranks an identifier ahead of a name', () => {
    const rows = table(['<tr><td>Asha</td><td>INV-1042</td><td><button>Edit</button></td></tr>']);
    expect(uniqueRowKey(rows[0]!, target(rows[0]!))).toBe('INV-1042');
  });

  it('returns the first key that only one row shows, though earlier keys are shared', () => {
    const rows = table([
      '<tr><td>Asha</td><td>INV-1041</td><td><button>Edit</button></td></tr>',
      '<tr><td>Asha</td><td>INV-1042</td><td><button>Edit</button></td></tr>',
    ]);
    // Both rows show "Asha"; only one shows its own invoice number.
    expect(rowKeyCandidates(rows[1]!, target(rows[1]!))).toEqual(['INV-1042', 'Asha']);
    expect(uniqueRowKey(rows[1]!, target(rows[1]!))).toBe('INV-1042');
  });

  it('skips a better-ranked key that another row also shows', () => {
    const rows = table([
      '<tr><th>Acme</th><td>Asha</td><td><button>Edit</button></td></tr>',
      '<tr><th>Acme</th><td>Ravi</td><td><button>Edit</button></td></tr>',
    ]);
    expect(uniqueRowKey(rows[0]!, target(rows[0]!))).toBe('Asha');
  });

  it('is null when no key tells the row apart', () => {
    const rows = table([
      '<tr><td>Asha</td><td><button>Edit</button></td></tr>',
      '<tr><td>Asha</td><td><button>Edit</button></td></tr>',
    ]);
    expect(uniqueRowKey(rows[0]!, target(rows[0]!))).toBeNull();
  });

  it('is null when the row has no key at all', () => {
    const rows = table(['<tr><td>12</td><td><button>Edit</button></td></tr>']);
    expect(uniqueRowKey(rows[0]!, target(rows[0]!))).toBeNull();
  });

  it('only tries the first eight keys', () => {
    const cells = Array.from({ length: 9 }, (_, i) => `<td>Name${'abcdefghi'[i]}</td>`).join('');
    const other = Array.from({ length: 8 }, (_, i) => `<td>Name${'abcdefghi'[i]}</td>`).join('');
    // The ninth key is unique, but it is never looked at.
    const rows = table([`<tr>${cells}<td><button>Edit</button></td></tr>`, `<tr>${other}<td><button>Edit</button></td></tr>`]);
    expect(rowKeyCandidates(rows[0]!, target(rows[0]!))).toHaveLength(9);
    expect(uniqueRowKey(rows[0]!, target(rows[0]!))).toBeNull();
  });

  it('reads a page of exactly 3000 rows', () => {
    const rows = table(Array.from({ length: 3000 }, (_, i) => `<tr><td>Name${i}x</td><td><button>Edit</button></td></tr>`));
    expect(uniqueRowKey(rows[0]!, target(rows[0]!))).toBe('Name0x');
  });

  it('counts only the rows of its own shadow root', () => {
    document.body.innerHTML = '<table><tr><td>Asha</td></tr><tr><td>Asha</td></tr></table><my-grid></my-grid>';
    const root = document.querySelector('my-grid')!.attachShadow({ mode: 'open' });
    root.innerHTML = '<table><tr><td>Asha</td><td><button>Edit</button></td></tr><tr><td>Ravi</td></tr></table>';
    const row = root.querySelector('tr')!;
    // "Asha" is twice in the light DOM, but that is another tree.
    expect(uniqueRowKey(row, row.querySelector('button')!)).toBe('Asha');
  });

  it('gives up on a page with more than 3000 rows', () => {
    const rows = table(Array.from({ length: 3001 }, (_, i) => `<tr><td>Name${i}x</td><td><button>Edit</button></td></tr>`));
    expect(uniqueRowKey(rows[0]!, target(rows[0]!))).toBeNull();
  });
});
