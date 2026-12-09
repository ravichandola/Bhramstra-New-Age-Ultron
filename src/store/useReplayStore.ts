import { create } from 'zustand';
import type { ReplayResult } from '../services/replayService';

interface ReplayState {
  /** Latest replay result, tied to the session it ran for so a result never leaks into another recording. */
  sessionId: string | null;
  result: ReplayResult | null;
  setResult: (sessionId: string, result: ReplayResult | null) => void;
}

export const useReplayStore = create<ReplayState>((set) => ({
  sessionId: null,
  result: null,
  setResult: (sessionId, result) => set({ sessionId, result }),
}));

export const selectReplayFor = (sessionId: string) => (state: ReplayState): ReplayResult | null =>
  state.sessionId === sessionId ? state.result : null;
