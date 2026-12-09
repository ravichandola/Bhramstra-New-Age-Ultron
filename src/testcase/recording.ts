import type { ActionItem, CheckpointItem, RecordingSession } from '../types/session';
import type { TestCaseRecording } from './types';

/**
 * Copy of a recording that is small enough to keep with an authorized test case: performance
 * telemetry is dropped (a regression run replays steps, it does not need Web Vitals), the rest is
 * kept as recorded. The recorder already leaves secrets out, nothing is added here.
 */
export function snapshotRecording(
  session: RecordingSession,
  actions: readonly ActionItem[],
  checkpoints: readonly CheckpointItem[]
): TestCaseRecording {
  const { stepVitals: _stepVitals, vitalsEvents: _vitalsEvents, vitalsConfig: _vitalsConfig, ...rest } = session;
  return structuredClone({ session: rest, actions: [...actions], checkpoints: [...checkpoints] });
}

/** True when the test case carries what a regression run needs to build its spec. */
export function hasRecording(tc: { recording?: TestCaseRecording }): tc is { recording: TestCaseRecording } {
  return !!tc.recording && Array.isArray(tc.recording.actions) && !!tc.recording.session;
}
