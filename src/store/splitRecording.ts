import type { RecordingSession } from '../types/session';

/**
 * Split here: stop the recording that got long (it stays in history and gets its own test case), then start a
 * new one on the same tab at whatever page it is on now. The new one remembers where it continues from.
 */
export async function splitRecording(deps: {
  session: RecordingSession | null;
  stop: () => Promise<void>;
  start: (tabId: number | undefined, continuesFrom: NonNullable<RecordingSession['continuesFrom']>) => Promise<void>;
  captureTabId: () => Promise<number | undefined>;
  titleOf: (sessionId: string) => string | undefined;
}): Promise<void> {
  const { session } = deps;
  if (!session || (session.status !== 'recording' && session.status !== 'paused')) return;
  // Read the tab first: stopping ends the capture and forgets it.
  const tabId = await deps.captureTabId();
  await deps.stop();
  const title = deps.titleOf(session.id) ?? `${session.currentPageName || session.targetLabel} journey`;
  await deps.start(tabId, { sessionId: session.id, title });
}
