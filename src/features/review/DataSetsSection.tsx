import { ThemedSelect } from '@bhramastra/ui';
import { ChevronDown, ClipboardPaste, Lock, Plus, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { ELEMENT_CHECKPOINT_KINDS, CHECKPOINT_KIND_LABELS, kindNeedsValue } from '../../shared/checkpointKinds';
import { useTestCaseStore } from '../../store/useTestCaseStore';
import { dataSetColumns, parseDataTable, rowName, type DataSetColumn } from '../../testcase/dataSets';
import type { TestCase, TestCaseRecording, TestDataOutcome, TestDataRow } from '../../testcase/types';
import type { CheckpointKind } from '../../types/session';

const cellField =
  'w-full min-w-[96px] rounded-[var(--radius-btn)] border border-line bg-bg px-2 py-1.5 text-[12.5px] text-text outline-none placeholder:text-muted focus:border-accent disabled:opacity-70';
const headCell = 'whitespace-nowrap px-2 py-1.5 text-left text-[11.5px] font-semibold text-muted';
const linkButton = 'inline-flex min-h-[44px] items-center gap-1 px-2 text-[12.5px] font-semibold text-accent-text hover:underline disabled:opacity-50';

interface RowProps {
  tcId: string;
  row: TestDataRow;
  index: number;
  columns: DataSetColumn[];
  steps: TestCase['steps'];
  locked: boolean;
}

/** The expectation a negative row checks instead of the step's own, and whether the journey ends there. */
function OutcomeEditor({ tcId, row, steps, locked, outcome }: Omit<RowProps, 'index' | 'columns'> & { outcome: TestDataOutcome }) {
  const updateDataRow = useTestCaseStore((s) => s.updateDataRow);
  const set = (patch: Partial<TestDataOutcome>) => void updateDataRow(tcId, row.id, { outcome: { ...outcome, ...patch } });
  const stepOptions = steps
    .filter((s) => s.actionId && s.included)
    .map((s) => ({ value: s.id, label: `${s.step}. ${(s.action || 'Untitled step').slice(0, 60)}` }));
  const known = stepOptions.some((o) => o.value === outcome.stepId);
  return (
    <div className="flex flex-col gap-2 rounded-[var(--radius-btn)] border border-line bg-card p-3" data-testid={`ds-outcome-${row.id}`}>
      <div className="flex flex-col gap-1 text-[12px] font-medium text-muted">
        <span id={`ds-step-${row.id}`}>At step</span>
        <ThemedSelect
          id={`ds-step-select-${row.id}`}
          testId={`ds-outcome-step-${row.id}`}
          labelledBy={`ds-step-${row.id}`}
          value={known ? outcome.stepId : ''}
          disabled={locked}
          compact
          options={[...(known ? [] : [{ value: '', label: 'Choose a step', disabled: true }]), ...stepOptions]}
          onChange={(stepId) => set({ stepId })}
        />
      </div>
      <div className="flex flex-col gap-1 text-[12px] font-medium text-muted">
        <span id={`ds-kind-${row.id}`}>Check</span>
        <ThemedSelect
          id={`ds-kind-select-${row.id}`}
          testId={`ds-outcome-kind-${row.id}`}
          labelledBy={`ds-kind-${row.id}`}
          value={outcome.assertion}
          disabled={locked}
          compact
          options={ELEMENT_CHECKPOINT_KINDS.map((k) => ({ value: k, label: CHECKPOINT_KIND_LABELS[k] }))}
          onChange={(value) => set({ assertion: value as CheckpointKind })}
        />
      </div>
      {kindNeedsValue(outcome.assertion) && (
        <label className="flex flex-col gap-1 text-[12px] font-medium text-muted">
          Expected
          <input className={cellField} value={outcome.value} disabled={locked} placeholder="Invalid PAN" data-testid={`ds-outcome-value-${row.id}`} onChange={(e) => set({ value: e.target.value })} />
        </label>
      )}
      <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-[12.5px] text-text">
        <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={outcome.stopAfter} disabled={locked} data-testid={`ds-outcome-stop-${row.id}`} onChange={(e) => set({ stopAfter: e.target.checked })} />
        Ends here: later steps do not run for this row
      </label>
      {!locked && (
        <button type="button" className={`${linkButton} self-start !px-0 text-muted`} data-testid={`ds-outcome-clear-${row.id}`} onClick={() => void updateDataRow(tcId, row.id, { outcome: undefined })}>
          Use the recorded expectations
        </button>
      )}
    </div>
  );
}

function DataRow({ tcId, row, index, columns, steps, locked }: RowProps) {
  const updateDataRow = useTestCaseStore((s) => s.updateDataRow);
  const removeDataRow = useTestCaseStore((s) => s.removeDataRow);
  const [open, setOpen] = useState(false);
  const name = rowName(row, index);
  const lastStep = [...steps].reverse().find((s) => s.actionId && s.included);
  const startOutcome = () => {
    setOpen(true);
    if (!row.outcome && lastStep) void updateDataRow(tcId, row.id, { outcome: { stepId: lastStep.id, assertion: 'text_contains', value: '', stopAfter: true } });
  };
  const summary = row.outcome
    ? `Step ${steps.find((s) => s.id === row.outcome!.stepId)?.step ?? '?'}: ${CHECKPOINT_KIND_LABELS[row.outcome.assertion]}${row.outcome.value ? ` "${row.outcome.value}"` : ''}${row.outcome.stopAfter ? ', ends' : ''}`
    : 'As recorded';
  return (
    <>
      <tr className={`border-t border-line align-top ${row.enabled ? '' : 'opacity-60'}`} data-testid={`ds-row-${index + 1}`}>
        <td className="px-2 py-1.5">
          <input
            type="checkbox"
            className="mt-2 size-4 accent-[var(--accent)]"
            checked={row.enabled}
            disabled={locked}
            aria-label={`Run ${name}`}
            data-testid={`ds-enabled-${index + 1}`}
            onChange={(e) => void updateDataRow(tcId, row.id, { enabled: e.target.checked })}
          />
        </td>
        <td className="px-2 py-1.5">
          <input className={cellField} value={row.name} placeholder={`Row ${index + 1}`} disabled={locked} aria-label={`Name of row ${index + 1}`} data-testid={`ds-name-${index + 1}`} onChange={(e) => void updateDataRow(tcId, row.id, { name: e.target.value })} />
        </td>
        {columns.map((c) => (
          <td key={c.actionId} className="px-2 py-1.5">
            {c.editable ? (
              <input
                className={cellField}
                value={row.values[c.actionId] ?? ''}
                placeholder={row.redacted?.includes(c.actionId) ? 'Not shared: fill in' : c.recorded || 'Recorded'}
                disabled={locked}
                aria-label={`${c.column} for ${name}`}
                data-testid={`ds-cell-${index + 1}-${c.actionId}`}
                onChange={(e) => void updateDataRow(tcId, row.id, { values: { ...row.values, [c.actionId]: e.target.value } })}
              />
            ) : (
              <span className="inline-flex min-h-[32px] items-center gap-1 whitespace-nowrap text-[12px] text-muted" data-testid={`ds-secret-${index + 1}-${c.actionId}`}>
                <Lock size={11} aria-hidden="true" /> from environment
              </span>
            )}
          </td>
        ))}
        <td className="px-2 py-1.5">
          <button
            type="button"
            className="min-h-[32px] max-w-[200px] truncate text-left text-[12px] text-accent-text hover:underline disabled:text-muted"
            aria-expanded={open}
            aria-controls={`ds-outcome-row-${row.id}`}
            title={summary}
            disabled={locked && !row.outcome}
            data-testid={`ds-outcome-toggle-${index + 1}`}
            onClick={() => (open ? setOpen(false) : startOutcome())}
          >
            {summary}
          </button>
        </td>
        <td className="px-1 py-1">
          {!locked && (
            <button type="button" className="inline-flex size-11 items-center justify-center rounded-[var(--radius-btn)] text-muted hover:bg-card hover:text-danger" aria-label={`Delete ${name}`} data-testid={`ds-delete-${index + 1}`} onClick={() => void removeDataRow(tcId, row.id)}>
              <Trash2 size={14} aria-hidden="true" />
            </button>
          )}
        </td>
      </tr>
      {open && row.outcome && (
        <tr id={`ds-outcome-row-${row.id}`}>
          <td colSpan={columns.length + 4} className="px-2 pb-2">
            <OutcomeEditor tcId={tcId} row={row} steps={steps} locked={locked} outcome={row.outcome} />
          </td>
        </tr>
      )}
    </>
  );
}

/** Pasted table → new rows. Problems are listed; nothing is added when no column matched. */
function PasteBox({ tcId, columns, onDone }: { tcId: string; columns: DataSetColumn[]; onDone: () => void }) {
  const addDataRows = useTestCaseStore((s) => s.addDataRows);
  const [text, setText] = useState('');
  const [problems, setProblems] = useState<string[]>([]);
  const add = async () => {
    const parsed = parseDataTable(text, columns);
    setProblems(parsed.problems);
    if (parsed.rows.length === 0) return;
    await addDataRows(tcId, parsed.rows);
    setText('');
    if (parsed.problems.length === 0) onDone();
  };
  const header = ['Row', ...columns.filter((c) => c.editable).map((c) => c.column)].join(', ');
  return (
    <div className="flex flex-col gap-2 px-4 pb-3" data-testid="ds-paste">
      <label className="flex flex-col gap-1 text-[12px] font-medium text-muted">
        Paste rows copied from a spreadsheet (or CSV) with a header row
        <textarea className={`${cellField} min-h-[80px] font-mono`} value={text} placeholder={header} data-testid="ds-paste-text" onChange={(e) => setText(e.target.value)} />
      </label>
      <p className="m-0 text-[11.5px] text-muted">Columns: {header}. An empty cell keeps the recorded value.</p>
      {problems.length > 0 && (
        <ul role="status" className="m-0 flex list-disc flex-col gap-0.5 pl-5 text-[12px] text-warning" data-testid="ds-paste-problems">
          {problems.map((p) => <li key={p}>{p}</li>)}
        </ul>
      )}
      <div className="flex gap-2">
        <button type="button" className={`${linkButton} !px-0`} disabled={!text.trim()} data-testid="ds-paste-add" onClick={() => void add()}>Add rows</button>
        <button type="button" className={`${linkButton} text-muted`} data-testid="ds-paste-cancel" onClick={onDone}>Cancel</button>
      </div>
    </div>
  );
}

/**
 * "Test data": the test runs once per enabled row, each with its own typed values and, for a negative path, its
 * own expected result. Secret fields always come from the environment and cannot be filled in here.
 */
export function DataSetsSection({ testCase, locked, recording }: { testCase: TestCase; locked: boolean; recording?: TestCaseRecording }) {
  const addDataRows = useTestCaseStore((s) => s.addDataRows);
  const rows = testCase.dataSets ?? [];
  const [open, setOpen] = useState(rows.length > 0);
  const [pasting, setPasting] = useState(false);
  const columns = useMemo(() => dataSetColumns(testCase, testCase.recording ?? recording), [testCase, recording]);
  const enabled = rows.filter((r) => r.enabled).length;
  if (locked && rows.length === 0) return null;
  const regionId = `ds-${testCase.id}`;

  return (
    <section aria-label="Test data" data-testid="ds-section" className="border-t border-line">
      <div className="flex items-center justify-between gap-2 bg-bg/40 px-4 py-2">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={regionId}
          data-testid="ds-toggle"
          onClick={() => setOpen((v) => !v)}
          className="inline-flex min-h-[44px] min-w-0 items-center gap-1 text-left text-[12.5px] font-semibold text-accent-text"
        >
          <ChevronDown size={15} aria-hidden="true" className={`shrink-0 transition-transform ${open ? '' : '-rotate-90'}`} />
          Test data{rows.length ? ` · ${enabled} of ${rows.length} ${rows.length === 1 ? 'row runs' : 'rows run'}` : ''}
        </button>
        {!locked && (
          <span className="flex shrink-0 items-center">
            <button type="button" className={linkButton} data-testid="ds-paste-open" onClick={() => { setOpen(true); setPasting(true); }}>
              <ClipboardPaste size={13} aria-hidden="true" /> Paste
            </button>
            <button type="button" className={linkButton} data-testid="ds-add" onClick={() => { setOpen(true); void addDataRows(testCase.id); }}>
              <Plus size={13} aria-hidden="true" /> Add row
            </button>
          </span>
        )}
      </div>
      <div id={regionId} hidden={!open}>
        <p className="m-0 px-4 pb-2 pt-1 text-[12px] leading-snug text-muted">
          {columns.length === 0
            ? 'This test case types no values a row can change. A row can still expect a different result.'
            : 'Record once, run with many values: each enabled row is its own run and result. An empty cell keeps the recorded value.'}
        </p>
        {pasting && !locked && <PasteBox tcId={testCase.id} columns={columns} onDone={() => setPasting(false)} />}
        {rows.length > 0 && (
          <div className="overflow-x-auto px-2 pb-3">
            <table className="w-full border-collapse" data-testid="ds-table">
              <thead>
                <tr>
                  <th className={headCell}><span className="sr-only">Runs</span></th>
                  <th className={headCell}>Row</th>
                  {columns.map((c) => (
                    <th key={c.actionId} className={headCell} title={c.recorded ? `Recorded: ${c.recorded}` : undefined}>{c.column}</th>
                  ))}
                  <th className={headCell}>Expected result</th>
                  <th className={headCell}><span className="sr-only">Delete</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => (
                  <DataRow key={row.id} tcId={testCase.id} row={row} index={index} columns={columns} steps={testCase.steps} locked={locked} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
