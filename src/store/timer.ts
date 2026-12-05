import type { RecordingSession } from '../types/session';

/**
 * Computes active recording duration in milliseconds from stored segment timestamps.
 * Open segments (endedAt === null) derive elapsed time from `now`, so duration survives
 * closing and reopening the side panel.
 */
export function computeActiveDurationMs(
  session: Pick<RecordingSession, 'segments'> | null,
  now: number = Date.now()
): number {
  if (!session) return 0;
  return session.segments.reduce((total, seg) => {
    const end = seg.endedAt ?? now;
    return total + Math.max(0, end - seg.startedAt);
  }, 0);
}

/**
 * Formats milliseconds into `mm:ss` monospace-friendly string (e.g. `00:00`, `04:37`).
 */
export function formatDurationMmSs(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/**
 * Formats an epoch timestamp into `HH:MM:SS` 24-hour time.
 */
export function formatClockTime(timestamp: number): string {
  const date = new Date(timestamp);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}
