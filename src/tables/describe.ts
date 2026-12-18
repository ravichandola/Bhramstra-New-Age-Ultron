import type { Cmp, RowRef, TableMatch, TableSpec } from './types';

export const CHECK_LABELS = {
  rowCount: 'Row count',
  row: 'Row exists',
  cell: 'Cell value',
  column: 'Column rule',
  sorted: 'Column sorted',
} as const;

const CMP_WORDS: Record<Cmp, string> = { eq: 'is', gt: 'is more than', gte: 'is at least', lt: 'is less than', lte: 'is at most' };
const quote = (v: string) => `"${v}"`;

function rowWords(row: RowRef): string {
  if (row.by === 'cell') return `the row where ${row.column.name} = ${quote(row.value)}`;
  if (row.by === 'attr') return `the row with ${row.attr} ${quote(row.value)}`;
  return `row ${row.value}`;
}

export function matchWords(m: TableMatch): string {
  switch (m.op) {
    case 'equals': return `equals ${quote(m.value)}`;
    case 'contains': return `contains ${quote(m.value)}`;
    case 'matches': return `matches ${m.pattern}`;
    case 'number': return `${CMP_WORDS[m.cmp]} ${m.value}`;
    case 'empty': return 'is empty';
    default: return 'is not empty';
  }
}

/** A plain-English line for a table check: labels, Markdown, search and diffs. Never used to run the check. */
export function describeTableCheck(spec: TableSpec): string {
  const c = spec.check;
  const text = (() => {
    switch (c.type) {
      case 'rowCount': return `Row count ${CMP_WORDS[c.cmp]} ${c.value}`;
      case 'row': return `${rowWords(c.row).replace(/^./, (ch) => ch.toUpperCase())} ${c.present ? 'exists' : 'does not exist'}`;
      case 'cell': return `In ${rowWords(c.row)}, ${c.column.name} ${matchWords(c.match)}`;
      case 'column': return `${{ every: 'Every row', some: 'Some row', none: 'No row' }[c.quantifier]} has ${c.column.name} that ${matchWords(c.match)}`;
      default: return `${c.column.name} is sorted ${c.direction === 'asc' ? 'low to high' : 'high to low'} (${c.as})`;
    }
  })();
  return spec.scope === 'rendered' ? `${text} (rows on the page only)` : text;
}
