import { blankPdfSpec, describePdfCheck, type PdfSpec, type TestCaseStep } from '../shared-kernel/testCases';

/**
 * A step that checks a PDF the flow downloaded or opened. It has no recorded action: nothing is done, the PDF is
 * only read when the test runs. The text to look for is typed in the editor; until then the check is incomplete and
 * cannot be submitted.
 */
export function newPdfCheckStep(testCase: { steps: readonly unknown[] }, pdf: PdfSpec = blankPdfSpec()): TestCaseStep {
  const summary = describePdfCheck(pdf);
  return {
    id: `tcs-web-${crypto.randomUUID().slice(0, 8)}`,
    step: testCase.steps.length + 1,
    action: 'Check the PDF',
    expected: summary,
    assertion: 'pdf',
    assertValue: summary,
    pdf,
    target: 'body',
    observed: '',
    validation: 'inferred',
    included: true,
    edited: true,
  };
}
