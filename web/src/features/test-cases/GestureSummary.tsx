import { describeGesture, validateGesture } from '../../shared-kernel/testCases';

/** What a recorded canvas gesture does, read only. It is adjusted in the extension, where the recording is. */
export function GestureSummary({ gesture }: { gesture: unknown }) {
  if (!validateGesture(gesture)) return null;
  const redacted = gesture.type === 'path' && gesture.redacted === true;
  return (
    <p data-testid="step-gesture" className="m-0 text-[12px] text-muted">
      {describeGesture(gesture, 'the surface')}.
      {redacted ? ' The drawn stroke was replaced by a plain line when this test was shared.' : ''}
    </p>
  );
}
