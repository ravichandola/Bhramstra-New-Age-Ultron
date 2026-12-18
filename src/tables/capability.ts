/** What a companion must offer to run table checks, and how to tell that a payload needs it. DOM-free. */
export const TABLE_CHECKS_CAPABILITY = 'table-checks';
export const TABLE_CHECKS_OUTDATED_MESSAGE = 'Update the companion to run table checks';

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/**
 * The payload of a replay (`checkpoints`) or a suite run (`items[].testCase.steps`) contains a table check.
 * Reads only the kind fields, so it works on the wire shape without trusting the rest.
 */
export function hasTableCheck(payload: unknown): boolean {
  if (!isRecord(payload)) return false;
  if (list(payload.checkpoints).some((c) => isRecord(c) && c.kind === 'table')) return true;
  return list(payload.items).some((item) => {
    const testCase = isRecord(item) ? item.testCase : undefined;
    return isRecord(testCase) && list(testCase.steps).some((s) => isRecord(s) && s.assertion === 'table');
  });
}
