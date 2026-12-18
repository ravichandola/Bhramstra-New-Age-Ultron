import { existsSync, renameSync, writeFileSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { RUN_ID } from '../src/domain/functionalTests';
import { markInterrupted, parseRunRecord, type StoredRun } from './runState';

/** How many runs are kept; older run folders are deleted. */
export const KEEP_RUNS = 30;

/**
 * The run folders under `.functional-runs/`: one per run, with `run.json`, `tests.ndjson`, `log.txt`, `report/` and
 * `artifacts/`. Records are written to a temporary file and renamed, so a reader never sees half a record.
 */
export class RunsStore {
  constructor(readonly dir: string) {}

  /** Each write gets its own temporary file, so two writes at once (an async save and the exit save) never share one. */
  private writes = 0;
  private tmpName(file: string): string {
    return `${file}.${process.pid}.${this.writes++}.tmp`;
  }
  /** Runs saved by `saveSync`: a save still in flight must not overwrite that last record when it lands later. */
  private sealed = new Set<string>();

  runDir(id: string): string {
    if (!RUN_ID.test(id)) throw new Error(`Not a run id: ${id}`);
    return join(this.dir, id);
  }

  async create(run: StoredRun): Promise<string> {
    const dir = this.runDir(run.id);
    await mkdir(dir, { recursive: true });
    await this.save(run);
    return dir;
  }

  async save(run: StoredRun): Promise<void> {
    const file = join(this.runDir(run.id), 'run.json');
    const tmp = this.tmpName(file);
    await writeFile(tmp, JSON.stringify(run, null, 2));
    if (this.sealed.has(run.id)) return void (await rm(tmp, { force: true }));
    await rename(tmp, file);
  }

  /** For the dev server's exit, when there is no time to wait. */
  saveSync(run: StoredRun): void {
    const file = join(this.runDir(run.id), 'run.json');
    const tmp = this.tmpName(file);
    writeFileSync(tmp, JSON.stringify(run, null, 2));
    renameSync(tmp, file);
    this.sealed.add(run.id);
  }

  async ids(): Promise<string[]> {
    const names = await readdir(this.dir).catch(() => [] as string[]);
    return names.filter((n) => RUN_ID.test(n)).sort().reverse();
  }

  async get(id: string): Promise<StoredRun | null> {
    if (!RUN_ID.test(id)) return null;
    const text = await readFile(join(this.dir, id, 'run.json'), 'utf8').catch(() => null);
    return text === null ? (existsSync(join(this.dir, id)) ? parseRunRecord(id, '') : null) : parseRunRecord(id, text);
  }

  /** The newest runs first. */
  async list(limit = KEEP_RUNS): Promise<StoredRun[]> {
    const ids = (await this.ids()).slice(0, limit);
    const runs = await Promise.all(ids.map((id) => this.get(id)));
    return runs.filter((r): r is StoredRun => r !== null);
  }

  /** Deletes all but the newest `keep` run folders, never the one named in `except`. */
  async prune(keep = KEEP_RUNS, except?: string): Promise<string[]> {
    const old = (await this.ids()).slice(keep).filter((id) => id !== except);
    await Promise.all(old.map((id) => rm(join(this.dir, id), { recursive: true, force: true })));
    return old;
  }

  /**
   * At dev server start: a run still marked as going was cut off (the server crashed or was killed). Returns those
   * runs as they were, so the caller can stop a child process that is still alive.
   */
  async interruptLeftovers(now: Date): Promise<StoredRun[]> {
    const left: StoredRun[] = [];
    for (const run of await this.list(Number.MAX_SAFE_INTEGER)) {
      const next = markInterrupted(run, now);
      if (next !== run) {
        left.push(run);
        await this.save({ ...next, pid: null });
      }
    }
    return left;
  }
}
