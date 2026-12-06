import { isTerminalScanStatus, type ScanMode, type ScanRun } from '../scan/contracts';
import { sanitizeScanRun } from '../scan/redact';
import { db } from './db';

export const MAX_SCAN_RUNS_PER_MODE = 15;

async function pruneModeTerminalRunsInTx(
  mode: ScanMode,
  limitPerMode = MAX_SCAN_RUNS_PER_MODE
): Promise<number> {
  const modeRuns = await db.scanRuns.where('mode').equals(mode).toArray();
  const terminalRuns = modeRuns
    .filter((run) => isTerminalScanStatus(run.status))
    .sort((a, b) => {
      if (b.startedAt !== a.startedAt) return b.startedAt - a.startedAt;
      return b.updatedAt - a.updatedAt;
    });
  if (terminalRuns.length <= limitPerMode) return 0;
  const staleIds = terminalRuns.slice(limitPerMode).map((run) => run.runId);
  await db.scanRuns.bulkDelete(staleIds);
  return staleIds.length;
}

export async function pruneScanRuns(
  mode: ScanMode,
  limitPerMode = MAX_SCAN_RUNS_PER_MODE
): Promise<number> {
  return db.transaction('rw', db.scanRuns, () =>
    pruneModeTerminalRunsInTx(mode, limitPerMode)
  );
}

export class ScanClaimConflictError extends Error {
  readonly activeRunId: string;

  constructor(activeRunId: string, message = 'A scan is already running in this window.') {
    super(message);
    this.name = 'ScanClaimConflictError';
    this.activeRunId = activeRunId;
  }
}

export interface ClaimResult {
  run: ScanRun;
  deduplicated: boolean;
}

function isSameWindowScope(a: number | undefined, b: number | undefined): boolean {
  if (a === undefined && b === undefined) return true;
  if (a === undefined || b === undefined) return true;
  return a === b;
}

export async function claimScanRun(initialRun: ScanRun, now = Date.now()): Promise<ClaimResult> {
  const sanitized = sanitizeScanRun(initialRun);

  return db.transaction('rw', db.scanRuns, async () => {
    const existingByRequest = await db.scanRuns
      .where('requestId')
      .equals(sanitized.requestId)
      .first();
    if (existingByRequest) {
      return { run: existingByRequest, deduplicated: true };
    }

    const activeRuns = await db.scanRuns
      .where('status')
      .anyOf(['queued', 'running'])
      .toArray();

    for (const active of activeRuns) {
      if (!isSameWindowScope(active.windowId, sanitized.windowId)) continue;
      if (now > active.deadlineAt) {
        const interrupted: ScanRun = sanitizeScanRun({
          ...active,
          status: 'interrupted',
          sequence: active.sequence + 1,
          updatedAt: now,
          finishedAt: now,
          terminalReason: 'deadline_exceeded',
          errorMessage: 'Previous scan exceeded its deadline and was marked interrupted.',
        });
        await db.scanRuns.put(interrupted);
        continue;
      }
      throw new ScanClaimConflictError(active.runId);
    }

    await db.scanRuns.put(sanitized);
    await pruneModeTerminalRunsInTx(sanitized.mode);
    return { run: sanitized, deduplicated: false };
  });
}

export async function putScanRunMonotonic(candidate: ScanRun): Promise<ScanRun> {
  const sanitized = sanitizeScanRun(candidate);

  return db.transaction('rw', db.scanRuns, async () => {
    const existing = await db.scanRuns.get(sanitized.runId);
    if (!existing) {
      await db.scanRuns.put(sanitized);
      if (isTerminalScanStatus(sanitized.status)) {
        await pruneModeTerminalRunsInTx(sanitized.mode);
      }
      return sanitized;
    }

    if (isTerminalScanStatus(existing.status)) {
      return existing;
    }

    if (sanitized.sequence <= existing.sequence) {
      return existing;
    }

    await db.scanRuns.put(sanitized);
    if (isTerminalScanStatus(sanitized.status)) {
      await pruneModeTerminalRunsInTx(sanitized.mode);
    }
    return sanitized;
  });
}

export async function updateScanRunMonotonic(
  runId: string,
  mutator: (current: ScanRun) => ScanRun | null
): Promise<ScanRun | null> {
  return db.transaction('rw', db.scanRuns, async () => {
    const existing = await db.scanRuns.get(runId);
    if (!existing) return null;
    if (isTerminalScanStatus(existing.status)) {
      return existing;
    }

    const next = mutator(existing);
    if (!next) return existing;

    const sanitized = sanitizeScanRun({
      ...next,
      sequence: Math.max(existing.sequence + 1, next.sequence),
    });

    await db.scanRuns.put(sanitized);
    if (isTerminalScanStatus(sanitized.status)) {
      await pruneModeTerminalRunsInTx(sanitized.mode);
    }
    return sanitized;
  });
}

export async function getScanRun(runId: string): Promise<ScanRun | null> {
  return (await db.scanRuns.get(runId)) ?? null;
}

export async function listScanRuns(mode?: ScanMode): Promise<ScanRun[]> {
  const all = await db.scanRuns.orderBy('startedAt').reverse().toArray();
  return mode ? all.filter((run) => run.mode === mode) : all;
}

export async function listScanRunsPage(
  mode: ScanMode,
  limit = 3
): Promise<{ runs: ScanRun[]; total: number }> {
  const total = await db.scanRuns.where('mode').equals(mode).count();
  if (total === 0 || limit <= 0) {
    return { runs: [], total };
  }
  const runs = await db.scanRuns
    .orderBy('startedAt')
    .reverse()
    .filter((run) => run.mode === mode)
    .limit(limit)
    .toArray();
  return { runs, total };
}

export async function getLatestScanRun(windowId?: number): Promise<ScanRun | null> {
  const all = await db.scanRuns.orderBy('startedAt').reverse().toArray();
  if (windowId === undefined) {
    return all[0] ?? null;
  }
  return all.find((run) => run.windowId === windowId || run.windowId === undefined) ?? all[0] ?? null;
}

export async function hydrateScanRunWithStaleCheck(
  runId?: string,
  windowId?: number,
  now = Date.now()
): Promise<ScanRun | null> {
  const target = runId ? await getScanRun(runId) : await getLatestScanRun(windowId);
  if (!target) return null;

  if (!isTerminalScanStatus(target.status) && target.mode === 'quick' && now > target.deadlineAt) {
    const updated = await updateScanRunMonotonic(target.runId, (current) => ({
      ...current,
      status: 'interrupted',
      updatedAt: now,
      finishedAt: now,
      terminalReason: 'worker_restarted',
      errorMessage: 'Quick scan did not finish before its deadline.',
    }));
    return updated ?? target;
  }

  return target;
}
