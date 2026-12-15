/**
 * DisposalContext: everything a test creates registers how to remove it, and the fixture disposes of it after the
 * test, passed or failed. Disposers run newest first (last in, first out), so members leave before their
 * workspace is deleted, and a workspace is deleted before its owner's account.
 *
 * A disposer that fails does not stop the others. All failures are reported together at the end, so leftover data
 * is visible instead of silent.
 */
export type Disposer = () => Promise<void>;

interface Entry {
  label: string;
  dispose: Disposer;
}

export class DisposalError extends Error {
  constructor(readonly failures: ReadonlyArray<{ label: string; error: unknown }>) {
    super(`Could not clean up ${failures.length} item(s):\n${failures.map((f) => `  - ${f.label}: ${f.error instanceof Error ? f.error.message : String(f.error)}`).join('\n')}`);
    this.name = 'DisposalError';
  }
}

export class DisposalContext {
  private readonly entries: Entry[] = [];
  private disposed = false;

  /** Registers a clean-up step. Returns the step so a test can also run it early with `disposeOne`. */
  defer(label: string, dispose: Disposer): Entry {
    if (this.disposed) throw new Error(`DisposalContext is already disposed; cannot register "${label}".`);
    const entry = { label, dispose };
    this.entries.push(entry);
    return entry;
  }

  /** Runs one registered step now (for a test that deletes something itself) and forgets it. */
  async disposeOne(entry: Entry): Promise<void> {
    const index = this.entries.indexOf(entry);
    if (index === -1) return;
    this.entries.splice(index, 1);
    await entry.dispose();
  }

  /** Forgets a step whose data the test removed through the UI, so it is not removed twice. */
  forget(entry: Entry): void {
    const index = this.entries.indexOf(entry);
    if (index !== -1) this.entries.splice(index, 1);
  }

  get size(): number {
    return this.entries.length;
  }

  /** Runs every step, newest first. Throws a DisposalError listing the steps that failed. */
  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    const failures: Array<{ label: string; error: unknown }> = [];
    while (this.entries.length) {
      const entry = this.entries.pop()!;
      try {
        await entry.dispose();
      } catch (error) {
        failures.push({ label: entry.label, error });
      }
    }
    if (failures.length) throw new DisposalError(failures);
  }
}
