import { blankCheck, describeTableCheck, type TableSpec, type TestCaseStep } from '../shared-kernel/testCases';

/** A table a recording captured: its columns and layout, and where it lives on the page. */
export interface RecordedTable {
  /** Words that tell tables apart: where it is and its columns. */
  label: string;
  table: TableSpec;
  target: string;
  frameSelector?: string;
}

type WithSteps = { steps: readonly Pick<TestCaseStep, 'assertion' | 'table' | 'target' | 'frameSelector'>[] };

/**
 * The distinct tables the recording captured, one per frame, root and column list, taken from the steps that check
 * a table. Each comes with a blank row-count check to start from. Only the headers were captured, never the data.
 */
export function tablesFromRecording(testCase: WithSteps): RecordedTable[] {
  const seen = new Set<string>();
  const found: RecordedTable[] = [];
  for (const s of testCase.steps) {
    if (s.assertion !== 'table' || !s.table || !Array.isArray(s.table.columns) || s.table.columns.length === 0) continue;
    const key = [s.frameSelector ?? '', s.target, ...s.table.columns.map((c) => c.key ?? c.name)].join('\u0000');
    if (seen.has(key)) continue;
    seen.add(key);
    found.push({
      label: `${s.target || 'Table'}: ${s.table.columns.map((c) => c.name).join(', ')}`,
      table: { ...s.table, check: blankCheck('rowCount', s.table.columns) },
      target: s.target,
      ...(s.frameSelector ? { frameSelector: s.frameSelector } : {}),
    });
  }
  return found;
}

/** A step that checks `choice`. It has no recorded action: nothing is done, the table is only looked at. */
export function newTableCheckStep(testCase: { steps: readonly unknown[] }, choice: RecordedTable): TestCaseStep {
  const summary = describeTableCheck(choice.table);
  return {
    id: `tcs-web-${crypto.randomUUID().slice(0, 8)}`,
    step: testCase.steps.length + 1,
    action: 'Check the table',
    expected: summary,
    assertion: 'table',
    assertValue: summary,
    table: choice.table,
    target: choice.target,
    ...(choice.frameSelector ? { frameSelector: choice.frameSelector } : {}),
    observed: '',
    validation: 'inferred',
    included: true,
    edited: true,
  };
}
