import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { blankPdfSpec } from '../../../pdf/form';
import type { PdfSpec } from '../../../pdf/types';
import { PdfCheckForm } from '../PdfCheckForm';

function Harness({ initial, onSpec }: { initial: PdfSpec; onSpec?: (s: PdfSpec) => void }) {
  const [spec, setSpec] = useState(initial);
  return <PdfCheckForm spec={spec} onChange={(s) => { setSpec(s); onSpec?.(s); }} />;
}

describe('PdfCheckForm', () => {
  it('starts with a text check and says what is missing', () => {
    render(<Harness initial={blankPdfSpec()} />);
    expect(screen.getByTestId('pdf-check-type')).toHaveValue('text');
    expect(screen.getByTestId('pdf-check-problems')).toBeInTheDocument();
  });

  it('edits the text, the operation and ignore case', () => {
    let last = blankPdfSpec();
    render(<Harness initial={last} onSpec={(s) => { last = s; }} />);
    fireEvent.change(screen.getByTestId('pdf-check-value'), { target: { value: 'Total due' } });
    fireEvent.change(screen.getByTestId('pdf-check-op'), { target: { value: 'notContains' } });
    fireEvent.click(screen.getByTestId('pdf-check-ignore-case'));
    expect(last.check).toEqual({ type: 'text', op: 'notContains', value: 'Total due', ignoreCase: true });
    expect(screen.queryByTestId('pdf-check-problems')).toBeNull();
  });

  it('switches type with valid defaults and edits the page count', () => {
    let last = blankPdfSpec();
    render(<Harness initial={last} onSpec={(s) => { last = s; }} />);
    fireEvent.change(screen.getByTestId('pdf-check-type'), { target: { value: 'pageCount' } });
    expect(last.check).toEqual({ type: 'pageCount', op: 'atLeast', value: 1 });
    fireEvent.change(screen.getByTestId('pdf-check-count'), { target: { value: '-4' } });
    expect(last.check).toMatchObject({ value: 0 });
    fireEvent.change(screen.getByTestId('pdf-check-op'), { target: { value: 'equals' } });
    expect(last.check).toMatchObject({ op: 'equals' });
  });

  it('edits a file name check', () => {
    let last = blankPdfSpec();
    render(<Harness initial={last} onSpec={(s) => { last = s; }} />);
    fireEvent.change(screen.getByTestId('pdf-check-type'), { target: { value: 'fileName' } });
    fireEvent.change(screen.getByTestId('pdf-check-value'), { target: { value: 'invoice.pdf' } });
    fireEvent.change(screen.getByTestId('pdf-check-op'), { target: { value: 'equals' } });
    expect(last.check).toEqual({ type: 'fileName', op: 'equals', value: 'invoice.pdf' });
  });

  it('sets where the PDF comes from and the name pattern, and removes an emptied pattern', () => {
    let last = blankPdfSpec();
    render(<Harness initial={last} onSpec={(s) => { last = s; }} />);
    fireEvent.change(screen.getByTestId('pdf-check-from'), { target: { value: 'download' } });
    fireEvent.change(screen.getByTestId('pdf-check-name'), { target: { value: 'invoice' } });
    expect(last).toMatchObject({ from: 'download', name: 'invoice' });
    fireEvent.change(screen.getByTestId('pdf-check-name'), { target: { value: '' } });
    expect('name' in last).toBe(false);
  });

  it('explains patterns and refuses a risky one', () => {
    cleanup();
    const risky: PdfSpec = { version: 1, from: 'opened', check: { type: 'text', op: 'matches', value: '(a+)+$' } };
    render(<Harness initial={risky} />);
    expect(screen.getByText(/Keep it short/)).toBeInTheDocument();
    expect(screen.getByTestId('pdf-check-problems')).toHaveTextContent('freeze');
  });

  it('disables every control when disabled', () => {
    render(<PdfCheckForm spec={blankPdfSpec()} onChange={() => {}} disabled />);
    expect(screen.getByTestId('pdf-check-form')).toBeDisabled();
  });
});
