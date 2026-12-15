/**
 * What an owner or admin switched off for this person in the open workspace. Signed out, or before the server
 * answers for the first time, everything is on. The last answer is kept, so a switched-off feature stays off
 * without a connection. This hides things in the panel; it is not a security boundary.
 */
import { create } from 'zustand';
import { supabase } from '../backend/supabase';
import type { FeatureId } from '../shared/featureCatalog';

const KEY = 'bhramastra:features';

interface FeatureState {
  key: string;
  off: readonly string[];
  load: (userId: string, workspaceId: string) => Promise<void>;
  clear: () => void;
}

const hasStorage = () => typeof chrome !== 'undefined' && Boolean(chrome.storage?.local);

async function cached(): Promise<Record<string, string[]>> {
  try {
    return hasStorage() ? (((await chrome.storage.local.get(KEY))[KEY] as Record<string, string[]> | undefined) ?? {}) : {};
  } catch {
    return {};
  }
}

export const useFeatureStore = create<FeatureState>((set, get) => ({
  key: '',
  off: [],
  load: async (userId, workspaceId) => {
    const key = `${userId}:${workspaceId}`;
    if (get().key !== key) set({ key, off: [] });
    const remembered = (await cached())[key];
    if (get().key !== key) return;
    if (remembered) set({ off: remembered });
    try {
      const { data, error } = await supabase().rpc('my_features', { p_workspace: workspaceId });
      if (error || !Array.isArray(data) || get().key !== key) return;
      set({ off: data as string[] });
      if (hasStorage()) await chrome.storage.local.set({ [KEY]: { ...(await cached()), [key]: data } });
    } catch {
      // Offline: the remembered answer stands.
    }
  },
  clear: () => set({ key: '', off: [] }),
}));

export const useFeature = (id: FeatureId): boolean => useFeatureStore((s) => !s.off.includes(id));
