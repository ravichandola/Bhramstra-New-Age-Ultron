import { REPLAY_CANCELLED_MESSAGE, type ReplayResult, type ScanWorkerResponse } from '../scan/messages';
import type { ActionItem, CheckpointItem, RecordingSession } from '../types/session';

export type { ReplayResult };

/** Every panel replay runs as a companion job (so Cancel can stop it), so a short one is asked about often. */
export const REPLAY_POLL_MS = 1000;
const LOST_CONTACT_MS = 10_000;
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const send = (message: unknown) => chrome.runtime.sendMessage(message) as Promise<ScanWorkerResponse | undefined>;

/** A replay the tester cancelled. It never carries a result: steps that already ran may still have acted. */
export class ReplayCancelledError extends Error {
  constructor() {
    super(REPLAY_CANCELLED_MESSAGE);
    this.name = 'ReplayCancelledError';
  }
}

/** The replay this panel is waiting for, so it can be cancelled: by request id before the companion names a job. */
let activeJob: { requestId: string; id: string | null; cancelled: boolean } | null = null;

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
  const job: NonNullable<typeof activeJob> = { requestId: crypto.randomUUID(), id: null, cancelled: false };
  activeJob = job;
  try {
    let res = await send({ type: 'BHRAMASTRA_SCAN_REPLAY', payload: { session, actions, checkpoints }, requestId: job.requestId });
    job.id = res?.replayJobId ?? null;
    // Checked after every answer, the first included: a short replay answers with its result in one go.
    if (job.cancelled || res?.code === 'replay_cancelled') {
      // Cancel came before the companion named the job: stop the job now that its id is known.
      if (job.id) await send({ type: 'BHRAMASTRA_SCAN_REPLAY_CANCEL', jobId: job.id }).catch(() => undefined);
      throw new ReplayCancelledError();
    }
    let lost = 0;
    while (job.id) {
      await sleep(REPLAY_POLL_MS);
      if (job.cancelled) throw new ReplayCancelledError();
      // A worker that was stopped answers the next message by starting again: only a real answer ends the loop.
      res = await send({ type: 'BHRAMASTRA_SCAN_REPLAY_GET', jobId: job.id }).catch(() => undefined);
      if (!res) {
        // About ten seconds of silence, however often it asks.
        if ((lost += 1) * REPLAY_POLL_MS >= LOST_CONTACT_MS) throw new Error('Lost contact with the extension during the replay.');
        continue;
      }
      lost = 0;
      if (res.replayJobId) continue;
      break;
    }
    if (job.cancelled) throw new ReplayCancelledError();
    if (!res?.ok || !res.replay) throw new Error(res?.error ?? 'Replay failed.');
    return res.replay;
  } finally {
    if (activeJob === job) activeJob = null;
  }
}

/** Stops the replay this panel is waiting for, short or long. Does nothing when none is running. */
export async function cancelReplay(): Promise<void> {
  const job = activeJob;
  if (!job) return;
  job.cancelled = true;
  await send({ type: 'BHRAMASTRA_SCAN_REPLAY_CANCEL', requestId: job.requestId, ...(job.id ? { jobId: job.id } : {}) }).catch(() => undefined);
}
