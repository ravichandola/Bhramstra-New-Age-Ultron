export const PENDING_KEY = 'bhramastra:workbench:approval';
export const APPROVAL_TIMEOUT_MS = 120_000;
export const DECISION_TYPE = 'BHRAMASTRA_WORKBENCH_DECISION';

/** What the approval page shows. The destination is an origin only: a path or query may hold secrets. */
export interface PendingApproval {
  id: string;
  windowId?: number;
  userId: string;
  workspaceName: string;
  consoleOrigin: string;
  origin: string;
  method: string;
  expiresAt: number;
}

export type ApprovalOutcome = 'approved' | 'denied' | 'timeout' | 'busy';
export type ApprovalRequest = Omit<PendingApproval, 'id' | 'windowId' | 'expiresAt'>;

interface Deps {
  session: Pick<chrome.storage.StorageArea, 'get' | 'set' | 'remove'>;
  windows: {
    create(options: { url: string; type: 'popup'; width: number; height: number }): Promise<{ id?: number } | undefined>;
    remove(windowId: number): Promise<void>;
  };
  /** Subscribes to window closing. Returns nothing: the prompt lives as long as the worker. */
  onWindowRemoved(listener: (windowId: number) => void): void;
  pageUrl(id: string): string;
  newId(): string;
  now(): number;
  setTimeout: typeof setTimeout;
  clearTimeout: typeof clearTimeout;
}

/**
 * One approval window at a time. The waiter lives in memory; if the worker stops, the waiting request dies with it,
 * and a decision made later is simply ignored (the person sends again).
 */
export function createApprovalPrompt(deps: Deps) {
  let waiter: { id: string; windowId?: number; finish(outcome: ApprovalOutcome, closeWindow?: boolean): void } | null = null;

  deps.onWindowRemoved((windowId) => {
    if (waiter?.windowId === windowId) waiter.finish('denied');
  });

  async function request(info: ApprovalRequest): Promise<ApprovalOutcome> {
    if (waiter) return 'busy';
    const id = deps.newId();
    const slot = { id, windowId: undefined as number | undefined, finish: (_outcome: ApprovalOutcome, _closeWindow?: boolean) => {} };
    waiter = slot;

    return new Promise<ApprovalOutcome>((resolve) => {
      let done = false;
      const timer = deps.setTimeout(() => slot.finish('timeout'), APPROVAL_TIMEOUT_MS);
      // A window the person closed or answered is already gone; any other ending closes it.
      slot.finish = (outcome, closeWindow = outcome !== 'denied') => {
        if (done) return;
        done = true;
        deps.clearTimeout(timer);
        if (waiter === slot) waiter = null;
        void deps.session.remove(PENDING_KEY).catch(() => {});
        if (slot.windowId !== undefined && closeWindow) void deps.windows.remove(slot.windowId).catch(() => {});
        resolve(outcome);
      };

      const pending: PendingApproval = { ...info, id, expiresAt: deps.now() + APPROVAL_TIMEOUT_MS };
      deps.session.set({ [PENDING_KEY]: pending })
        .then(() => deps.windows.create({ url: deps.pageUrl(id), type: 'popup', width: 480, height: 560 }))
        .then(async (win) => {
          slot.windowId = win?.id;
          if (done && win?.id !== undefined) await deps.windows.remove(win.id).catch(() => {});
          else if (win?.id !== undefined) await deps.session.set({ [PENDING_KEY]: { ...pending, windowId: win.id } });
        })
        .catch(() => slot.finish('denied'));
    });
  }

  /** Cancels a waiting request, for example when the Console tab closed. */
  function cancel(): void {
    waiter?.finish('denied', true);
  }

  /**
   * Handles a decision from the approval page. Returns true when the message was a decision for the open prompt.
   * `sender` must be the approval page itself, which a content script or web page cannot be.
   */
  function handleDecision(
    message: unknown,
    sender: Pick<chrome.runtime.MessageSender, 'id' | 'url'>,
    runtimeId: string,
    pageUrlPrefix: string,
  ): boolean {
    if (typeof message !== 'object' || message === null) return false;
    const { type, id, allow } = message as Record<string, unknown>;
    if (type !== DECISION_TYPE) return false;
    if (sender.id !== runtimeId || !sender.url?.startsWith(pageUrlPrefix)) return false;
    if (typeof id !== 'string' || typeof allow !== 'boolean' || waiter?.id !== id) return false;
    waiter.finish(allow ? 'approved' : 'denied');
    return true;
  }

  return { request, cancel, handleDecision };
}

export function createChromeApprovalPrompt() {
  return createApprovalPrompt({
    session: chrome.storage.session,
    windows: chrome.windows,
    onWindowRemoved: (listener) => chrome.windows.onRemoved.addListener(listener),
    pageUrl: (id) => chrome.runtime.getURL(`/workbench-approval.html#${id}`),
    newId: () => crypto.randomUUID(),
    now: () => Date.now(),
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  });
}
