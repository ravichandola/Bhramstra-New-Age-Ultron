import { describe, expect, it, vi } from 'vitest';
import { CLOSED_SHADOW_GAP, createGapReporter, PDF_GAP, showsPdf, unrecordableReason } from '../gaps';

const make = (html: string) => {
  document.body.innerHTML = html;
  return document.body.firstElementChild!;
};

describe('unrecordableReason', () => {
  it('names closed web components', () => {
    expect(unrecordableReason(make('<pay-button></pay-button>'))).toBe(CLOSED_SHADOW_GAP);
  });

  it('stays quiet for ordinary elements and readable components', () => {
    expect(unrecordableReason(make('<div></div>'))).toBeNull();
    expect(unrecordableReason(make('<my-card>Title</my-card>'))).toBeNull();
    expect(unrecordableReason(make('<my-card><i></i></my-card>'))).toBeNull();
    const open = make('<my-icon></my-icon>');
    open.attachShadow({ mode: 'open' });
    expect(unrecordableReason(open)).toBeNull();
  });
});

describe('createGapReporter', () => {
  it('sends a reason once per recording', () => {
    const send = vi.fn();
    const report = createGapReporter(send);
    report('r1', 'a');
    report('r1', 'a');
    report('r1', 'b');
    report('r2', 'a');
    expect(send.mock.calls).toEqual([['r1', 'a'], ['r1', 'b'], ['r2', 'a']]);
  });
});

describe('the PDF gap', () => {
  it('points to PDF checks', () => {
    expect(PDF_GAP).toContain('Add a PDF check to test its content.');
  });

  it('shows for the browser viewer, but not for a pdf.js viewer that is a page of its own', () => {
    make('<embed type="application/pdf" src="/doc">');
    expect(showsPdf(document)).toBe(true);
    make('<iframe src="/invoice.pdf"></iframe>');
    expect(showsPdf(document)).toBe(true);
    make('<iframe src="/pdfjs/web/viewer.html?file=%2Finvoice.pdf"></iframe>');
    expect(showsPdf(document)).toBe(false);
    make('<div id="viewer"><canvas></canvas></div>');
    expect(showsPdf(document)).toBe(false);
  });
});
