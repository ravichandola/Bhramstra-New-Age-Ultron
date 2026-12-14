/**
 * What the installer needs from the machine. The install logic depends on these interfaces only; cli.ts
 * supplies the real file system and processes, tests supply in-memory ones.
 */

export interface InstallerFiles {
  /** The file's text, or null when it cannot be read. */
  read(path: string): Promise<string | null>;
  exists(path: string): Promise<boolean>;
  /** Write a text file, creating its folder. `mode` applies on macOS and Linux. */
  write(path: string, content: string, mode?: number): Promise<void>;
  copyDir(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
}

export type RunCommand = (command: string, args: string[]) => Promise<{ code: number; stdout: string }>;
