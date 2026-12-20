import { formatNavigationRoute, getOrigin } from './sanitize';

/** Why a recording paused when the person did not press Pause. */
export type PauseReason = 'tab-closed' | 'browser-restarted';

/** The part of the live capture binding that says which tabs a recording is on. */
export interface SessionTabs {
  tabId: number;
  sessionTabIds: number[];
  status: 'recording' | 'paused' | 'stopped';
  /** Why the background paused the recording by itself. */
  pausedReason?: PauseReason;
  /** Other sites the recording follows or skips, which a recorded tab may legitimately be showing. */
  followOrigins?: string[];
  skipOrigins?: string[];
  /** A tab Resume bound after the recorded one closed, and the recorded tab it stands in for (see `canonicalTabId`). */
  replacedTabs?: Record<number, number>;
  recordingId?: string;
  allowedOrigin?: string;
  lastRoute?: string;
}

/**
 * A tab was closed. Returns the binding as it should be stored, or null when the tab was not part of the recording.
 *
 * Other tabs keep recording. When the last one closes nothing can be captured any more, so a recording that was live
 * is paused (and says why) instead of looking busy while it records nothing. The steps are kept; Resume binds a new tab.
 */
export function afterTabClosed<T extends SessionTabs>(binding: T, closedTabId: number): T | null {
  const isSessionTab = binding.tabId === closedTabId || binding.sessionTabIds.includes(closedTabId);
  if (!isSessionTab) return null;

  const remaining = binding.sessionTabIds.filter((id) => id !== closedTabId);
  if (remaining.length > 0) {
    const tabId = binding.tabId === closedTabId ? remaining[remaining.length - 1]! : binding.tabId;
    return { ...binding, tabId, sessionTabIds: remaining };
  }
  const wasLive = binding.status === 'recording';
  return {
    ...binding,
    sessionTabIds: [],
    ...(wasLive ? { status: 'paused' as const, pausedReason: 'tab-closed' as const } : {}),
  };
}

/** True when no open tab belongs to the recording, so Resume has to pick one. */
/**
 * The panel set the capture status. Only the background pauses by itself, so going back to recording or stopping
 * clears the reason. A pause keeps it: the panel pauses right after the background did, and a panel opened later
 * still needs to say why the recording is paused.
 */
export function withPanelStatus<T extends SessionTabs>(binding: T, status: SessionTabs['status']): T {
  if (status === 'paused') return { ...binding, status };
  const { pausedReason: _pausedReason, ...rest } = binding;
  return { ...rest, status } as T;
}

export const hasNoSessionTab = (binding: Pick<SessionTabs, 'sessionTabIds'>): boolean => binding.sessionTabIds.length === 0;

/** True when this stored binding is the background's "the last recorded tab was closed" pause for this recording. */
export function isTabClosedPause(value: unknown, recordingId: string): boolean {
  const binding = value as { recordingId?: unknown; status?: unknown; pausedReason?: unknown } | null | undefined;
  return binding?.recordingId === recordingId && binding.status === 'paused' && binding.pausedReason === 'tab-closed';
}

/** The reason the stored binding of this recording was paused for by the recorder, or null. */
export function autoPauseReason(value: unknown, recordingId: string): PauseReason | null {
  const binding = value as { recordingId?: unknown; status?: unknown; pausedReason?: unknown } | null | undefined;
  if (binding?.recordingId !== recordingId || binding.status !== 'paused') return null;
  return binding.pausedReason === 'tab-closed' || binding.pausedReason === 'browser-restarted' ? binding.pausedReason : null;
}

/**
 * The browser was closed and opened again, or the recorded tabs are gone for another reason nobody told the recorder:
 * a recording that says it is live, but has no open tab, captures nothing. Returns the binding as it should be stored
 * (paused, and saying why), or null when the recording is not live or still has a tab.
 */
export function afterBrowserRestart<T extends SessionTabs>(binding: T, openTabIds: readonly number[]): T | null {
  if (binding.status !== 'recording') return null;
  const ids = new Set([binding.tabId, ...binding.sessionTabIds]);
  if (openTabIds.some((id) => ids.has(id))) return null;
  return { ...binding, sessionTabIds: [], status: 'paused', pausedReason: 'browser-restarted' };
}

/**
 * True when an open tab can still be one of the recording's. After a browser restart tab ids start again, so an old id
 * may now be a different page: with `strict`, a tab showing a site the recording does not know is not its tab.
 */
export function tabBelongsToRecording(binding: SessionTabs, tab: { url?: string } | null | undefined, strict: boolean): boolean {
  if (!tab) return false;
  if (!strict || !tab.url) return true;
  const origin = getOrigin(tab.url);
  if (!origin) return false;
  return origin === binding.allowedOrigin || [...(binding.followOrigins ?? []), ...(binding.skipOrigins ?? [])].includes(origin);
}

/**
 * Checks a live recording against the tabs the browser has now (`getTab` is `chrome.tabs.get`) and returns the paused
 * binding when none of its tabs is left, else null. `strict` is for a browser start, where old tab ids may be reused.
 */
export async function pauseIfTabsGone<T extends SessionTabs>(
  binding: T,
  getTab: (id: number) => Promise<{ url?: string } | null | undefined>,
  strict = false
): Promise<T | null> {
  if (binding.status !== 'recording') return null;
  const ids = [...new Set([binding.tabId, ...binding.sessionTabIds])];
  const checks = await Promise.all(ids.map(async (id) => (tabBelongsToRecording(binding, await getTab(id).catch(() => null), strict) ? id : null)));
  return afterBrowserRestart(binding, checks.filter((id): id is number => id !== null));
}

/**
 * The id a step is recorded under. A tab bound by Resume after the recorded one closed counts as that same tab, so the
 * exported test does not wait for a "new tab" that a replay never opens.
 */
export function canonicalTabId(replacedTabs: Record<number, number> | undefined, tabId: number | undefined): number | undefined {
  return typeof tabId === 'number' ? (replacedTabs?.[tabId] ?? tabId) : undefined;
}

export type RebindResult<T> =
  | { ok: true; binding: T; /** Set when the new tab is on another page than the last one recorded: it becomes a navigation step. */ navigatedTo?: string }
  | { ok: false; reason: 'no-recording' | 'origin'; allowedOrigin?: string };

/**
 * Resume after the recorded tab closed: record `tabId`, which is showing `url`. Only a page of the recorded site is
 * accepted, because that is what the person is told to open.
 */
export function rebind<T extends SessionTabs>(binding: T | null, request: { recordingId: unknown; tabId: unknown; url: unknown }): RebindResult<T> {
  if (!binding || binding.recordingId !== request.recordingId || typeof request.tabId !== 'number') return { ok: false, reason: 'no-recording' };
  const url = typeof request.url === 'string' ? request.url : '';
  if (!binding.allowedOrigin || getOrigin(url) !== binding.allowedOrigin) return { ok: false, reason: 'origin', allowedOrigin: binding.allowedOrigin };

  const { pausedReason: _reason, ...rest } = binding;
  const route = formatNavigationRoute(url);
  const replaces = canonicalTabId(binding.replacedTabs, binding.tabId);
  const replacedTabs = replaces !== undefined && replaces !== request.tabId ? { ...binding.replacedTabs, [request.tabId]: replaces } : binding.replacedTabs;
  return {
    ok: true,
    binding: { ...rest, tabId: request.tabId, sessionTabIds: [request.tabId], lastRoute: route, ...(replacedTabs ? { replacedTabs } : {}) } as unknown as T,
    ...(route !== binding.lastRoute ? { navigatedTo: route } : {}),
  };
}
