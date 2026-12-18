/** What a companion must offer to replay steps inside closed components, and how to tell that a payload needs it. DOM-free. */
export const CLOSED_SHADOW_CAPABILITY = 'closed-shadow';
export const CLOSED_SHADOW_OUTDATED_MESSAGE = 'Update the companion to replay steps inside closed components';

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const flagged = (step: unknown) => isRecord(step) && isRecord(step.locator) && step.locator.closedShadow === true;
const recordingNeeds = (recording: unknown) => isRecord(recording) && [...list(recording.actions), ...list(recording.checkpoints)].some(flagged);

/**
 * The payload of a replay (`actions`, `checkpoints`) or a suite run (`items[].testCase.recording`) has a step
 * whose locator sits inside a closed component. An old companion would drop the script that opens it and fail.
 */
export function hasClosedShadowStep(payload: unknown): boolean {
  if (!isRecord(payload)) return false;
  if (recordingNeeds(payload)) return true;
  return list(payload.items).some((item) => isRecord(item) && isRecord(item.testCase) && recordingNeeds(item.testCase.recording));
}
