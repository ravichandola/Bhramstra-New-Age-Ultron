import { redactSensitiveText } from '../regression/redact';
import { looksPersonal } from './form';
import type { ColumnRef, RowRef, TableCheck, TableMatch, TableSpec } from './types';

/** Rewrites a piece of text; the default is the report redaction (emails, phones, long numbers, tokens). */
export type TextRedactor = (text: string) => string;

const column = (c: ColumnRef, redact: TextRedactor): ColumnRef => ({ ...c, name: redact(c.name) });

function row(r: RowRef, redact: TextRedactor): RowRef {
  if (r.by === 'cell') return { ...r, column: column(r.column, redact), value: redact(r.value) };
  if (r.by === 'attr') return { ...r, value: redact(r.value) };
  return r;
}

function match(m: TableMatch, redact: TextRedactor): TableMatch {
  if (m.op === 'equals' || m.op === 'contains') return { ...m, value: redact(m.value) };
  if (m.op === 'matches') return { ...m, pattern: redact(m.pattern) };
  return m;
}

function check(c: TableCheck, redact: TextRedactor): TableCheck {
  switch (c.type) {
    case 'rowCount': return c;
    case 'row': return { ...c, row: row(c.row, redact) };
    case 'cell': return { ...c, row: row(c.row, redact), column: column(c.column, redact), match: match(c.match, redact) };
    case 'column': return { ...c, column: column(c.column, redact), match: match(c.match, redact) };
    default: return { ...c, column: column(c.column, redact) };
  }
}

/** The report redaction, plus whatever the form warned about as personal (bare phone digits, long numbers). */
export const redactTableText: TextRedactor = (text) => {
  const redacted = redactSensitiveText(text);
  return redacted === text && looksPersonal(text) ? '[redacted]' : redacted;
};

/**
 * A table check as it leaves the computer on team upload: the row key value, the expected text or pattern, and the
 * column names pass the redaction, so a personal value is replaced (the shared check then fails, by design) and a
 * plain one is kept. Layout selectors and the locale carry no cell data and stay.
 */
export function redactTableSpec(spec: TableSpec, redact: TextRedactor = redactTableText): TableSpec {
  return { ...spec, columns: spec.columns.map((c) => column(c, redact)), check: check(spec.check, redact) };
}
