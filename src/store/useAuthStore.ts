import { create } from 'zustand';
import { currentProfile, onAuthChange, signOutEverywhere } from '../auth/providers';
import type { AuthProfile, SignInMethod } from '../auth/types';
import { backendConfigured } from '../backend/supabase';

const AUTH_KEY = 'bhramastra:auth';

/** Small conveniences kept beside the Supabase session: never the session or a password. */
interface StoredAuth {
  /** Chose "Continue without account": not asked again until they choose to sign in. */
  guest: boolean;
  lastMethod: SignInMethod | null;
  /** Pre-filled next time, so a returning person only types the password. */
  lastEmail: string | null;
  /** The full intro played once; after that the card shows straight away. */
  introSeen: boolean;
}

export type AuthStatus = 'loading' | 'signedOut' | 'signedIn' | 'guest';

interface AuthState extends StoredAuth {
  status: AuthStatus;
  profile: AuthProfile | null;
  hydrateAuth: () => Promise<void>;
  /** Signed in; the screen plays its success moment, then calls enterApp. */
  completeSignIn: (profile: AuthProfile, email?: string) => Promise<void>;
  enterApp: () => void;
  markIntroSeen: () => void;
  continueAsGuest: () => Promise<void>;
  signOut: () => Promise<void>;
}

const EMPTY: StoredAuth = { guest: false, lastMethod: null, lastEmail: null, introSeen: false };

function hasChromeStorage(): boolean {
  return typeof chrome !== 'undefined' && Boolean(chrome.storage?.local);
}

async function readStored(): Promise<StoredAuth> {
  try {
    if (hasChromeStorage()) {
      const result = await chrome.storage.local.get(AUTH_KEY);
      return { ...EMPTY, ...(result[AUTH_KEY] as Partial<StoredAuth> | undefined) };
    }
    const raw = window.localStorage.getItem(AUTH_KEY);
    return raw ? { ...EMPTY, ...(JSON.parse(raw) as Partial<StoredAuth>) } : EMPTY;
  } catch {
    return EMPTY;
  }
}

async function writeStored(patch: Partial<StoredAuth>): Promise<void> {
  const next = { ...pick(useAuthStore.getState()), ...patch };
  try {
    if (hasChromeStorage()) await chrome.storage.local.set({ [AUTH_KEY]: next });
    else window.localStorage.setItem(AUTH_KEY, JSON.stringify(next));
  } catch {
    // Storage unavailable: the choice lasts for this panel only.
  }
}

function pick(state: StoredAuth): StoredAuth {
  return { guest: state.guest, lastMethod: state.lastMethod, lastEmail: state.lastEmail, introSeen: state.introSeen };
}

/** `sidepanel.html?login` shows the sign-in screen even in a build without Supabase, to review the design. */
export function isLoginPreview(): boolean {
  return typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('login');
}

/** Sign-in is only asked for when this build has a backend to sign in to. */
export function signInEnabled(): boolean {
  return backendConfigured() || isLoginPreview();
}

let unsubscribe: (() => void) | null = null;

export const useAuthStore = create<AuthState>((set, get) => ({
  ...EMPTY,
  status: 'loading',
  profile: null,

  hydrateAuth: async () => {
    const stored = await readStored();
    set(stored);
    if (isLoginPreview() || !backendConfigured()) {
      set({ status: isLoginPreview() ? 'signedOut' : stored.guest ? 'guest' : 'signedOut', introSeen: isLoginPreview() ? false : stored.introSeen });
      return;
    }
    const profile = await currentProfile().catch(() => null);
    set({ profile, status: profile ? 'signedIn' : stored.guest ? 'guest' : 'signedOut' });
    unsubscribe?.();
    // Token refresh, sign-out in another panel, or an expired session.
    unsubscribe = onAuthChange((next) => {
      const { status } = get();
      if (next) set({ profile: next });
      else if (status === 'signedIn') set({ profile: null, status: 'signedOut' });
    });
  },

  completeSignIn: async (profile, email) => {
    set({ profile, guest: false, lastMethod: profile.method, lastEmail: email ?? get().lastEmail });
    await writeStored({ guest: false, lastMethod: profile.method, lastEmail: email ?? get().lastEmail });
  },

  enterApp: () => set({ status: 'signedIn' }),

  markIntroSeen: () => {
    if (get().introSeen) return;
    set({ introSeen: true });
    void writeStored({ introSeen: true });
  },

  continueAsGuest: async () => {
    set({ guest: true, status: 'guest' });
    await writeStored({ guest: true });
  },

  signOut: async () => {
    if (backendConfigured() && get().profile) await signOutEverywhere().catch(() => undefined);
    set({ profile: null, guest: false, status: 'signedOut' });
    await writeStored({ guest: false });
  },
}));
