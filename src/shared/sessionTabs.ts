/** The part of the live capture binding that says which tabs a recording is on. */
export interface SessionTabs {
  tabId: number;
  sessionTabIds: number[];
  status: 'recording' | 'paused' | 'stopped';
  /** Why the background paused the recording by itself. */
  pausedReason?: 'tab-closed';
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
