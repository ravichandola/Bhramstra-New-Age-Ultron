import type { ReplayResult, ScanWorkerResponse } from '../scan/messages';
import type { ActionItem, CheckpointItem, RecordingSession } from '../types/session';

export type { ReplayResult };

export const REPLAY_POLL_MS = 2000;
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const send = (message: unknown) => chrome.runtime.sendMessage(message) as Promise<ScanWorkerResponse | undefined>;

/** The long replay this panel is waiting for, so it can be cancelled. */
let activeJob: { id: string | null; cancelled: boolean } | null = null;

/**
 * Runs the recorded journey through the local Playwright companion and reports pass/fail per step.
 * A long replay runs on the companion as a job. This asks about it with short messages, so no single message
 * outlives the extension worker, however long the replay takes.
 */
export async function replaySession(
  session: RecordingSession,
  actions: ActionItem[],
  checkpoints: CheckpointItem[]
): Promise<ReplayResult> {
  if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
    throw new Error('Replay is only available inside the extension.');
  }
  const job: NonNullable<typeof activeJob> = { id: null, cancelled: false };
  activeJob = job;
  try {
    let res = await send({ type: 'BHRAMASTRA_SCAN_REPLAY', payload: { session, actions, checkpoints } });
    job.id = res?.replayJobId ?? null;
    let lost = 0;
    while (job.id) {
      if (job.cancelled) throw new Error('Replay was cancelled.');
      await sleep(REPLAY_POLL_MS);
      if (job.cancelled) throw new Error('Replay was cancelled.');
      // A worker that was stopped answers the next message by starting again: only a real answer ends the loop.
      res = await send({ type: 'BHRAMASTRA_SCAN_REPLAY_GET', jobId: job.id }).catch(() => undefined);
      if (!res) {
        if ((lost += 1) >= 5) throw new Error('Lost contact with the extension during the replay.');
        continue;
      }
      lost = 0;
      if (res.replayJobId) continue;
      break;
    }
    if (!res?.ok || !res.replay) throw new Error(res?.error ?? 'Replay failed.');
    return res.replay;
  } finally {
    if (activeJob === job) activeJob = null;
  }
}

/** Stops the long replay this panel is waiting for. Does nothing when none is running. */
export async function cancelReplay(): Promise<void> {
  const job = activeJob;
  if (!job) return;
  job.cancelled = true;
  if (job.id) await send({ type: 'BHRAMASTRA_SCAN_REPLAY_CANCEL', jobId: job.id }).catch(() => undefined);
}
