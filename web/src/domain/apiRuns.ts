export type ApiRunRunner = 'cloud' | 'local';
export type ApiRunState = 'queued' | 'running' | 'completed' | 'cancelled' | 'failed';
export type ApiRunVerdict = 'passed' | 'failed' | 'needs_attention' | 'cancelled';

export interface ApiRun {
  id: string;
  suiteId: string;
  suiteRevision: number;
  environmentId: string | null;
  runner: ApiRunRunner;
  trigger: 'manual' | 'schedule';
  state: ApiRunState;
  verdict: ApiRunVerdict | null;
  cancelRequested: boolean;
  cancelSent: boolean | null;
  lastEventSeq: number;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  createdByName: string | null;
}

export interface ApiRunEvent { seq: number; type: string; data: Record<string, string | number | boolean | null>; at: string }

export interface ApiRunStepResult {
  rowIndex: number;
  step: string;
  attempt: number;
  outcome: 'pending' | 'response' | 'config_error' | 'transport_error' | 'timeout' | 'cancelled' | 'unknown' | 'skipped';
  status: number | null;
  sent: boolean;
  durationMs: number | null;
  verdict: 'passed' | 'failed' | 'needs_attention' | 'skipped' | null;
  bodyHash: string | null;
}

export interface ApiRunAssertionResult {
  rowIndex: number; step: string; attempt: number; index: number; verdict: 'passed' | 'failed' | 'not_checked'; expected: unknown; actual: string | null;
}

export interface ApiRunDetail { run: ApiRun; steps: ApiRunStepResult[]; assertions: ApiRunAssertionResult[] }

export interface ApiRunDifference {
  rowIndex: number;
  step: string;
  status: [number | null, number | null];
  outcome: [string | null, string | null];
  verdict: [string | null, string | null];
  durationMs: [number | null, number | null];
  assertions: [string | null, string | null];
  bodyHash: [string | null, string | null];
}
/** `baseline` is the last passing run of the same suite and environment revisions; the pairs read [baseline, this run]. */
export interface ApiRunComparison { baseline: ApiRun | null; differences: ApiRunDifference[] }

export const isFinished = (run: Pick<ApiRun, 'state'>): boolean => run.state === 'completed' || run.state === 'cancelled' || run.state === 'failed';

/** Adds new events to what is shown, in order, once each. A reload starts from nothing and fetches from sequence 0. */
export function mergeEvents(shown: readonly ApiRunEvent[], incoming: readonly ApiRunEvent[]): ApiRunEvent[] {
  const bySeq = new Map(shown.map((e) => [e.seq, e]));
  for (const e of incoming) bySeq.set(e.seq, e);
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq);
}

export interface RunProgress { rows: number; stepsFinished: number; current: string | null; sentCurrent: boolean; cancelRequested: boolean }

export function progressOf(events: readonly ApiRunEvent[]): RunProgress {
  const out: RunProgress = { rows: 0, stepsFinished: 0, current: null, sentCurrent: false, cancelRequested: false };
  for (const e of events) {
    if (e.type === 'row_started') out.rows += 1;
    else if (e.type === 'step_started') { out.current = String(e.data.step ?? ''); out.sentCurrent = false; }
    else if (e.type === 'step_sent') out.sentCurrent = true;
    else if (e.type === 'step_finished') { out.stepsFinished += 1; out.current = null; out.sentCurrent = false; }
    else if (e.type === 'cancel_requested') out.cancelRequested = true;
  }
  return out;
}

export function verdictText(run: Pick<ApiRun, 'state' | 'verdict' | 'cancelSent'>): string {
  if (run.state === 'queued') return 'Waiting to start';
  if (run.state === 'running') return 'Running';
  switch (run.verdict) {
    case 'passed': return 'Passed';
    case 'failed': return 'Failed';
    case 'needs_attention': return 'Needs attention';
    case 'cancelled': return run.cancelSent ? 'Cancelled after a request was sent' : 'Cancelled before any request was sent';
    default: return run.state === 'failed' ? 'Could not finish' : 'Finished';
  }
}

export const outcomeText: Record<ApiRunStepResult['outcome'], string> = {
  pending: 'Running',
  response: 'Got a response',
  config_error: 'Not sent: setup problem',
  transport_error: 'Connection failed',
  timeout: 'Timed out',
  cancelled: 'Cancelled',
  unknown: 'Unknown: the request may have been applied',
  skipped: 'Skipped',
};
