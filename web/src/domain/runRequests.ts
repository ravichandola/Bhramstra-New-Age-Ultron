/** The runs a person asked for from this console. */

/** The most tests of one run that can go at the same time. The database and the companion enforce it. */
export const MAX_PARALLEL = 8;

/** A typed number kept between 2 and what makes sense for this many tests. */
export const parallelCount = (wanted: number, tests: number): number =>
  Math.max(2, Math.min(MAX_PARALLEL, tests, Math.floor(wanted) || 2));

export interface RunRequest {
  id: string;
  /** 'api' for an API suite; absent or 'ui' for an automation suite. */
  kind?: 'ui' | 'api';
  suiteId: string;
  suiteName: string;
  workers: number;
  /** Null for the whole suite. */
  testCaseIds: string[] | null;
  status: 'queued' | 'running' | 'finished' | 'error' | 'cancelled';
  cancelRequested: boolean;
  done: number;
  total: number;
  /** The shared run, once there is one: its report. */
  runId: string | null;
  /** Why it could not run. */
  message: string | null;
  createdAt: string;
}

export interface RunQueueView {
  /** Null when the person's extension never asked for work here. */
  runnerSeenSecondsAgo: number | null;
  requests: RunRequest[];
}

/** The side panel asks every five seconds; a few missed turns mean it is closed. */
export const isListening = (view: RunQueueView): boolean => view.runnerSeenSecondsAgo !== null && view.runnerSeenSecondsAgo < 30;

export const isActive = (request: RunRequest): boolean => request.status === 'queued' || request.status === 'running';
