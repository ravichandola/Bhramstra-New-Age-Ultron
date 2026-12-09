/**
 * What the native host does when the extension asks for a companion, written against small dependencies so it
 * can be tested without processes or files. A companion that is older than the built file on disk is replaced,
 * unless it is in the middle of a run.
 */

export interface CompanionState {
  pid: number;
  port: number;
  baseUrl: string;
  pairingToken: string;
  startedAt: number;
}

/** The parts of /v1/health the host uses. A companion from before these fields existed has none of them. */
export interface CompanionHealth {
  buildId?: string;
  pid?: number;
  busy?: boolean;
}

export interface EnsureDeps {
  readState: () => Promise<CompanionState | null>;
  /** The companion's health, or null when it does not answer. */
  health: (state: CompanionState) => Promise<CompanionHealth | null>;
  /** Fingerprint of the companion file on disk. */
  expectedBuildId: string;
  /** Stop a companion. False when the process was not recognised as a companion and was left alone. */
  stop: (pid: number) => Promise<boolean>;
  start: () => Promise<CompanionState>;
  saveState: (state: CompanionState) => Promise<void>;
}

export type EnsureResponse =
  | {
      ok: true;
      pid: number;
      baseUrl: string;
      port: number;
      pairingToken: string;
      /** The companion that was already running is still in use. */
      reused: boolean;
      /** An older companion was stopped and a new one started. */
      restarted?: boolean;
      /** Address of the companion that was replaced, so the extension updates only a setting that pointed at it. */
      previousBaseUrl?: string;
      /** The running companion is older than the file on disk but busy, so it was left alone. */
      stale?: boolean;
    }
  | { ok: true; restarted: false; reused: false; stale?: boolean; busy?: boolean; nothingRunning?: boolean }
  | { ok: false; error: string };

const details = (s: CompanionState) => ({ pid: s.pid, baseUrl: s.baseUrl, port: s.port, pairingToken: s.pairingToken });

/** A running companion is current when it reports the fingerprint of the file on disk. */
export const isCurrent = (health: CompanionHealth, expectedBuildId: string): boolean => health.buildId !== undefined && health.buildId === expectedBuildId;

/** Stop an older companion and start the current one. */
async function replace(deps: EnsureDeps, old: CompanionState, health: CompanionHealth): Promise<EnsureResponse> {
  await deps.stop(health.pid ?? old.pid);
  try {
    const started = await deps.start();
    await deps.saveState(started);
    return { ok: true, ...details(started), reused: false, restarted: true, previousBaseUrl: old.baseUrl };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Unable to start companion server.' };
  }
}

/** The extension needs a companion: reuse the current one, replace an older idle one, or start one. */
export async function ensureRunning(deps: EnsureDeps): Promise<EnsureResponse> {
  const existing = await deps.readState();
  const health = existing ? await deps.health(existing) : null;
  if (existing && health) {
    if (isCurrent(health, deps.expectedBuildId)) return { ok: true, ...details(existing), reused: true };
    if (health.busy) return { ok: true, ...details(existing), reused: true, stale: true };
    return replace(deps, existing, health);
  }
  try {
    const started = await deps.start();
    await deps.saveState(started);
    return { ok: true, ...details(started), reused: false };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Unable to start companion server.' };
  }
}

/**
 * Replace a running companion that is older than the built file, and do nothing else: no companion is started
 * when none is running, and a busy one is left alone.
 */
export async function refreshIfStale(deps: EnsureDeps): Promise<EnsureResponse> {
  const existing = await deps.readState();
  const health = existing ? await deps.health(existing) : null;
  if (!existing || !health) return { ok: true, restarted: false, reused: false, nothingRunning: true };
  if (isCurrent(health, deps.expectedBuildId)) return { ok: true, restarted: false, reused: false };
  if (health.busy) return { ok: true, restarted: false, reused: false, stale: true, busy: true };
  return replace(deps, existing, health);
}
