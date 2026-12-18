import { VOLATILE, looksLikeIdentifier } from '../locators/rowKey';
import { redactSensitiveText } from '../regression/redact';
import { sanitizeDiagnosticText } from '../shared/typedValue';
import type { TableModel } from './runtime';
import type { ColumnRef, RowRef } from './types';

/** Which column or attribute names a row, chosen from what the rows show. DOM-free and pure. */

export type KeySuggestion =
  | { by: 'column'; index: number; column: ColumnRef }
  | { by: 'attr'; attr: Extract<RowRef, { by: 'attr' }>['attr'] }
  /** The row's position: it moves when the data does, so the check is flagged fragile. */
  | { by: 'index'; fragile: true };

const MAX_KEY = 60;
const KEY_ATTRS: Array<Extract<RowRef, { by: 'attr' }>['attr']> = ['data-row-id', 'row-id', 'data-row-key', 'data-id'];

/** A value that may name a row: not volatile, not personal, not secret, and short enough to read. */
export function isSafeKeyValue(value: string): boolean {
  const text = value.replace(/\s+/g, ' ').trim();
  if (text.length < 2 || text.length > MAX_KEY) return false;
  if (VOLATILE.test(text)) return false;
  return sanitizeDiagnosticText(text) === text && redactSensitiveText(text) === text;
}

function columnRef(model: TableModel, index: number): ColumnRef {
  const col = model.columns[index];
  return { name: col?.name ?? '', ...(col?.key ? { key: col.key } : {}), index };
}

/**
 * A column whose values are all different and safe, best first (identifier-like values, then others), else a row
 * attribute, else the row position flagged fragile.
 */
export function suggestKeyColumn(model: TableModel): KeySuggestion {
  const rows = model.rows;
  if (rows.length >= 1) {
    const usable: Array<{ index: number; score: number }> = [];
    for (let i = 0; i < model.columns.length; i += 1) {
      const values = rows.map((r) => (r.cells[i] ?? '').replace(/\s+/g, ' ').trim());
      if (!values.every(isSafeKeyValue) || new Set(values).size !== values.length) continue;
      usable.push({ index: i, score: values.every(looksLikeIdentifier) ? 0 : 1 });
    }
    usable.sort((a, b) => a.score - b.score || a.index - b.index);
    const best = usable[0];
    if (best) return { by: 'column', index: best.index, column: columnRef(model, best.index) };
  }
  if (rows.length >= 1) {
    for (const attr of KEY_ATTRS) {
      const values = rows.map((r) => r.attrs[attr] ?? '');
      if (values.some((v) => !v) || new Set(values).size !== values.length) continue;
      if (attr === 'row-id' && values.some((v) => /^\d{1,3}$/.test(v))) continue;
      if (values.some((v) => sanitizeDiagnosticText(v) !== v || redactSensitiveText(v) !== v)) continue;
      return { by: 'attr', attr };
    }
  }
  return { by: 'index', fragile: true };
}
