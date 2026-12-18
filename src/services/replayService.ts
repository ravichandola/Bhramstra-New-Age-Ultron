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
  type Answer = { ok: boolean; replay?: ReplayResult; error?: string } | undefined;
  let res: Answer;
  try {
    res = (await chrome.runtime.sendMessage({ type: 'BHRAMASTRA_SCAN_REPLAY', payload: { session, actions, checkpoints } })) as Answer;
  } catch {
    res = undefined;
  }
  // The worker may have stopped while a long replay ran on the companion: ask it to carry on with that job.
  if (!res) res = (await chrome.runtime.sendMessage({ type: 'BHRAMASTRA_SCAN_REPLAY_RESUME' }).catch(() => undefined)) as Answer;
  if (!res?.ok || !res.replay) throw new Error(res?.error ?? 'Replay failed.');
  return res.replay;
}
