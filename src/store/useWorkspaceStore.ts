import { create } from 'zustand';
import {
  acceptInvite,
  createWorkspace,
  declineInvite,
  listMyInvites,
  listWorkspaces,
  type Invite,
  type Workspace,
} from '../backend/workspaces';
import { notify } from '../shared/confirm';

const ACTIVE_KEY = 'bhramastra:workspace';

/** Which workspace was last open, per account, so switching accounts does not mix them up. */
type StoredActive = Record<string, string>;

interface WorkspaceState {
  userId: string | null;
  workspaces: Workspace[];
  invites: Invite[];
  activeId: string | null;
  loading: boolean;
  /** A plain sentence shown in the menu; cleared by the next action. */
  error: string | null;
  load: (userId: string) => Promise<void>;
  /** Fetches again in the background, without showing a loading state or clearing an error. */
  refresh: () => Promise<void>;
  clear: () => void;
  switchTo: (workspaceId: string) => Promise<void>;
  join: (inviteId: string) => Promise<void>;
  decline: (inviteId: string) => Promise<void>;
  /** Creates a workspace with a ready name; it can be renamed in the Admin Console. */
  createTeam: (ownerName: string) => Promise<void>;
}

function hasChromeStorage(): boolean {
  return typeof chrome !== 'undefined' && Boolean(chrome.storage?.local);
}

async function readActive(): Promise<StoredActive> {
  try {
    if (hasChromeStorage()) return ((await chrome.storage.local.get(ACTIVE_KEY))[ACTIVE_KEY] as StoredActive | undefined) ?? {};
    return JSON.parse(window.localStorage.getItem(ACTIVE_KEY) ?? '{}') as StoredActive;
  } catch {
    return {};
  }
}

async function writeActive(userId: string, workspaceId: string): Promise<void> {
  const next = { ...(await readActive()), [userId]: workspaceId };
  try {
    if (hasChromeStorage()) await chrome.storage.local.set({ [ACTIVE_KEY]: next });
    else window.localStorage.setItem(ACTIVE_KEY, JSON.stringify(next));
  } catch {
    // Storage unavailable: the choice lasts for this panel only.
  }
}

/** The remembered workspace if it is still usable, else the first usable one. */
function pickActive(workspaces: Workspace[], remembered: string | undefined): string | null {
  const usable = workspaces.filter((w) => w.signInAllowed);
  return usable.find((w) => w.id === remembered)?.id ?? usable[0]?.id ?? null;
}

function inviteName(invites: Invite[], id: string): string {
  return invites.find((i) => i.id === id)?.workspaceName ?? 'the workspace';
}

export function teamName(ownerName: string): string {
  const first = ownerName.trim().split(/\s+/)[0];
  return first ? `${first}'s team` : 'My team';
}

export const useWorkspaceStore = create<WorkspaceState>((set, get) => {
  async function refresh(userId: string, prefer?: string) {
    const [workspaces, invites, remembered] = await Promise.all([listWorkspaces(), listMyInvites(), readActive()]);
    if (get().userId !== userId) return; // Signed out or switched account meanwhile.
    const activeId = pickActive(workspaces, prefer ?? remembered[userId]);
    set({ workspaces, invites, activeId, loading: false });
    if (activeId) await writeActive(userId, activeId);
  }

  /** `done` is the toast shown once the action and the refresh both worked. */
  async function run(action: () => Promise<string | void>, done?: () => string) {
    const { userId } = get();
    if (!userId) return;
    set({ loading: true, error: null });
    try {
      const prefer = await action();
      await refresh(userId, prefer || undefined);
      if (done) notify(done());
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      set({ loading: false, error: message });
      // The menu closes on select, so the failure must also show where the person is looking.
      if (done) notify(message, 'error');
    }
  }

  return {
    userId: null,
    workspaces: [],
    invites: [],
    activeId: null,
    loading: false,
    error: null,

    load: async (userId) => {
      set({ userId, loading: true, error: null });
      await run(async () => undefined);
    },

    refresh: async () => {
      const { userId, loading } = get();
      if (!userId || loading) return;
      await refresh(userId).catch(() => undefined);
    },

    clear: () => set({ userId: null, workspaces: [], invites: [], activeId: null, loading: false, error: null }),

    switchTo: async (workspaceId) => {
      const { userId, workspaces } = get();
      if (!userId || !workspaces.some((w) => w.id === workspaceId && w.signInAllowed)) return;
      set({ activeId: workspaceId, error: null });
      await writeActive(userId, workspaceId);
      notify(`Switched to ${workspaces.find((w) => w.id === workspaceId)?.name ?? 'the workspace'}`);
    },

    join: (inviteId) => {
      const name = inviteName(get().invites, inviteId);
      return run(() => acceptInvite(inviteId), () => `Joined ${name}`);
    },
    decline: (inviteId) => {
      const name = inviteName(get().invites, inviteId);
      return run(() => declineInvite(inviteId), () => `Declined the invite to ${name}`);
    },
    createTeam: (ownerName) => run(() => createWorkspace(teamName(ownerName)), () => `Created ${teamName(ownerName)}`),
  };
});
