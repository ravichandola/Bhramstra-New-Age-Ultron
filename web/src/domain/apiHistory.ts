import type { SavedRequestContent } from '@bhramastra/api-contracts';

export type HistoryRunner = 'browser' | 'companion' | 'cloud';
export type HistoryBodyState = 'none' | 'kept' | 'expired';

/** One shared history entry in the list. Never holds a body. */
export interface SharedHistoryEntry {
  id: string;
  method: string;
  url: string;
  status: number | null;
  timings: Record<string, number>;
  runner: HistoryRunner;
  createdAt: string;
  createdByName: string | null;
  mine: boolean;
  bodyState: HistoryBodyState;
}

export interface OpenedHistoryEntry {
  id: string;
  content: SavedRequestContent;
  status: number | null;
  timings: Record<string, number>;
  runner: HistoryRunner;
  createdAt: string;
  createdByName: string | null;
  body: { path: string | null; size: number; contentType: string; expiresAt: string; expired: boolean } | null;
}

/** A body already uploaded to Storage. The database keeps only this reference. */
export interface HistoryBodyRef {
  path: string;
  size: number;
  contentType: string;
}

export interface ShareHistoryInput {
  content: SavedRequestContent;
  status: number | null;
  timings: Record<string, number>;
  runner: HistoryRunner;
  /** Set only when the sender ticked "Include the response body". */
  body?: HistoryBodyRef;
}

export const HISTORY_PAGE = 50;

/** The text under the "Include the response body" tick. */
export function bodyOptionState(retentionDays: number, bodyAvailable: boolean): { enabled: boolean; reason: string | null } {
  if (retentionDays <= 0) return { enabled: false, reason: 'Your workspace does not store response bodies. An admin can turn it on in the workspace settings.' };
  if (!bodyAvailable) return { enabled: false, reason: 'This response was not kept. Turn on "Keep response bodies on this computer" in the extension to share one.' };
  return { enabled: true, reason: null };
}
