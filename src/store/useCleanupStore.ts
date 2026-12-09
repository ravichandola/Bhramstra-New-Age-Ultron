import { create } from 'zustand';
import type { CleanupDecision, CleanupDecisions } from '../cleanup/detect';

interface CleanupState {
  /** The user's choice per suggestion id. No entry means undecided, which keeps the step. */
  decisions: CleanupDecisions;
  decide: (ids: readonly string[], decision: CleanupDecision) => void;
  undo: (id: string) => void;
  reset: () => void;
}

export const useCleanupStore = create<CleanupState>((set) => ({
  decisions: {},
  decide: (ids, decision) => set((state) => ({ decisions: { ...state.decisions, ...Object.fromEntries(ids.map((id) => [id, decision])) } })),
  undo: (id) => set((state) => {
    const { [id]: _removed, ...rest } = state.decisions;
    return { decisions: rest };
  }),
  reset: () => set({ decisions: {} }),
}));
