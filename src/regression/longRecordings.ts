import { JOB_THRESHOLD_MS, MAX_RUN_STEPS } from './limits';

/** What a companion must offer to run test cases past the old limits, and how to tell that a payload needs it. DOM-free. */
export const LONG_RECORDINGS_CAPABILITY = 'long-recordings';
export const LONG_RECORDINGS_OUTDATED_MESSAGE = 'Update the companion to run long test cases';

/** What a companion without the capability accepts. */
export const LEGACY_MAX_STEPS = 500;
export const LEGACY_MAX_TEXT = 20_000;
export const LEGACY_REPLAY_MS = JOB_THRESHOLD_MS;

/** The most steps this panel lets a test case have, given what the companion reported. */
export function stepCapFor(capabilities: readonly string[] | undefined): number {
  return capabilities?.includes(LONG_RECORDINGS_CAPABILITY) ? MAX_RUN_STEPS : LEGACY_MAX_STEPS;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const longText = (a: unknown): boolean => isRecord(a) && typeof a.inputValue === 'string' && a.inputValue.length > LEGACY_MAX_TEXT;

/**
 * The payload of a replay (`actions`, `checkpoints`) or a suite run (`items[].testCase`) is past what an old
 * companion accepts: more than 500 steps or items, or a typed value over 20,000 characters.
 */
export function needsLongRecordings(payload: unknown): boolean {
  if (!isRecord(payload)) return false;
  const actions = list(payload.actions);
  if (actions.length + list(payload.checkpoints).length > LEGACY_MAX_STEPS || actions.some(longText)) return true;
  return list(payload.items).some((item) => {
    const testCase = isRecord(item) ? item.testCase : undefined;
    if (!isRecord(testCase)) return false;
    const rec = isRecord(testCase.recording) ? testCase.recording : {};
    return list(testCase.steps).length > LEGACY_MAX_STEPS || list(rec.actions).length + list(rec.checkpoints).length > LEGACY_MAX_STEPS || list(rec.actions).some(longText);
  });
}
