import { Field, Input, Note, Select } from '@bhramastra/ui';
import type { SharedTestCaseStep } from '../../domain/testCase';
import {
  applyChange, blankMatch, blankRow, CHECK_TYPE_OPTIONS, isEditable, CMP_OPTIONS, describeTableCheck, DIRECTION_OPTIONS, looksPersonal,
  MATCH_OPTIONS, QUANTIFIER_OPTIONS, ROW_ATTRIBUTE_OPTIONS, SORT_AS_OPTIONS, tableProblems, typedValues,
  type CheckType, type Cmp, type ColumnRef, type MatchOp, type RowRef, type TableCheck, type TableMatch, type TableSpec,
} from '../../shared-kernel/testCases';

const PERSONAL_WARNING = 'This looks like personal data. It is kept on this computer; when shared with your team it is replaced and this check will then fail. Prefer a pattern or another column.';

function ColumnSelect({ id, label, columns, value, onChange }: { id: string; label: string; columns: ColumnRef[]; value: ColumnRef; onChange: (c: ColumnRef) => void }) {
  const known = columns.some((c) => c.name === value.name);
  return (
    <Field label={label} id={id} className="min-w-[150px]">
      <Select
        id={id}
        data-testid={id}
        value={value.name}
        onChange={(e) => onChange(columns.find((c) => c.name === e.target.value) ?? { name: e.target.value })}
      >
        {!known && <option value={value.name}>{value.name || 'Choose a column'}</option>}
        {columns.map((c, i) => <option key={`${c.key ?? c.name}-${i}`} value={c.name}>{c.name || `Column ${i + 1}`}</option>)}
      </Select>
    </Field>
  );
}

