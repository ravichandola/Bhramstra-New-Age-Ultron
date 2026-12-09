import type {
  CheckpointItem,
  MockStreamUpdate,
  NewCheckpointInput,
  PickedElement,
  RecordingRunSnapshot,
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
  startSession(target: TargetApp, pageName?: string): Promise<SessionSnapshot>;
  setSessionPage(sessionId: string, pageName: string | null): Promise<SessionSnapshot>;
  pauseSession(sessionId: string): Promise<SessionSnapshot>;
  resumeSession(sessionId: string): Promise<SessionSnapshot>;
  stopSession(sessionId: string): Promise<SessionSnapshot>;
  resetSession(): Promise<void>;
  loadDemoSession(target?: TargetApp): Promise<SessionSnapshot>;
  pickElement(target?: TargetApp): Promise<PickedElement>;
  addCheckpoint(input: NewCheckpointInput): Promise<CheckpointItem>;
  deleteAction?(actionId: string): Promise<SessionSnapshot>;
  deleteCheckpoint?(checkpointId: string): Promise<SessionSnapshot>;
  clearRunHistory?(): Promise<void>;
  getRunHistory?(): Promise<RecordingRunSnapshot[]>;
  getVitalsEvents?(sessionId: string): Promise<VitalsEvent[]>;
  updateVitalsSettleWindow?(sessionId: string, settleWindowMs: number): Promise<SessionSnapshot>;
  subscribeActions(
    sessionId: string,
    onUpdate: (update: MockStreamUpdate) => void
  ): () => void;
}
