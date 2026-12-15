import { useState } from 'react';
import { useSessionStore } from '../../store/useSessionStore';
import { useTestCaseStore } from '../../store/useTestCaseStore';
import type { BulkAction } from '../../testcase/bulkReview';
import { snapshotRecording } from '../../testcase/recording';
import type { TestCase } from '../../testcase/types';

export interface BulkResult {
  action: BulkAction;
  done: number;
  failed: { title: string; reason: string }[];
}

/** The recording being worked on may be newer than the saved one, as on a single card. */
function liveRecording(tc: TestCase) {
  const { session, actions, checkpoints } = useSessionStore.getState();
  return session?.id === tc.sessionId ? snapshotRecording(session, actions, checkpoints) : null;
}

/** One case, through the same store actions as its card. */
async function apply(tc: TestCase, action: BulkAction, name: string): Promise<boolean> {
  const store = useTestCaseStore.getState();
  await store.setChecked(tc.id, action === 'submit' ? 'author' : 'reviewer', true);
  return action === 'submit'
    ? store.submit(tc.id, name, liveRecording(tc))
    : store.decide(tc.id, name, 'approved', '', liveRecording(tc));
}

export function useBulkReview() {
  const [progress, setProgress] = useState<{ at: number; of: number } | null>(null);
  const [result, setResult] = useState<BulkResult | null>(null);

  const run = async (cases: readonly TestCase[], action: BulkAction, name: string) => {
    setResult(null);
    const failed: BulkResult['failed'] = [];
    let done = 0;
    // One at a time: each decision updates suites and the sync queue.
    for (const [index, tc] of cases.entries()) {
      setProgress({ at: index + 1, of: cases.length });
      try {
        if (await apply(tc, action, name)) done += 1;
        else failed.push({ title: tc.title, reason: useTestCaseStore.getState().error?.message ?? 'It was not accepted.' });
      } catch {
        failed.push({ title: tc.title, reason: 'It could not be saved.' });
      }
    }
    setProgress(null);
    setResult({ action, done, failed });
  };

  return { progress, result, run, clear: () => setResult(null) };
}
