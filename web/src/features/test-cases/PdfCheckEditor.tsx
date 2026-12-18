import { Field, Input, Note, Select } from '@bhramastra/ui';
import type { SharedTestCaseStep } from '../../domain/testCase';
import {
  describePdfCheck, PDF_COUNT_OPTIONS, PDF_NAME_OPTIONS, PDF_TEXT_OPTIONS, PDF_TYPE_OPTIONS, validatePdfSpec, withPdfType,
  type PdfCheckType, type PdfSpec,
} from '../../shared-kernel/testCases';

/**
 * Edits the PDF check of a step: what to look for, and which PDF. The summary kept in `assertValue` follows the
 * spec; the reviewer's words in `expected` are left alone. The PDF itself never comes here.
 */
export function PdfCheckEditor({ step, index, onChangeStep }: {
  step: SharedTestCaseStep;
  index: number;
  onChangeStep: (stepId: string, patch: Partial<SharedTestCaseStep>) => void;
}) {
  const spec = step.pdf;
  if (!spec) return <Note tone="error">This step has no PDF check to edit.</Note>;
  const id = `pdf-check-${index}`;
  const check = spec.check;
  const problems = validatePdfSpec(spec);
  const update = (next: PdfSpec) => onChangeStep(step.id, { pdf: next, assertValue: describePdfCheck(next) });
  const set = (next: PdfSpec['check']) => update({ ...spec, check: next });

  return (
    <div className="flex min-w-0 flex-col gap-2" data-testid={`${id}-form`}>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="PDF check" id={`${id}-type`} className="min-w-[160px]">
          <Select id={`${id}-type`} data-testid={`${id}-type`} value={check.type} onChange={(e) => update(withPdfType(spec, e.target.value as PdfCheckType))}>
            {PDF_TYPE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
        </Field>
        {check.type === 'text' && (
          <>
            <Field label="The text" id={`${id}-op`} className="min-w-[150px]">
              <Select id={`${id}-op`} data-testid={`${id}-op`} value={check.op} onChange={(e) => set({ ...check, op: e.target.value as typeof check.op })}>
                {PDF_TEXT_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </Select>
            </Field>
            <Field label={check.op === 'matches' ? 'Pattern (regular expression)' : 'Text to look for'} id={`${id}-value`} className="min-w-[160px] flex-1">
              <Input id={`${id}-value`} data-testid={`${id}-value`} value={check.value} onChange={(e) => set({ ...check, value: e.target.value })} />
            </Field>
            <label className="flex items-center gap-1.5 pb-2 text-[12.5px] text-text">
              <input type="checkbox" data-testid={`${id}-ignore-case`} checked={Boolean(check.ignoreCase)} onChange={(e) => set({ ...check, ignoreCase: e.target.checked })} />
              Ignore capital letters
            </label>
          </>
        )}
        {check.type === 'pageCount' && (
          <>
            <Field label="Pages" id={`${id}-op`} className="min-w-[140px]">
              <Select id={`${id}-op`} data-testid={`${id}-op`} value={check.op} onChange={(e) => set({ ...check, op: e.target.value as typeof check.op })}>
                {PDF_COUNT_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </Select>
            </Field>
            <Field label="Number of pages" id={`${id}-count`} className="w-[120px]">
              <Input id={`${id}-count`} data-testid={`${id}-count`} type="number" min={0} value={check.value} onChange={(e) => set({ ...check, value: Math.max(0, Math.trunc(Number(e.target.value)) || 0) })} />
            </Field>
          </>
        )}
        {check.type === 'fileName' && (
          <>
            <Field label="The file name" id={`${id}-op`} className="min-w-[150px]">
              <Select id={`${id}-op`} data-testid={`${id}-op`} value={check.op} onChange={(e) => set({ ...check, op: e.target.value as typeof check.op })}>
                {PDF_NAME_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </Select>
            </Field>
            <Field label={check.op === 'matches' ? 'Pattern (regular expression)' : 'File name'} id={`${id}-value`} className="min-w-[160px] flex-1">
              <Input id={`${id}-value`} data-testid={`${id}-value`} value={check.value} onChange={(e) => set({ ...check, value: e.target.value })} />
            </Field>
          </>
        )}
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="The PDF is" id={`${id}-from`} className="min-w-[170px]">
          <Select id={`${id}-from`} data-testid={`${id}-from`} value={spec.from} onChange={(e) => update({ ...spec, from: e.target.value as PdfSpec['from'] })}>
            <option value="opened">Open in a tab</option>
            <option value="download">A downloaded file</option>
          </Select>
        </Field>
        <Field label="Only a PDF named like (optional)" id={`${id}-name`} className="min-w-[160px] flex-1">
          <Input
            id={`${id}-name`}
            data-testid={`${id}-name`}
            value={spec.name ?? ''}
            placeholder="e.g. invoice"
            onChange={(e) => {
              const { name: _drop, ...rest } = spec;
              update(e.target.value ? { ...rest, name: e.target.value } : rest);
            }}
          />
        </Field>
      </div>
      {problems.length > 0 && (
        <Note tone="error" icon live="polite" data-testid={`${id}-problems`}>
          {problems.join(' ')}
        </Note>
      )}
    </div>
  );
}
