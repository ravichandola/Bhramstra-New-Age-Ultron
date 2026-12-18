import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import type { SharedTestCaseStep } from '../../domain/testCase';
import { describePdfCheck, selectableKinds, type PdfSpec } from '../../shared-kernel/testCases';
import { PdfCheckEditor } from './PdfCheckEditor';

const spec = (over: Partial<PdfSpec> = {}): PdfSpec => ({ version: 1, from: 'download', check: { type: 'text', op: 'contains', value: 'Total due' }, ...over });
const step = (pdf?: PdfSpec): SharedTestCaseStep => ({
  id: 's1', step: 1, action: 'Check', expected: 'Reviewer words', assertion: 'pdf', assertValue: pdf ? describePdfCheck(pdf) : '', pdf,
  target: 'body', observed: '', validation: 'inferred', included: true, edited: true,
});

let latest: SharedTestCaseStep;
function Harness({ initial }: { initial: SharedTestCaseStep }) {
  const [s, setS] = useState(initial);
  latest = s;
  return <PdfCheckEditor step={s} index={0} onChangeStep={(_id, patch) => setS((x) => ({ ...x, ...patch }))} />;
}
const open = (pdf: PdfSpec | undefined = spec()) => render(<Harness initial={step(pdf)} />);

describe('PdfCheckEditor', () => {
  it('changes the text and its summary, and leaves the reviewer words', () => {
    open();
    fireEvent.change(screen.getByTestId('pdf-check-0-value'), { target: { value: 'Paid' } });
    expect(latest.pdf!.check).toMatchObject({ type: 'text', value: 'Paid' });
    expect(latest.assertValue).toBe('PDF text contains "Paid"');
    expect(latest.expected).toBe('Reviewer words');
    fireEvent.click(screen.getByTestId('pdf-check-0-ignore-case'));
    expect(latest.pdf!.check).toMatchObject({ ignoreCase: true });
  });

  it('switches the type to a valid shape and edits the page count and file name', () => {
    open();
    fireEvent.change(screen.getByTestId('pdf-check-0-type'), { target: { value: 'pageCount' } });
    expect(latest.pdf!.check).toEqual({ type: 'pageCount', op: 'atLeast', value: 1 });
    expect(screen.queryByTestId('pdf-check-0-problems')).toBeNull();
    fireEvent.change(screen.getByTestId('pdf-check-0-count'), { target: { value: '4' } });
    fireEvent.change(screen.getByTestId('pdf-check-0-op'), { target: { value: 'atMost' } });
    expect(latest.assertValue).toBe('PDF has at most 4 pages');
    fireEvent.change(screen.getByTestId('pdf-check-0-type'), { target: { value: 'fileName' } });
    fireEvent.change(screen.getByTestId('pdf-check-0-value'), { target: { value: '^inv' } });
    expect(latest.pdf!.check).toEqual({ type: 'fileName', op: 'matches', value: '^inv' });
  });

  it('sets the source and the name pattern, and drops an emptied pattern', () => {
    open();
    fireEvent.change(screen.getByTestId('pdf-check-0-from'), { target: { value: 'opened' } });
    fireEvent.change(screen.getByTestId('pdf-check-0-name'), { target: { value: 'invoice' } });
    expect(latest.pdf).toMatchObject({ from: 'opened', name: 'invoice' });
    fireEvent.change(screen.getByTestId('pdf-check-0-name'), { target: { value: '' } });
    expect('name' in latest.pdf!).toBe(false);
  });

  it('lists problems for an incomplete check', () => {
    open(spec({ check: { type: 'text', op: 'contains', value: '' } }));
    expect(screen.getByTestId('pdf-check-0-problems')).toBeInTheDocument();
  });

  it('says so when the step has no PDF details', () => {
    render(<Harness initial={step(undefined)} />);
    expect(screen.getByText('This step has no PDF check to edit.')).toBeInTheDocument();
  });

  it('is offered only to a step that already has it', () => {
    expect(selectableKinds('pdf')).toContain('pdf');
    expect(selectableKinds('visible')).not.toContain('pdf');
  });
});
