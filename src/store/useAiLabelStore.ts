import { create } from 'zustand';
import { chromePromptProvider } from '../ai/chromePromptProvider';
import { labelSteps, type AiLabelMap, type LabelableAction } from '../ai/stepLabeler';
import type { AiAvailability, AiProvider } from '../ai/types';

let provider: AiProvider = chromePromptProvider;

/** Swap the model backend (tests, or a cloud provider later) without touching UI or labeling logic. */
export function setAiProvider(next: AiProvider): void {
  provider = next;
}

export type AiLabelStatus = 'idle' | 'downloading' | 'labeling' | 'error';

interface AiLabelState {
  availability: AiAvailability | 'checking';
  status: AiLabelStatus;
  /** 0..1 while downloading the model, or while labeling batches. */
  progress: number;
  error: string | null;
  labels: AiLabelMap;
  refreshAvailability: () => Promise<void>;
  generate: (actions: readonly LabelableAction[]) => Promise<void>;
  clear: () => void;
}

const messageOf = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback);

export const useAiLabelStore = create<AiLabelState>((set, get) => ({
  availability: 'checking',
  status: 'idle',
  progress: 0,
  error: null,
  labels: {},

  async refreshAvailability() {
    set({ availability: await provider.availability() });
  },

  async generate(actions) {
    if (get().status === 'downloading' || get().status === 'labeling') return;
    set({ error: null, progress: 0 });
    try {
      if (get().availability !== 'available') {
        set({ status: 'downloading' });
        await provider.prepare((progress) => set({ progress }));
        await get().refreshAvailability();
        if (get().availability !== 'available') throw new Error('The on-device model is not ready yet.');
      }
      set({ status: 'labeling', progress: 0 });
      const fresh = await labelSteps({
        provider,
        actions,
        cache: get().labels,
        onProgress: (done, total) => set({ progress: done / total }),
      });
      set((state) => ({ labels: { ...state.labels, ...fresh }, status: 'idle', progress: 1 }));
    } catch (error) {
      set({ status: 'error', error: messageOf(error, 'Could not generate step names.') });
    }
  },

  clear: () => set({ labels: {}, status: 'idle', progress: 0, error: null }),
}));
