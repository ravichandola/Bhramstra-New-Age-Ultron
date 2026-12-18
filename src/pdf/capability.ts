/** What a companion must offer to run PDF checks, and how to tell that a payload needs it. DOM-free. */
export const PDF_CHECKS_CAPABILITY = 'pdf-checks';
export const PDF_CHECKS_OUTDATED_MESSAGE = 'Update the companion to run PDF checks';

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/**
 * The payload of a replay (`checkpoints`) or a suite run (`items[].testCase.steps`) contains a PDF check.
 * Reads only the kind fields, so it works on the wire shape without trusting the rest.
 */
export function hasPdfCheck(payload: unknown): boolean {
  if (!isRecord(payload)) return false;
  if (list(payload.checkpoints).some((c) => isRecord(c) && c.kind === 'pdf')) return true;
  return list(payload.items).some((item) => {
    const testCase = isRecord(item) ? item.testCase : undefined;
    return isRecord(testCase) && list(testCase.steps).some((s) => isRecord(s) && s.assertion === 'pdf');
  });
}