function RowFields({ id, columns, row, onChange }: { id: string; columns: ColumnRef[]; row: RowRef; onChange: (r: RowRef) => void }) {
  return (
    <div className="flex flex-wrap items-end gap-3">
      <Field label="Find the row by" id={`${id}-by`} className="min-w-[150px]">
        <Select id={`${id}-by`} data-testid={`${id}-by`} value={row.by} onChange={(e) => onChange(blankRow(e.target.value as RowRef['by'], columns))}>
          <option value="cell">A value in a column</option>
          <option value="attr">A row attribute</option>
          <option value="index">Row number (breaks when rows move)</option>
        </Select>
      </Field>
      {row.by === 'cell' && (
        <>
          <ColumnSelect id={`${id}-column`} label="Row key column" columns={columns} value={row.column} onChange={(column) => onChange({ ...row, column })} />
          <Field label="Row key value" id={`${id}-value`} className="min-w-[160px] flex-1">
            <Input id={`${id}-value`} data-testid={`${id}-value`} value={row.value} onChange={(e) => onChange({ ...row, value: e.target.value })} />
          </Field>
        </>
      )}
      {row.by === 'attr' && (
        <>
          <Field label="Attribute" id={`${id}-attr`} className="min-w-[150px]">
            <Select id={`${id}-attr`} data-testid={`${id}-attr`} value={row.attr} onChange={(e) => onChange({ ...row, attr: e.target.value as typeof row.attr })}>
              {ROW_ATTRIBUTE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
          </Field>
          <Field label="Attribute value" id={`${id}-value`} className="min-w-[160px] flex-1">
            <Input id={`${id}-value`} data-testid={`${id}-value`} value={row.value} onChange={(e) => onChange({ ...row, value: e.target.value })} />
          </Field>
        </>
      )}
      {row.by === 'index' && (
        <Field label="Row number" id={`${id}-value`} className="w-[110px]">
          <Input id={`${id}-value`} data-testid={`${id}-value`} type="number" min={1} value={row.value} onChange={(e) => onChange({ by: 'index', value: Math.max(1, Math.trunc(Number(e.target.value)) || 1) })} />
        </Field>
      )}
    </div>
  );
}

function MatchFields({ id, match, onChange }: { id: string; match: TableMatch; onChange: (m: TableMatch) => void }) {
  return (
    <div className="flex flex-wrap items-end gap-3">
      <Field label="The cell" id={`${id}-op`} className="min-w-[160px]">
        <Select id={`${id}-op`} data-testid={`${id}-op`} value={match.op} onChange={(e) => onChange(blankMatch(e.target.value as MatchOp, match))}>
          {MATCH_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </Select>
      </Field>
      {(match.op === 'equals' || match.op === 'contains') && (
        <Field label="Expected text" id={`${id}-text`} className="min-w-[160px] flex-1">
          <Input id={`${id}-text`} data-testid={`${id}-text`} value={match.value} onChange={(e) => onChange({ ...match, value: e.target.value })} />
        </Field>
      )}
      {match.op === 'matches' && (
        <Field label="Pattern (regular expression)" id={`${id}-pattern`} className="min-w-[160px] flex-1">
          <Input id={`${id}-pattern`} data-testid={`${id}-pattern`} value={match.pattern} onChange={(e) => onChange({ ...match, pattern: e.target.value })} />
        </Field>
      )}
      {match.op === 'number' && (
        <>
          <Field label="Is" id={`${id}-cmp`} className="min-w-[130px]">
            <Select id={`${id}-cmp`} data-testid={`${id}-cmp`} value={match.cmp} onChange={(e) => onChange({ ...match, cmp: e.target.value as Cmp })}>
              {CMP_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
          </Field>
          <Field label="Number" id={`${id}-number`} className="w-[120px]">
            <Input id={`${id}-number`} data-testid={`${id}-number`} type="number" value={match.value} onChange={(e) => onChange({ ...match, value: Number(e.target.value) || 0 })} />
          </Field>
        </>
      )}
      {(match.op === 'equals' || match.op === 'contains' || match.op === 'matches') && (
        <label className="flex items-center gap-1.5 pb-2 text-[12.5px] text-text">
          <input type="checkbox" data-testid={`${id}-ignore-case`} checked={Boolean(match.ignoreCase)} onChange={(e) => onChange({ ...match, ignoreCase: e.target.checked })} />
          Ignore capital letters
        </label>
      )}
    </div>
  );
}

/** Edits the table check of a step: which check, which row and column, and what the cells should show. */
export function TableCheckEditor({ step, index, onChangeStep }: {
  step: SharedTestCaseStep;
  index: number;
  onChangeStep: (stepId: string, patch: Partial<SharedTestCaseStep>) => void;
}) {
  const spec = step.table;
  if (!spec) return <Note tone="error">This step has no table check to edit.</Note>;
  if (!isEditable(spec)) return <Note tone="error">This table check is incomplete or from a newer version, so it cannot be edited here. Remove the step and add the check again.</Note>;
  const id = `table-check-${index}`;
  const { check, columns } = spec;
  const update = (next: TableSpec) => onChangeStep(step.id, { table: next, assertValue: describeTableCheck(next) });
  const change = (patch: Partial<TableCheck>) => update(applyChange(spec, patch));
  const problems = tableProblems(spec);
  const personal = typedValues(check).some(looksPersonal);

  return (
    <div className="flex flex-col gap-2" data-testid={`table-check-editor-${index}`}>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Table check" id={`${id}-type`} className="min-w-[160px]">
          <Select id={`${id}-type`} data-testid={`${id}-type`} value={check.type} onChange={(e) => change({ type: e.target.value as CheckType })}>
            {CHECK_TYPE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
        </Field>
        {check.type === 'rowCount' && (
          <>
            <Field label="Rows" id={`${id}-cmp`} className="min-w-[130px]">
              <Select id={`${id}-cmp`} data-testid={`${id}-cmp`} value={check.cmp} onChange={(e) => change({ cmp: e.target.value as Cmp })}>
                {CMP_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </Select>
            </Field>
            <Field label="Number of rows" id={`${id}-count`} className="w-[120px]">
              <Input id={`${id}-count`} data-testid={`${id}-count`} type="number" min={0} value={check.value} onChange={(e) => change({ value: Math.max(0, Math.trunc(Number(e.target.value)) || 0) })} />
            </Field>
          </>
        )}
        {check.type === 'row' && (
          <Field label="The row" id={`${id}-present`} className="min-w-[140px]">
            <Select id={`${id}-present`} data-testid={`${id}-present`} value={check.present ? 'yes' : 'no'} onChange={(e) => change({ present: e.target.value === 'yes' })}>
              <option value="yes">Exists</option>
              <option value="no">Does not exist</option>
            </Select>
          </Field>
        )}
        {check.type === 'column' && (
          <Field label="Rows" id={`${id}-quantifier`} className="min-w-[130px]">
            <Select id={`${id}-quantifier`} data-testid={`${id}-quantifier`} value={check.quantifier} onChange={(e) => change({ quantifier: e.target.value as typeof check.quantifier })}>
              {QUANTIFIER_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
          </Field>
        )}
        {(check.type === 'column' || check.type === 'sorted' || check.type === 'cell') && (
          <ColumnSelect id={`${id}-column`} label={check.type === 'cell' ? 'Cell column' : 'Column'} columns={columns} value={check.column} onChange={(column) => change({ column })} />
        )}
        {check.type === 'sorted' && (
          <>
            <Field label="Order" id={`${id}-direction`} className="min-w-[130px]">
              <Select id={`${id}-direction`} data-testid={`${id}-direction`} value={check.direction} onChange={(e) => change({ direction: e.target.value as typeof check.direction })}>
                {DIRECTION_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </Select>
            </Field>
            <Field label="Sorted as" id={`${id}-as`} className="min-w-[110px]">
              <Select id={`${id}-as`} data-testid={`${id}-as`} value={check.as} onChange={(e) => change({ as: e.target.value as typeof check.as })}>
                {SORT_AS_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </Select>
            </Field>
          </>
        )}
      </div>
      {(check.type === 'row' || check.type === 'cell') && (
        <RowFields id={`${id}-row`} columns={columns} row={check.row} onChange={(row) => change({ row } as Partial<TableCheck>)} />
      )}
      {(check.type === 'cell' || check.type === 'column') && (
        <MatchFields id={`${id}-match`} match={check.match} onChange={(match) => change({ match } as Partial<TableCheck>)} />
      )}
      {spec.scope === 'rendered' && <Note>Rows on the page only: this check does not see rows that are not loaded or on other pages.</Note>}
      {spec.fragile && <Note icon>This check finds its row by position, so it can break when rows move.</Note>}
      {personal && <Note icon live="polite" data-testid={`${id}-personal`}>{PERSONAL_WARNING}</Note>}
      {problems.length > 0 && (
        <Note tone="error" icon live="polite" data-testid={`${id}-problems`}>
          {problems.join(' ')}
        </Note>
      )}
    </div>
  );
}
