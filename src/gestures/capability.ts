/** What a companion must offer to replay canvas gestures, and how to tell that a payload needs it. DOM-free. */
export const GESTURE_CAPABILITY = 'pointer-gestures';
export const GESTURE_OUTDATED_MESSAGE = 'Update the companion to replay canvas gestures';

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const hasGestureAction = (actions: unknown): boolean => list(actions).some((a) => isRecord(a) && isRecord(a.gesture));

/**
 * The payload of a replay (`actions`) or a suite run (`items[].testCase.recording.actions`) holds a gesture step.
 * Reads only the field's presence, so it works on the wire shape without trusting the rest.
 */
export function hasGesture(payload: unknown): boolean {
  if (!isRecord(payload)) return false;
  if (hasGestureAction(payload.actions)) return true;
  return list(payload.items).some((item) => {
    const testCase = isRecord(item) ? item.testCase : undefined;
    const recording = isRecord(testCase) ? testCase.recording : undefined;
    return isRecord(recording) && hasGestureAction(recording.actions);
  });
}
