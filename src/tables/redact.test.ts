import { describe, expect, it } from 'vitest';
import { redactTestCaseForUpload, redactRecordingForUpload } from '../backend/redactForUpload';
import type { TestCase } from '../testcase/types';
import type { RecordingSession } from '../types/session';
import { describeTableCheck } from './describe';
import { redactTableSpec } from './redact';
import type { TableSpec } from './types';

const cell = (rowValue: string, value: string): TableSpec => ({
  version: 1, source: 'native', scope: 'all', locale: 'en-US',
  columns: [{ name: 'Email', key: 'email' }, { name: 'Status' }],
  check: { type: 'cell', row: { by: 'cell', column: { name: 'Email' }, value: rowValue }, column: { name: 'Status' }, match: { op: 'equals', value } },
});

describe('redactTableSpec', () => {
  it('replaces a personal-looking row key and expected value', () => {
    const out = redactTableSpec(cell('asha@acme.in', 'call +919876543210'));
    const text = JSON.stringify(out);
    expect(text).not.toContain('asha@acme.in');
    expect(text).not.toContain('9876543210');
    expect(out.check).toMatchObject({ type: 'cell', row: { by: 'cell', value: '[email]' } });
  });

  it('also replaces what the form warns about but the report redaction misses, such as bare phone digits', () => {
    const text = JSON.stringify(redactTableSpec(cell('9876543210', '98765 43210')));
    expect(text).not.toContain('9876543210');
    expect(text).not.toContain('98765 43210');
  });

  it('keeps a plain value, the layout and the locale', () => {
    const plain = { ...cell('INV-001', 'Paid'), layout: { rowSelector: '.r', cellSelector: '.c' } };
    expect(redactTableSpec(plain)).toEqual(plain);
  });

  it('replaces a token in a pattern and in a column rule, and a long number in a row attribute', () => {
    const token = ['sk', 'live', 'abcdefghijklmnopqrstuvwxyz0123'].join('_');
    const column: TableSpec = { ...cell('x', 'y'), check: { type: 'column', column: { name: 'Key' }, quantifier: 'every', match: { op: 'matches', pattern: token } } };
    expect(JSON.stringify(redactTableSpec(column))).not.toContain(token);
    const attr: TableSpec = { ...cell('x', 'y'), check: { type: 'row', row: { by: 'attr', attr: 'data-id', value: '4111 1111 1111 1111' }, present: true } };
    expect(JSON.stringify(redactTableSpec(attr))).not.toContain('4111');
  });

  it('redacts a column name that holds personal data, in the column list and the check', () => {
    const named: TableSpec = { ...cell('a', 'b'), columns: [{ name: 'asha@acme.in' }], check: { type: 'sorted', column: { name: 'asha@acme.in' }, direction: 'asc', as: 'text' } };
    expect(JSON.stringify(redactTableSpec(named))).not.toContain('asha@acme.in');
  });

  it('leaves row count and row number checks as they are', () => {
    const count: TableSpec = { ...cell('a', 'b'), check: { type: 'rowCount', cmp: 'eq', value: 3 } };
    expect(redactTableSpec(count).check).toEqual(count.check);
    const index: TableSpec = { ...cell('a', 'b'), check: { type: 'row', row: { by: 'index', value: 2 }, present: false } };
    expect(redactTableSpec(index).check).toEqual(index.check);
  });

  it('does not change the original', () => {
    const original = cell('asha@acme.in', 'x');
    redactTableSpec(original);
    expect(JSON.stringify(original)).toContain('asha@acme.in');
  });
});

const session = { id: 's1', targetId: 't', targetLabel: 'Shop', origin: 'x', entryRoute: '/', status: 'stopped', collector: 'Stopped', startedAt: 0, stoppedAt: 1, segments: [], gaps: [] } as RecordingSession;

describe('table checks on team upload', () => {
  const personal = cell('asha@acme.in', 'Paid');
  it('redacts step.table in the shared test case, not the local one', () => {
    const tc: TestCase = {
      id: 's1', sessionId: 's1', title: 't', objective: '', preconditions: '', status: 'draft', generatedAt: 1,
      steps: [{ id: 'st1', step: 1, action: 'Check', expected: '', assertion: 'table', assertValue: 'In the row where Email = "asha@acme.in", Status equals "Paid"', target: '#t', observed: '', validation: 'inferred', included: true, table: personal } as TestCase['steps'][number]],
    };
    const wire = redactTestCaseForUpload(tc);
    expect(JSON.stringify(wire.steps[0])).not.toContain('asha@acme.in');
    expect(wire.steps[0]!.table).toMatchObject({ check: { row: { value: '[email]' }, match: { value: 'Paid' } } });
    expect(JSON.stringify(tc.steps[0]!.table)).toContain('asha@acme.in');
  });

  it('redacts checkpoint.table in the recording', () => {
    const out = redactRecordingForUpload({
      session, actions: [],
      checkpoints: [{ id: 'c1', sessionId: 's1', kind: 'table', selector: '#t', expectedValue: 'x', actualValue: 'Passed', status: 'pass', createdAt: 1, table: personal }],
    });
    expect(JSON.stringify(out.checkpoints[0]!.table)).not.toContain('asha@acme.in');
  });

  it('replaces bare phone digits in the spec and in the summaries, on both upload paths', () => {
    const phone = cell('9876543210', '98765 43210');
    const summary = describeTableCheck(phone);
    const tc: TestCase = {
      id: 's1', sessionId: 's1', title: 't', objective: '', preconditions: '', status: 'draft', generatedAt: 1,
      steps: [{ id: 'st1', step: 1, action: 'Check', expected: summary, assertion: 'table', assertValue: summary, target: '#t', observed: '', validation: 'inferred', included: true, table: phone } as TestCase['steps'][number]],
    };
    const step = JSON.stringify(redactTestCaseForUpload(tc).steps[0]);
    expect(step).not.toContain('9876543210');
    expect(step).not.toContain('98765 43210');
    const rec = JSON.stringify(redactRecordingForUpload({
      session, actions: [],
      checkpoints: [{ id: 'c1', sessionId: 's1', kind: 'table', selector: '#t', expectedValue: summary, actualValue: 'x', status: 'pass', createdAt: 1, table: phone }],
    }).checkpoints[0]);
    expect(rec).not.toContain('9876543210');
    expect(rec).not.toContain('98765 43210');
  });
});
