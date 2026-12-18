import { Field, Input, Note, Select } from '@bhramastra/ui';
import { PDF_COUNT_OPTIONS, PDF_NAME_OPTIONS, PDF_TEXT_OPTIONS, PDF_TYPE_OPTIONS, withPdfType, type PdfCheckType } from '../../pdf/form';
import type { PdfSpec } from '../../pdf/types';
import { validatePdfSpec } from '../../pdf/validate';

/**
 * The side-panel form for a PDF check: which kind of check, and what the PDF should show. Used when a check is
 * added and when a step of a test case is reviewed. It holds only the spec; the PDF itself is never here.
 */
export function PdfCheckForm({ spec, onChange, disabled = false, id = 'pdf-check' }: {
  spec: PdfSpec;
  onChange: (next: PdfSpec) => void;
  disabled?: boolean;
  id?: string;
}) {
  const check = spec.check;
  const problems = validatePdfSpec(spec);
  const set = (next: PdfSpec['check']) => onChange({ ...spec, check: next });
  const pattern = (check.type === 'text' && check.op === 'matches') || (check.type === 'fileName' && check.op === 'matches');

  return (
    <fieldset disabled={disabled} className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0" data-testid={`${id}-form`}>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="PDF check" id={`${id}-type`} className="min-w-[160px]">
          <Select id={`${id}-type`} data-testid={`${id}-type`} value={check.type} onChange={(e) => onChange(withPdfType(spec, e.target.value as PdfCheckType))}>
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
          <Select id={`${id}-from`} data-testid={`${id}-from`} value={spec.from} onChange={(e) => onChange({ ...spec, from: e.target.value as PdfSpec['from'] })}>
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
              onChange(e.target.value ? { ...rest, name: e.target.value } : rest);
            }}
          />
        </Field>
      </div>
      {pattern && <Note>A pattern is a regular expression. Keep it short; a pattern that could freeze the check is refused.</Note>}
      {problems.length > 0 && (
        <Note tone="error" icon live="polite" data-testid={`${id}-problems`}>
          {problems.join(' ')}
        </Note>
      )}
    </fieldset>
  );
}

