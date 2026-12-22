import { Trash2 } from 'lucide-react';
import { useId } from 'react';
import {
  blankTest,
  EXTRACTION_SOURCES,
  TEST_TYPES,
  testErrors,
  type ExtractionRow,
  type TestRow,
  type TestType,
} from '../../domain/requestTests';

const field = 'min-w-0 rounded-lg border border-wb-line bg-wb-obsidian px-2 py-1.5 text-[12.5px] text-wb-text outline-none focus:border-wb-accent/60 disabled:opacity-60';
const addButton = 'rounded-md border-0 bg-transparent px-2 py-1 text-[12px] font-medium text-wb-muted transition hover:bg-wb-elevated hover:text-wb-accent-soft disabled:opacity-50';

const nextId = (rows: ReadonlyArray<{ id: number }>) => (rows.length ? Math.max(...rows.map((row) => row.id)) + 1 : 0);

/**
 * Checks on the response and values to keep for later requests. Both are saved with the request. A row that is not
 * valid says why next to it, and the request cannot be saved until it is fixed or removed.
 */
export function RequestTestsEditor({ tests, extractions, onChange, readOnly = false }: {
  tests: TestRow[];
  extractions: ExtractionRow[];
  onChange: (next: { tests?: TestRow[]; extractions?: ExtractionRow[] }) => void;
  readOnly?: boolean;
}) {
  const testsId = useId();
  const extractionsId = useId();
  const errors = testErrors(tests, extractions);

  const setTest = (id: number, patch: Partial<TestRow>) => onChange({ tests: tests.map((row) => (row.id === id ? { ...row, ...patch } : row)) });
  const changeType = (row: TestRow, type: TestType) => {
    const fresh = blankTest(row.id, type);
    setTest(row.id, { type, op: fresh.op, target: fresh.target, expected: fresh.expected });
  };
  const setExtraction = (id: number, patch: Partial<ExtractionRow>) =>
    onChange({ extractions: extractions.map((row) => (row.id === id ? { ...row, ...patch } : row)) });

  return (
    <div className="flex flex-col gap-6">
      <fieldset aria-labelledby={testsId} className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
        <div className="flex items-center justify-between gap-2">
          <span id={testsId} className="text-[11px] font-semibold uppercase tracking-wider text-wb-dim">Checks on the response</span>
          <button type="button" className={addButton} disabled={readOnly || tests.length >= 50} onClick={() => onChange({ tests: [...tests, blankTest(nextId(tests))] })}>
            + Add check
          </button>
        </div>
        {tests.length === 0 ? (
          <p className="m-0 rounded-xl border border-dashed border-wb-line px-3 py-6 text-center text-[12px] text-wb-dim">
            No checks yet. They run after each Send, and a check that cannot run says <strong className="text-wb-muted">Not checked</strong>, never Passed.
          </p>
        ) : tests.map((row, index) => {
          const spec = TEST_TYPES[row.type];
          const error = errors.get(`test-${row.id}`);
          const label = `Check ${index + 1}`;
          const showValue = row.op !== 'exists';
          return (
            <div key={row.id} className="flex flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-wb-line bg-wb-panel/70 p-1.5">
                <select aria-label={`${label} type`} className={field} disabled={readOnly} value={row.type} onChange={(e) => changeType(row, e.target.value as TestType)}>
                  {Object.entries(TEST_TYPES).map(([value, t]) => <option key={value} value={value}>{t.label}</option>)}
                </select>
                {spec.target && (
                  <input aria-label={`${label} ${spec.target}`} placeholder={spec.target} className={`${field} w-56 font-mono`} disabled={readOnly} value={row.target}
                    onChange={(e) => setTest(row.id, { target: e.target.value })} />
                )}
                <select aria-label={`${label} condition`} className={field} disabled={readOnly} value={row.op} onChange={(e) => setTest(row.id, { op: e.target.value })}>
                  {spec.ops.map((op) => <option key={op.value} value={op.value}>{op.label}</option>)}
                </select>
                {showValue && spec.expected && (row.type === 'jsonSchema' ? (
                  <textarea aria-label={`${label} ${spec.expected}`} rows={4} className={`${field} w-full font-mono`} disabled={readOnly} value={row.expected}
                    onChange={(e) => setTest(row.id, { expected: e.target.value })} />
                ) : (
                  <input aria-label={`${label} ${spec.expected}`} placeholder={spec.expected} className={`${field} min-w-40 flex-1 font-mono`} disabled={readOnly} value={row.expected}
                    onChange={(e) => setTest(row.id, { expected: e.target.value })} />
                ))}
                <button type="button" aria-label={`Remove ${label}`} disabled={readOnly} onClick={() => onChange({ tests: tests.filter((r) => r.id !== row.id) })}
                  className="ml-auto rounded-md border-0 bg-transparent p-1.5 text-wb-dim hover:bg-wb-elevated hover:text-wb-method-delete disabled:opacity-50">
                  <Trash2 size={14} aria-hidden="true" />
                </button>
              </div>
              {error && <p role="alert" className="m-0 px-2 text-[11.5px] text-wb-method-delete">{error}</p>}
            </div>
          );
        })}
        <p className="m-0 text-[11.5px] text-wb-dim">
          Use <code className="rounded bg-wb-elevated px-1 font-mono text-wb-accent-soft">{'{{name}}'}</code> for values that change. Never paste a token or key: use a variable.
        </p>
      </fieldset>

      <fieldset aria-labelledby={extractionsId} className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
        <div className="flex items-center justify-between gap-2">
          <span id={extractionsId} className="text-[11px] font-semibold uppercase tracking-wider text-wb-dim">Keep for later requests</span>
          <button type="button" className={addButton} disabled={readOnly || extractions.length >= 20}
            onClick={() => onChange({ extractions: [...extractions, { id: nextId(extractions), name: '', from: 'jsonPath', expr: '$.' }] })}>
            + Add value
          </button>
        </div>
        {extractions.length === 0 ? (
          <p className="m-0 rounded-xl border border-dashed border-wb-line px-3 py-6 text-center text-[12px] text-wb-dim">
            Take a value, such as a token, from the response and use it as <code className="font-mono">{'{{name}}'}</code> in later requests. It is kept in this page only.
          </p>
        ) : extractions.map((row, index) => {
          const label = `Value ${index + 1}`;
          const error = errors.get(`extraction-${row.id}`);
          return (
            <div key={row.id} className="flex flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-wb-line bg-wb-panel/70 p-1.5">
                <input aria-label={`${label} variable name`} placeholder="Variable name" className={`${field} w-40 font-mono`} disabled={readOnly} value={row.name}
                  onChange={(e) => setExtraction(row.id, { name: e.target.value })} />
                <span className="text-[12px] text-wb-dim">from</span>
                <select aria-label={`${label} source`} className={field} disabled={readOnly} value={row.from}
                  onChange={(e) => setExtraction(row.id, { from: e.target.value as ExtractionRow['from'], expr: e.target.value === 'jsonPath' ? '$.' : '' })}>
                  {Object.entries(EXTRACTION_SOURCES).map(([value, s]) => <option key={value} value={value}>{s.label}</option>)}
                </select>
                <input aria-label={`${label} ${EXTRACTION_SOURCES[row.from].expr}`} placeholder={EXTRACTION_SOURCES[row.from].expr} className={`${field} min-w-40 flex-1 font-mono`} disabled={readOnly} value={row.expr}
                  onChange={(e) => setExtraction(row.id, { expr: e.target.value })} />
                <button type="button" aria-label={`Remove ${label}`} disabled={readOnly} onClick={() => onChange({ extractions: extractions.filter((r) => r.id !== row.id) })}
                  className="ml-auto rounded-md border-0 bg-transparent p-1.5 text-wb-dim hover:bg-wb-elevated hover:text-wb-method-delete disabled:opacity-50">
                  <Trash2 size={14} aria-hidden="true" />
                </button>
              </div>
              {error && <p role="alert" className="m-0 px-2 text-[11.5px] text-wb-method-delete">{error}</p>}
            </div>
          );
        })}
      </fieldset>
    </div>
  );
}
