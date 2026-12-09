import type { ReplayResult } from '../scan/messages';
import type { ActionItem, CheckpointItem, RecordingSession } from '../types/session';

export type { ReplayResult };

/** Runs the recorded journey through the local Playwright companion and reports pass/fail per step. */
export async function replaySession(
  session: RecordingSession,
  actions: ActionItem[],
  checkpoints: CheckpointItem[]
): Promise<ReplayResult> {
  if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
    throw new Error('Replay is only available inside the extension.');
  }
  const res = (await chrome.runtime.sendMessage({
    type: 'BHRAMASTRA_SCAN_REPLAY',
    payload: { session, actions, checkpoints },
  })) as { ok: boolean; replay?: ReplayResult; error?: string } | undefined;
  if (!res?.ok || !res.replay) throw new Error(res?.error ?? 'Replay failed.');
  return res.replay;
}
