import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

/** Most addresses a person can allow from the panel, so a runaway caller cannot grow the file without limit. */
export const MAX_SAVED_ORIGINS = 50;

export const defaultAllowedOriginsFile = (): string => join(homedir(), '.bhramastra', 'allowed-origins.json');

/** A typed address as a bare http(s) origin, or null. No wildcards, credentials, paths or other schemes. */
export function parseAllowableOrigin(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 300) return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username || url.password || !url.hostname || url.hostname.includes('*')) return null;
  return url.origin;
}

export class OriginLimitError extends Error {}

/**
 * Addresses the person allowed from the panel, kept in a file only this user can read. The companion
 * adds them to the origins it was started with; it never writes anything but a bare origin.
 */
export class AllowedOriginStore {
  private origins: string[];

  constructor(private readonly file: string = defaultAllowedOriginsFile()) {
    this.origins = this.load();
  }

  private load(): string[] {
    try {
      if (!existsSync(this.file)) return [];
      const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as { origins?: unknown };
      if (!Array.isArray(parsed.origins)) return [];
      const out: string[] = [];
      for (const value of parsed.origins) {
        const origin = parseAllowableOrigin(value);
        if (origin && !out.includes(origin)) out.push(origin);
      }
      return out.slice(0, MAX_SAVED_ORIGINS);
    } catch {
      return [];
    }
  }

  list(): string[] {
    return [...this.origins];
  }

  has(origin: string): boolean {
    return this.origins.includes(origin);
  }

  /** Returns true when the address was new. */
  add(origin: string): boolean {
    if (this.origins.includes(origin)) return false;
    if (this.origins.length >= MAX_SAVED_ORIGINS) throw new OriginLimitError(`At most ${MAX_SAVED_ORIGINS} addresses can be allowed. Remove one first.`);
    this.origins.push(origin);
    this.save();
    return true;
  }

  /** Returns true when the address was saved and is now gone. */
  remove(origin: string): boolean {
    const index = this.origins.indexOf(origin);
    if (index === -1) return false;
    this.origins.splice(index, 1);
    this.save();
    return true;
  }

  private save(): void {
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify({ origins: this.origins }, null, 2), { encoding: 'utf8', mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, this.file);
  }
}
