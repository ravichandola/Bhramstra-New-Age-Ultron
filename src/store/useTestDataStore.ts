import { create } from 'zustand';

interface TestDataState {
  /** Replace detected sensitive/personal values with TEST_DATA variables in downloaded exports. */
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
}

export const useTestDataStore = create<TestDataState>((set) => ({
  enabled: true,
  setEnabled: (enabled) => set({ enabled }),
}));
