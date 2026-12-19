import { formatNavigationRoute, getOrigin } from './sanitize';

/** The part of the live capture binding that says which tabs a recording is on. */
export interface SessionTabs {
  tabId: number;
  sessionTabIds: number[];
  status: 'recording' | 'paused' | 'stopped';
  /** Why the background paused the recording by itself. */
  pausedReason?: 'tab-closed';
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
export const hasNoSessionTab = (binding: Pick<SessionTabs, 'sessionTabIds'>): boolean => binding.sessionTabIds.length === 0;

/** True when this stored binding is the background's "the last recorded tab was closed" pause for this recording. */
export function isTabClosedPause(value: unknown, recordingId: string): boolean {
  const binding = value as { recordingId?: unknown; status?: unknown; pausedReason?: unknown } | null | undefined;
  return binding?.recordingId === recordingId && binding.status === 'paused' && binding.pausedReason === 'tab-closed';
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
