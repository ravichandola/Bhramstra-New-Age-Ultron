import type {
  CheckpointItem,
  MockStreamUpdate,
  NewCheckpointInput,
  PickedElement,
  PickedTable,
  RecordingRunSnapshot,
  RecordingSession,
  SessionSnapshot,
  TargetApp,
} from '../types/session';
import type { VitalsEvent } from '../features/metrics/webVitalsTypes';

/**
 * Abstraction over the session recorder backend so the mock implementation
 * can be swapped for the live MV3 background collector without UI changes.
 */
export interface SessionService {
  getTargets(): Promise<TargetApp[]>;
  getCurrentSession(): Promise<SessionSnapshot>;
  /** `tabId` pins the recording to a specific tab (the AI tester's own window) instead of the one the person is on. */
  startSession(target: TargetApp, pageName?: string, tabId?: number, continuesFrom?: RecordingSession['continuesFrom']): Promise<SessionSnapshot>;
  /** The tab the live recording is on, so Split here can carry on in it. */
  getCaptureTabId?(): Promise<number | undefined>;
  setSessionPage(sessionId: string, pageName: string | null): Promise<SessionSnapshot>;
  pauseSession(sessionId: string): Promise<SessionSnapshot>;
  resumeSession(sessionId: string): Promise<SessionSnapshot>;
  stopSession(sessionId: string): Promise<SessionSnapshot>;
  resetSession(): Promise<void>;
  loadDemoSession(target?: TargetApp): Promise<SessionSnapshot>;
  pickElement(target?: TargetApp): Promise<PickedElement>;
  /** `manual`: the tester clicks a header row and then a data row. Never answers with fake data in the live service. */
  pickTable(options?: { manual?: boolean }): Promise<PickedTable>;
  addCheckpoint(input: NewCheckpointInput): Promise<CheckpointItem>;
  deleteAction?(actionId: string): Promise<SessionSnapshot>;
  /** Remove several steps at once and renumber the rest once. */
  deleteActions?(actionIds: string[]): Promise<SessionSnapshot>;
  deleteCheckpoint?(checkpointId: string): Promise<SessionSnapshot>;
  clearRunHistory?(): Promise<void>;
  getRunHistory?(): Promise<RecordingRunSnapshot[]>;
  /** Why the recorder paused this recording by itself, so the panel can explain it after being reopened. */
  getPauseReason?(sessionId: string): Promise<'tab-closed' | 'browser-restarted' | null>;
  /** After a browser restart: notes in storage that a recording with no tab left is paused, and says why. */
  recoverAfterRestart?(sessionId: string): Promise<'tab-closed' | 'browser-restarted' | null>;
  /** Pauses a recording that stopped when the browser closed, without counting the closed time. */
  pauseAfterRestart?(sessionId: string): Promise<SessionSnapshot>;
  getVitalsEvents?(sessionId: string): Promise<VitalsEvent[]>;
  updateVitalsSettleWindow?(sessionId: string, settleWindowMs: number): Promise<SessionSnapshot>;
  subscribeActions(
    sessionId: string,
    onUpdate: (update: MockStreamUpdate) => void
  ): () => void;
}
